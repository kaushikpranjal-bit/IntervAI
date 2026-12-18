import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Plus, ArrowRight, Copy, Code2 } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import questionApi from '../api/questionApi';
import { toast } from '../context/ToastContext';

export default function PeerInterviewsPage() {
  const navigate = useNavigate();
  const [interviewType, setInterviewType] = useState('coding');
  const [topic, setTopic] = useState('Algorithms & Data Structures');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [selectedQuestionId, setSelectedQuestionId] = useState('');
  const [questions, setQuestions] = useState([]);
  const [joinCode, setJoinCode] = useState('');
  const [sessions, setSessions] = useState([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    questionApi.listPractice({ limit: 30 }).then((r) => setQuestions(r.data?.questions || [])).catch(() => {});
    interviewApi.getInterviews({ limit: 20 }).then((r) => {
      setSessions((r.data?.interviews || []).filter((iv) => iv.isCodingRoom && !iv.mockMode));
    }).catch(() => {});
  }, []);

  const isSystemDesign = interviewType === 'system';

  const handleTypeChange = (next) => {
    setInterviewType(next);
    setTopic(next === 'system' ? 'System Design' : 'Algorithms & Data Structures');
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      const picked = isSystemDesign ? null : questions.find((q) => String(q._id) === String(selectedQuestionId));
      const res = await interviewApi.createP2PInterview({
        topic: isSystemDesign ? 'system' : topic,
        title: `P2P Mock: ${topic}`,
        durationMinutes: Number(durationMinutes),
        questions: picked ? [picked] : undefined,
      });
      const code = res.data?.interview?.roomCode;
      if (code) {
        toast.success(`Peer room ${code} created!`);
        navigate(`/room/${code}`);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create peer interview');
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = (e) => {
    e.preventDefault();
    if (joinCode.trim()) navigate(`/room/${joinCode.trim().toUpperCase()}`);
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Peer-to-Peer Mock Interviews</h1>
          <p className="sc-subtitle">Conduct timed mock interviews with friends, swap interviewer/candidate roles, and share code &amp; video.</p>
        </div>
      </div>

      <div className="sc-grid-2" style={{ marginBottom: '1.75rem' }}>
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Plus size={18} style={{ color: 'var(--color-primary)' }} /> Host Peer Interview</h3>
          <form onSubmit={handleCreate}>
            <div className="form-group">
              <label htmlFor="peer-interview-type">Interview Type</label>
              <select id="peer-interview-type" className="sc-select" value={interviewType} onChange={(e) => handleTypeChange(e.target.value)}>
                <option value="coding">Live Coding</option>
                <option value="system">System Design</option>
              </select>
            </div>
            <div className="form-group">
              <label>Session Topic</label>
              <input className="input-field" value={topic} onChange={(e) => setTopic(e.target.value)} required />
            </div>
            {!isSystemDesign && (<div className="form-group">
              <label>Select Starting Problem (Optional)</label>
              <select className="sc-select" value={selectedQuestionId} onChange={(e) => setSelectedQuestionId(e.target.value)}>
                <option value="">Default Curated Problem</option>
                {questions.map((q) => <option key={q._id} value={q._id}>{q.title} ({q.difficulty})</option>)}
              </select>
            </div>)}
            <div className="form-group">
              <label>Duration (Minutes)</label>
              <select className="sc-select" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))}>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={90}>90 minutes</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={creating}>
              {creating ? 'Creating Room...' : 'Create & Enter Peer Room'}
            </button>
          </form>
        </div>

        <div className="glass-card sc-stack">
          <h3 className="sc-section-title"><Users size={18} style={{ color: 'var(--color-cyan)' }} /> Join Peer Room</h3>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            Paste the room code shared by your friend to join directly with video, chat, and token-controlled coding.
          </p>
          <form onSubmit={handleJoin} className="sc-stack">
            <input
              className="input-field"
              style={{ fontFamily: 'JetBrains Mono, monospace', textTransform: 'uppercase' }}
              placeholder="INT-XXXXXX"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              required
            />
            <button type="submit" className="btn sc-btn-cyan">Enter Peer Room <ArrowRight size={15} /></button>
          </form>
        </div>
      </div>

      <div className="glass-card">
        <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Code2 size={18} /> Previous Peer Sessions</h3>
        {sessions.length === 0 ? (
          <div className="sc-empty">No peer sessions yet. Create one above to get started!</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Title</th><th>Code</th><th>Participants</th><th>Status</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s._id}>
                    <td style={{ fontWeight: 600 }}>{s.title}</td>
                    <td>
                      <button type="button" className="sc-chip" onClick={() => { navigator.clipboard?.writeText(s.roomCode); toast.info(`Copied ${s.roomCode}`); }}>
                        <Copy size={11} /> {s.roomCode}
                      </button>
                    </td>
                    <td>{(s.participants || []).length}</td>
                    <td><span className={`badge ${s.status === 'ACTIVE' ? 'badge-live' : 'badge-ended'}`}>{s.status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      {s.status === 'COMPLETED' ? (
                        <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/reports/${s._id}`)}>Feedback &amp; Report</button>
                      ) : (
                        <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/room/${s.roomCode}`)}>Rejoin</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
