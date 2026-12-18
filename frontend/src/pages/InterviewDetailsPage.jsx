import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Video, Play, Mail, Bell, CheckCircle2, FileText, Copy } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import monitoringApi from '../api/monitoringApi';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function InterviewDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isCompany, isAdmin } = useAuth();
  const canManage = isCompany || isAdmin;
  const [interview, setInterview] = useState(null);
  const [violations, setViolations] = useState([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [ivRes, vioRes] = await Promise.allSettled([
        interviewApi.getInterviewById(id),
        monitoringApi.getInterviewViolations(id),
      ]);
      if (ivRes.status === 'fulfilled') setInterview(ivRes.value.data?.interview || null);
      if (vioRes.status === 'fulfilled') setViolations(vioRes.value.data?.violations || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  if (loading) return <LoadingSpinner fullScreen label="Loading interview details..." />;
  if (!interview) {
    return (
      <div className="sc-page">
        <div className="sc-error-banner">Interview not found or unauthorized.</div>
        <Link to="/interviews" className="btn btn-secondary" style={{ marginTop: '1rem', textDecoration: 'none' }}>Back</Link>
      </div>
    );
  }

  const handleInvite = async (e) => {
    e.preventDefault();
    try {
      await interviewApi.inviteCandidate(id, inviteEmail.trim());
      toast.success('Candidate invited!');
      setInviteEmail('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Invite failed');
    }
  };

  const handleStart = async () => {
    try {
      await interviewApi.startInterview(id);
      toast.success('Interview started!');
      navigate(`/room/${interview.roomCode}`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Start failed');
    }
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <Link to="/interviews" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', marginBottom: '0.5rem' }}>
            <ArrowLeft size={14} /> Back to Interviews
          </Link>
          <h1 className="sc-title">{interview.title}</h1>
          <div className="sc-row">
            <button type="button" className="sc-chip" onClick={() => { navigator.clipboard?.writeText(interview.roomCode); toast.info(`Copied ${interview.roomCode}`); }}>
              <Copy size={12} /> {interview.roomCode}
            </button>
            <span className={`badge ${interview.status === 'ACTIVE' ? 'badge-live' : 'badge-upcoming'}`}>{interview.status}</span>
            <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>{interview.interviewType} • {interview.durationMinutes} mins</span>
          </div>
        </div>

        <div className="sc-row">
          {canManage && !['ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'].includes(interview.status) && (
            <button className="btn btn-primary" onClick={handleStart}>
              <Play size={15} /> Start Interview
            </button>
          )}
          {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(interview.status) && (
            <button
              className="btn sc-btn-cyan"
              onClick={() => navigate(canManage ? `/room/${interview.roomCode}` : `/waiting/${interview.roomCode}`)}
            >
              <Video size={15} /> {canManage ? 'Enter Live Room' : 'Enter Waiting Room'}
            </button>
          )}
          {interview.status === 'COMPLETED' && (
            <button className="btn btn-primary" onClick={() => navigate(`/reports/${interview._id}`)}>
              <FileText size={15} /> View Final Report
            </button>
          )}
        </div>
      </div>

      <div className="sc-grid-2" style={{ alignItems: 'start' }}>
        <div className="sc-stack">
          <div className="glass-card sc-stack">
            <h3 className="sc-section-title">Session Configuration &amp; Participants</h3>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>{interview.description}</p>
            <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
              <div className="stat-block">
                <div className="stat-block__label">Scheduled</div>
                <div style={{ fontSize: '0.92rem', fontWeight: 600 }}>{new Date(interview.scheduledAt || interview.createdAt).toLocaleString()}</div>
              </div>
              <div className="stat-block">
                <div className="stat-block__label">Invited Candidate</div>
                <div style={{ fontSize: '0.92rem', fontWeight: 600 }}>{interview.invitedCandidateEmail || 'Open room code'}</div>
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.45rem' }}>
                Participants ({(interview.participants || []).length})
              </div>
              <div className="sc-stack" style={{ gap: '0.45rem' }}>
                {(interview.participants || []).map((p, idx) => (
                  <div key={idx} className="stat-block sc-between" style={{ padding: '0.55rem 0.85rem' }}>
                    <span>{p.user?.fullName || p.user?.email || 'Participant'}</span>
                    <span className="sc-chip">{p.role} • {p.inviteStatus}</span>
                  </div>
                ))}
              </div>
            </div>

            {canManage && !['COMPLETED', 'CANCELLED'].includes(interview.status) && (
              <form onSubmit={handleInvite} style={{ display: 'flex', gap: '0.6rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border-color)' }}>
                <input type="email" className="input-field" style={{ flex: 1 }} placeholder="Invite / update candidate email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
                <button type="submit" className="btn btn-secondary sc-btn-sm"><Mail size={13} /> Invite</button>
                <button
                  type="button"
                  className="btn btn-secondary sc-btn-sm"
                  onClick={async () => {
                    await interviewApi.remindCandidate(id).catch(() => {});
                    toast.info('Reminder sent');
                  }}
                >
                  <Bell size={13} /> Remind
                </button>
                <button
                  type="button"
                  className="btn sc-btn-success sc-btn-sm"
                  onClick={async () => {
                    await interviewApi.admitCandidate(id);
                    toast.success('Candidate admitted!');
                    load();
                  }}
                >
                  <CheckCircle2 size={13} /> Admit
                </button>
              </form>
            )}
          </div>

          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '0.85rem' }}>Monitoring Events ({violations.length})</h3>
            {violations.length === 0 ? (
              <div className="sc-empty" style={{ padding: '1.25rem' }}>No monitoring events recorded.</div>
            ) : (
              <div className="sc-stack">
                {violations.slice(0, 10).map((v) => (
                  <div key={v._id} className="violation-item sc-between">
                    <div>
                      <span className="violation-item__type">{v.violationType}</span>
                      <span className="violation-item__meta">{new Date(v.timestamp).toLocaleTimeString()} • {v.severity}</span>
                    </div>
                    <span className="status-chip status-chip--muted">{v.reviewStatus}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <ResumeUploadPanel interviewId={interview._id} mode="interview" isCompany={canManage} />
      </div>
    </div>
  );
}
