import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PlusCircle, Video, Play, Ban, Eye, Search, Copy } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';

export default function InterviewsPage() {
  const { isCompany, isAdmin } = useAuth();
  const canManage = isCompany || isAdmin;
  const navigate = useNavigate();
  const [interviews, setInterviews] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    interviewApi.getInterviews({ limit: 80 })
      .then((res) => setInterviews(res.data?.interviews || []))
      .catch((err) => toast.error(err.message || 'Failed to load interviews'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const handleStart = async (iv) => {
    try {
      await interviewApi.startInterview(iv._id);
      toast.success('Interview started!');
      navigate(`/room/${iv.roomCode}`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not start interview');
    }
  };

  const handleCancel = async (iv) => {
    const ok = await toast.confirm({ title: 'Cancel Interview', message: `Cancel "${iv.title}"?`, confirmText: 'Cancel Interview', isDestructive: true });
    if (!ok) return;
    try {
      await interviewApi.cancelInterview(iv._id, {});
      toast.warning('Interview cancelled');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel');
    }
  };

  const filtered = interviews.filter((iv) => {
    const matchesStatus = statusFilter === 'ALL' || iv.status === statusFilter;
    const term = search.trim().toLowerCase();
    const matchesSearch = !term || `${iv.title} ${iv.roomCode} ${iv.invitedCandidateEmail || ''}`.toLowerCase().includes(term);
    return matchesStatus && matchesSearch;
  });

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">{canManage ? 'Manage Interviews' : 'My Interviews'}</h1>
          <p className="sc-subtitle">View scheduled, live, and completed interview sessions.</p>
        </div>
        {canManage && (
          <Link to="/interviews/create" className="btn btn-primary" style={{ textDecoration: 'none' }}>
            <PlusCircle size={16} /> Create Interview
          </Link>
        )}
      </div>

      <div className="glass-card">
        <div className="sc-between" style={{ marginBottom: '1.25rem' }}>
          <div className="proctor-search" style={{ flex: 1, maxWidth: '340px' }}>
            <Search size={15} className="proctor-search__icon" />
            <input className="proctor-search__input" placeholder="Search title, room code, candidate..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="filter-pills">
            {['ALL', 'SCHEDULED', 'WAITING', 'ACTIVE', 'COMPLETED', 'CANCELLED'].map((st) => (
              <button key={st} type="button" className={`filter-pill ${statusFilter === st ? 'active--all' : ''}`} onClick={() => setStatusFilter(st)}>
                {st}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading interviews...</div>
        ) : filtered.length === 0 ? (
          <div className="sc-empty">No interviews match the current filter.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Room Code</th>
                  <th>Type</th>
                  <th>Scheduled</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((iv) => (
                  <tr key={iv._id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{iv.title}</div>
                      {iv.invitedCandidateEmail && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{iv.invitedCandidateEmail}</div>}
                    </td>
                    <td>
                      <button type="button" className="sc-chip" style={{ cursor: 'pointer' }} onClick={() => { navigator.clipboard?.writeText(iv.roomCode); toast.info(`Copied ${iv.roomCode}`); }}>
                        <Copy size={11} /> {iv.roomCode}
                      </button>
                    </td>
                    <td>{iv.interviewType}</td>
                    <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{new Date(iv.scheduledAt || iv.createdAt).toLocaleString()}</td>
                    <td>
                      <span className={`badge ${iv.status === 'ACTIVE' ? 'badge-live' : ['WAITING', 'SCHEDULED'].includes(iv.status) ? 'badge-upcoming' : iv.status === 'CANCELLED' ? 'badge-danger' : 'badge-ended'}`}>
                        {iv.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/interviews/${iv._id}`)}>
                          <Eye size={13} /> Details
                        </button>
                        {canManage && !['ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'].includes(iv.status) && (
                          <button className="btn btn-primary sc-btn-sm" onClick={() => handleStart(iv)}>
                            <Play size={13} /> Start
                          </button>
                        )}
                        {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(iv.status) && (
                          <button
                            className="btn sc-btn-cyan sc-btn-sm"
                            onClick={() => navigate(canManage || iv.isCodingRoom || iv.mockMode ? `/room/${iv.roomCode}` : `/waiting/${iv.roomCode}`)}
                          >
                            <Video size={13} /> {canManage ? 'Enter Room' : 'Join'}
                          </button>
                        )}
                        {iv.status === 'COMPLETED' && (
                          <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/reports/${iv._id}`)}>Report</button>
                        )}
                        {canManage && !['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(iv.status) && (
                          <button className="btn btn-danger sc-btn-sm" onClick={() => handleCancel(iv)}><Ban size={13} /></button>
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
