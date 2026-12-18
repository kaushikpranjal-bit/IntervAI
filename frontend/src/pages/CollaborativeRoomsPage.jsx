import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ArrowRight, Users, UsersRound, Copy, RefreshCw, Globe, Lock, DoorOpen, History } from 'lucide-react';
import collabRoomApi, { apiErrorMessage } from '../api/collabRoomApi';
import CreateRoomWizard from '../components/collab/CreateRoomWizard';
import { toast } from '../context/ToastContext';
import { SESSION_LABELS, SOURCE_LABELS, inviteLinkFor } from '../utils/collabRoom';
import { isInterviewActive } from '../utils/interviewStatus';

const ROOM_CODE_PATTERN = /^[A-Z0-9-]{3,32}$/;

function RoomRow({ room, onOpen }) {
  const active = isInterviewActive(room.status);
  const isPeer = room.collab?.sessionType === 'PEER_INTERVIEW';
  const Icon = isPeer ? Users : UsersRound;
  const copyLink = () => {
    navigator.clipboard?.writeText(inviteLinkFor(room.roomCode));
    toast.info(`Invite link for ${room.roomCode} copied`);
  };
  return (
    <div className="cr-room-row">
      <div style={{ minWidth: 0 }}>
        <div className="cr-room-title">{room.title}</div>
        <div className="cr-room-meta">
          <span className="sc-chip"><Icon size={11} /> {SESSION_LABELS[room.collab?.sessionType] || 'Room'}</span>
          {room.collab?.problemSource && room.collab.problemSource !== 'LEGACY' && <span>{SOURCE_LABELS[room.collab.problemSource]}</span>}
          {room.collab?.evaluationMode === 'NONE' && <span>No grading</span>}
          {room.myRole && <span>You: {room.myRole === 'INTERVIEWER' ? 'interviewer' : 'candidate'}</span>}
          {!room.isMember && <span>Host: {room.hostName}</span>}
          {active && room.liveCount !== null && (
            <span>{room.liveCount}/{room.collab?.maxParticipants} online</span>
          )}
          <span>
            {room.visibility === 'PUBLIC' ? <Globe size={11} /> : <Lock size={11} />} {room.visibility === 'PUBLIC' ? 'Public' : 'Private'}
          </span>
        </div>
      </div>
      <div className="sc-row" style={{ gap: '0.4rem' }}>
        {active ? (
          <>
            <button type="button" className="sc-chip" onClick={copyLink} title="Copy invite link"><Copy size={11} /> {room.roomCode}</button>
            <button type="button" className="btn btn-primary sc-btn-sm" onClick={() => onOpen(room.roomCode)}>
              {room.isMember ? 'Rejoin' : 'Join'} <ArrowRight size={13} />
            </button>
          </>
        ) : (
          <span className="badge badge-ended">{String(room.status || '').toLowerCase()}</span>
        )}
      </div>
    </div>
  );
}

export default function CollaborativeRoomsPage() {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [data, setData] = useState({ recent: [], publicRooms: [], limits: null });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    collabRoomApi
      .listRooms()
      .then((r) => {
        setData({ recent: r.data?.recent || [], publicRooms: r.data?.publicRooms || [], limits: r.data?.limits || null });
        setLoadError('');
      })
      .catch((e) => setLoadError(apiErrorMessage(e, 'Rooms could not be loaded.')))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openRoom = (code) => navigate(`/room/${encodeURIComponent(code)}`);

  const handleJoin = (e) => {
    e.preventDefault();
    // Accept a pasted invite link as well as a bare code
    const raw = joinCode.trim();
    const code = (raw.match(/\/room\/([^/?#]+)/)?.[1] || raw).toUpperCase();
    if (!ROOM_CODE_PATTERN.test(code)) {
      setJoinError('Enter a room code like INT-1A2B3C, or paste an invite link.');
      return;
    }
    openRoom(code);
  };

  const activeRecent = data.recent.filter((r) => isInterviewActive(r.status));
  const pastRecent = data.recent.filter((r) => !isInterviewActive(r.status));

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Collaborative Rooms</h1>
          <p className="sc-subtitle">
            Practise interviews with a peer, or code, debug and discuss problems with friends: shared editor, whiteboard, chat and video in one room.
          </p>
        </div>
      </div>

      {creating ? (
        <div style={{ marginBottom: '1.75rem' }}>
          <CreateRoomWizard
            limits={data.limits}
            onCancel={() => setCreating(false)}
            onCreated={(interview) => {
              toast.success(`Room ${interview.roomCode} created`);
              openRoom(interview.roomCode);
            }}
          />
        </div>
      ) : (
        <div className="sc-grid-2" style={{ marginBottom: '1.75rem' }}>
          <div className="glass-card sc-stack">
            <h3 className="sc-section-title"><Plus size={18} style={{ color: 'var(--color-primary)' }} /> Create a room</h3>
            <p className="cr-hint" style={{ margin: 0 }}>
              Choose a peer interview or a group session, then pick a problem from the library, generate one with AI, paste your own, or just discuss.
            </p>
            <div>
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                <Plus size={15} /> Create a room
              </button>
            </div>
          </div>

          <div className="glass-card sc-stack">
            <h3 className="sc-section-title"><DoorOpen size={18} style={{ color: 'var(--color-cyan)' }} /> Join a room</h3>
            <form onSubmit={handleJoin} className="sc-stack" noValidate>
              <label htmlFor="join-code" className="cr-hint">Room code or invite link</label>
              <input
                id="join-code"
                className="input-field"
                style={{ fontFamily: 'var(--font-mono)' }}
                placeholder="INT-XXXXXX"
                value={joinCode}
                maxLength={200}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  setJoinError('');
                }}
              />
              {joinError && <div className="cr-field-error" role="alert">{joinError}</div>}
              <button type="submit" className="btn sc-btn-cyan" disabled={!joinCode.trim()}>
                Join room <ArrowRight size={15} />
              </button>
            </form>
          </div>
        </div>
      )}

      {loadError && <div className="sc-error-banner" style={{ marginBottom: '1rem' }}>{loadError}</div>}

      <div className="sc-grid-2" style={{ alignItems: 'start' }}>
        <div className="glass-card sc-stack">
          <div className="sc-between">
            <h3 className="sc-section-title"><History size={18} /> Your rooms</h3>
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={load} aria-label="Refresh rooms">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {loading ? (
            <div className="cr-hint">Loading rooms…</div>
          ) : data.recent.length === 0 ? (
            <div className="sc-empty">You have not created or joined a room yet.</div>
          ) : (
            <>
              {activeRecent.map((room) => <RoomRow key={room._id} room={room} onOpen={openRoom} />)}
              {pastRecent.length > 0 && <div className="cr-option-meta" style={{ marginTop: '0.25rem' }}>Ended</div>}
              {pastRecent.slice(0, 8).map((room) => <RoomRow key={room._id} room={room} onOpen={openRoom} />)}
            </>
          )}
        </div>

        <div className="glass-card sc-stack">
          <h3 className="sc-section-title"><Globe size={18} style={{ color: 'var(--color-success)' }} /> Public group rooms</h3>
          {loading ? (
            <div className="cr-hint">Loading rooms…</div>
          ) : data.publicRooms.length === 0 ? (
            <div className="sc-empty">No public rooms are open right now. Create one and make it public so others can join.</div>
          ) : (
            data.publicRooms.map((room) => <RoomRow key={room._id} room={room} onOpen={openRoom} />)
          )}
        </div>
      </div>
    </div>
  );
}
