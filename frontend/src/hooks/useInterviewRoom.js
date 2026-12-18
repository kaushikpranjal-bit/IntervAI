import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import interviewApi from '../api/interviewApi';
import apiClient from '../api/apiClient';
import { isInterviewActive } from '../utils/interviewStatus';

export const sortQuestionsDeterministically = (list) => {
  return [...list].sort((a, b) => {
    const orderDiff = (Number(a.order) || 0) - (Number(b.order) || 0);
    if (orderDiff !== 0) return orderDiff;
    const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (timeA !== timeB) return timeA - timeB;
    return String(a._id || '').localeCompare(String(b._id || ''));
  });
};

export const mergeQuestions = (current, added) => {
  const byId = new Map([...current, ...(added || [])].map((q) => [String(q._id), q]));
  return sortQuestionsDeterministically([...byId.values()]);
};

export function useInterviewRoom({ roomCode, user, isCompany, socket }) {
  const navigate = useNavigate();
  const [interview, setInterview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [questions, setQuestions] = useState([]);
  const [noQuestions, setNoQuestions] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function loadInterview() {
      if (!roomCode) {
        setError('Interview room code is missing.');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError('');
        const response = await interviewApi.joinInterview(roomCode.trim());
        const actualInterview = response?.data?.interview;
        if (!actualInterview?._id) {
          throw new Error('Interview room could not be loaded.');
        }

        if (!cancelled) {
          const practiceRoom = actualInterview.isCodingRoom || actualInterview.mockMode;
          const ready = sessionStorage.getItem('intervai:preflight:'+actualInterview.roomCode.toUpperCase()) === 'complete';
          if (!isCompany && (!isInterviewActive(actualInterview.status) || (!practiceRoom && !ready))) {
            navigate(`/waiting/${actualInterview.roomCode}`);
            return;
          }
          setInterview(actualInterview);

          try {
            const questionResponse = await apiClient.get(`/questions/interview/${actualInterview._id}`);
            const loadedQuestions = sortQuestionsDeterministically(questionResponse?.data?.questions || []);
            setQuestions(loadedQuestions);
            if (loadedQuestions.length === 0) {
              setNoQuestions(true);
            } else if (actualInterview.currentQuestionIndex !== undefined) {
              const savedIdx = Number(actualInterview.currentQuestionIndex) || 0;
              setQuestionIndex(Math.min(savedIdx, loadedQuestions.length - 1));
            }
          } catch {
            setQuestions([]);
            setNoQuestions(true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.response?.data?.message || err?.message || 'Unable to load this interview room.');
          setErrorCode(err?.response?.data?.code || '');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadInterview();
    return () => { cancelled = true; };
  }, [roomCode, isCompany, navigate]);

  // Poll + listen for terminal interview lifecycle changes
  useEffect(() => {
    if (!interview?._id || isCompany) return undefined;
    const timer = setInterval(async () => {
      try {
        const response = await interviewApi.getInterviewById(interview._id);
        const latest = response?.data?.interview;
        if (latest) {
          if (['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(latest.status)) {
            sessionStorage.removeItem(`intervai:preflight:${String(roomCode).toUpperCase()}`);
            navigate('/dashboard', { replace: true });
          } else if (latest.status !== interview.status) {
            setInterview((prev) => ({ ...prev, status: latest.status }));
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [interview?._id, interview?.status, isCompany, roomCode, navigate]);

  // Socket room lifecycle + heartbeat
  useEffect(() => {
    if (!socket || !roomCode || !interview?._id) return undefined;
    const normalizedRoomCode = (interview?.roomCode || roomCode || '').toUpperCase();

    const payload = {
      roomId: normalizedRoomCode,
      interviewId: interview._id,
      userId: user?.id || user?._id,
      userName: user?.fullName || (isCompany ? 'Company' : 'Student'),
    };

    const emitJoin = () => socket.emit('join-room', payload);
    emitJoin();
    socket.on('connect', emitJoin);

    // Collaborative Rooms admit one joiner at a time; if the room was briefly busy, try again
    let busyRetries = 0;
    let busyTimer = null;
    const onRoomError = (err) => {
      if (err?.code !== 'ROOM_BUSY' || busyRetries >= 3) return;
      busyRetries += 1;
      busyTimer = setTimeout(emitJoin, 800 * busyRetries + Math.floor(Math.random() * 400));
    };
    socket.on('room:error', onRoomError);

    const hbTimer = setInterval(() => {
      if (socket.connected) {
        socket.emit('room:heartbeat', { roomId: normalizedRoomCode });
      }
    }, 15000);

    return () => {
      clearInterval(hbTimer);
      clearTimeout(busyTimer);
      socket.off('connect', emitJoin);
      socket.off('room:error', onRoomError);
      socket.emit('leave-room', {
        roomId: normalizedRoomCode,
        interviewId: interview._id,
      });
    };
  }, [socket, roomCode, interview?._id, interview?.roomCode, user?.id, user?._id, user?.fullName, isCompany]);

  // Question navigation & follow-up sync
  useEffect(() => {
    if (!socket) return undefined;
    const onQuestionChange = ({ questionIndex: nextIndex }) => setQuestionIndex(Number(nextIndex) || 0);
    const onFollowupReceived = ({ question, questionDoc, questionIndex: nextIdx, difficulty, pushedBy }) => {
      setQuestions((prev) => {
        const newQ = questionDoc
          ? {
              ...questionDoc,
              prompt: questionDoc.prompt || question,
              description: questionDoc.description || questionDoc.prompt || question,
              isFollowUp: true,
            }
          : {
              _id: `followup-${Date.now()}`,
              title: `Follow-up from ${pushedBy || 'Interviewer'}`,
              prompt: question,
              description: question,
              difficulty: difficulty || 'MEDIUM',
              type: 'TEXT',
              isFollowUp: true,
            };
        if (newQ._id && prev.some((q) => String(q._id) === String(newQ._id))) {
          if (nextIdx !== undefined) setQuestionIndex(Number(nextIdx) || 0);
          return prev;
        }
        const nextList = sortQuestionsDeterministically([...prev, newQ]);
        setQuestionIndex(nextIdx !== undefined ? Number(nextIdx) : nextList.length - 1);
        return nextList;
      });
    };

    const onInterviewStatus = ({ status }) => {
      if (['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(status) && !isCompany) {
        sessionStorage.removeItem(`intervai:preflight:${String(roomCode).toUpperCase()}`);
        navigate('/dashboard', { replace: true });
      }
    };

    const onQuestionsAdded = async ({ interviewId }) => {
      try {
        const response = await apiClient.get(`/questions/interview/${interviewId}`);
        const latest = response?.data?.questions || [];
        setQuestions((prev) => mergeQuestions(prev, latest));
        if (latest.length) setNoQuestions(false);
      } catch {
        // The new questions still load on the next refresh
      }
    };

    socket.on('questions:added', onQuestionsAdded);
    socket.on('question:change', onQuestionChange);
    socket.on('question:followup:received', onFollowupReceived);
    socket.on('interview:status', onInterviewStatus);

    return () => {
      socket.off('questions:added', onQuestionsAdded);
      socket.off('question:change', onQuestionChange);
      socket.off('question:followup:received', onFollowupReceived);
      socket.off('interview:status', onInterviewStatus);
    };
  }, [socket, isCompany, roomCode, navigate]);

  return {
    interview,
    setInterview,
    loading,
    error,
    errorCode,
    questions,
    setQuestions,
    noQuestions,
    questionIndex,
    setQuestionIndex,
  };
}
