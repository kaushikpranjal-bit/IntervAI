import React, { useEffect, useState, useRef } from 'react';
import LoadingSpinner from '../components/common/LoadingSpinner';
import {
  Video,
  ShieldCheck,
  Briefcase,
  PanelRightClose,
  PanelLeft,
  PanelRight,
  Users,
  UserMinus,
} from 'lucide-react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import interviewApi from '../api/interviewApi';
import monitoringApi from '../api/monitoringApi';
import reportApi from '../api/reportApi';
import RoomHeader from '../components/interview/RoomHeader';
import QuestionPane from '../components/interview/QuestionPane';
import EditorPane from '../components/interview/EditorPane';
import MonitorPanel from '../components/interview/MonitorPanel';
import LiveInterviewPanel from '../components/interview/LiveInterviewPanel';
import ErrorBoundary from '../components/common/ErrorBoundary';
import CandidateAnswers from '../components/interview/CandidateAnswers';
import QuestionResponsePanel from '../components/interview/QuestionResponsePanel';
import SystemDesignCanvas from '../components/interview/SystemDesignCanvas';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';
import EndInterviewModal from '../components/interview/EndInterviewModal';
import Whiteboard from '../components/collab/Whiteboard';
import { getCollabConfig, peerRoleOf, inviteLinkFor, SESSION_LABELS, seatSummary, onlineIdsFromPresence } from '../utils/collabRoom';
import { useInterviewRoom, mergeQuestions } from '../hooks/useInterviewRoom';
import { useDualCameraReceiver } from '../hooks/useDualCameraReceiver';

