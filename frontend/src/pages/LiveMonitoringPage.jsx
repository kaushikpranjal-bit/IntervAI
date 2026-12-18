import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Video, ShieldAlert, RefreshCw } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import monitoringApi from '../api/monitoringApi';
import { toast } from '../context/ToastContext';

export default function LiveMonitoringPage() {
  const navigate = useNavigate();
  const [interviews, setInterviews] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadInterviews = () => {
    setLoading(true);
    interviewApi.getInterviews({ limit: 40 })
      .then((res) => {
        const list = res.data?.interviews || [];
        setInterviews(list);
        const firstActive = list.find((i) => ['ACTIVE', 'WAITING'].includes(i.status)) || list[0];
        if (firstActive && !selectedId) setSelectedId(firstActive._id);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadInterviews(); }, []);

  useEffect(() => {
    if (!selectedId) return;
    const fetchViolations = () => {
      monitoringApi.getInterviewViolations(selectedId)
        .then((r) => setViolations(r.data?.violations || []))
        .catch(() => setViolations([]));
    };
    fetchViolations();
    const timer = setInterval(fetchViolations, 5000);
    return () => clearInterval(timer);
  }, [selectedId]);

  const handleReview = async (vId, reviewStatus) => {
    try {
      await monitoringApi.reviewViolation(vId, { reviewStatus });
      setViolations((prev) => prev.map((v) => (v._id === vId ? { ...v, reviewStatus } : v)));
      toast.success(`Marked event as ${reviewStatus}`);
    } catch (err) {
      toast.error(err.message || 'Review update failed');
    }
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Live Interview Monitoring</h1>
          <p className="sc-subtitle">Monitor ongoing sessions and review timestamped telemetry events for human evaluation.</p>
        </div>
        <button className="btn btn-secondary" onClick={loadInterviews}><RefreshCw size={14} /> Refresh</button>
      </div>

      <div className="sc-grid-2" style={{ alignItems: 'start' }}>
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Video size={18} style={{ color: 'var(--color-cyan)' }} /> Active &amp; Recent Sessions</h3>
          {loading ? (
            <div style={{ padding: '2rem', textAlign: 'center' }}>Loading...</div>
          ) : interviews.length === 0 ? (
            <div className="sc-empty">No interviews found.</div>
          ) : (
            <div className="sc-stack">
              {interviews.map((iv) => (
                <div
                  key={iv._id}
                  onClick={() => setSelectedId(iv._id)}
                  className="stat-block sc-between"
                  style={{ cursor: 'pointer', borderColor: selectedId === iv._id ? 'var(--color-primary)' : undefined }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{iv.title}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{iv.roomCode} • {iv.status}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary sc-btn-sm"
                    onClick={(e) => { e.stopPropagation(); navigate(`/room/${iv.roomCode}`); }}
                  >
                    Open Room
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><ShieldAlert size={18} style={{ color: 'var(--color-warning)' }} /> Telemetry Events (Human Review)</h3>
          {!selectedId ? (
            <div className="sc-empty">Select an interview on the left to inspect events.</div>
          ) : violations.length === 0 ? (
            <div className="sc-empty">No monitoring events recorded for this interview.</div>
          ) : (
            <div className="sc-stack">
              {violations.map((v) => (
                <div key={v._id} className="stat-block sc-between">
                  <div>
                    <div style={{ fontWeight: 700, color: v.reviewStatus === 'DISMISSED' ? 'var(--text-muted)' : 'var(--tint-red)' }}>
                      {String(v.violationType || '').replaceAll('_', ' ')}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      {v.studentId?.fullName || 'Candidate'} • {new Date(v.timestamp || v.createdAt).toLocaleString()} • {v.severity} • <strong>{v.reviewStatus}</strong>
                    </div>
                  </div>
                  <div className="sc-row">
                    <button className="btn btn-secondary sc-btn-sm" onClick={() => handleReview(v._id, 'DISMISSED')}>Dismiss</button>
                    <button className="btn btn-danger sc-btn-sm" onClick={() => handleReview(v._id, 'CONFIRMED')}>Confirm</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
