import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Clock, CheckCircle2, AlertTriangle, LogOut, ShieldAlert, Trophy, History
} from 'lucide-react';
import { motion } from 'framer-motion';
import assessmentApi from '../api/assessmentApi';
import CodeEditor from './CodeEditor';
import Leaderboard from './Leaderboard';
import { toast } from '../context/ToastContext';

export default function ContestDetail() {
  const { contestId } = useParams();
  const navigate = useNavigate();
  const [contest, setContest] = useState(null);
  const [problems, setProblems] = useState([]);
  const [selectedProblem, setSelectedProblem] = useState(null);
  const [leftTab, setLeftTab] = useState('problem'); // 'problem' | 'submissions'
  const [mySubmissions, setMySubmissions] = useState([]);
  const [timeRemaining, setTimeRemaining] = useState('');
  const [enrollment, setEnrollment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showEndModal, setShowEndModal] = useState(false);
  const [proctoringState, setProctoringState] = useState('SETUP_INTRO');

  const timerRef = useRef(null);
  const handleEndContest = () => setShowEndModal(true);

  const loadSubmissions = async () => {
    try {
      const res = await assessmentApi.getMySubmissions(contestId);
      setMySubmissions(Array.isArray(res.data) ? res.data : []);
    } catch {}
  };

  const fetchContestData = async () => {
    try {
      const [{ data: c }, { data: e }] = await Promise.all([
        assessmentApi.getContest(contestId),
        assessmentApi.getEnrollment(contestId)
      ]);
      setContest(c);
      setEnrollment(e);
      if (e?.status === 'COMPLETED') setProctoringState('COMPLETED');
      else if (e?.status === 'STARTED') await openWorkspace(e);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Unable to load contest');
    } finally {
      setLoading(false);
    }
  };

  async function openWorkspace(e) {
    const { data } = await assessmentApi.getProblems(contestId);
    setProblems(data);
    setSelectedProblem(data[0] || null);
    setProctoringState('ACTIVE');
    startTimer(e.deadline);
    loadSubmissions();
  }

  useEffect(() => {
    fetchContestData();
    return () => clearInterval(timerRef.current);
  }, [contestId]);

  async function executeEndContest() {
    try {
      await assessmentApi.finish(contestId);
      clearInterval(timerRef.current);
      setProctoringState('COMPLETED');
    } catch {
      toast.error('Could not save completion. Refresh to check your attempt.');
    }
  }

  const startTimer = (targetEndTime) => {
    if (timerRef.current) clearInterval(timerRef.current);
    const calculateTime = () => {
      const difference = new Date(targetEndTime) - new Date();
      if (difference <= 0) {
        setTimeRemaining('Contest Ended');
        handleContestTimeExpired();
        return;
      }
      const hrs = Math.floor(difference / (1000 * 60 * 60));
      const mins = Math.floor((difference / 1000 / 60) % 60);
      const secs = Math.floor((difference / 1000) % 60);
      setTimeRemaining(`${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`);
    };
    calculateTime();
    timerRef.current = setInterval(calculateTime, 1000);
  };

  const handleContestTimeExpired = async () => {
    clearInterval(timerRef.current);
    toast.warning('Time limit reached. Closing this attempt.', { duration: 6000 });
    await executeEndContest();
  };

  if (loading) {
    return <div style={{ display: 'flex', justifyContent: 'center', marginTop: '4rem', fontSize: '1.2rem', color: 'var(--text-secondary)' }}>Loading contest workspace...</div>;
  }

  if (error) {
    return (
      <div className="main-content" style={{ textAlign: 'center', marginTop: '3rem' }}>
        <div style={{ color: 'var(--color-danger)', fontSize: '1.2rem', marginBottom: '1.5rem' }}>{error}</div>
        <Link to="/contests" className="btn btn-secondary"><ArrowLeft size={16} /> Back to Contests</Link>
      </div>
    );
  }

  if (proctoringState === 'COMPLETED') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 64px)', background: 'var(--bg-primary)' }}>
        <div style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color)', padding: '0.75rem 2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <Link to="/contests" style={{ color: 'var(--text-secondary)', display: 'flex', alignItems: 'center' }}><ArrowLeft size={20} /></Link>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 600 }}>{contest?.title || 'Contest'} — Completed</h2>
          </div>
        </div>

        <div style={{ maxWidth: '960px', width: '100%', margin: '0 auto', padding: '2rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
          <div className="glass-card" style={{ padding: '1.75rem 2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.25rem', border: '1px solid rgba(74, 222, 128, 0.35)', background: 'linear-gradient(135deg, rgba(74, 222, 128, 0.05), rgba(99, 102, 241, 0.05))' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
              <div style={{ width: '52px', height: '52px', borderRadius: '50%', background: 'rgba(74, 222, 128, 0.15)', border: '2px solid var(--color-success)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <CheckCircle2 size={30} style={{ color: 'var(--color-success)' }} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 800, margin: '0 0 0.25rem 0', color: 'var(--text-strong)' }}>
                  Assessment Submitted &amp; Finalized
                </h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0, lineHeight: 1.4 }}>
                  Your submissions for <strong>{contest?.title || 'this assessment'}</strong> have been recorded.
                </p>
              </div>
            </div>

            <button className="btn btn-secondary" onClick={() => navigate('/contests')} style={{ padding: '0.6rem 1.25rem', fontSize: '0.9rem' }}>
              <ArrowLeft size={16} /> All Contests
            </button>
          </div>

          <div className="glass-card" style={{ padding: '2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem' }}>
              <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(245, 158, 11, 0.15)', border: '1px solid rgba(245, 158, 11, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#f59e0b' }}>
                <Trophy size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0, color: 'var(--text-strong)' }}>Official Final Standings &amp; Scoreboard</h3>
                <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Check your rank, solved problems, and cumulative scores.</span>
              </div>
            </div>
            <Leaderboard contestId={contestId} />
          </div>
        </div>
      </div>
    );
  }

  if (!contest) {
    return <div style={{ display: 'flex', justifyContent: 'center', marginTop: '4rem', fontSize: '1.2rem', color: 'var(--text-secondary)' }}>Loading contest workspace...</div>;
  }

  if (!enrollment) {
    return (
      <div className="main-content" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '70vh' }}>
        <div className="glass-card" style={{ maxWidth: '480px', width: '100%', textAlign: 'center', animation: 'slideUp 0.3s' }}>
          <AlertTriangle size={48} style={{ color: 'var(--color-warning)', margin: '0 auto 1rem' }} />
          <h3 style={{ marginBottom: '0.75rem' }}>Not Enrolled</h3>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem', fontSize: '0.95rem' }}>
            You need to enroll in this assessment before viewing problems or making submissions.
          </p>
          <Link to="/contests" className="btn btn-secondary" style={{ marginRight: '0.5rem' }}>Back</Link>
          <button
            className="btn btn-primary"
            onClick={async () => {
              try {
                await assessmentApi.enroll(contestId);
                toast.success('Successfully enrolled!');
                fetchContestData();
              } catch (err) {
                toast.error(err.response?.data?.message || 'Enrollment failed');
              }
            }}
          >
            Enroll Now
          </button>
        </div>
      </div>
    );
  }

  if (proctoringState === 'ACTIVE') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)' }} onContextMenu={(e) => e.preventDefault()}>
        <div style={{
          background: 'linear-gradient(180deg, rgba(var(--panel), 0.95) 0%, rgba(var(--panel-deep), 0.98) 100%)',
          borderBottom: '1px solid var(--border-color)',
          padding: '0.65rem 1.75rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          backdropFilter: 'blur(20px)',
          boxShadow: '0 4px 20px rgba(0, 0, 0, 0.4)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.95 }}
              onClick={handleEndContest}
              style={{ background: 'rgba(var(--ink), 0.04)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', color: 'var(--text-secondary)', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '0.45rem' }}
            >
              <ArrowLeft size={18} />
            </motion.button>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0, color: 'var(--text-strong)', letterSpacing: '-0.02em' }}>
                  {contest?.title || 'Assessment Workspace'}
                </h2>
                <span className="badge badge-live" style={{ fontSize: '0.65rem', padding: '0.15rem 0.55rem' }}>
                  <span className="status-dot status-dot-emerald" /> {contest?.status || 'LIVE'}
                </span>
              </div>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Attempt active
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem',
              background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.08) 0%, rgba(var(--panel), 0.7) 100%)',
              padding: '0.45rem 0.9rem', borderRadius: 'var(--radius-sm)', border: '1px solid rgba(245, 158, 11, 0.3)'
            }}>
              <Clock size={16} style={{ color: 'var(--color-warning)' }} />
              <div>
                <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Remaining</div>
                <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 800, fontSize: '0.95rem', color: 'var(--tint-amber)' }}>{timeRemaining}</span>
              </div>
            </div>

            <button className="btn btn-danger sc-btn-sm" onClick={handleEndContest}>
              <LogOut size={14} /> End Contest
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
          {/* Left Panel */}
          <div style={{ width: '40%', borderRight: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', background: 'var(--bg-primary)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.5rem 1rem', background: 'rgba(var(--ink), 0.01)', borderBottom: '1px solid var(--border-color)', gap: '0.5rem', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                {problems.map((p, idx) => (
                  <button
                    key={p.id}
                    onClick={() => { setSelectedProblem(p); setLeftTab('problem'); }}
                    style={{
                      padding: '0.35rem 0.75rem',
                      border: '1px solid',
                      borderColor: leftTab === 'problem' && selectedProblem?.id === p.id ? 'var(--color-primary)' : 'var(--border-color)',
                      background: leftTab === 'problem' && selectedProblem?.id === p.id ? 'rgba(99, 102, 241, 0.12)' : 'transparent',
                      color: leftTab === 'problem' && selectedProblem?.id === p.id ? 'var(--text-strong)' : 'var(--text-secondary)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    P{idx + 1}: {p.title}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => { setLeftTab(leftTab === 'submissions' ? 'problem' : 'submissions'); loadSubmissions(); }}
                style={{
                  padding: '0.35rem 0.7rem',
                  border: '1px solid',
                  borderColor: leftTab === 'submissions' ? 'var(--color-cyan)' : 'var(--border-color)',
                  background: leftTab === 'submissions' ? 'rgba(6, 182, 212, 0.12)' : 'transparent',
                  color: leftTab === 'submissions' ? 'var(--tint-cyan)' : 'var(--text-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <History size={13} /> History ({mySubmissions.length})
              </button>
            </div>

            {leftTab === 'submissions' ? (
              <div style={{ padding: '1.25rem', overflowY: 'auto', flex: 1 }}>
                <h4 style={{ marginBottom: '1rem' }}>My Submissions</h4>
                {mySubmissions.length === 0 ? (
                  <div className="sc-empty">No submissions made in this assessment yet.</div>
                ) : (
                  <div className="sc-stack">
                    {mySubmissions.map((s) => (
                      <div key={s.id} className="stat-block" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{s.problemTitle}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            {s.passed}/{s.total} cases • {new Date(s.createdAt).toLocaleTimeString()}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span className={`badge ${s.status === 'ACCEPTED' ? 'badge-live' : 'badge-danger'}`}>{s.status}</span>
                          <div style={{ fontSize: '0.8rem', fontWeight: 700, marginTop: '4px', color: 'var(--tint-indigo)' }}>{s.score} pts</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : selectedProblem ? (
              <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <h3 style={{ fontSize: '1.4rem', fontWeight: 700 }}>{selectedProblem.title}</h3>
                  <span className="sc-chip">{selectedProblem.points} Points</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <h4 style={{ fontSize: '0.85rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Description</h4>
                    <p style={{ fontSize: '0.95rem', color: 'var(--text-primary)', whiteSpace: 'pre-line', lineHeight: '1.6' }}>{selectedProblem.description}</p>
                  </div>
                  {selectedProblem.inputFormat && (
                    <div>
                      <h4 style={{ fontSize: '0.85rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Input Format</h4>
                      <p style={{ fontSize: '0.92rem', whiteSpace: 'pre-line' }}>{selectedProblem.inputFormat}</p>
                    </div>
                  )}
                  {selectedProblem.outputFormat && (
                    <div>
                      <h4 style={{ fontSize: '0.85rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Output Format</h4>
                      <p style={{ fontSize: '0.92rem', whiteSpace: 'pre-line' }}>{selectedProblem.outputFormat}</p>
                    </div>
                  )}
                  {selectedProblem.constraints && (
                    <div>
                      <h4 style={{ fontSize: '0.85rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Constraints</h4>
                      <pre style={{ background: 'rgba(var(--ink), 0.02)', padding: '0.75rem', borderRadius: '4px', fontFamily: 'JetBrains Mono, monospace', fontSize: '0.88rem', border: '1px solid var(--border-color)' }}>{selectedProblem.constraints}</pre>
                    </div>
                  )}
                  {selectedProblem.sampleInput1 && (
                    <div>
                      <h4 style={{ fontSize: '0.85rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Sample Case 1</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Input</span>
                          <pre style={{ background: 'var(--bg-secondary)', padding: '0.5rem', borderRadius: '4px', fontSize: '0.85rem' }}>{selectedProblem.sampleInput1}</pre>
                        </div>
                        <div>
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Output</span>
                          <pre style={{ background: 'var(--bg-secondary)', padding: '0.5rem', borderRadius: '4px', fontSize: '0.85rem' }}>{selectedProblem.sampleOutput1}</pre>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flex: 1, color: 'var(--text-secondary)' }}>Select a problem to begin.</div>
            )}
          </div>

          <div style={{ width: '60%', display: 'flex', flexDirection: 'column', background: 'var(--bg-secondary)' }}>
            {selectedProblem && (
              <CodeEditor
                problemId={selectedProblem.problemId}
                contestId={contestId}
                sampleInput={selectedProblem.sampleInput1 || ''}
                onSubmissionComplete={loadSubmissions}
              />
            )}
          </div>
        </div>

        {showEndModal && (
          <div className="sc-modal-backdrop">
            <div className="glass-card" style={{ maxWidth: '460px', width: '100%', textAlign: 'center', padding: '2.25rem 2rem' }}>
              <AlertTriangle size={52} style={{ color: 'var(--color-warning)', margin: '0 auto 1.25rem' }} />
              <h3 style={{ fontSize: '1.4rem', fontWeight: 700, marginBottom: '0.75rem', color: 'var(--text-strong)' }}>Are you sure you want to end?</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', lineHeight: '1.6', marginBottom: '1.75rem' }}>
                Only submitted solutions count. Unsaved drafts will not be graded. You will not be able to re-enter this contest.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button className="btn btn-secondary" onClick={() => setShowEndModal(false)} style={{ flex: 1 }}>Cancel, Keep Working</button>
                <button className="btn btn-danger" onClick={async () => { setShowEndModal(false); await executeEndContest(); }} style={{ flex: 1 }}>
                  Yes, Submit &amp; End
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <main className="main-content">
      <section className="glass-card" style={{ maxWidth: 600, margin: '4rem auto', padding: '2rem' }}>
        <h2>{contest.title}</h2>
        <p style={{ margin: '1rem 0', color: 'var(--text-secondary)' }}>{contest.description}</p>
        <p style={{ fontSize: '0.92rem' }}>
          Duration: <strong>{contest.duration} minutes</strong>. Your timer continues if you leave. Submit each solution before finishing.
        </p>
        <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
          <Link to="/contests" className="btn btn-secondary">Back</Link>
          <button
            className="btn btn-primary"
            disabled={contest.status !== 'LIVE'}
            onClick={async () => {
              try {
                const { data } = await assessmentApi.start(contestId);
                await openWorkspace(data);
              } catch (err) {
                toast.error(err.response?.data?.message || 'Could not start. Refresh to resume.');
              }
            }}
          >
            Start assessment
          </button>
        </div>
      </section>
    </main>
  );
}
