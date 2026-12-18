import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Video, Eye } from 'lucide-react';
import adminApi from '../api/adminApi';

export default function AdminInterviewsPage() {
  const navigate = useNavigate();
  const [interviews, setInterviews] = useState([]);
  const [status, setStatus] = useState('ALL');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    adminApi.interviews({ status, limit: 150 })
      .then((res) => setInterviews(res.data?.interviews || []))
      .finally(() => setLoading(false));
  }, [status]);

  return (
    <div className="sc-stack">
      <div className="sc-between">
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>Platform Interview Management</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>Monitor all live, scheduled, and completed interviews across IntervAI.</p>
        </div>
        <select className="proctor-sort" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="WAITING">WAITING</option>
          <option value="SCHEDULED">SCHEDULED</option>
          <option value="COMPLETED">COMPLETED</option>
          <option value="CANCELLED">CANCELLED</option>
        </select>
      </div>

      <div className="glass-card">
        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center' }}>Loading interviews...</div>
        ) : interviews.length === 0 ? (
          <div className="sc-empty">No interviews found.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Title</th><th>Host</th><th>Room Code</th><th>Type</th><th>Status</th><th style={{ textAlign: 'right' }}>Open</th></tr>
              </thead>
              <tbody>
                {interviews.map((iv) => (
                  <tr key={iv._id}>
                    <td style={{ fontWeight: 600 }}>{iv.title}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{iv.createdBy?.fullName || '—'}</td>
                    <td><span className="sc-chip">{iv.roomCode}</span></td>
                    <td>{iv.interviewType}</td>
                    <td><span className={`badge ${iv.status === 'ACTIVE' ? 'badge-live' : 'badge-upcoming'}`}>{iv.status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/interviews/${iv._id}`)}><Eye size={12} /> Details</button>
                        {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(iv.status) && (
                          <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/room/${iv.roomCode}`)}><Video size={12} /> Room</button>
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
    </div>
  );
}
