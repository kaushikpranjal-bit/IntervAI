import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Video, ArrowRight, ShieldCheck } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import { toast } from '../context/ToastContext';

export default function CandidateJoinPage() {
  const [roomCode, setRoomCode] = useState('');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const handleLookup = async (e) => {
    e.preventDefault();
    const clean = roomCode.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError('');
    try {
      const res = await interviewApi.previewInterview(clean);
      setPreview(res.data?.interview || null);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Room code not found';
      setError(msg);
      toast.error(msg);
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };

  const handleEnterWaitingRoom = async () => {
    if (!preview?.roomCode) return;
    setLoading(true);
    try {
      await interviewApi.joinInterview(preview.roomCode);
      if (preview.isCodingRoom || preview.mockMode) {
        navigate(`/room/${preview.roomCode}`);
      } else {
        navigate(`/waiting/${preview.roomCode}`);
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Could not join room';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="sc-page" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '72vh' }}>
      <div className="glass-card" style={{ maxWidth: '520px', width: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: '1.75rem' }}>
          <div style={{ display: 'inline-flex', padding: '0.9rem', borderRadius: '50%', background: 'rgba(6, 182, 212, 0.12)', color: 'var(--color-cyan)', marginBottom: '0.85rem' }}>
            <Video size={28} />
          </div>
          <h2 className="gradient-text" style={{ fontSize: '1.65rem' }}>Join Technical Interview</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            Enter the room code shared by your interviewer (e.g., INT-XXXXXX)
          </p>
        </div>

        {error && <div className="sc-error-banner" style={{ marginBottom: '1rem' }}>{error}</div>}

        <form onSubmit={handleLookup} style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <input
            className="input-field"
            style={{ flex: 1, fontFamily: 'JetBrains Mono, monospace', textTransform: 'uppercase', letterSpacing: '0.08em' }}
            placeholder="INT-XXXXXX"
            value={roomCode}
            onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Checking...' : 'Verify Code'}
          </button>
        </form>

        {preview && (
          <div className="stat-block" style={{ marginTop: '1rem' }}>
            <div className="sc-between" style={{ marginBottom: '0.5rem' }}>
              <strong style={{ fontSize: '1rem' }}>{preview.title}</strong>
              <span className="badge badge-live">{preview.status}</span>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '0.85rem' }}>
              {preview.description || `Duration: ${preview.durationMinutes} mins • Type: ${preview.interviewType}`}
            </p>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '1rem' }}>
              <ShieldCheck size={14} style={{ color: 'var(--color-cyan)' }} />
              <span>You will complete camera, microphone &amp; resume checks before entering.</span>
            </div>
            <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={handleEnterWaitingRoom} disabled={loading}>
              Enter Waiting Room <ArrowRight size={16} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
