import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, FileText, ArrowLeftRight, X } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function CandidatesPage() {
  const navigate = useNavigate();
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showCompare, setShowCompare] = useState(false);

  useEffect(() => {
    interviewApi.getStudents()
      .then((res) => setStudents(res.data?.students || res.data?.candidates || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev
    );
  };

  if (loading) return <LoadingSpinner fullScreen label="Loading candidates..." />;

  const compared = students.filter((s) => selectedIds.includes(String(s._id || s.id || s.email)));

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Candidate Management &amp; Comparison</h1>
          <p className="sc-subtitle">Review candidate scores, interview history, and compare up to 3 candidates side by side.</p>
        </div>
        {selectedIds.length >= 2 && (
          <button className="btn btn-primary" onClick={() => setShowCompare(true)}>
            <ArrowLeftRight size={15} /> Compare Selected ({selectedIds.length})
          </button>
        )}
      </div>

      <div className="glass-card">
        {students.length === 0 ? (
          <div className="sc-empty">No candidates have joined your interviews yet.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Compare</th>
                  <th>Candidate</th>
                  <th>Latest Interview</th>
                  <th>Interviews</th>
                  <th>Coding</th>
                  <th>Technical</th>
                  <th>Latest Score</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Reports</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st, idx) => {
                  const key = String(st._id || st.id || st.email || idx);
                  const checked = selectedIds.includes(key);
                  return (
                    <tr key={key}>
                      <td>
                        <input type="checkbox" checked={checked} onChange={() => toggleSelect(key)} />
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{st.fullName || st.name || 'Candidate'}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{st.email}</div>
                      </td>
                      <td>{st.latestInterviewTitle || '—'}</td>
                      <td>{st.interviewCount ?? st.totalInterviews ?? 1}</td>
                      <td>{st.codingScore ?? '—'}</td>
                      <td>{st.technicalScore ?? '—'}</td>
                      <td style={{ fontWeight: 700, color: 'var(--tint-indigo)' }}>{st.latestScore ?? st.averageScore ?? '—'}</td>
                      <td><span className="badge badge-upcoming">{st.latestStatus || 'EVALUATED'}</span></td>
                      <td style={{ textAlign: 'right' }}>
                        {st.latestInterviewId ? (
                          <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/reports/${st.latestInterviewId}`)}>
                            <FileText size={13} /> Report
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showCompare && (
        <div className="sc-modal-backdrop" onClick={() => setShowCompare(false)}>
          <div className="sc-modal" style={{ maxWidth: '880px' }} onClick={(e) => e.stopPropagation()}>
            <div className="sc-between" style={{ marginBottom: '1.25rem' }}>
              <h3 className="sc-section-title"><Users size={18} /> Candidate Comparison</h3>
              <button className="btn btn-secondary sc-btn-sm" onClick={() => setShowCompare(false)}><X size={15} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
              {compared.map((c, idx) => (
                <div key={idx} className="stat-block sc-stack">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{c.fullName || c.name}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{c.email}</div>
                  </div>
                  {[
                    ['Overall Score', c.latestScore],
                    ['Coding', c.codingScore],
                    ['Technical', c.technicalScore],
                    ['Communication', c.communicationScore],
                    ['Integrity', c.integrityScore],
                    ['Interviews', c.interviewCount],
                  ].map(([label, value]) => (
                    <div key={label}><span className="stat-block__label">{label}</span><div className="stat-block__value">{value ?? '—'}</div></div>
                  ))}
                  <div><span className="stat-block__label">Status</span><div><span className="badge badge-upcoming">{c.latestStatus || 'ACTIVE'}</span></div></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
