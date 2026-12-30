import { useEffect, useState } from 'react';
import { fetchDynamicIceServers, getEnvFallbackIceServers } from '../utils/iceServers';

const RETRY_MS = 6000;
const MAX_ATTEMPTS = 10;

/** Candidate: knows whether the phone is paired. Interviewer: also receives the phone's video. */
export function useDualCameraReceiver({ socket, interview, isCompany }) {
  const [secondaryStream, setSecondaryStream] = useState(null);
  const [isSecondaryCamActive, setIsSecondaryCamActive] = useState(false);

  const interviewId = interview?._id ? String(interview._id) : null;
  const roomCode = interview?.roomCode;
  const isCompanyInterview = Boolean(
    interview &&
      !interview.mockMode &&
      (isCompany ||
        interview.createdBy?.accountRole === 'COMPANY' ||
        interview.participants?.some((p) => p.role === 'COMPANY'))
  );

  useEffect(() => {
    if (!socket || !interviewId || !isCompanyInterview) return undefined;

    const queryPhone = () => socket.emit('dual-camera:query', { interviewId, roomCode });

    if (!isCompany) {
      const onStatus = ({ connected }) => setIsSecondaryCamActive(Boolean(connected));
      const onJoined = () => setIsSecondaryCamActive(true);
      const onLeft = () => setIsSecondaryCamActive(false);

      socket.on('dual-camera:status', onStatus);
      socket.on('dual-camera:joined', onJoined);
      socket.on('dual-camera:left', onLeft);
      socket.on('connect', queryPhone);
      queryPhone();

      return () => {
        socket.off('dual-camera:status', onStatus);
        socket.off('dual-camera:joined', onJoined);
        socket.off('dual-camera:left', onLeft);
        socket.off('connect', queryPhone);
      };
    }

    // One call = one peer connection to the phone. Messages carry its callId so late ones are ignored.
    let call = null;
    let announced = '';
    let retryTimer = null;
    let disposed = false;
    let iceServers = getEnvFallbackIceServers();
    const iceReady = fetchDynamicIceServers()
      .then((servers) => { iceServers = servers; })
      .catch(() => {});

    const hangUp = () => {
      clearTimeout(retryTimer);
      if (call) {
        call.pc.onconnectionstatechange = null;
        call.pc.ontrack = null;
        call.pc.onicecandidate = null;
        try { call.pc.close(); } catch { /* already closed */ }
      }
      call = null;
    };

    const callPhone = async (phoneSocketId, attempt = 1) => {
      hangUp();
      setSecondaryStream(null);
      const pc = new RTCPeerConnection({
        iceServers,
        ...(import.meta.env.VITE_ICE_TRANSPORT_POLICY === 'relay' ? { iceTransportPolicy: 'relay' } : {}),
      });
      const current = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, pc, pendingIce: [] };
      call = current;
      pc.addTransceiver('video', { direction: 'recvonly' });


      const retry = (delay) => {
        clearTimeout(retryTimer);
        if (attempt >= MAX_ATTEMPTS) return;
        retryTimer = setTimeout(() => {
          if (!disposed && call === current && (!current.live || pc.connectionState !== 'connected')) callPhone(phoneSocketId, attempt + 1);
        }, delay);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          if (current.live) clearTimeout(retryTimer);
          setIsSecondaryCamActive(true);
        } else if (pc.connectionState === 'failed') {
          setSecondaryStream(null);
          retry(500);
        } else if (pc.connectionState === 'disconnected') {
          retry(RETRY_MS);
        }
      };
      pc.ontrack = (event) => {
        const { track } = event;
        if (track.kind !== 'video') return;
        const show = () => {
          if (call !== current || track.muted || track.readyState !== 'live') return;
          current.live = true;
          clearTimeout(retryTimer);
          setSecondaryStream(new MediaStream([track]));
        };
        track.onunmute = show;
        track.onmute = track.onended = () => {
          if (call !== current) return;
          current.live = false;
          setSecondaryStream(null);
          retry(RETRY_MS);
        };
        show();
      };
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        socket.emit('dual-camera:ice-candidate', {
          interviewId, candidate: event.candidate, callId: current.id, targetSocketId: phoneSocketId,
        });
      };

      // Covers an offer that was lost, for example because this page had not joined the room yet
      retry(RETRY_MS);
      try {
        await pc.setLocalDescription(await pc.createOffer());
        if (disposed || call !== current) return;
        socket.emit('dual-camera:offer', {
          interviewId, sdp: pc.localDescription, callId: current.id, targetSocketId: phoneSocketId,
        });
      } catch (err) {
        if (call === current) console.warn('[DualCam WebRTC] Offer error:', err);
      }
    };

    const onJoined = async ({ socketId, connectedAt }) => {
      if (!socketId) return;
      setIsSecondaryCamActive(true);
      // The server announces the same phone several times; call it once per announcement
      const key = `${socketId}:${connectedAt}`;
      if (announced === key) return;
      announced = key;
      await Promise.race([iceReady, new Promise((resolve) => setTimeout(resolve, 1500))]);
      if (!disposed && announced === key) callPhone(socketId);
    };

    const onAnswer = async ({ sdp, callId }) => {
      const current = call;
      if (!current || callId !== current.id) return;
      try {
        await current.pc.setRemoteDescription(sdp);
        for (const candidate of current.pendingIce.splice(0)) await current.pc.addIceCandidate(candidate).catch(() => {});
      } catch (err) {
        console.warn('[DualCam WebRTC] Set answer error:', err);
      }
    };

    const onIce = async ({ candidate, callId }) => {
      const current = call;
      if (!current || !candidate || callId !== current.id) return;
      if (!current.pc.remoteDescription) current.pendingIce.push(candidate);
      else await current.pc.addIceCandidate(candidate).catch(() => {});
    };

    const onLeft = ({ socketId } = {}) => {
      if (socketId && !announced.startsWith(socketId + ':')) return;
      announced = '';
      hangUp();
      setIsSecondaryCamActive(false);
      setSecondaryStream(null);
    };

    const onStatus = ({ connected, socketId }) => {
      if (connected) setIsSecondaryCamActive(true);
      else onLeft({ socketId });
    };

    socket.on('dual-camera:joined', onJoined);
    socket.on('disconnect', onLeft);
    socket.on('dual-camera:answer', onAnswer);
    socket.on('dual-camera:ice-candidate', onIce);
    socket.on('dual-camera:status', onStatus);
    socket.on('dual-camera:left', onLeft);
    socket.on('connect', queryPhone);
    queryPhone();

    return () => {
      disposed = true;
      socket.off('dual-camera:joined', onJoined);
      socket.off('disconnect', onLeft);
      socket.off('dual-camera:answer', onAnswer);
      socket.off('dual-camera:ice-candidate', onIce);
      socket.off('dual-camera:status', onStatus);
      socket.off('dual-camera:left', onLeft);
      socket.off('connect', queryPhone);
      hangUp();
      setSecondaryStream(null);
    };
  }, [socket, interviewId, roomCode, isCompany, isCompanyInterview]);

  return { secondaryStream, isSecondaryCamActive };
}
