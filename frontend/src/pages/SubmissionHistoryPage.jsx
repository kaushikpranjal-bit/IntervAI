import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Code2, Trophy } from 'lucide-react';
import questionApi from '../api/questionApi';
import assessmentApi from '../api/assessmentApi';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function SubmissionHistoryPage() {
  const [practiceSubs, setPracticeSubs] = useState([]);
  const [myAssessments, setMyAssessments] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.allSettled([
      questionApi.getAllPracticeSubmissions({ limit: 50 }),
      assessmentApi.getMyAssessments(),
    ])
      .then(([pRes, aRes]) => {
        if (pRes.status === 'fulfilled') setPracticeSubs(pRes.value.data?.submissions || []);
        if (aRes.status === 'fulfilled') setMyAssessments(Array.isArray(aRes.value.data) ? aRes.value.data : []);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <LoadingSpinner fullScreen label="Loading submission history..." />;

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Previous Submissions &amp; Assessments</h1>
          <p className="sc-subtitle">Track all your practice runs, assessment attempts, and verdicts.</p>
        </div>
      </div>

      <div className="sc-stack" style={{ gap: '1.75rem' }}>
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
            <Trophy size={18} style={{ color: 'var(--color-accent)' }} /> Assessment Attempts
          </h3>
          {myAssessments.length === 0 ? (
            <div className="sc-empty">You have not enrolled in any assessments yet.</div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr><th>Assessment</th><th>Attempt Status</th><th>Updated</th><th style={{ textAlign: 'right' }}>Action</th></tr>
                </thead>
                <tbody>
                  {myAssessments.map((e) => (
                    <tr key={e.id}>
                      <td style={{ fontWeight: 600 }}>{e.contest?.title || e.contestId}</td>
                      <td><span className={`badge ${e.status === 'COMPLETED' ? 'badge-live' : 'badge-upcoming'}`}>{e.status}</span></td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{new Date(e.updatedAt).toLocaleString()}</td>
                      <td style={{ textAlign: 'right' }}>
                        <Link to={`/contests/${e.contestId}`} className="btn btn-secondary sc-btn-sm" style={{ textDecoration: 'none' }}>Open</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
            <Code2 size={18} style={{ color: 'var(--color-cyan)' }} /> Practice Code Submissions
          </h3>
          {practiceSubs.length === 0 ? (
            <div className="sc-empty">No practice submissions yet.</div>
          ) : (
            <div className="table-container">
              <table>
                <thead>
                  <tr><th>Problem</th><th>Difficulty</th><th>Verdict</th><th>Score</th><th>Date</th></tr>
                </thead>
                <tbody>
                  {practiceSubs.map((s) => (
                    <tr key={s._id}>
                      <td style={{ fontWeight: 600 }}>{s.questionId?.title || 'Problem'}</td>
                      <td>{s.questionId?.difficulty || '—'}</td>
                      <td>
                        <span className={`badge ${s.status === 'ACCEPTED' ? 'badge-live' : 'badge-danger'}`}>{s.status}</span>
                      </td>
                      <td style={{ fontWeight: 700 }}>{s.score ?? (s.status === 'ACCEPTED' ? 100 : 0)}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{new Date(s.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
