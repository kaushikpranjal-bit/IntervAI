import React, { useCallback, useEffect, useState } from 'react';
import interviewApi from '../../api/interviewApi';
import { useSocket } from '../../context/SocketContext';

const scoreText = (answer) => {
  if (answer.evaluationStatus === 'COMPLETED') return `${answer.technicalScore}/100`;
  if (answer.evaluationStatus === 'PENDING') return 'Being marked...';
  return 'Not marked automatically';
};

/**
 * The candidate's written and multiple choice answers.
 * Pass questionId to show a single question; new answers appear live during the interview.
 */
export default function CandidateAnswers({ interviewId, questionId = null, emptyText = 'No written answers were submitted.' }) {
  const { socket } = useSocket();
  const [answers, setAnswers] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    interviewApi.getAnswers(interviewId)
      .then((res) => { setAnswers(res.data?.answers || []); setError(''); })
      .catch((err) => setError(err?.response?.data?.message || 'Unable to load answers.'));
  }, [interviewId]);

  useEffect(() => {
    load();
    if (!socket) return undefined;
    const onChange = (payload) => {
      if (String(payload?.interviewId) === String(interviewId)) load();
    };
    socket.on('answer:submitted', onChange);
    socket.on('answer:evaluated', onChange);
    socket.on('connect', load);
    return () => {
      socket.off('answer:submitted', onChange);
      socket.off('answer:evaluated', onChange);
      socket.off('connect', load);
    };
  }, [socket, interviewId, load]);

  if (error) return <div className="sc-error-banner">{error}</div>;
  if (!answers) return <div className="sc-empty" style={{ padding: '1.25rem' }}>Loading answers...</div>;

  const shown = questionId ? answers.filter((a) => String(a.question?._id) === String(questionId)) : answers;
  if (!shown.length) return <div className="sc-empty" style={{ padding: '1.25rem' }}>{emptyText}</div>;

  return (
    <div className="sc-stack">
      {shown.map((a) => (
        <div key={a._id} className="stat-block" style={{ textAlign: 'left' }}>
          {!questionId && <div style={{ fontWeight: 700, marginBottom: '0.4rem' }}>{a.question?.prompt || 'Interview question'}</div>}
          <div style={{ fontSize: '0.9rem', lineHeight: 1.6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{a.answer}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
            {new Date(a.submittedAt).toLocaleTimeString()} • Score: {scoreText(a)}
            {a.evaluationStatus === 'COMPLETED' && a.summary ? ` • ${a.summary}` : ''}
          </div>
        </div>
      ))}
    </div>
  );
}
