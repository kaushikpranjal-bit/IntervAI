import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus, Trash, Globe, Ban, Calendar, UserCheck, Users, Mail, Video } from 'lucide-react';
import assessmentApi from '../api/assessmentApi';
import { toast } from '../context/ToastContext';

export default function AdminContestManager({ basePath = '/admin/contests' }) {
  const navigate = useNavigate();
  const { contestId } = useParams();

  const [contests, setContests] = useState([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [duration, setDuration] = useState(120);
  const [passingPercentage, setPassingPercentage] = useState(50);
  const [invitedEmailsText, setInvitedEmailsText] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedContest, setSelectedContest] = useState(null);
  const [selectedContestProblems, setSelectedContestProblems] = useState([]);
  const [problemTestCases, setProblemTestCases] = useState({});
  const [candidateData, setCandidateData] = useState({ candidates: [], maxScore: 100, passingMarks: 50 });
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [loadingDetails, setLoadingDetails] = useState(false);

  const handleSelectContest = async (contest) => {
    setSelectedContest(contest);
    setLoadingDetails(true);
    try {
      const [probRes, candRes] = await Promise.allSettled([
        assessmentApi.getProblems(contest.id),
        assessmentApi.adminGetContestCandidates(contest.id)
      ]);

      const probs = probRes.status === 'fulfilled' && Array.isArray(probRes.value.data) ? probRes.value.data : [];
      setSelectedContestProblems(probs);

      if (candRes.status === 'fulfilled' && candRes.value.data) {
        setCandidateData(candRes.value.data);
      }

      const tcResults = await Promise.all(
        probs.map(async (p) => {
          try {
            const tcRes = await assessmentApi.adminGetTestCases(p.problemId);
            return { problemId: p.problemId, testCases: tcRes.data || [] };
          } catch {
            return { problemId: p.problemId, testCases: [] };
          }
        })
      );
      const tcMap = {};
      tcResults.forEach((r) => { tcMap[r.problemId] = r.testCases; });
      setProblemTestCases(tcMap);
    } catch {
      toast.error('Failed to fetch contest details');
    } finally {
      setLoadingDetails(false);
    }
  };

  const fetchContests = async () => {
    try {
      setLoading(true);
      const res = await assessmentApi.adminListContests();
      const sorted = Array.isArray(res.data)
        ? [...res.data].sort((a, b) => new Date(b.createdAt || b.startTime || 0) - new Date(a.createdAt || a.startTime || 0))
        : [];
      setContests(sorted);
    } catch {
      setError('Failed to fetch assessments list.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchContests(); }, []);

  useEffect(() => {
    if (contestId && contests.length > 0) {
      const match = contests.find((c) => String(c.id) === String(contestId));
      if (match) handleSelectContest(match);
    } else if (!contestId) {
      setSelectedContest(null);
    }
  }, [contestId, contests]);

  const handleCreateContest = async (e) => {
    e.preventDefault();
    try {
      const invitedEmails = invitedEmailsText
        .split(/[,\n]/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      await assessmentApi.adminCreateContest({
        title,
        description,
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        duration: Number(duration),
        passingPercentage: Number(passingPercentage),
        invitedEmails
      });
      setTitle('');
      setDescription('');
      setStartTime('');
      setEndTime('');
      setDuration(120);
      setPassingPercentage(50);
      setInvitedEmailsText('');
      setShowCreateForm(false);
      fetchContests();
      toast.success('Assessment created in DRAFT state!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create assessment');
    }
  };

  const handlePublish = async (id) => {
    try {
      await assessmentApi.adminPublishContest(id);
      fetchContests();
      toast.success('Assessment published!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to publish assessment');
    }
  };

  const handleCancel = async (id) => {
    try {
      await assessmentApi.adminCancelContest(id);
      fetchContests();
      toast.warning('Assessment cancelled.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel assessment');
    }
  };

  const handleDelete = async (id) => {
    const confirmed = await toast.confirm({
      title: 'Delete Assessment',
      message: 'Are you sure you want to delete this assessment permanently?',
      confirmText: 'Delete Assessment',
      isDestructive: true
    });
    if (!confirmed) return;
    try {
      await assessmentApi.adminDeleteContest(id);
      fetchContests();
      toast.success('Assessment deleted.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to delete assessment');
    }
  };

  const handleInviteCandidate = async (e) => {
    e.preventDefault();
    if (!selectedContest || !inviteEmailInput.trim()) return;
    try {
      const emails = inviteEmailInput.split(/[,\s]+/).filter(Boolean);
      const res = await assessmentApi.adminInviteCandidates(selectedContest.id, emails);
      setSelectedContest((prev) => ({ ...prev, invitedEmails: res.data.invitedEmails }));
      setInviteEmailInput('');
      toast.success(`Invited ${res.data.count} candidate(s)`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to invite candidate');
    }
  };

  const handleToggleShortlist = async (candidate) => {
    try {
      await assessmentApi.adminShortlistCandidate(selectedContest.id, {
        userId: candidate.userId,
        shortlisted: !candidate.shortlisted,
        note: candidate.shortlisted ? '' : 'Shortlisted from assessment review'
      });
      toast.success(candidate.shortlisted ? 'Removed from shortlist' : `${candidate.username} shortlisted!`);
      const res = await assessmentApi.adminGetContestCandidates(selectedContest.id);
      setCandidateData(res.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update shortlist');
    }
  };

  const handleScheduleInterview = async (candidate) => {
    try {
      const res = await assessmentApi.adminScheduleInterview(selectedContest.id, {
        userId: candidate.userId,
        title: `Technical Interview — ${candidate.username} (${selectedContest.title})`,
        durationMinutes: 60,
        interviewType: 'TECHNICAL'
      });
      toast.success(`Interview scheduled! Room: ${res.data.interview.roomCode}`);
      const candRes = await assessmentApi.adminGetContestCandidates(selectedContest.id);
      setCandidateData(candRes.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to schedule interview');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Manage Contests &amp; Assessments</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Schedule assessments, configure passing criteria, shortlist candidates, and launch follow-up interviews
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowCreateForm(!showCreateForm)}>
          <Plus size={16} /> {showCreateForm ? 'View All Contests' : 'New Contest'}
        </button>
      </div>

      {selectedContest ? (
        <div className="glass-card" style={{ animation: 'slideUp 0.3s ease-out' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '1rem', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <h3 style={{ fontSize: '1.4rem', fontWeight: 700, margin: 0 }}>{selectedContest.title}</h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0 0' }}>
                Status: <span className={`badge ${selectedContest.status === 'LIVE' ? 'badge-live' : selectedContest.status === 'UPCOMING' ? 'badge-upcoming' : 'badge-ended'}`}>{selectedContest.status}</span>
                <span style={{ marginLeft: '10px' }}>Passing Threshold: <strong>{selectedContest.passingPercentage ?? 50}%</strong></span>
              </p>
            </div>
            <button className="btn btn-secondary" onClick={() => { setSelectedContest(null); navigate(basePath); }}>
              Back to All Contests
            </button>
          </div>

          <div style={{ marginBottom: '1.75rem' }}>
            <p style={{ fontSize: '0.95rem', whiteSpace: 'pre-line', lineHeight: '1.6', color: 'var(--text-secondary)' }}>{selectedContest.description}</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', marginTop: '1rem', background: 'rgba(var(--ink), 0.02)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <div><span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Start Time</span><div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{new Date(selectedContest.startTime).toLocaleString()}</div></div>
              <div><span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>End Time</span><div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{new Date(selectedContest.endTime).toLocaleString()}</div></div>
              <div><span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Duration</span><div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{selectedContest.duration} minutes</div></div>
              <div><span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Invited Emails</span><div style={{ fontSize: '0.9rem', fontWeight: 600 }}>{selectedContest.invitedEmails?.length ? `${selectedContest.invitedEmails.length} invited` : 'Open to all candidates'}</div></div>
            </div>
          </div>

          {/* Invite Candidates */}
          <div style={{ marginBottom: '2rem', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(var(--ink), 0.015)' }}>
            <h4 style={{ fontSize: '0.98rem', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Mail size={15} style={{ color: 'var(--color-cyan)' }} /> Invite Candidates (Optional Restrictive Allowlist)
            </h4>
            <form onSubmit={handleInviteCandidate} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <input
                className="input-field"
                style={{ flex: 1, minWidth: '240px' }}
                placeholder="candidate1@example.com, candidate2@example.com"
                value={inviteEmailInput}
                onChange={(e) => setInviteEmailInput(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary">Invite</button>
            </form>
            {selectedContest.invitedEmails?.length > 0 && (
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                {selectedContest.invitedEmails.map((em) => <span key={em} className="sc-chip">{em}</span>)}
              </div>
            )}
          </div>

          {/* Candidate Results & Shortlisting */}
          <div style={{ marginBottom: '2rem' }}>
            <h4 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Users size={18} style={{ color: 'var(--color-primary)' }} /> Candidate Results &amp; Recruiter Shortlisting
              <span className="sc-chip">Pass ≥ {candidateData.passingMarks} / {candidateData.maxScore} pts</span>
            </h4>

            {candidateData.candidates?.length === 0 ? (
              <div className="sc-empty">No candidates enrolled in this assessment yet.</div>
            ) : (
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Candidate</th>
                      <th>Solved</th>
                      <th>Score</th>
                      <th>Criteria</th>
                      <th style={{ textAlign: 'right' }}>Shortlist &amp; Interview</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidateData.candidates.map((cand) => (
                      <tr key={cand.userId}>
                        <td style={{ fontWeight: 700 }}>#{cand.rank}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{cand.username}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{cand.email}</div>
                        </td>
                        <td>{cand.problemsSolved}</td>
                        <td style={{ fontWeight: 700, color: 'var(--tint-indigo)' }}>{cand.score} / {cand.maxScore} ({cand.percentage}%)</td>
                        <td>
                          <span className={`badge ${cand.passed ? 'badge-live' : 'badge-ended'}`}>
                            {cand.passed ? 'PASSED' : 'BELOW CUTOFF'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <button
                              className={`btn sc-btn-sm ${cand.shortlisted ? 'sc-btn-success' : 'btn-secondary'}`}
                              onClick={() => handleToggleShortlist(cand)}
                            >
                              <UserCheck size={13} /> {cand.shortlisted ? 'Shortlisted' : 'Shortlist'}
                            </button>
                            {cand.interviewId ? (
                              <button
                                className="btn sc-btn-cyan sc-btn-sm"
                                onClick={() => navigate(`/interviews/${cand.interviewId}`)}
                              >
                                <Video size={13} /> {cand.interviewRoomCode || 'View Interview'}
                              </button>
                            ) : (
                              <button
                                className="btn btn-primary sc-btn-sm"
                                onClick={() => handleScheduleInterview(cand)}
                              >
                                <Video size={13} /> Schedule Interview
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Mapped Problems */}
          <div>
            <h4 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '1.1rem' }}>Mapped Problems ({selectedContestProblems.length})</h4>
            {loadingDetails ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>Loading problems...</div>
            ) : selectedContestProblems.length === 0 ? (
              <div className="sc-empty">No problems mapped to this contest yet.{basePath.startsWith('/admin') ? '' : ' Use Problem Bank to map problems.'}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {selectedContestProblems.map((prob, idx) => {
                  const tcs = problemTestCases[prob.problemId] || [];
                  return (
                    <div key={prob.id} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                      <div style={{ background: 'rgba(var(--ink), 0.02)', padding: '0.85rem 1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <span style={{ fontSize: '0.78rem', color: 'var(--color-primary)', fontWeight: 600 }}>Problem #{idx + 1}</span>
                          <h5 style={{ fontSize: '1.05rem', fontWeight: 600, margin: '0.15rem 0 0 0' }}>{prob.title}</h5>
                        </div>
                        <span className="sc-chip">{prob.points} Points • {tcs.length} Cases</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : showCreateForm ? (
        <div className="glass-card" style={{ animation: 'slideUp 0.3s ease-out' }}>
          <h3 style={{ marginBottom: '1.5rem' }}>Create New Contest / Assessment</h3>
          <form onSubmit={handleCreateContest}>
            <div className="form-group">
              <label>Title</label>
              <input type="text" className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Backend Engineering Coding Round #1" required />
            </div>
            <div className="form-group">
              <label>Description</label>
              <textarea className="input-field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details about constraints, guidelines..." style={{ minHeight: '80px' }} required />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div className="form-group">
                <label><Calendar size={12} /> Start Time</label>
                <input type="datetime-local" className="input-field" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
              </div>
              <div className="form-group">
                <label><Calendar size={12} /> End Time</label>
                <input type="datetime-local" className="input-field" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div className="form-group">
                <label>Duration (Minutes)</label>
                <input type="number" className="input-field" value={duration} onChange={(e) => setDuration(e.target.value)} required />
              </div>
              <div className="form-group">
                <label>Passing Percentage (%)</label>
                <input type="number" min="0" max="100" className="input-field" value={passingPercentage} onChange={(e) => setPassingPercentage(e.target.value)} />
              </div>
            </div>
            <div className="form-group">
              <label>Invited Candidate Emails (optional, comma-separated; leave empty for open enrollment)</label>
              <input type="text" className="input-field" value={invitedEmailsText} onChange={(e) => setInvitedEmailsText(e.target.value)} placeholder="alice@example.com, bob@example.com" />
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
              <button type="submit" className="btn btn-primary">Save as Draft</button>
              <button type="button" className="btn btn-secondary" onClick={() => setShowCreateForm(false)}>Cancel</button>
            </div>
          </form>
        </div>
      ) : (
        <div className="glass-card">
          {error && <div style={{ color: 'var(--color-danger)', marginBottom: '1rem' }}>{error}</div>}
          {loading ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>Loading contests...</div>
          ) : contests.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>No contests scheduled yet.</div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Start Time</th>
                    <th>Duration</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {contests.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 600 }}>
                        <button
                          onClick={() => { handleSelectContest(c); navigate(`${basePath}/${c.id}`); }}
                          style={{ background: 'transparent', border: 'none', color: 'var(--color-primary)', fontWeight: 600, padding: 0, textDecoration: 'underline', cursor: 'pointer', textAlign: 'left' }}
                        >
                          {c.title}
                        </button>
                      </td>
                      <td style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{new Date(c.startTime).toLocaleString()}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{c.duration} mins</td>
                      <td>
                        <span className={`badge ${c.status === 'LIVE' ? 'badge-live' : c.status === 'UPCOMING' ? 'badge-upcoming' : 'badge-ended'}`}>{c.status}</span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: '8px' }}>
                          {c.status === 'DRAFT' && (
                            <button className="btn btn-secondary sc-btn-sm" onClick={() => handlePublish(c.id)}><Globe size={12} /> Publish</button>
                          )}
                          {c.status !== 'CANCELLED' && c.status !== 'ENDED' && (
                            <button className="btn btn-danger sc-btn-sm" onClick={() => handleCancel(c.id)}><Ban size={12} /> Cancel</button>
                          )}
                          <button className="btn btn-secondary sc-btn-sm" style={{ color: 'var(--color-danger)' }} onClick={() => handleDelete(c.id)}><Trash size={12} /> Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