export default function InterviewRoomPage() {
  const { roomCode } = useParams();
  const { user, isCompany: companyAccount, isAdmin } = useAuth();
  const isCompany = companyAccount || isAdmin;
  const { socket } = useSocket();
  const navigate = useNavigate();

  const {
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
  } = useInterviewRoom({ roomCode, user, isCompany, socket });

  // Voice mock interviews have their own screen (no video, chat or room controls)
  useEffect(() => {
    if (interview?.aiMockConfiguration?.format === 'VOICE' && interview?._id) {
      navigate(`/practice/interview/${interview._id}`, { replace: true });
    }
  }, [interview?._id, interview?.aiMockConfiguration?.format, navigate]);

  const { secondaryStream, isSecondaryCamActive } = useDualCameraReceiver({
    socket,
    interview,
    isCompany,
  });

  const [ending, setEnding] = useState(false);
  const [isEndModalOpen, setIsEndModalOpen] = useState(false);
  const [isProblemPaneCollapsed, setIsProblemPaneCollapsed] = useState(false);
  const [isRightSidebarCollapsed, setIsRightSidebarCollapsed] = useState(false);
  const [activeRightTab, setActiveRightTab] = useState('video');
  const [mediaStatus, setMediaStatus] = useState({
    camera: false,
    mic: false,
    screen: false,
    connected: false,
    remoteScreenVisible: false,
  });
  const [localMediaStream, setLocalMediaStream] = useState(null);
  const [candidateStream, setCandidateStream] = useState(null);
  const mediaControlsRef = useRef(null);
  const [dualCamPairing, setDualCamPairing] = useState({ pairingUrl: '', pairingMeta: { tunnelUrl: '', lanUrl: '' } });

  const isCompanyInterviewFlag = Boolean(
    interview && !interview.mockMode && (
      isCompany ||
      interview?.createdBy?.accountRole === 'COMPANY' ||
      interview?.participants?.some((p) => p.role === 'COMPANY')
    )
  );

  useEffect(() => {
    if (isCompany || !isCompanyInterviewFlag || !interview?._id || interview?.settings?.enableSecondaryCamera === false) return undefined;
    // A connected phone needs no QR; otherwise keep the code on screen fresh
    if (isSecondaryCamActive) return undefined;
    let active = true;
    const loadPairing = () => monitoringApi
      .generateDualCamToken(interview._id)
      .then((r) => {
        if (!active || !r.data?.pairingToken) return;
        const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
        const returnedUrl = r.data.pairingUrl || '';
        const tunnelUrl = r.data.tunnelUrl || '';
        const lanUrl = r.data.lanUrl || '';
        const code = (interview.roomCode || roomCode || '').toUpperCase();
        const roomParam = code ? `&room=${encodeURIComponent(code)}` : '';

        let finalUrl = returnedUrl;
        if (currentOrigin && !currentOrigin.includes('localhost') && !currentOrigin.includes('127.0.0.1')) {
          finalUrl = `${currentOrigin.replace(/\/$/, '')}/dual-camera?token=${encodeURIComponent(r.data.pairingToken)}&interview=${encodeURIComponent(interview._id)}${roomParam}`;
        } else if (tunnelUrl) {
          finalUrl = tunnelUrl;
        } else if (returnedUrl && !returnedUrl.includes('localhost') && !returnedUrl.includes('127.0.0.1')) {
          finalUrl = returnedUrl;
        } else if (lanUrl) {
          finalUrl = lanUrl;
        }

        setDualCamPairing({
          pairingUrl: finalUrl,
          pairingMeta: {
            tunnelUrl: tunnelUrl || (finalUrl.includes('trycloudflare') ? finalUrl : ''),
            lanUrl,
          },
        });
      })
      .catch(() => {});
    loadPairing();
    const timer = setInterval(loadPairing, 10 * 60 * 1000);
    return () => { active = false; clearInterval(timer); };
  }, [interview?._id, interview?.roomCode, isCompany, isCompanyInterviewFlag, isSecondaryCamActive, roomCode, interview?.settings?.enableSecondaryCamera]);

  useEffect(() => {
    if (mediaStatus.remoteScreenVisible) {
      setActiveRightTab('video');
      setIsRightSidebarCollapsed(false);
    }
  }, [mediaStatus.remoteScreenVisible]);

  const [sidebarWidth, setSidebarWidth] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem('intervai:sidebar_width');
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed) && parsed >= 280 && parsed <= 600) return parsed;
      return Math.min(420, Math.max(340, Math.floor(window.innerWidth * 0.25)));
    }
    return 380;
  });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartXRef = useRef(0);
  const dragStartWidthRef = useRef(sidebarWidth);

  useEffect(() => {
    if (!isDragging) return undefined;
    const handlePointerMove = (e) => {
      const deltaX = dragStartXRef.current - e.clientX;
      const targetWidth = dragStartWidthRef.current + deltaX;
      const minWidth = 280;
      const maxDesktop = Math.min(600, Math.floor(window.innerWidth * 0.45));
      const leftPaneWidth = isProblemPaneCollapsed ? 28 : 360;
      const maxGivenEditorMin = Math.max(minWidth, window.innerWidth - leftPaneWidth - 400);
      const maxWidth = Math.min(maxDesktop, maxGivenEditorMin);
      const clamped = Math.min(maxWidth, Math.max(minWidth, targetWidth));
      setSidebarWidth(clamped);
      sessionStorage.setItem('intervai:sidebar_width', String(clamped));
    };

    const handlePointerUp = () => {
      setIsDragging(false);
      window.dispatchEvent(new Event('resize'));
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging, isProblemPaneCollapsed]);

  const handleResizePointerDown = (e) => {
    e.preventDefault();
    setIsDragging(true);
    dragStartXRef.current = e.clientX;
    dragStartWidthRef.current = sidebarWidth;
  };

  const handleResizeKeyDown = (e) => {
    const step = e.shiftKey ? 40 : 16;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSidebarWidth((prev) => {
        const next = Math.min(600, prev + step);
        sessionStorage.setItem('intervai:sidebar_width', String(next));
        return next;
      });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSidebarWidth((prev) => {
        const next = Math.max(280, prev - step);
        sessionStorage.setItem('intervai:sidebar_width', String(next));
        return next;
      });
    }
  };

  const toast = useToast();
  const [showWhiteboard, setShowWhiteboard] = useState(false);
  const [whiteboardOpened, setWhiteboardOpened] = useState(false);
  const [roomBlocked, setRoomBlocked] = useState(null);
  // User ids connected to the room right now (from the room's presence events)
  const [onlineUserIds, setOnlineUserIds] = useState([]);

  const isCompanyInterview = Boolean(
    !interview?.mockMode &&
      (isCompany ||
        interview?.createdBy?.accountRole === 'COMPANY' ||
        interview?.participants?.some((p) => p.role === 'COMPANY'))
  );
  // Collaborative Rooms (peer interviews and group coding). Company interviews and AI mocks get null.
  const collab = isCompanyInterview ? null : getCollabConfig(interview);
  const isCodingRoom = Boolean(collab);
  const isPeerInterview = collab?.sessionType === 'PEER_INTERVIEW';
  // The auth context exposes the user's id as `id` (older payloads used `_id`)
  const myUserId = user?.id || user?._id || null;
  const myPeerRole = peerRoleOf(collab, myUserId);
  const roomCreatorId = interview?.createdBy?._id || interview?.createdBy;
  const moderatorId = collab?.moderatorUserId || roomCreatorId;
  const isRoomModerator = Boolean(moderatorId && myUserId && String(moderatorId) === String(myUserId));
  const evaluationDisabled = collab?.evaluationMode === 'NONE';
  const canSubmit = !isPeerInterview || myPeerRole === 'CANDIDATE';

  useEffect(() => {
    if (!socket || !interview?._id || !isCodingRoom) return undefined;
    const handleMembers = (payload) => {
      if (!payload || String(payload.interviewId) !== String(interview._id)) return;
      setInterview?.((prev) => (prev ? { ...prev, participants: payload.participants || prev.participants, collab: payload.collab || prev.collab } : prev));
      if (Array.isArray(payload.onlineUserIds)) setOnlineUserIds(payload.onlineUserIds.map(String));
    };
    // room-state (on join), user-joined and user-left all carry the current presence list
    const handlePresence = (payload) => {
      if (Array.isArray(payload?.participants)) setOnlineUserIds(onlineIdsFromPresence(payload.participants));
    };
    const handleParticipantRemoved = (payload) => {
      const removedId = payload?.targetUserId || payload?.userId;
      if (!removedId) return;
      if (String(removedId) === String(myUserId)) {
        setRoomBlocked({ code: 'REMOVED_FROM_ROOM', message: 'The room moderator removed you from this room. You cannot rejoin it.' });
        return;
      }
      setInterview?.((prev) =>
        prev
          ? { ...prev, participants: (prev.participants || []).filter((p) => String(p.user?._id || p.user) !== String(removedId)) }
          : prev
      );
    };
    const handleRoomError = (payload) => {
      if (payload?.code === 'ROOM_FULL' || payload?.code === 'REMOVED_FROM_ROOM' || payload?.code === 'FORBIDDEN_ROLE') {
        setRoomBlocked({ code: payload.code, message: payload.message });
      }
    };
    socket.on('collab:members', handleMembers);
    socket.on('room-state', handlePresence);
    socket.on('user-joined', handlePresence);
    socket.on('user-left', handlePresence);
    socket.on('room:participant-removed', handleParticipantRemoved);
    socket.on('room:error', handleRoomError);
    return () => {
      socket.off('collab:members', handleMembers);
      socket.off('room-state', handlePresence);
      socket.off('user-joined', handlePresence);
      socket.off('user-left', handlePresence);
      socket.off('room:participant-removed', handleParticipantRemoved);
      socket.off('room:error', handleRoomError);
    };
  }, [socket, interview?._id, isCodingRoom, myUserId, setInterview, toast]);

  const handleKickParticipant = async (participantUserId, participantName) => {
    if (!interview?._id || !participantUserId) return;
    if (!window.confirm(`Remove ${participantName || 'this participant'} from the room? They will not be able to rejoin.`)) return;
    try {
      await interviewApi.removeRoomParticipant(interview._id, participantUserId);
      setInterview?.((prev) =>
        prev
          ? { ...prev, participants: (prev.participants || []).filter((p) => String(p.user?._id || p.user) !== String(participantUserId)) }
          : prev
      );
      toast?.success?.('Participant removed');
    } catch (err) {
      toast?.error?.(err?.response?.data?.message || err?.message || 'Unable to remove participant');
    }
  };

  // Capacity and removal refusals look the same whether the REST join or the socket join reported them
  const blocked =
    roomBlocked || (['ROOM_FULL', 'REMOVED_FROM_ROOM', 'FORBIDDEN_ROLE'].includes(errorCode) ? { code: errorCode, message: error } : null);

  if (blocked) {
    return (
      <div style={{ height: '100vh', width: '100vw', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
        <div className="glass-card" role="alert" style={{ maxWidth: '460px', padding: '32px', textAlign: 'center' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>
            {blocked.code === 'ROOM_FULL' ? 'This room is full' : blocked.code === 'REMOVED_FROM_ROOM' ? 'You were removed from this room' : 'You cannot join this room'}
          </h2>
          <p style={{ marginTop: '8px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>{blocked.message}</p>
          <button type="button" onClick={() => navigate('/rooms')} className="btn btn-primary" style={{ marginTop: '20px' }}>
            Back to Collaborative Rooms
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ height: '100vh', width: '100vw', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
        <LoadingSpinner />
        <div style={{ marginTop: '8px', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>Loading interview room...</div>
      </div>
    );
  }

  if (error || !interview || noQuestions) {
    return (
      <div style={{ height: '100vh', width: '100vw', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
        <div className="glass-card" style={{ maxWidth: '460px', padding: '32px', textAlign: 'center' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>
            {noQuestions ? 'No questions configured' : 'Unable to open interview'}
          </h2>
          <p style={{ marginTop: '8px', fontSize: '0.84rem', color: 'var(--accent-rose)' }}>
            {noQuestions
              ? 'No questions have been configured for this interview. Please wait for the interviewer or start a new session.'
              : error || 'Interview not found.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="btn btn-primary"
            style={{ marginTop: '20px' }}
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const displayRoomCode = interview.roomCode?.toUpperCase() || roomCode?.toUpperCase() || 'INT-DEMO';
  const participants = interview.participants || [];
  const currentQuestionData = questions[questionIndex] || null;
  const currentQuestion = currentQuestionData?.prompt || '';
  const expectedKeywords = currentQuestionData?.expectedKeywords || [];

  const handleComplete = async () => {
    if (!isCompany || ending) return;
    try {
      setEnding(true);
      const completion = await interviewApi.completeInterview(interview._id);
      if (!completion.data?.report) {
        try {
          const reportResponse = await reportApi.generateReport(interview._id);
          if (!reportResponse.data?.report) throw new Error('No report was returned.');
        } catch (reportError) {
          toast?.error?.(
            `Interview completed, but report generation failed: ${
              reportError?.response?.data?.message || reportError?.message || 'Retry from Reports.'
            }`
          );
        }
      }
      setIsEndModalOpen(false);
      navigate('/dashboard');
    } catch (err) {
      toast?.error?.(err?.response?.data?.message || err?.message || 'Unable to complete interview.');
    } finally {
      setEnding(false);
    }
  };

  const seats = seatSummary(collab, participants, onlineUserIds);
  const onlineSet = new Set(onlineUserIds.map(String));
  const isOnline = (pid) => Boolean(pid && onlineSet.has(String(pid)));
  // Online members first, then the ones who left (group rooms keep their membership)
  const peopleOrdered = [...participants].sort((a, b) => Number(isOnline(b.user?._id || b.user)) - Number(isOnline(a.user?._id || a.user)));

  const rightTabs = [
    { id: 'video', label: 'Media', icon: Video },
    { id: 'monitor', label: isCompanyInterview ? 'Proctor & Chat' : 'Chat & Status', icon: ShieldCheck },
    ...(isCodingRoom ? [] : [{ id: 'resume', label: 'Resume', icon: Briefcase }]),
    ...(isCodingRoom ? [{ id: 'participants', label: `People (${seats ? seats.used : participants.length})`, icon: Users }] : []),
  ];

  return (
    <div style={{ height: '100vh', width: '100vw', overflow: 'hidden', display: 'flex', flexDirection: 'column', background: 'var(--bg-primary)', color: 'var(--text-primary)', position: 'relative' }}>
      <RoomHeader
        roomCode={displayRoomCode}
        title={interview.title || 'Technical Interview'}
        durationMinutes={interview.durationMinutes || 60}
        startedAt={interview.startedAt}
        expectedEndsAt={interview.expectedEndsAt}
        participants={participants}
        isCompany={isCompany}
        editingState="granted"
        editorName={user?.fullName || 'You'}
        isProblemPaneCollapsed={isProblemPaneCollapsed}
        onToggleProblemPane={() => setIsProblemPaneCollapsed((prev) => !prev)}
        isRightSidebarCollapsed={isRightSidebarCollapsed}
        onToggleRightSidebar={() => setIsRightSidebarCollapsed((prev) => !prev)}
        onLeave={() => {
          if (!isCompany) sessionStorage.removeItem(`intervai:preflight:${displayRoomCode}`);
          navigate('/dashboard');
        }}
        onOpenEndModal={() => setIsEndModalOpen(true)}
        ending={ending}
        mediaStatus={mediaStatus}
        onOpenMediaTab={() => {
          setActiveRightTab('video');
          setIsRightSidebarCollapsed(false);
        }}
        sessionLabel={collab ? SESSION_LABELS[collab.sessionType] : ''}
        roleLabel={myPeerRole ? (myPeerRole === 'INTERVIEWER' ? 'Interviewer' : 'Candidate') : ''}
        inviteLink={collab ? inviteLinkFor(displayRoomCode) : ''}
        showWhiteboard={showWhiteboard}
        onToggleWhiteboard={
          isCodingRoom
            ? () => {
                setWhiteboardOpened(true);
                setShowWhiteboard((prev) => !prev);
              }
            : undefined
        }
      />

      {interview.aiGenerationStatus === 'FALLBACK' && (
        <div role="status" style={{ flexShrink: 0, borderBottom: '1px solid rgba(245,158,11,0.3)', background: 'rgba(245,158,11,0.1)', padding: '6px 16px', fontSize: '0.78rem', color: 'var(--accent-amber)' }}>
          {interview.aiGenerationMessage || 'AI question generation was unavailable; curated fallback questions are being used.'}
        </div>
      )}

      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0, background: 'var(--bg-primary)' }}>
        {!isProblemPaneCollapsed ? (
          <div style={{ width: '340px', flexShrink: 0, height: '100%', borderRight: '1px solid var(--border-glass)', background: 'rgba(var(--panel), 0.9)', overflow: 'hidden', display: 'flex', flexDirection: 'column', zIndex: 10 }}>
            <QuestionPane
              interview={interview}
              question={currentQuestionData}
              questionIndex={questionIndex}
              totalQuestions={questions.length}
              onNextQuestion={() => {
                const nextIdx = Math.min(questions.length - 1, questionIndex + 1);
                setQuestionIndex(nextIdx);
                socket?.emit('question:change', { roomId: displayRoomCode, interviewId: interview._id, questionIndex: nextIdx });
                interviewApi.updateProgress(interview._id, { questionIndex: nextIdx }).catch(() => {});
              }}
              onPrevQuestion={() => {
                const prevIdx = Math.max(0, questionIndex - 1);
                setQuestionIndex(prevIdx);
                socket?.emit('question:change', { roomId: displayRoomCode, interviewId: interview._id, questionIndex: prevIdx });
                interviewApi.updateProgress(interview._id, { questionIndex: prevIdx }).catch(() => {});
              }}
              onCollapse={() => setIsProblemPaneCollapsed(true)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsProblemPaneCollapsed(false)}
            style={{ width: '26px', height: '84px', margin: 'auto 0', background: 'rgba(var(--panel), 0.95)', border: '1px solid var(--border-glass)', borderLeft: 'none', color: 'var(--text-secondary)', borderRadius: '0 8px 8px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer', flexShrink: 0, zIndex: 20 }}
            title="Expand Problem Description"
          >
            <PanelLeft size={12} />
            <span style={{ fontSize: '9px', fontWeight: 700, writingMode: 'vertical-lr', textTransform: 'uppercase' }}>Problem</span>
          </button>
        )}

        <div style={{ flex: 1, minWidth: '380px', height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {isCodingRoom ? (
            <>
              {whiteboardOpened && (
                <div style={{ display: showWhiteboard ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column' }}>
                  <ErrorBoundary name="Whiteboard" title="Whiteboard error">
                    <Whiteboard
                      socket={socket}
                      roomCode={displayRoomCode}
                      userId={myUserId}
                      isModerator={isRoomModerator}
                      onClose={() => setShowWhiteboard(false)}
                    />
                  </ErrorBoundary>
                </div>
              )}
              <div style={{ display: showWhiteboard ? 'none' : 'flex', flex: 1, minHeight: 0, flexDirection: 'column' }}>
                <EditorPane
                  roomCode={displayRoomCode}
                  interviewId={interview._id}
                  interview={interview}
                  question={currentQuestionData}
                  canSubmit={canSubmit}
                  evaluationDisabled={evaluationDisabled}
                />
              </div>
            </>
          ) : currentQuestionData?.type === 'SYSTEM_DESIGN' ? (
            <SystemDesignCanvas
              interviewId={interview._id}
              question={currentQuestionData}
              socket={socket}
              roomCode={displayRoomCode}
              isCompany={isCompany}
            />
          ) : currentQuestionData && currentQuestionData.type !== 'CODING' ? (
            isCompany ? (
              <div style={{ height: '100%', overflowY: 'auto', padding: '24px' }}>
                <div style={{ maxWidth: '820px', margin: '0 auto' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 6px' }}>Candidate Answer</h3>
                  <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', margin: '0 0 14px' }}>{currentQuestion}</p>
                  {currentQuestionData.type === 'MCQ' && currentQuestionData.options?.length > 0 && (
                    <ol type="A" style={{ margin: '0 0 16px', paddingLeft: '1.4rem', fontSize: '0.88rem', lineHeight: 1.7 }}>
                      {currentQuestionData.options.map((option, i) => (
                        <li key={i}>{option}{i === currentQuestionData.correctOptionIndex ? ' (correct)' : ''}</li>
                      ))}
                    </ol>
                  )}
                  <CandidateAnswers
                    interviewId={interview._id}
                    questionId={currentQuestionData._id}
                    emptyText="Waiting for the candidate to submit an answer."
                  />
                </div>
              </div>
            ) : (
              <QuestionResponsePanel
                interviewId={interview._id}
                question={currentQuestionData}
                onNextQuestion={
                  questionIndex < questions.length - 1
                    ? () => {
                        const nextIdx = questionIndex + 1;
                        setQuestionIndex(nextIdx);
                        socket?.emit('question:change', { roomId: displayRoomCode, interviewId: interview._id, questionIndex: nextIdx });
                        interviewApi.updateProgress(interview._id, { questionIndex: nextIdx }).catch(() => {});
                      }
                    : null
                }
              />
            )
          ) : (
            <EditorPane
              roomCode={displayRoomCode}
              interviewId={interview._id}
              interview={interview}
              question={currentQuestionData}
            />
          )}
        </div>

        {isRightSidebarCollapsed && (
          <button
            type="button"
            onClick={() => setIsRightSidebarCollapsed(false)}
            style={{ width: '26px', height: '84px', margin: 'auto 0', background: 'rgba(var(--panel), 0.95)', border: '1px solid var(--border-glass)', borderRight: 'none', color: 'var(--text-secondary)', borderRadius: '8px 0 0 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer', flexShrink: 0, zIndex: 20 }}
            title="Expand Secondary Workspace"
          >
            <PanelRight size={12} />
            <span style={{ fontSize: '9px', fontWeight: 700, writingMode: 'vertical-lr', textTransform: 'uppercase' }}>Widgets</span>
          </button>
        )}

        {!isRightSidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize secondary widgets sidebar"
            aria-valuenow={sidebarWidth}
            aria-valuemin={280}
            aria-valuemax={600}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onKeyDown={handleResizeKeyDown}
            style={{
              width: '5px',
              height: '100%',
              flexShrink: 0,
              cursor: 'col-resize',
              userSelect: 'none',
              zIndex: 20,
              background: isDragging ? 'var(--accent-primary)' : 'var(--border-glass)',
            }}
          />
        )}

        <div
          style={
            isRightSidebarCollapsed
              ? { position: 'fixed', left: '-9999px', top: 0, width: '1px', height: '1px', overflow: 'hidden', opacity: 0, pointerEvents: 'none' }
              : { width: `${sidebarWidth}px`, flexShrink: 0, height: '100%', borderLeft: '1px solid var(--border-glass)', background: 'rgba(var(--panel), 0.95)', overflow: 'hidden', display: 'flex', flexDirection: 'column', zIndex: 10 }
          }
        >
          <div style={{ height: '42px', padding: '0 10px', borderBottom: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto' }}>
              {rightTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeRightTab === tab.id;
                return (
                  <button
                    type="button"
                    key={tab.id}
                    onClick={() => setActiveRightTab(tab.id)}
                    style={{
                      padding: '5px 9px',
                      borderRadius: '6px',
                      fontSize: '0.73rem',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      border: isActive ? '1px solid rgba(99,102,241,0.4)' : '1px solid transparent',
                      background: isActive ? 'rgba(99,102,241,0.18)' : 'transparent',
                      color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                  >
                    <Icon size={13} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setIsRightSidebarCollapsed(true)}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px', marginLeft: '4px' }}
              title="Collapse sidebar"
            >
              <PanelRightClose size={15} />
            </button>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>
            <div
              className="room-media-scroll"
              role="region"
              aria-label="Interview media and controls"
              tabIndex={0}
              style={{ display: activeRightTab === 'video' ? 'block' : 'none' }}
            >
              <ErrorBoundary name="LiveInterviewPanel" title="Live Video & Audio Error">
                <LiveInterviewPanel
                  roomCode={displayRoomCode}
                  interviewId={interview?._id}
                  isCompany={isCompany}
                  isCompanyInterview={isCompanyInterview}
                  isCodingRoom={isCodingRoom}
                  secondaryStream={secondaryStream}
                  isSecondaryCamActive={isSecondaryCamActive}
                  dualCamPairing={dualCamPairing}
                  onMediaStatusChange={setMediaStatus}
                  onRegisterMediaControls={(ctrls) => { mediaControlsRef.current = ctrls; }}
                  onLocalStreamChange={setLocalMediaStream}
                  onCandidateStreamChange={isCompanyInterview ? setCandidateStream : undefined}
                />
              </ErrorBoundary>
            </div>

            <div
              style={
                activeRightTab === 'monitor'
                  ? { height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
                  : isCompany
                  ? { display: 'none' }
                  : { position: 'fixed', left: '-9999px', top: 0, width: '1px', height: '1px', overflow: 'hidden', opacity: 0, pointerEvents: 'none' }
              }
            >
              <MonitorPanel
                roomCode={displayRoomCode}
                interviewId={interview._id}
                interview={interview}
                localStream={localMediaStream}
                candidateStream={candidateStream}
                secondaryStream={secondaryStream}
                isSecondaryCamActive={isSecondaryCamActive}
                dualCamPairing={dualCamPairing}
              />
            </div>

            {!isCodingRoom && (
              <div style={{ display: activeRightTab === 'resume' ? 'flex' : 'none', height: '100%', flexDirection: 'column', overflowY: 'auto', padding: '12px' }}>
                <ResumeUploadPanel
                  key={interview._id}
                  active={activeRightTab === 'resume'}
                  interviewId={interview._id}
                  isCompany={isCompany}
                  onQuestionsGenerated={(newQs) => setQuestions((prev) => mergeQuestions(prev, newQs))}
                />
              </div>
            )}

            {isCodingRoom && (
              <div style={{ display: activeRightTab === 'participants' ? 'flex' : 'none', height: '100%', flexDirection: 'column', overflowY: 'auto', padding: '12px', gap: '10px' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)' }}>Room Participants</div>
                {seats && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }} data-testid="seat-summary">
                    {seats.label}
                    {isPeerInterview ? ' · roles are fixed for this session' : ''}
                  </div>
                )}
                {participants.length === 0 && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Nobody has joined yet.</div>
                )}
                {peopleOrdered.map((p, idx) => {
                  const pid = p.user?._id || (typeof p.user === 'string' ? p.user : null);
                  const online = isOnline(pid);
                  const isSelf = Boolean(pid && myUserId && String(pid) === String(myUserId));
                  const pname = p.user?.fullName || (isSelf ? user?.fullName : '') || `Participant ${idx + 1}`;
                  const peerRole = peerRoleOf(collab, pid);
                  const isHost = Boolean(moderatorId && pid && String(moderatorId) === String(pid));
                  const roleText = peerRole === 'INTERVIEWER' ? 'Interviewer' : peerRole === 'CANDIDATE' ? 'Candidate' : isHost ? 'Host' : 'Member';
                  return (
                    <div key={pid || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: '8px', background: 'rgba(var(--ink), 0.04)', border: '1px solid var(--border-glass)', opacity: online || isSelf ? 1 : 0.6 }}>
                      <div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span
                            aria-hidden="true"
                            style={{ width: '7px', height: '7px', borderRadius: '50%', background: online || isSelf ? 'var(--accent-emerald)' : 'var(--text-muted)' }}
                          />
                          {pname} {isSelf && <span style={{ color: 'var(--accent-cyan)' }}>(You)</span>}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          {roleText}{isPeerInterview && isHost && peerRole ? ' · Host' : ''}{online || isSelf ? '' : ' · Offline'}
                        </div>
                      </div>
                      {isRoomModerator && !isSelf && pid && (
                        <button
                          type="button"
                          onClick={() => handleKickParticipant(pid, pname)}
                          className="btn btn-danger btn-sm"
                          style={{ padding: '4px 8px', fontSize: '0.7rem' }}
                          title="Remove participant from room"
                        >
                          <UserMinus size={12} /> Remove
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {isDragging && <div style={{ position: 'fixed', inset: 0, zIndex: 50, cursor: 'col-resize', userSelect: 'none', pointerEvents: 'auto' }} />}

      <EndInterviewModal
        isOpen={isEndModalOpen}
        onClose={() => setIsEndModalOpen(false)}
        onConfirm={handleComplete}
        ending={ending}
      />
    </div>
  );
}
