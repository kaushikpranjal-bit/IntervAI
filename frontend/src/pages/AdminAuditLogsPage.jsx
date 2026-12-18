import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import adminApi from '../api/adminApi';

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    adminApi.auditLogs({ limit: 150 })
      .then((res) => setLogs(res.data?.logs || []))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  return (
    <div className="sc-stack">
      <div className="sc-between">
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>Security &amp; Action Audit Logs</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>Immutable audit trail for authentication, role changes, monitoring reviews, and score adjustments.</p>
        </div>
        <button className="btn btn-secondary sc-btn-sm" onClick={load}><RefreshCw size={13} /> Refresh</button>
      </div>

      <div className="glass-card">
        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center' }}>Loading audit logs...</div>
        ) : logs.length === 0 ? (
          <div className="sc-empty">No audit logs recorded yet.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Status</th></tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l._id}>
                    <td style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{new Date(l.createdAt).toLocaleString()}</td>
                    <td>{l.actorId?.email || l.actorRole}</td>
                    <td style={{ fontWeight: 600 }}>{l.action}</td>
                    <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{l.targetType}</td>
                    <td><span className={`badge ${l.status === 'SUCCESS' ? 'badge-live' : 'badge-danger'}`}>{l.status}</span></td>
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
