import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Code2, Users, Plus, ArrowRight, Terminal, Globe, Lock } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import { isInterviewActive } from '../utils/interviewStatus';
import { toast } from '../context/ToastContext';

export default function CodingRoomsPage() {
  const [roomCode, setRoomCode] = useState('');
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [visibility, setVisibility] = useState('PUBLIC');
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const fetchRooms = () => {
    setLoading(true);
    interviewApi
      .getInterviews({ includePublicRooms: 'true', limit: 40 })
      .then((r) => {
        const activeRooms = (r.data?.interviews || []).filter((x) => x.isCodingRoom && isInterviewActive(x.status));
        setRooms(activeRooms);
      })
      .catch((e) => toast.error(e?.response?.data?.message || e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRooms();
  }, []);

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    try {
      const res = await interviewApi.createP2PInterview({
        title: newRoomTitle.trim() || 'Group Doubt-Solving & Coding Room',
        topic: newRoomTitle.trim() || 'Collaborative Coding',
        durationMinutes: 90,
        visibility,
      });
      const code = res.data?.interview?.roomCode;
      if (code) {
        toast.success(`Group room ${code} created (${visibility})!`);
        navigate(`/room/${code}`);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || 'Failed to create coding room');
    }
  };

  const handleJoin = (e) => {
    e.preventDefault();
    if (roomCode.trim()) navigate(`/room/${roomCode.trim().toUpperCase()}`);
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Group Coding &amp; Doubt-Solving Rooms</h1>
          <p className="sc-subtitle">Multi-participant rooms with shared Monaco editor, token-based access, group chat, audio/video, and whiteboard.</p>
        </div>
      </div>

      <div className="sc-grid-2" style={{ marginBottom: '1.75rem' }}>
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
            <Plus size={18} style={{ color: 'var(--color-primary)' }} /> Create Group Coding Room
          </h3>
          <form onSubmit={handleCreateRoom}>
            <div className="form-group">
              <label>Room Topic / Title</label>
              <input
                className="input-field"
                placeholder="e.g. Dynamic Programming Doubt Session"
                value={newRoomTitle}
                onChange={(e) => setNewRoomTitle(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Room Visibility</label>
              <select className="sc-select" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                <option value="PUBLIC">Public (Discoverable by all students)</option>
                <option value="PRIVATE">Private (Invite by room code only)</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              <Code2 size={15} /> Create Group Room
            </button>
          </form>
        </div>

        <div className="glass-card sc-stack">
          <h3 className="sc-section-title">
            <Terminal size={18} style={{ color: 'var(--color-cyan)' }} /> Join Room by Code
          </h3>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            Supports 3+ simultaneous participants with moderator controls, screen sharing, and persistent room history.
          </p>
          <form onSubmit={handleJoin} className="sc-stack">
            <input
              className="input-field"
              style={{ fontFamily: 'JetBrains Mono, monospace', textTransform: 'uppercase' }}
              placeholder="INT-XXXXXX"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              required
            />
            <button type="submit" className="btn sc-btn-cyan" disabled={!roomCode.trim()}>
              Enter Room <ArrowRight size={15} />
            </button>
          </form>
        </div>
      </div>

      <div className="glass-card">
        <div className="sc-between" style={{ marginBottom: '1rem' }}>
          <h3 className="sc-section-title"><Users size={18} style={{ color: 'var(--color-success)' }} /> Active Public &amp; Joined Rooms</h3>
          <button className="btn btn-secondary sc-btn-sm" onClick={fetchRooms}>Refresh</button>
        </div>

        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading rooms...</div>
        ) : rooms.length === 0 ? (
          <div className="sc-empty">No active coding rooms right now. Create a public or private room above!</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Room</th><th>Code</th><th>Visibility</th><th>Participants</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {rooms.map((room) => (
                  <tr key={room._id}>
                    <td style={{ fontWeight: 600 }}>{room.title}</td>
                    <td><span className="sc-chip">{room.roomCode}</span></td>
                    <td>
                      <span className={`badge ${room.visibility === 'PUBLIC' ? 'badge-cyan' : 'badge-ended'}`}>
                        {room.visibility === 'PUBLIC' ? <Globe size={11} /> : <Lock size={11} />} {room.visibility || 'PRIVATE'}
                      </span>
                    </td>
                    <td>{(room.participants || []).length} participant(s)</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/room/${room.roomCode}`)}>
                        Join Room <ArrowRight size={13} />
                      </button>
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
