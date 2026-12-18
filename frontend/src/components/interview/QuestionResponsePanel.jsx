import React, { useRef, useState } from 'react';
import { Mic, MicOff, Volume2 } from 'lucide-react';
import apiClient from '../../api/apiClient';
import { useSocket } from '../../context/SocketContext';

export default function QuestionResponsePanel({ interviewId, question, onAnswered, onNextQuestion }) {
  const [answer, setAnswer] = useState('');
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [answerId, setAnswerId] = useState(null);
  const { socket } = useSocket();
  const [feedback, setFeedback] = useState(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);

  const pendingEvaluationsRef = useRef(new Map());
  const answerIdRef = useRef(null);
  const awaitingAnswerRef = useRef(false);
  const toggleVoice = () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { setFeedback({ summary: 'Voice input is not supported by this browser. You can still type your answer.' }); return; }
    if (listening) { recognitionRef.current?.stop(); setListening(false); return; }
    const recognition = new Recognition(); recognition.lang = 'en-US'; recognition.interimResults = false; recognition.onresult = e => setAnswer(prev => `${prev}${prev ? ' ' : ''}${e.results[0][0].transcript}`); recognition.onerror = () => setListening(false); recognition.onend = () => setListening(false); recognitionRef.current = recognition; recognition.start(); setListening(true);
  };
  const speak = (text) => { if ('speechSynthesis' in window && text) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(text)); } };

  React.useEffect(() => {
    if (!socket || !interviewId) return undefined;
    const onEvaluated = (payload) => {
      if (String(payload?.interviewId) !== String(interviewId) || !payload?.answerId) return;
      const activeAnswerId = answerIdRef.current;
      if (!activeAnswerId && awaitingAnswerRef.current) {
        pendingEvaluationsRef.current.set(String(payload.answerId), payload.evaluation || null);
        return;
      }
      if (!activeAnswerId) return;
      if (String(payload.answerId) !== String(activeAnswerId)) return;
      setFeedback(payload.evaluation || null);
      setBusy(false);
    };
    socket.on('answer:evaluated', onEvaluated);
    return () => socket.off('answer:evaluated', onEvaluated);
  }, [socket, interviewId]);

  React.useEffect(() => {
    answerIdRef.current = answerId;
    if (!answerId) return;
    const earlyEvaluation = pendingEvaluationsRef.current.get(String(answerId));
    if (earlyEvaluation) {
      setFeedback(earlyEvaluation);
      setBusy(false);
      pendingEvaluationsRef.current.delete(String(answerId));
    }
  }, [answerId]);

  React.useEffect(() => {
    answerIdRef.current = null;
    awaitingAnswerRef.current = false;
    pendingEvaluationsRef.current.clear();
    setAnswerId(null);
    setFeedback(null);
    setAnswer('');
    setSelected(null);
    setBusy(false);
  }, [question?._id]);

  const submit = async () => {
    const value = question?.type === 'MCQ' ? String(selected ?? '') : answer.trim();
    if (!value) return;
    try {
      setBusy(true);
      awaitingAnswerRef.current = true;
      setFeedback({ summary: 'Submitting your answer...', evaluationStatus: 'SUBMITTING' });
      const response = await apiClient.post(`/interviews/${interviewId}/text-submit`, {
        questionId: question._id,
        question: question.prompt,
        candidateAnswer: value,
        expectedKeywords: question.expectedKeywords || [],
        type: question.type || 'TEXT',
        difficulty: question.difficulty || 'MEDIUM'
      });
      const data = response.data || {};
      awaitingAnswerRef.current = false;
      answerIdRef.current = data.answerId;
      setAnswerId(data.answerId);
      setFeedback(data.evaluation);
      if (data.evaluationStatus !== 'PENDING') setBusy(false);
      const earlyEvaluation = pendingEvaluationsRef.current.get(String(data.answerId));
      if (earlyEvaluation) {
        setFeedback(earlyEvaluation);
        setBusy(false);
        pendingEvaluationsRef.current.delete(String(data.answerId));
      }
      onAnswered?.(data);
      setAnswer(''); setSelected(null);
    } catch (e) { 
      awaitingAnswerRef.current = false;
      setBusy(false);
      setFeedback({
        evaluationStatus: 'REQUEST_FAILED',
        summary: e.response?.data?.message || e.message || 'Error submitting answer',
      });
    }
  };
  return (
    <div style={{ height: '100%', padding: '24px', overflowY: 'auto', background: 'transparent' }}>
      <div className="glass-card" style={{ maxWidth: '820px', margin: '0 auto', padding: '24px' }}>
        <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--accent-cyan)' }}>
          {question?.type || 'TEXT'} • {question?.difficulty || 'MEDIUM'}
        </div>
        <h2 style={{ marginTop: '8px', fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.4 }}>{question?.prompt}</h2>

        {question?.type === 'MCQ' ? (
          <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {(question.options || []).map((option, i) => (
              <button
                type="button"
                key={i}
                onClick={() => setSelected(i)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  border: `1px solid ${selected === i ? 'var(--accent-primary)' : 'var(--border-glass)'}`,
                  background: selected === i ? 'rgba(99, 102, 241, 0.16)' : 'rgba(var(--ink), 0.03)',
                  color: 'var(--text-primary)',
                  fontSize: '0.88rem',
                  fontWeight: selected === i ? 600 : 400,
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'inline-block', width: '24px', fontWeight: 700 }}>{String.fromCharCode(65 + i)}.</span>
                {option}
              </button>
            ))}
          </div>
        ) : (
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            rows={10}
            placeholder="Explain your approach clearly and detail your thought process..."
            className="form-input"
            style={{ marginTop: '18px', fontSize: '0.9rem', lineHeight: 1.55 }}
          />
        )}

        <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <button type="button" onClick={toggleVoice} className="btn btn-secondary btn-sm">
            {listening ? <MicOff size={14} color="var(--accent-rose)" /> : <Mic size={14} color="var(--accent-cyan)" />}
            {listening ? 'Stop voice' : 'Voice answer'}
          </button>
          <button type="button" onClick={() => speak(question?.prompt)} className="btn btn-secondary btn-sm">
            <Volume2 size={14} color="var(--accent-cyan)" />
            Read question
          </button>
        </div>

        <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            disabled={busy || (question?.type === 'MCQ' ? selected === null : !answer.trim())}
            onClick={submit}
            className="btn btn-primary"
          >
            {busy ? 'Submitting...' : 'Submit Answer'}
          </button>

          {onNextQuestion && (
            <button
              type="button"
              onClick={onNextQuestion}
              className="btn btn-secondary btn-sm"
              style={{ marginLeft: 'auto' }}
            >
              Next Question →
            </button>
          )}
        </div>

        {feedback && (
          <div style={{ marginTop: '18px', borderRadius: '12px', border: '1px solid var(--border-glass)', background: 'rgba(var(--ink), 0.03)', padding: '16px' }}>
            {feedback.evaluationStatus === 'COMPLETED' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                <Metric label="Technical Depth" value={feedback.technicalScore} />
                {feedback.communicationScore != null && <Metric label="Communication" value={feedback.communicationScore} />}
              </div>
            ) : (
              <div
                role="status"
                style={{
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  color: feedback.evaluationStatus === 'REQUEST_FAILED' ? 'var(--accent-rose)' : 'var(--accent-cyan)',
                }}
              >
                {feedback.evaluationStatus === 'REQUEST_FAILED'
                  ? 'Answer submission failed'
                  : feedback.evaluationStatus === 'SAVED' || feedback.evaluationStatus === 'FAILED'
                  ? 'Answer submitted'
                  : feedback.evaluationStatus === 'SUBMITTING'
                  ? 'Submitting...'
                  : 'Answer saved, checking it...'}
              </div>
            )}
            <p style={{ marginTop: '12px', fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>{feedback.summary}</p>
            {feedback.evaluationStatus === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => speak(feedback.summary)}
                style={{ marginTop: '8px', background: 'none', border: 'none', color: 'var(--accent-cyan)', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <Volume2 size={13} />
                <span>Read AI feedback aloud</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }) {
  return (
    <div style={{ borderRadius: '8px', background: 'rgba(var(--panel), 0.7)', border: '1px solid var(--border-glass)', padding: '10px', textAlign: 'center' }}>
      <span style={{ fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{label}</span>
      <b style={{ display: 'block', marginTop: '4px', fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)' }}>{value ?? 0}/100</b>
    </div>
  );
}
