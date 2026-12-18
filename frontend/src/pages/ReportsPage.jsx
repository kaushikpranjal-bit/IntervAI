import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, ArrowRight } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import adminApi from '../api/adminApi';
import { useAuth } from '../context/AuthContext';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function ReportsPage() {
  const { isAdmin, isStudent } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const req = isAdmin ? adminApi.reports() : interviewApi.getInterviews({ limit: 50 });
    req
      .then((res) => {
        if (isAdmin) {
          setItems(res.data?.reports || []);
        } else {
          const ivs = (res.data?.interviews || []).filter((iv) => ['COMPLETED', 'EXPIRED', 'ACTIVE'].includes(iv.status));
          setItems(ivs);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isAdmin]);

  if (loading) return <LoadingSpinner fullScreen label="Loading reports..." />;

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Interview &amp; Performance Reports</h1>
          <p className="sc-subtitle">View detailed AI evaluations, test-case breakdowns, monitoring reviews, and downloadable PDFs.</p>
        </div>
      </div>

      <div className="glass-card">
        {items.length === 0 ? (
          <div className="sc-empty">No completed interview reports available yet.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Interview</th>
                  {!isStudent && <th>Candidate</th>}
                  <th>Room Code</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Report</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const ivId = isAdmin ? (item.interviewId?._id || item.interviewId) : item._id;
                  const title = isAdmin ? (item.interviewId?.title || 'Interview') : item.title;
                  const code = isAdmin ? (item.interviewId?.roomCode || '—') : item.roomCode;
                  const status = isAdmin ? item.reportStatus : item.status;
                  const score = item.overallScore;
                  const candidate = isAdmin
                    ? item.studentId
                    : (item.participants || []).find((p) => p.role === 'STUDENT')?.user;
                  return (
                    <tr key={item._id}>
                      <td style={{ fontWeight: 600 }}>{title}</td>
                      {!isStudent && (
                        <td>
                          <div>{candidate?.fullName || '—'}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{candidate?.email}</div>
                        </td>
                      )}
                      <td><span className="sc-chip">{code}</span></td>
                      <td><span className="badge badge-upcoming">{status}</span></td>
                      <td style={{ fontWeight: 700, color: 'var(--tint-indigo)' }}>{score ?? '—'}{score !== null && score !== undefined ? ' / 100' : ''}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        {new Date(item.generatedAt || item.completedAt || item.createdAt).toLocaleString()}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/reports/${ivId}`)}>
                          <FileText size={13} /> Open Report <ArrowRight size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
