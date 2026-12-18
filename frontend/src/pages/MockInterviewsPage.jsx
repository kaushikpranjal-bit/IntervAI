import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, Play, Clock, BookOpen, Copy } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import { toast } from '../context/ToastContext';

const AI_TRACKS = [
  { value: 'DSA', label: 'DSA & Algorithms' },
  { value: 'DBMS', label: 'DBMS & Databases' },
  { value: 'OS', label: 'Operating Systems' },
  { value: 'CN', label: 'Computer Networks' },
  { value: 'OOP', label: 'Object-Oriented Programming (OOP)' },
  { value: 'WEB_DEV', label: 'Web Development' },
  { value: 'SYSTEM_DESIGN', label: 'System Design Architecture' },
  { value: 'SQL', label: 'SQL & Query Optimization' },
  { value: 'PROJECT', label: 'Project Deep-Dive' },
  { value: 'RESUME', label: 'Resume-Based Mock Interview' },
  { value: 'HR', label: 'HR & Behavioral' },
  { value: 'CORE_CS', label: 'Core CS Combined' },
  { value: 'MIXED', label: 'Full-Stack Mixed Round' },
];

export default function MockInterviewsPage() {
  const navigate = useNavigate();
  const [aiMode, setAiMode] = useState('DSA');
  const [difficulty, setDifficulty] = useState('MEDIUM');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [numberOfQuestions, setNumberOfQuestions] = useState(4);
  const [language, setLanguage] = useState('python');
  const [includeResume, setIncludeResume] = useState(true);
  const [loadingAi, setLoadingAi] = useState(false);

  const [history, setHistory] = useState([]);

  useEffect(() => {
    interviewApi.getInterviews({ limit: 15 })
      .then((res) => {
        const list = (res.data?.interviews || []).filter((iv) => iv.mockMode);
        setHistory(list);
      })
      .catch(() => {});
  }, []);

  const handleStartAiMock = async (e) => {
    e.preventDefault();
    setLoadingAi(true);
    try {
      const res = await interviewApi.createMockInterview({
        mode: aiMode,
        difficulty,
        durationMinutes: Number(durationMinutes),
        numberOfQuestions: Number(numberOfQuestions),
        language,
        includeResumeQuestions: includeResume,
      });
      const code = res.data?.interview?.roomCode;
      if (!code) throw new Error('Mock interview created without room code');
      if (res.data?.aiGenerationFailed) {
        toast.warning('AI service unavailable — started with curated fallback questions.');
      } else {
        toast.success('AI Mock Interview initialized!');
      }
      navigate(`/room/${code}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || 'Failed to launch AI Mock');
    } finally {
      setLoadingAi(false);
    }
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">AI Mock Interviews</h1>
          <p className="sc-subtitle">Practice with Gemini-assisted adaptive rounds and get a performance report.</p>
        </div>
        <button className="btn btn-secondary" onClick={() => navigate('/questions')}>
          <BookOpen size={15} /> Open Question Bank
        </button>
      </div>

      <div style={{ maxWidth: '720px', marginBottom: '2rem' }}>
        {/* AI Mock Interview */}
        <div className="glass-card">
          <div className="sc-row" style={{ marginBottom: '1rem' }}>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(168, 85, 247, 0.16)', color: 'var(--tint-purple)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Sparkles size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem' }}>AI Mock Interview</h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Adaptive follow-ups &amp; performance report</span>
            </div>
          </div>

          <form onSubmit={handleStartAiMock}>
            <div className="form-group">
              <label>Topic / Track</label>
              <select className="sc-select" value={aiMode} onChange={(e) => setAiMode(e.target.value)}>
                {AI_TRACKS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
              <div className="form-group">
                <label>Difficulty</label>
                <select className="sc-select" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                  <option value="EASY">Easy</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HARD">Hard</option>
                </select>
              </div>
              <div className="form-group">
                <label>Duration</label>
                <select className="sc-select" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))}>
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes</option>
                  <option value={90}>90 minutes</option>
                </select>
              </div>
            </div>
            <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
              <div className="form-group">
                <label>Questions</label>
                <select className="sc-select" value={numberOfQuestions} onChange={(e) => setNumberOfQuestions(Number(e.target.value))}>
                  <option value={2}>2 Questions</option>
                  <option value={3}>3 Questions</option>
                  <option value={4}>4 Questions</option>
                  <option value={6}>6 Questions</option>
                </select>
              </div>
              <div className="form-group">
                <label>Default Language</label>
                <select className="sc-select" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  <option value="python">Python</option>
                  <option value="javascript">JavaScript</option>
                  <option value="cpp">C++</option>
                  <option value="java">Java</option>
                  <option value="c">C</option>
                </select>
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1.25rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={includeResume} onChange={(e) => setIncludeResume(e.target.checked)} />
              <span>Include resume-based follow-up questions when available</span>
            </label>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loadingAi}>
              <Play size={15} /> {loadingAi ? 'Starting AI Mock...' : 'Start AI Mock Interview'}
            </button>
          </form>
        </div>

      </div>

      {/* Previous Mock Sessions */}
      <div className="glass-card">
        <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
          <Clock size={18} style={{ color: 'var(--color-primary)' }} /> Recent Mock Sessions
        </h3>
        {history.length === 0 ? (
          <div className="sc-empty">No mock sessions yet.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Room Code</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {history.map((iv) => (
                  <tr key={iv._id}>
                    <td style={{ fontWeight: 600 }}>{iv.title}</td>
                    <td>
                      <button
                        type="button"
                        className="sc-chip"
                        style={{ cursor: 'pointer' }}
                        onClick={() => { navigator.clipboard?.writeText(iv.roomCode); toast.info(`Copied ${iv.roomCode}`); }}
                      >
                        <Copy size={11} /> {iv.roomCode}
                      </button>
                    </td>
                    <td>{`AI Mock (${iv.mockMode})`}</td>
                    <td><span className={`badge ${iv.status === 'ACTIVE' ? 'badge-live' : 'badge-ended'}`}>{iv.status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      {iv.status === 'COMPLETED' ? (
                        <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/reports/${iv._id}`)}>View Report</button>
                      ) : (
                        <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/room/${iv.roomCode}`)}>Open Room</button>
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
