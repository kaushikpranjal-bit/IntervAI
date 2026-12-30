import React, { useEffect, useRef, useState, useCallback } from 'react';
import { io } from 'socket.io-client';
import { Camera, Smartphone, RefreshCw, SwitchCamera } from 'lucide-react';
import { getEnvFallbackIceServers } from '../utils/iceServers';

// Remembers this phone's pairing so refreshing the page does not need a new QR scan
const reconnectStore = (interviewId) => `intervai:phone-camera:${interviewId}`;
const readReconnect = (interviewId, token) => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(reconnectStore(interviewId)) || 'null');
    return saved?.token === token ? saved.reconnectToken : null;
  } catch {
    return null;
  }
};
const saveReconnect = (interviewId, token, reconnectToken) => {
  try {
    sessionStorage.setItem(reconnectStore(interviewId), JSON.stringify({ token, reconnectToken }));
  } catch { /* private browsing: a refresh will need a new scan */ }
};

export default function DualCameraPairPage() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  const interviewId = params.get('interview');
  const roomCode = params.get('room');
  const videoRef = useRef(null);
  const socketRef = useRef(null);
  const callsRef = useRef(new Map());
  const streamRef = useRef(null);
  const reconnectTokenRef = useRef(null);
  const [status, setStatus] = useState('connecting');
  const [facingMode, setFacingMode] = useState('environment');
  const [error, setError] = useState('');

  const acquireCameraStream = useCallback(async (targetFacing) => {
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: targetFacing }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } },
      audio: false,
    });
  }, []);

  const handleSwitchCamera = async () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    try {
      const nextStream = await acquireCameraStream(nextFacing);
      const oldStream = streamRef.current;
      streamRef.current = nextStream;
      if (videoRef.current) videoRef.current.srcObject = nextStream;
      const newVideoTrack = nextStream.getVideoTracks()[0];
      for (const { pc } of callsRef.current.values()) {
        const sender = pc.getSenders().find((item) => item.track?.kind === 'video');
        if (sender && newVideoTrack) await sender.replaceTrack(newVideoTrack);
      }
      if (oldStream) oldStream.getTracks().forEach((t) => t.stop());
    } catch (err) {
      setError(err.message || 'Unable to switch camera');
    }
  };

  useEffect(() => {
    if (!token || !interviewId) {
      setError('Invalid pairing link.');
      setStatus('error');
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('Camera access requires a secure browser context (HTTPS). Open the HTTPS pairing link on your phone.');
      setStatus('error');
      return;
    }

    const configuredSocketUrl = import.meta.env.VITE_SOCKET_URL?.trim();
    let socketUrl = configuredSocketUrl || window.location.origin;
    try {
      const configured = new URL(socketUrl, window.location.origin);
      const isRemoteDevice = !['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (isRemoteDevice && ['localhost', '127.0.0.1'].includes(configured.hostname)) {
        socketUrl = window.location.origin;
      }
    } catch {}

    const calls = callsRef.current;
    // Signalling messages are authorized asynchronously and can arrive out of order.
    const earlyIce = new Map();
    let cancelled = false;
    let authRetries = 0;
    let retryTimer = null;
    let wakeLock = null;
    let iceServers = getEnvFallbackIceServers();
    reconnectTokenRef.current = readReconnect(interviewId, token);

    const socket = io(socketUrl, {
      path: '/socket.io',
      auth: (cb) =>
        cb({
          pairingToken: token,
          ...(reconnectTokenRef.current ? { reconnectToken: reconnectTokenRef.current } : {}),
        }),
      transports: ['polling', 'websocket'],
      upgrade: true,
    });
    socketRef.current = socket;

    const endCall = (viewerId) => {
      const call = calls.get(viewerId);
      if (!call) return;
      calls.delete(viewerId);
      call.pc.onconnectionstatechange = null;
      try { call.pc.close(); } catch { /* already closed */ }
    };
    const endAllCalls = () => [...calls.keys()].forEach(endCall);

    const keepScreenOn = async () => {
      try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') keepScreenOn(); };
    document.addEventListener('visibilitychange', onVisible);

    const loadIceServers = async () => {
      try {
        const res = await fetch('/api/monitoring/dual-camera/ice-servers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairingToken: token }),
        });
        const json = await res.json();
        if (res.ok && json?.data?.iceServers?.length) iceServers = json.data.iceServers;
      } catch { /* keep the default servers */ }
    };

    const start = async () => {
      try {
        setError('');
        const isLive = streamRef.current?.getVideoTracks().some((track) => track.readyState === 'live');
        if (!isLive) {
          const stream = await acquireCameraStream('environment');
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          if (videoRef.current) videoRef.current.srcObject = stream;
          keepScreenOn();
        }
        await loadIceServers();
        if (cancelled || !socket.connected) return;
        socket.emit('dual-camera:join', { interviewId, roomCode });
        setStatus('connecting');
      } catch (e) {
        setError(e.message || 'Camera permission failed.');
        setStatus('error');
      }
    };

    // The interviewer starts every call. A new offer always gets a new connection,
    // because the interviewer may have refreshed the page.
    socket.on('dual-camera:offer', async ({ sdp, callId, senderSocketId }) => {
      if (!sdp || !streamRef.current) return;
      const key = senderSocketId + ':' + callId;
      const early = earlyIce.get(key) || [];
      earlyIce.delete(key);
      endCall(senderSocketId);
      const pc = new RTCPeerConnection({ iceServers });
      const call = { pc, callId, pendingIce: early };
      calls.set(senderSocketId, call);
      streamRef.current.getTracks().forEach((track) => pc.addTrack(track, streamRef.current));

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('dual-camera:ice-candidate', { interviewId, candidate: event.candidate, callId, targetSocketId: senderSocketId });
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') endCall(senderSocketId);
        setStatus([...calls.values()].some((item) => item.pc.connectionState === 'connected') ? 'connected' : 'ready');
      };

      try {
        await pc.setRemoteDescription(sdp);
        if (calls.get(senderSocketId) !== call) return;
        for (const candidate of call.pendingIce.splice(0)) await pc.addIceCandidate(candidate).catch(() => {});
        await pc.setLocalDescription(await pc.createAnswer());
        if (calls.get(senderSocketId) !== call) return;
        socket.emit('dual-camera:answer', { interviewId, sdp: pc.localDescription, callId, targetSocketId: senderSocketId });
      } catch (err) {
        if (calls.get(senderSocketId) === call) setError(err.message || 'Could not start the video.');
      }
    });

    socket.on('dual-camera:ice-candidate', async ({ candidate, callId, senderSocketId }) => {
      const call = calls.get(senderSocketId);
      if (!candidate || !senderSocketId || !callId) return;
      if (!call || call.callId !== callId) {
        const key = senderSocketId + ':' + callId;
        if (!earlyIce.has(key) && earlyIce.size >= 8) earlyIce.delete(earlyIce.keys().next().value);
        const pending = earlyIce.get(key) || [];
        if (pending.length < 32) pending.push(candidate);
        earlyIce.set(key, pending);
        return;
      }
      if (!call.pc.remoteDescription) call.pendingIce.push(candidate);
      else await call.pc.addIceCandidate(candidate).catch(() => {});
    });

    socket.on('dual-camera:session', ({ reconnectToken }) => {
      if (!reconnectToken) return;
      setStatus(prev => prev === 'connected' ? prev : 'ready');
      authRetries = 0;
      reconnectTokenRef.current = reconnectToken;
      saveReconnect(interviewId, token, reconnectToken);
    });

    socket.on('error-event', ({ message }) => {
      setError(message || 'Could not pair this phone. Scan a new QR code.');
      setStatus('error');
    });
    socket.on('dual-camera:revoked', ({ reason }) => {
      setError(`${reason || 'This pairing was replaced.'} Scan the latest QR code to connect again.`);
      setStatus('error');
      endAllCalls();
    });

    socket.on('connect', start);
    socket.on('disconnect', () => {
      endAllCalls();
      earlyIce.clear();
      setStatus(prev => prev === 'error' ? prev : 'connecting');
    });
    socket.on('connect_error', (err) => {
      if (!/authentication error/i.test(err.message)) {
        // Network problem: Socket.IO keeps trying on its own
        setStatus('connecting');
        return;
      }
      if (reconnectTokenRef.current && authRetries < 3) {
        authRetries += 1;
        retryTimer = setTimeout(() => socket.connect(), 1500);
        return;
      }
      setError('This QR code was already used or has expired. Scan the latest QR code shown on the interview page.');
      setStatus('error');
    });

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisible);
      wakeLock?.release?.().catch(() => {});
      socket.disconnect();
      endAllCalls();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [token, interviewId, roomCode, acquireCameraStream]);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.25rem' }}>
      <div className="glass-card" style={{ width: '100%', maxWidth: '440px', padding: '1.5rem' }}>
        <div className="sc-row" style={{ marginBottom: '1rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(6, 182, 212, 0.14)', color: 'var(--color-cyan)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Smartphone size={20} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.1rem', margin: 0 }}>IntervAI Secondary Camera</h1>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 }}>Point this phone camera at your desk &amp; workspace.</p>
          </div>
        </div>

        <div className="sc-video-tile" style={{ marginBottom: '1rem' }}>
          <video ref={videoRef} autoPlay playsInline muted />
          <div className="sc-video-label">{facingMode === 'environment' ? 'Rear Camera' : 'Front Camera'}</div>
        </div>

        <div className="sc-between" style={{ marginBottom: '0.75rem' }}>
          <span className={`badge ${status === 'connected' ? 'badge-live' : status === 'error' ? 'badge-danger' : 'badge-upcoming'}`}>
            <Camera size={12} />
            {status === 'connected' ? 'Streaming to Interviewer' : status === 'ready' ? 'Connected — waiting for the interviewer' : status === 'connecting' ? 'Connecting...' : 'Error'}
          </span>
          <div className="sc-row">
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={handleSwitchCamera}>
              <SwitchCamera size={13} /> Switch Camera
            </button>
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => {
              const socket = socketRef.current;
              if (!socket) return;
              setError('');
              if (!socket.connected) socket.connect();
              else if (!streamRef.current?.getVideoTracks().some(t => t.readyState === 'live')) window.location.reload();
              else {
                setStatus('ready');
                socket.emit('dual-camera:join', { interviewId, roomCode });
              }
            }}>
              <RefreshCw size={13} /> Reconnect
            </button>
          </div>
        </div>

        {error && <div className="sc-error-banner" style={{ marginTop: '0.75rem' }}>{error}</div>}
        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '1rem', lineHeight: 1.5 }}>
          Keep this screen awake during the interview. Stream is encrypted peer-to-peer via WebRTC and automatically revoked when the interview ends.
        </p>
      </div>
    </div>
  );
}
