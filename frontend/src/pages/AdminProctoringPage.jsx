import React, { useEffect, useState } from 'react';
import { ShieldAlert, RefreshCw } from 'lucide-react';
import adminApi from '../api/adminApi';
import monitoringApi from '../api/monitoringApi';
import { toast } from '../context/ToastContext';

export default function AdminProctoringPage() {
  const [violations, setViolations] = useState([]);
  const [filter, setFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    adminApi.violations({ reviewStatus: filter, limit: 150 })
      .then((res) => setViolations(res.data?.violations || []))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [filter]);

  const handleReview = async (id, reviewStatus) => {
    try {
      await monitoringApi.reviewViolation(id, { reviewStatus });
      toast.success(`Event marked ${reviewStatus}`);
      load();
    } catch (err) {
      toast.error(err.message || 'Review failed');
    }
  };

  return (
    <div className="sc-stack">
      <div className="sc-between">
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>Proctoring &amp; Monitoring Review</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>Review flagged events and dismiss false positives across all interviews.</p>
        </div>
        <div className="sc-row">
          <select className="proctor-sort" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="ALL">All Reviews</option>
            <option value="UNREVIEWED">UNREVIEWED</option>
            <option value="CONFIRMED">CONFIRMED</option>
            <option value="DISMISSED">DISMISSED</option>
          </select>
          <button className="btn btn-secondary sc-btn-sm" onClick={load}><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      <div className="glass-card">
        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center' }}>Loading monitoring events...</div>
        ) : violations.length === 0 ? (
          <div className="sc-empty"><ShieldAlert size={28} style={{ opacity: 0.5, marginBottom: '0.5rem' }} /><div>No monitoring events found.</div></div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Candidate</th><th>Interview</th><th>Event</th><th>Severity</th><th>Review</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {violations.map((v) => (
                  <tr key={v._id}>
                    <td>{v.studentId?.fullName || 'Candidate'}</td>
                    <td>{v.interviewId?.title || 'Interview'}</td>
                    <td style={{ fontWeight: 600 }}>{v.violationType}</td>
                    <td><span className={`badge ${v.severity === 'HIGH' || v.severity === 'CRITICAL' ? 'badge-danger' : 'badge-warning'}`}>{v.severity}</span></td>
                    <td><span className="status-chip status-chip--muted">{v.reviewStatus}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button className="btn btn-secondary sc-btn-sm" onClick={() => handleReview(v._id, 'DISMISSED')}>Dismiss</button>
                        <button className="btn btn-danger sc-btn-sm" onClick={() => handleReview(v._id, 'CONFIRMED')}>Confirm</button>
                      </div>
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
