import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import interviewApi from '../api/interviewApi';
import { isInterviewActive } from '../utils/interviewStatus';
import { useAuth } from '../context/AuthContext';

export default function InterviewRoomByIdRoute() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isStudent } = useAuth();
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    interviewApi.getInterviewById(id).then((response) => {
      if (!alive) return;
      const interview = response.data?.interview;
      if (!interview) throw new Error('Interview not found.');
      if (isStudent && !isInterviewActive(interview.status)) navigate(`/waiting/${interview.roomCode}`, { replace: true });
      else navigate(`/room/${interview.roomCode}`, { replace: true });
    }).catch((e) => alive && setError(e.message || 'Unable to open interview room.'));
    return () => { alive = false; };
  }, [id, isStudent, navigate]);
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: 'var(--text-primary)', fontSize: '0.9rem', fontWeight: 500 }}>
      {error ? (
        <div style={{ color: 'var(--accent-rose)', background: 'rgba(244,63,94,0.1)', padding: '12px 18px', borderRadius: '10px', border: '1px solid rgba(244,63,94,0.3)' }}>
          {error}
        </div>
      ) : (
        <div className="loading-screen"><div className="spinner" /><span>Opening interview room...</span></div>
      )}
    </div>
  );
}
