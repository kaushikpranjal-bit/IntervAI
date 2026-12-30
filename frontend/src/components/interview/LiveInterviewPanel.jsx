import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, MonitorUp, MonitorOff, Mic, MicOff, PhoneCall, RefreshCw, Smartphone, QrCode, Users } from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import QRCodeView from '../ui/QRCodeView';
import VideoTile from './VideoTile';

import { fetchDynamicIceServers, getEnvFallbackIceServers } from '../../utils/iceServers';

const INITIAL_ICE_SERVERS = getEnvFallbackIceServers();

// The browser also lists aliases of the system default; our own "Default" entry covers those.
const isRealDevice = (d) => d.deviceId !== 'default' && d.deviceId !== 'communications';

function DevicePicker({ icon: Icon, kind, devices, value, onChange }) {
  return (
    <label className="device-picker" title={`Choose ${kind}`}>
      <Icon size={15} />
      <select
        aria-label={`Select ${kind} device`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="language-select"
      >
        <option value="">Default {kind}</option>
        {devices.map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>{d.label || `${kind} ${i + 1}`}</option>
        ))}
      </select>
    </label>
  );
}

export default function LiveInterviewPanel({
  roomCode,
  interviewId = null,
  isCompany,
  isCompanyInterview = false,
  isCodingRoom = false,
  secondaryStream = null,
  isSecondaryCamActive = false,
  dualCamPairing = null,
  onMediaStatusChange,
  onRegisterMediaControls,
  onLocalStreamChange,
  onCandidateStreamChange,
}) {
  const { socket } = useSocket();
  const socketRef = useRef(socket);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);

  // Secondary Dual-Camera pairing state for candidate (provided centrally by InterviewRoomPage)
  const pairingUrl = dualCamPairing?.pairingUrl || '';
  const pairingMeta = dualCamPairing?.pairingMeta || { tunnelUrl: '', lanUrl: '' };
  const [showPairingModal, setShowPairingModal] = useState(false);

  // Dynamic ICE/TURN credentials & Media Device Selection
  const iceServersRef = useRef(INITIAL_ICE_SERVERS);
  const [videoDevices, setVideoDevices] = useState([]);
  const [audioDevices, setAudioDevices] = useState([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState('');
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState('');

  useEffect(() => {
    let active = true;
    fetchDynamicIceServers().then((servers) => {
      if (active && Array.isArray(servers) && servers.length > 0) {
        iceServersRef.current = servers;
      }
    });
    return () => { active = false; };
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      setVideoDevices(devices.filter((d) => d.kind === 'videoinput' && isRealDevice(d)));
      setAudioDevices(devices.filter((d) => d.kind === 'audioinput' && isRealDevice(d)));
    } catch {
      // Ignore enumerateDevices failures
    }
  }, []);

  // Local media refs
  const localVideo = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);

  // Multi-peer mesh map: key = socketId -> peer object
  const peersRef = useRef(new Map());
  const [peers, setPeers] = useState([]);

  // Component UI state
  const [camera, setCamera] = useState(false);
  const [mic, setMic] = useState(false);
  const [screen, setScreen] = useState(false);
  const [error, setError] = useState('');

  // Parent callback refs
  const onMediaStatusChangeRef = useRef(onMediaStatusChange);
  useEffect(() => {
    onMediaStatusChangeRef.current = onMediaStatusChange;
  });

  const onRegisterMediaControlsRef = useRef(onRegisterMediaControls);
  useEffect(() => {
    onRegisterMediaControlsRef.current = onRegisterMediaControls;
  });

  const onLocalStreamChangeRef = useRef(onLocalStreamChange);
  useEffect(() => {
    onLocalStreamChangeRef.current = onLocalStreamChange;
  });

  // Synchronize React state with peersRef
  const syncPeersState = useCallback(() => {
    const list = Array.from(peersRef.current.values()).map((p) => ({
      socketId: p.socketId,
      userName: p.userName || 'Participant',
      role: p.role || 'STUDENT',
      cameraStream: p.cameraStream,
      screenStream: p.screenStream,
      screenVisible: Boolean(p.screenVisible || p.screenStream?.getVideoTracks().length > 0),
      hasVideo: Boolean(p.hasVideo && p.cameraStream?.getVideoTracks().some((t) => t.readyState === 'live')),
      hasAudio: Boolean(p.hasAudio && p.cameraStream?.getAudioTracks().some((t) => t.readyState === 'live')),
    }));
    setPeers(list);
  }, []);

  // Helper to reliably attach and play any MediaStream on a video element
  const playMediaElement = useCallback((mediaEl, stream) => {
    if (!mediaEl || !stream) return;
    const hasLiveTracks = stream.getTracks().some((t) => t.readyState === 'live');
    if (!hasLiveTracks) return;

    if (mediaEl.srcObject !== stream) {
      mediaEl.srcObject = stream;
    }

    const playPromise = mediaEl.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        console.warn('[WebRTC] Autoplay deferred until user interaction:', err?.message || err);
        const unlock = () => {
          mediaEl.play().catch(() => {});
          window.removeEventListener('click', unlock);
          window.removeEventListener('touchstart', unlock);
          window.removeEventListener('keydown', unlock);
        };
        window.addEventListener('click', unlock, { once: true });
        window.addEventListener('touchstart', unlock, { once: true });
        window.addEventListener('keydown', unlock, { once: true });
      });
    }
  }, []);

  // Deterministic Offerer identification for any peer pair (prevents collisions)
  const shouldInitiateOffer = useCallback((targetSocketId) => {
    const myId = socketRef.current?.id || '';
    if (myId && targetSocketId && myId !== targetSocketId) {
      return myId < targetSocketId;
    }
    return Boolean(isCompany);
  }, [isCompany]);

  const mediaMetadata = useCallback(() => ({
    cameraStreamId: localStreamRef.current?.id || null,
    screenStreamId: screenStreamRef.current?.id || null,
    screenTrackId: screenStreamRef.current?.getVideoTracks()[0]?.id || null,
  }), []);

  // Attach local tracks to a peer. Transceivers are only created while preparing an offer:
  // the answering side must reuse the ones from the remote offer, otherwise its media is never sent.
  const syncTracksToPeer = useCallback((peer, { offering = false } = {}) => {
    const pc = peer?.pc;
    if (!pc || pc.signalingState === 'closed') return;
    if (!offering && !pc.remoteDescription) return;

    const local = localStreamRef.current;
    const audioTrack = local?.getAudioTracks()[0];
    const videoTrack = local?.getVideoTracks()[0];

    // Audio Transceiver & Sender
    const audioTransceiver = pc.getTransceivers().find(
      (t) => t.receiver?.track?.kind === 'audio' || t.sender?.track?.kind === 'audio'
    );
    if (audioTransceiver) {
      if (audioTrack && audioTransceiver.sender.track !== audioTrack) {
        audioTransceiver.sender.replaceTrack(audioTrack).catch(() => {});
        audioTransceiver.sender.setStreams?.(local);
      }
      audioTransceiver.direction = audioTrack ? 'sendrecv' : 'recvonly';
      peer.audioSender = audioTransceiver.sender;
    } else if (audioTrack) {
      try {
        peer.audioSender = pc.addTrack(audioTrack, local);
      } catch (e) {
        console.warn('[WebRTC] addTrack audio:', e);
      }
    } else {
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch (_) {}
    }

    // Video Transceiver & Sender
    const videoTransceiver = pc.getTransceivers().find(
      (t) => (t.receiver?.track?.kind === 'video' || t.sender?.track?.kind === 'video') && t.sender !== peer.screenSender
    );
    if (videoTransceiver) {
      if (videoTrack && videoTransceiver.sender.track !== videoTrack) {
        videoTransceiver.sender.replaceTrack(videoTrack).catch(() => {});
        videoTransceiver.sender.setStreams?.(local);
      }
      videoTransceiver.direction = videoTrack ? 'sendrecv' : 'recvonly';
      peer.cameraSender = videoTransceiver.sender;
    } else if (videoTrack) {
      try {
        peer.cameraSender = pc.addTrack(videoTrack, local);
      } catch (e) {
        console.warn('[WebRTC] addTrack video:', e);
      }
    } else {
      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
      } catch (_) {}
    }

    // Screen Sender if local screen sharing is active
    const screenTrack = screenStreamRef.current?.getVideoTracks()[0];
    if (screenTrack) {
      const existingScreen = pc.getSenders().find((s) => s.track === screenTrack);
      if (existingScreen) {
        peer.screenSender = existingScreen;
      } else {
        try {
          peer.screenSender = pc.addTrack(screenTrack, screenStreamRef.current);
          // A new track needs an offer from this side
          if (!offering) peer.needsOffer = true;
        } catch (e) {
          console.warn('[WebRTC] addTrack screen:', e);
        }
      }
    } else if (peer.screenSender) {
      try {
        pc.removeTrack(peer.screenSender);
      } catch (_) {}
      peer.screenSender = null;
    }
  }, []);

  // Sync tracks across all connected peers in mesh
  const syncTracksToAllPeers = useCallback(() => {
    for (const peer of peersRef.current.values()) {
      syncTracksToPeer(peer);
    }
  }, [syncTracksToPeer]);

  // Flush queued ICE candidates for a peer
  const drainPendingIceCandidates = useCallback(async (peer) => {
    if (!peer?.pc || !peer.pendingIceCandidates) return;
    const pending = peer.pendingIceCandidates.splice(0);
    for (const candidate of pending) {
      if (!candidate?.candidate) continue;
      try {
        await peer.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('[WebRTC] Queued ICE candidate rejected for peer:', peer.socketId, err?.message || err);
      }
    }
  }, []);

  // Create or retrieve peer object for a given remote socketId
  const getOrCreatePeer = useCallback((targetSocketId, userName, role) => {
    if (!targetSocketId) return null;
    if (peersRef.current.has(targetSocketId)) {
      const existing = peersRef.current.get(targetSocketId);
      if (userName) existing.userName = userName;
      if (role) existing.role = role;
      return existing;
    }

    console.log('[WebRTC Multi-Peer] Creating peer connection for target:', targetSocketId, userName, role);
    const cameraStream = new MediaStream();
    const screenStream = new MediaStream();
    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });

    const peer = {
      socketId: targetSocketId,
      userName: userName || 'Participant',
      role: role || 'STUDENT',
      pc,
      cameraStream,
      screenStream,
      screenVisible: false,
      hasVideo: false,
      hasAudio: false,
      pendingIceCandidates: [],
      queue: Promise.resolve(),
      needsOffer: false,
      offerTimer: null,
      offerRetries: 0,
      cameraSender: null,
      audioSender: null,
      screenSender: null,
      mediaMap: { cameraStreamId: null, screenStreamId: null, screenTrackId: null },
      screenInfo: { active: false, streamId: null, trackId: null },
      audioElement: null,
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socketRef.current && roomCode) {
        const candidateData = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate;
        socketRef.current.emit('webrtc:ice-candidate', {
          roomId: roomCode.toUpperCase(),
          targetSocketId,
          candidate: candidateData,
        });
      }
    };

    pc.ontrack = (event) => {
      const track = event.track;
      if (!track) return;
      console.log(`[WebRTC Multi-Peer] Received remote track (${track.kind}) from peer:`, targetSocketId);

      if (track.kind === 'audio') {
        if (!peer.cameraStream.getAudioTracks().some((t) => t.id === track.id)) {
          peer.cameraStream.addTrack(track);
        }
        peer.hasAudio = true;

        // Ensure audio element is playing this peer's audio
        try {
          if (!peer.audioElement) {
            const audioEl = new Audio();
            audioEl.autoplay = true;
            audioEl.volume = 1.0;
            audioEl.muted = false;
            audioEl.srcObject = new MediaStream([track]);
            audioEl.play().catch((err) => {
              console.warn('[WebRTC] Audio autoPlay blocked for peer:', targetSocketId, err?.message);
              const unlock = () => {
                audioEl.play().catch(() => {});
                window.removeEventListener('click', unlock);
                window.removeEventListener('touchstart', unlock);
              };
              window.addEventListener('click', unlock, { once: true });
              window.addEventListener('touchstart', unlock, { once: true });
            });
            peer.audioElement = audioEl;
          } else {
            peer.audioElement.srcObject = new MediaStream(peer.cameraStream.getAudioTracks());
            peer.audioElement.play().catch(() => {});
          }
        } catch (_) {}

        syncPeersState();
        return;
      }

      // Track is video
      const streamId = event.streams?.[0]?.id;
      const screenInfo = peer.screenInfo;
      const mapping = peer.mediaMap;
      const hasLiveCamera = peer.cameraStream.getVideoTracks().some((t) => t.readyState === 'live');

      const isScreenTrack =
        Boolean(screenInfo.active) &&
        (
          (screenInfo.trackId && screenInfo.trackId === track.id) ||
          (screenInfo.streamId && screenInfo.streamId === streamId) ||
          (mapping.screenTrackId && mapping.screenTrackId === track.id) ||
          (mapping.screenStreamId && mapping.screenStreamId === streamId) ||
          /screen|window|display|monitor|web-contents/i.test(track.label || '') ||
          hasLiveCamera
        );

      if (isScreenTrack) {
        console.log('[WebRTC Multi-Peer] Assigned track to screenStream for:', targetSocketId);
        if (!peer.screenStream.getVideoTracks().some((t) => t.id === track.id)) {
          peer.screenStream.addTrack(track);
        }
        peer.screenVisible = true;
      } else {
        console.log('[WebRTC Multi-Peer] Assigned track to cameraStream for:', targetSocketId);
        if (!peer.cameraStream.getVideoTracks().some((t) => t.id === track.id)) {
          peer.cameraStream.addTrack(track);
        }
        peer.hasVideo = true;
      }

      track.onended = () => {
        console.log('[WebRTC Multi-Peer] Remote track ended for peer:', targetSocketId, track.kind);
        if (isScreenTrack) {
          peer.screenStream.removeTrack(track);
          if (peer.screenStream.getVideoTracks().length === 0) {
            peer.screenVisible = false;
          }
        } else {
          peer.cameraStream.removeTrack(track);
          if (peer.cameraStream.getVideoTracks().length === 0) {
            peer.hasVideo = false;
          }
        }
        syncPeersState();
      };

      syncPeersState();
    };

    pc.onconnectionstatechange = () => {
      console.log(`[WebRTC Multi-Peer] Peer ${targetSocketId} connection state:`, pc.connectionState);
      if (pc.connectionState === 'connected') {
        setError('');
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        console.warn(`[WebRTC Multi-Peer] Peer ${targetSocketId} connection ${pc.connectionState}. Attempting ICE restart...`);
        if (typeof pc.restartIce === 'function') {
          try { pc.restartIce(); } catch {}
        }
        renegotiateWithPeer(peer);
      }
      syncPeersState();
    };

    peersRef.current.set(targetSocketId, peer);
    syncPeersState();
    return peer;
  }, [roomCode, syncPeersState]);

  // Remove peer and clean up resources
  const removePeer = useCallback((socketId) => {
    if (!socketId || !peersRef.current.has(socketId)) return;
    console.log('[WebRTC Multi-Peer] Removing peer:', socketId);
    const peer = peersRef.current.get(socketId);
    clearTimeout(peer.offerTimer);
    try {
      peer.pc.close();
    } catch (_) {}
    if (peer.audioElement) {
      try {
        peer.audioElement.pause();
        peer.audioElement.srcObject = null;
      } catch (_) {}
    }
    peersRef.current.delete(socketId);
    syncPeersState();
  }, [syncPeersState]);

  // Run signaling steps for one peer strictly in order, so offers, answers and candidates never overlap
  const enqueue = useCallback((peer, task) => {
    const run = peer.queue.then(async () => {
      if (peersRef.current.get(peer.socketId) !== peer || peer.pc.signalingState === 'closed') return;
      await task();
    }).catch((err) => {
      console.warn('[WebRTC Multi-Peer] Signaling step failed for:', peer.socketId, err?.message || err);
    });
    peer.queue = run;
    return run;
  }, []);

  // Send SDP offer to targeted peer (requests made while one is in progress are merged into the next offer)
  const sendOfferToPeer = useCallback((targetSocketId) => {
    if (!targetSocketId || !socketRef.current || !roomCode) return undefined;
    const peer = getOrCreatePeer(targetSocketId);
    if (!peer) return undefined;
    peer.needsOffer = true;

    return enqueue(peer, async () => {
      const { pc } = peer;
      if (!peer.needsOffer || pc.signalingState !== 'stable') return;
      peer.needsOffer = false;

      syncTracksToPeer(peer, { offering: true });
      await pc.setLocalDescription(await pc.createOffer());
      socketRef.current?.emit('webrtc:offer', {
        roomId: roomCode.toUpperCase(),
        targetSocketId,
        sdp: pc.localDescription,
        media: mediaMetadata(),
      });

      // If the other side never answers (page still loading, lost message), take the offer back and retry
      clearTimeout(peer.offerTimer);
      peer.offerTimer = setTimeout(() => {
        if (peer.offerRetries >= 5) return;
        enqueue(peer, async () => {
          if (pc.signalingState !== 'have-local-offer') return;
          peer.offerRetries += 1;
          await pc.setLocalDescription({ type: 'rollback' });
          sendOfferToPeer(targetSocketId);
        });
      }, 4000);
    });
  }, [enqueue, getOrCreatePeer, mediaMetadata, roomCode, syncTracksToPeer]);

  // Ask for a fresh negotiation. Before the first one, only the chosen side sends the offer.
  const renegotiateWithPeer = useCallback((peer) => {
    if (shouldInitiateOffer(peer.socketId) || peer.pc.remoteDescription) {
      sendOfferToPeer(peer.socketId);
    } else {
      socketRef.current?.emit('webrtc:request-offer', {
        roomId: roomCode?.toUpperCase(),
        targetSocketId: peer.socketId,
      });
    }
  }, [roomCode, sendOfferToPeer, shouldInitiateOffer]);

  // Handle incoming offer from another participant
  const handleOffer = useCallback(({ sdp, senderSocketId, senderRole, senderName, media }, isRetry = false) => {
    if (!socketRef.current || !sdp || !senderSocketId) return;
    const peer = getOrCreatePeer(senderSocketId, senderName, senderRole);
    if (!peer) return;

    enqueue(peer, async () => {
      const { pc } = peer;
      if (pc.signalingState === 'have-local-offer') {
        // Both sides offered at once: one side wins, the other drops its offer and sends it again afterwards
        if (shouldInitiateOffer(senderSocketId)) return;
        await pc.setLocalDescription({ type: 'rollback' });
        peer.needsOffer = true;
      }
      if (media) peer.mediaMap = media;

      try {
        await pc.setRemoteDescription(sdp);
      } catch (err) {
        if (isRetry) throw err;
        // The other side restarted its connection: start clean on this side too
        removePeer(senderSocketId);
        handleOffer({ sdp, senderSocketId, senderRole, senderName, media }, true);
        return;
      }
      clearTimeout(peer.offerTimer);
      await drainPendingIceCandidates(peer);
      syncTracksToPeer(peer);
      await pc.setLocalDescription(await pc.createAnswer());

      socketRef.current?.emit('webrtc:answer', {
        roomId: roomCode?.toUpperCase(),
        targetSocketId: senderSocketId,
        sdp: pc.localDescription,
        media: mediaMetadata(),
      });
      syncPeersState();
      if (peer.needsOffer) sendOfferToPeer(senderSocketId);
    });
  }, [drainPendingIceCandidates, enqueue, getOrCreatePeer, mediaMetadata, removePeer, roomCode, sendOfferToPeer, shouldInitiateOffer, syncPeersState, syncTracksToPeer]);

  // Handle incoming answer
  const handleAnswer = useCallback(({ sdp, senderSocketId, media }) => {
    const peer = peersRef.current.get(senderSocketId);
    if (!sdp || !peer) return;

    enqueue(peer, async () => {
      if (peer.pc.signalingState !== 'have-local-offer') return;
      if (media) peer.mediaMap = media;
      await peer.pc.setRemoteDescription(sdp);
      clearTimeout(peer.offerTimer);
      peer.offerRetries = 0;
      await drainPendingIceCandidates(peer);
      syncPeersState();
      if (peer.needsOffer) sendOfferToPeer(senderSocketId);
    });
  }, [drainPendingIceCandidates, enqueue, sendOfferToPeer, syncPeersState]);

  // Handle incoming ICE candidate
  const handleIceCandidate = useCallback(({ candidate, senderSocketId }) => {
    const peer = peersRef.current.get(senderSocketId);
    if (!candidate?.candidate || !peer) return;

    enqueue(peer, async () => {
      if (!peer.pc.remoteDescription) {
        peer.pendingIceCandidates.push(candidate);
        return;
      }
      await peer.pc.addIceCandidate(candidate);
    });
  }, [enqueue]);

  // Connection recovery across all peers
  const recoverConnections = useCallback(() => {
    console.log('[WebRTC Multi-Peer] Recovering all peer connections...');
    setError('');
    syncTracksToAllPeers();
    for (const peer of peersRef.current.values()) {
      if (typeof peer.pc?.restartIce === 'function') {
        try { peer.pc.restartIce(); } catch {}
      }
      renegotiateWithPeer(peer);
    }
  }, [renegotiateWithPeer, syncTracksToAllPeers]);

  // Main Socket listeners for Multi-Peer WebRTC Mesh
  useEffect(() => {
    if (!socket || !roomCode) return undefined;
    const room = roomCode.toUpperCase();
    console.log('[WebRTC Multi-Peer] Activating socket listeners for room:', room);

    const onOffer = (data) => handleOffer(data);
    const onAnswer = (data) => handleAnswer(data);
    const onIce = (data) => handleIceCandidate(data);

    const onRoomState = ({ participants }) => {
      console.log('[WebRTC Multi-Peer] Received room-state participants:', participants);
      if (!Array.isArray(participants)) return;
      const myId = socket.id;

      participants.forEach((p) => {
        if (!p.socketId || p.socketId === myId) return;
        renegotiateWithPeer(getOrCreatePeer(p.socketId, p.userName, p.role));
      });
    };

    const onUserJoined = ({ socketId, userName, role }) => {
      console.log('[WebRTC Multi-Peer] New user joined room:', userName, socketId, role);
      if (!socketId || socketId === socket.id) return;
      renegotiateWithPeer(getOrCreatePeer(socketId, userName, role));
    };

    const onOfferRequest = ({ requesterSocketId }) => {
      console.log('[WebRTC Multi-Peer] Received offer request from:', requesterSocketId);
      if (requesterSocketId && requesterSocketId !== socket.id) {
        renegotiateWithPeer(getOrCreatePeer(requesterSocketId));
      }
    };

    const onUserLeft = ({ socketId }) => {
      console.log('[WebRTC Multi-Peer] User left room:', socketId);
      removePeer(socketId);
    };

    const onScreenShare = ({ sharing, streamId, trackId, senderSocketId }) => {
      console.log('[WebRTC Multi-Peer] Screen share update:', { sharing, streamId, trackId, senderSocketId });
      if (senderSocketId && peersRef.current.has(senderSocketId)) {
        const peer = peersRef.current.get(senderSocketId);
        peer.screenInfo = { active: Boolean(sharing), streamId, trackId };
        peer.screenVisible = Boolean(sharing);
        if (!sharing) {
          peer.screenStream.getTracks().forEach((t) => {
            t.stop();
            peer.screenStream.removeTrack(t);
          });
        }
      }
      syncPeersState();
    };

    const onRoomError = ({ message }) => setError(message || 'Unable to join interview media room.');

    socket.on('room-state', onRoomState);
    socket.on('user-joined', onUserJoined);
    socket.on('user-left', onUserLeft);
    socket.on('webrtc:offer', onOffer);
    socket.on('webrtc:answer', onAnswer);
    socket.on('webrtc:ice-candidate', onIce);
    socket.on('webrtc:request-offer', onOfferRequest);
    socket.on('webrtc:screen-share', onScreenShare);
    socket.on('room:error', onRoomError);

    // Initial broadcast request for any already joined peers
    socket.emit('webrtc:request-offer', { roomId: room });

    return () => {
      console.log('[WebRTC Multi-Peer] Cleaning up socket listeners for room:', room);
      socket.off('room-state', onRoomState);
      socket.off('user-joined', onUserJoined);
      socket.off('user-left', onUserLeft);
      socket.off('webrtc:offer', onOffer);
      socket.off('webrtc:answer', onAnswer);
      socket.off('webrtc:ice-candidate', onIce);
      socket.off('webrtc:request-offer', onOfferRequest);
      socket.off('webrtc:screen-share', onScreenShare);
      socket.off('room:error', onRoomError);

      for (const peer of peersRef.current.values()) {
        clearTimeout(peer.offerTimer);
        try { peer.pc.close(); } catch (_) {}
        if (peer.audioElement) {
          try { peer.audioElement.pause(); peer.audioElement.srcObject = null; } catch (_) {}
        }
      }
      peersRef.current.clear();
      setPeers([]);
    };
  }, [getOrCreatePeer, handleAnswer, handleIceCandidate, handleOffer, removePeer, renegotiateWithPeer, roomCode, socket, syncPeersState]);

  // Clean up media tracks on unmount
  useEffect(() => () => {
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  // Guarantee local video attachment on update
  useEffect(() => {
    if (localVideo.current && localStreamRef.current) {
      playMediaElement(localVideo.current, localStreamRef.current);
    }
  }, [camera, playMediaElement]);

  // Start local webcam and microphone
  const startMedia = useCallback(async () => {
    try {
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera/microphone is blocked by your browser.');
      }

      let stream = localStreamRef.current;
      const hasLiveTracks = stream && stream.getTracks().some((t) => t.readyState === 'live');
      if (!stream || !hasLiveTracks) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch (avErr) {
          console.warn('[WebRTC] Ideal AV failed, retrying standard { video: true, audio: true }...', avErr);
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
          } catch (basicErr) {
            console.warn('[WebRTC] Standard AV failed, retrying video then audio...', basicErr);
            try {
              stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            } catch (_) {
              stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
            }
          }
        }
      }
      localStreamRef.current = stream;

      stream.getVideoTracks().forEach((track) => {
        track.enabled = true;
      });
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });

      setCamera(Boolean(stream.getVideoTracks().length));
      setMic(Boolean(stream.getAudioTracks().length));
      refreshDevices();

      // Share local stream with parent for AI proctoring
      if (onLocalStreamChangeRef.current) {
        onLocalStreamChangeRef.current(stream);
      }

      if (localVideo.current) {
        playMediaElement(localVideo.current, stream);
      }

      // Propagate tracks to all active peer connections and renegotiate
      syncTracksToAllPeers();
      for (const peer of peersRef.current.values()) {
        renegotiateWithPeer(peer);
      }
    } catch (err) {
      console.error('[WebRTC] startMedia error:', err);
      setError(
        err?.name === 'NotAllowedError'
          ? 'Camera/microphone permission was denied. Please allow permissions in your browser address bar and retry.'
          : err.message || 'Unable to access camera and microphone.'
      );
    }
  }, [playMediaElement, renegotiateWithPeer, syncTracksToAllPeers]);

  // Automatically start media on mount
  useEffect(() => {
    startMedia();
  }, [startMedia]);

  const switchDevice = useCallback(async (kind, deviceId) => {
    try {
      const constraints = kind === 'video'
        ? { video: { deviceId: { exact: deviceId } }, audio: false }
        : { video: false, audio: { deviceId: { exact: deviceId } } };
      const newStream = await navigator.mediaDevices.getUserMedia(constraints);
      const newTrack = kind === 'video' ? newStream.getVideoTracks()[0] : newStream.getAudioTracks()[0];
      if (!newTrack) return;

      if (localStreamRef.current) {
        const oldTracks = kind === 'video'
          ? localStreamRef.current.getVideoTracks()
          : localStreamRef.current.getAudioTracks();
        oldTracks.forEach((t) => {
          localStreamRef.current.removeTrack(t);
          t.stop();
        });
        localStreamRef.current.addTrack(newTrack);
      } else {
        localStreamRef.current = newStream;
      }

      if (kind === 'video') {
        setSelectedVideoDeviceId(deviceId);
        setCamera(true);
        if (localVideo.current) playMediaElement(localVideo.current, localStreamRef.current);
      } else {
        setSelectedAudioDeviceId(deviceId);
        setMic(true);
      }

      syncTracksToAllPeers();
      if (onLocalStreamChangeRef.current) {
        onLocalStreamChangeRef.current(localStreamRef.current);
      }
    } catch (err) {
      setError(`Unable to switch ${kind} device: ${err.message}`);
    }
  }, [playMediaElement, syncTracksToAllPeers]);

  const toggleCamera = useCallback(async () => {
    if (!localStreamRef.current) return startMedia();
    const next = !camera;
    localStreamRef.current.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCamera(next);
    if (!next && !isCompany && isCompanyInterview && interviewId) {
      socketRef.current?.emit('monitoring:violation', {
        interviewId,
        violationType: 'CAMERA_OFF',
        severity: 'HIGH',
        metadata: { reason: 'Candidate turned off primary camera' },
      });
    }
  }, [camera, startMedia, isCompany, isCompanyInterview, interviewId]);

  const toggleMic = useCallback(async () => {
    if (!localStreamRef.current) return startMedia();
    const next = !mic;
    localStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setMic(next);
    if (!next && !isCompany && isCompanyInterview && interviewId) {
      socketRef.current?.emit('monitoring:violation', {
        interviewId,
        violationType: 'MIC_OFF',
        severity: 'MEDIUM',
        metadata: { reason: 'Candidate muted microphone' },
      });
    }
  }, [mic, startMedia, isCompany, isCompanyInterview, interviewId]);

  const stopScreenShare = useCallback(() => {
    screenStreamRef.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    screenStreamRef.current = null;

    for (const peer of peersRef.current.values()) {
      if (peer.screenSender && peer.pc) {
        try { peer.pc.removeTrack(peer.screenSender); } catch (_) {}
        peer.screenSender = null;
      }
    }
    setScreen(false);

    socketRef.current?.emit('webrtc:screen-share', {
      roomId: roomCode?.toUpperCase(),
      sharing: false,
    });

    for (const peer of peersRef.current.values()) {
      if (typeof peer.pc?.restartIce === 'function') {
        try { peer.pc.restartIce(); } catch {}
      }
      renegotiateWithPeer(peer);
    }
  }, [roomCode, renegotiateWithPeer]);

  const shareScreen = useCallback(async () => {
    try {
      setError('');
      if (screen) {
        stopScreenShare();
        return;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Screen sharing is not supported by this browser or blocked over HTTP.');
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('No screen video track was provided by the browser.');

      track.onended = () => stopScreenShare();
      setScreen(true);

      console.log('[WebRTC Multi-Peer] Screen sharing active. Emitting webrtc:screen-share');
      socketRef.current?.emit('webrtc:screen-share', {
        roomId: roomCode?.toUpperCase(),
        sharing: true,
        streamId: stream.id,
        trackId: track.id,
      });

      for (const peer of peersRef.current.values()) {
        renegotiateWithPeer(peer);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err.message || 'Unable to start screen sharing.');
    }
  }, [roomCode, screen, renegotiateWithPeer, stopScreenShare]);

  // Report media telemetry to parent RoomHeader
  const hasConnectedPeers = peers.length > 0;
  useEffect(() => {
    onMediaStatusChangeRef.current?.({
      camera,
      mic,
      screen,
      connected: hasConnectedPeers,
      remoteScreenVisible: peers.some((p) => p.screenVisible),
    });
  }, [camera, mic, screen, hasConnectedPeers, peers]);

  // Register controls for toolbar invocation
  useEffect(() => {
    onRegisterMediaControlsRef.current?.({
      toggleCamera,
      toggleMic,
      shareScreen,
      startMedia,
    });
  }, [toggleCamera, toggleMic, shareScreen, startMedia]);

  const hasLocalCamera = Boolean(
    camera && localStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Screen sharing peers
  const screenSharers = peers.filter((p) => Boolean(p.screenVisible || p.screenStream?.getVideoTracks().length > 0));

  // Differentiate: Company interviews are strictly 1-on-1 between the Interviewer and Candidate
  const isOneOnOne = Boolean(isCompanyInterview || !isCodingRoom);

  // 1-on-1 remote peer reference for standard interviews
  const remotePeer = peers.find((p) => p.hasVideo) || peers[0] || null;
  const hasRemoteVideo = Boolean(
    remotePeer?.hasVideo && remotePeer?.cameraStream?.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Mirror the same candidate camera used by Media. The monitor never owns the tracks.
  const candidateStream = isCompany
    ? (hasRemoteVideo ? remotePeer.cameraStream : null)
    : (hasLocalCamera ? localStreamRef.current : null);
  useEffect(() => {
    onCandidateStreamChange?.(candidateStream);
    return () => onCandidateStreamChange?.(null);
  }, [candidateStream, onCandidateStreamChange]);

  return (
    <section style={{ background: 'rgba(var(--panel), 0.9)', border: '1px solid var(--border-glass)', borderRadius: '12px', overflow: 'hidden', color: 'var(--text-primary)' }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Camera size={14} color="var(--accent-cyan)" />
          <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
            {isOneOnOne ? 'Live Interview Media' : 'Shared Coding Room Media'}
          </span>
          {!isOneOnOne && peers.length > 0 && (
            <span className="badge badge-info" style={{ fontSize: '0.68rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Users size={11} />
              <span>{peers.length + 1} active</span>
            </span>
          )}
        </div>
        <span style={{ fontSize: '0.72rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px', color: hasConnectedPeers ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: hasConnectedPeers ? 'var(--accent-emerald)' : 'var(--text-muted)' }} />
          <span>
            {isOneOnOne
              ? (hasConnectedPeers ? 'Peer Connected' : 'Waiting for peer...')
              : (hasConnectedPeers ? `${peers.length} Peer${peers.length > 1 ? 's' : ''} Connected` : 'Waiting for participants...')}
          </span>
        </span>
      </div>

      <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {!isOneOnOne ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
            {/* Tile 1: You */}
            <VideoTile name="Your camera" active={hasLocalCamera}>
              <video
                ref={(el) => {
                  localVideo.current = el;
                  if (el && localStreamRef.current) playMediaElement(el, localStreamRef.current);
                }}
                autoPlay
                playsInline
                muted
              />
              {!hasLocalCamera && (
                <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '8px', textAlign: 'center', background: 'rgba(var(--panel), 0.92)' }}>
                  <CameraOff size={15} color="var(--text-muted)" style={{ marginBottom: '4px' }} />
                  <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Your camera is off</span>
                </div>
              )}
              <span style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 20, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px' }}>
                You ({isCompany ? 'Interviewer' : 'Participant'})
              </span>
            </VideoTile>

            {/* Dynamic Remote Participant Tiles */}
            {peers.map((peer) => {
              const hasPeerCam = Boolean(
                peer.hasVideo && peer.cameraStream?.getVideoTracks().some((t) => t.readyState === 'live')
              );
              const roleLabel = peer.role === 'COMPANY' ? 'Interviewer' : 'Peer';

              return (
                <VideoTile
                  key={peer.socketId}
                  name={peer.userName || roleLabel}
                  active={hasPeerCam}
                >
                  <video
                    ref={(el) => {
                      if (el && peer.cameraStream) playMediaElement(el, peer.cameraStream);
                    }}
                    autoPlay
                    playsInline
                    muted={false}
                      />
                  {!hasPeerCam && (
                    <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '8px', textAlign: 'center', background: 'rgba(var(--panel), 0.92)' }}>
                      <CameraOff size={15} color="var(--text-muted)" style={{ marginBottom: '4px' }} />
                      <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {peer.userName || roleLabel}&apos;s camera is off
                      </span>
                    </div>
                  )}
                  <span style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 20, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px' }}>
                    {peer.userName ? `${peer.userName} (${roleLabel})` : roleLabel}
                  </span>
                </VideoTile>
              );
            })}

            {peers.length === 0 && (
              <div style={{ position: 'relative', width: '100%', height: '165px', borderRadius: '8px', border: '1px dashed var(--border-glass)', background: 'rgba(var(--ink), 0.02)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '12px', textAlign: 'center' }}>
                <Users size={18} color="var(--text-muted)" style={{ marginBottom: '6px' }} />
                <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-primary)' }}>Waiting for peers</span>
                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Share Room Code <strong style={{ color: 'var(--accent-cyan)' }}>{roomCode}</strong>
                </span>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
            {/* Tile 1: Candidate */}
            <VideoTile name="Candidate camera" active={isCompany ? hasRemoteVideo : hasLocalCamera}>
              <video
                ref={(el) => {
                  if (isCompany) {
                    if (el && remotePeer?.cameraStream) playMediaElement(el, remotePeer.cameraStream);
                  } else {
                    localVideo.current = el;
                    if (el && localStreamRef.current) playMediaElement(el, localStreamRef.current);
                  }
                }}
                autoPlay
                playsInline
                muted={!isCompany}
              />
              {(isCompany ? !hasRemoteVideo : !hasLocalCamera) && (
                <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '8px', textAlign: 'center', background: 'rgba(var(--panel), 0.92)' }}>
                  <CameraOff size={15} color="var(--text-muted)" style={{ marginBottom: '4px' }} />
                  <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    {isCompany ? 'Waiting for candidate camera...' : 'Your camera is off'}
                  </span>
                </div>
              )}
              <span style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 20, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px' }}>
                {isCompany ? (remotePeer?.userName || 'Candidate') : 'You (Candidate)'}
              </span>
            </VideoTile>

            {/* Tile 2: Interviewer */}
            <VideoTile name="Interviewer camera" active={isCompany ? hasLocalCamera : hasRemoteVideo}>
              <video
                ref={(el) => {
                  if (isCompany) {
                    localVideo.current = el;
                    if (el && localStreamRef.current) playMediaElement(el, localStreamRef.current);
                  } else if (el && remotePeer?.cameraStream) {
                    playMediaElement(el, remotePeer.cameraStream);
                  }
                }}
                autoPlay
                playsInline
                muted={isCompany}
              />
              {(isCompany ? !hasLocalCamera : !hasRemoteVideo) && (
                <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '8px', textAlign: 'center', background: 'rgba(var(--panel), 0.92)' }}>
                  <CameraOff size={15} color="var(--text-muted)" style={{ marginBottom: '4px' }} />
                  <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    {isCompany ? 'Your camera is off' : 'Waiting for interviewer camera...'}
                  </span>
                </div>
              )}
              <span style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 20, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px' }}>
                {isCompany ? 'You (Interviewer)' : (remotePeer?.userName || 'Interviewer')}
              </span>
            </VideoTile>
          </div>
        )}

        {/* Candidate Secondary Desk Cam */}
        {isCompany && (
          <VideoTile name="Candidate desk camera" active={Boolean(isSecondaryCamActive && secondaryStream)}>
            <video
              ref={(el) => {
                if (el) {
                  if (secondaryStream && el.srcObject !== secondaryStream) el.srcObject = secondaryStream;
                  if (secondaryStream) el.play().catch(() => {});
                }
              }}
              autoPlay
              playsInline
              muted
              style={{ opacity: isSecondaryCamActive && secondaryStream ? 1 : 0, transition: 'opacity 0.25s' }}
            />
            {(!isSecondaryCamActive || !secondaryStream) && (
              <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '12px', textAlign: 'center', background: 'rgba(var(--panel), 0.92)' }}>
                <Smartphone size={18} color="var(--accent-cyan)" style={{ marginBottom: '6px' }} />
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Candidate Secondary Desk Camera
                </span>
                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  {isSecondaryCamActive ? 'Establishing secondary video stream...' : 'Waiting for phone QR pairing.'}
                </span>
              </div>
            )}
            <span style={{ position: 'absolute', left: '8px', bottom: '8px', zIndex: 20, fontSize: '0.66rem', fontWeight: 700, background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: isSecondaryCamActive && secondaryStream ? 'var(--accent-emerald)' : 'var(--accent-amber)' }} />
              <span>Candidate (Desk Angle)</span>
            </span>
          </VideoTile>
        )}

        {/* Candidate Secondary Mobile Camera Pairing */}
        {!isCompany && pairingUrl && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: '8px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', fontSize: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                <Smartphone size={13} color={isSecondaryCamActive ? 'var(--accent-emerald)' : 'var(--accent-cyan)'} />
                <span>Secondary Mobile Camera:</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className={`badge ${isSecondaryCamActive ? 'badge-easy' : 'badge-medium'}`} style={{ fontSize: '0.66rem' }}>
                  {isSecondaryCamActive ? 'Streaming Active' : 'Not Connected'}
                </span>
                {!isSecondaryCamActive && (
                  <button
                    type="button"
                    onClick={() => setShowPairingModal((prev) => !prev)}
                    className="btn btn-primary sc-btn-sm"
                    style={{ padding: '3px 9px', fontSize: '0.7rem' }}
                  >
                    <QrCode size={12} />
                    <span>{showPairingModal ? 'Hide QR' : 'Pair Phone (QR)'}</span>
                  </button>
                )}
              </div>
            </div>

            {!isSecondaryCamActive && showPairingModal && (
              <div style={{ padding: '12px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', borderRadius: '10px', display: 'flex', justifyContent: 'center' }}>
                <QRCodeView
                  roomCode={roomCode}
                  pairingUrl={pairingUrl}
                  tunnelUrl={pairingMeta.tunnelUrl}
                  lanUrl={pairingMeta.lanUrl}
                />
              </div>
            )}
          </div>
        )}

        {/* Remote Screen Presentations */}
        {screenSharers.map((sharer) => (
          <VideoTile key={`screen-${sharer.socketId}`} variant="screen" active name={`${sharer.userName}'s screen`}>
            <video
              ref={(el) => {
                if (el && sharer.screenStream) playMediaElement(el, sharer.screenStream);
              }}
              autoPlay
              playsInline
              muted
            />
            <span className="badge badge-info" style={{ position: 'absolute', left: '8px', top: '8px', fontSize: '0.66rem' }}>
              {sharer.userName}&apos;s Screen Sharing
            </span>
          </VideoTile>
        ))}

        {/* Dedicated audio elements for remote voices */}
        {peers.map((peer) => (
          <audio
            key={`audio-el-${peer.socketId}`}
            ref={(el) => {
              if (el && peer.cameraStream) {
                const audioTracks = peer.cameraStream.getAudioTracks().filter((t) => t.readyState === 'live');
                if (audioTracks.length > 0) {
                  el.srcObject = new MediaStream(audioTracks);
                  el.volume = 1.0;
                  el.muted = false;
                  el.play().catch(() => {});
                }
              }
            }}
            autoPlay
            playsInline
            style={{ position: 'fixed', top: '-9999px', left: '-9999px', width: '1px', height: '1px', opacity: 0, pointerEvents: 'none' }}
          />
        ))}

        {/* Media Controls Toolbar */}
        <div style={{ paddingTop: '4px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
          {videoDevices.length > 1 && (
            <DevicePicker
              icon={Camera}
              kind="camera"
              devices={videoDevices}
              value={selectedVideoDeviceId}
              onChange={(id) => switchDevice('video', id)}
            />
          )}
          {audioDevices.length > 1 && (
            <DevicePicker
              icon={Mic}
              kind="microphone"
              devices={audioDevices}
              value={selectedAudioDeviceId}
              onChange={(id) => switchDevice('audio', id)}
            />
          )}

          {!localStreamRef.current ? (
            <button type="button" onClick={startMedia} className="btn btn-primary sc-btn-sm">
              <Camera size={13} />
              <span>Enable Camera &amp; Mic</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleCamera}
                className={`btn sc-btn-sm ${camera ? 'btn-secondary' : 'btn-danger'}`}
                title={camera ? 'Turn Camera Off' : 'Turn Camera On'}
              >
                {camera ? <Camera size={13} /> : <CameraOff size={13} />}
                <span>{camera ? 'Camera On' : 'Camera Off'}</span>
              </button>

              <button
                type="button"
                onClick={toggleMic}
                className={`btn sc-btn-sm ${mic ? 'btn-secondary' : 'btn-danger'}`}
                title={mic ? 'Mute Microphone' : 'Unmute Microphone'}
              >
                {mic ? <Mic size={13} /> : <MicOff size={13} />}
                <span>{mic ? 'Mic On' : 'Muted'}</span>
              </button>

              <button
                type="button"
                onClick={shareScreen}
                className={`btn sc-btn-sm ${screen ? 'btn-primary' : 'btn-secondary'}`}
                title={screen ? 'Stop Sharing Screen' : 'Share Screen'}
              >
                {screen ? <MonitorOff size={13} /> : <MonitorUp size={13} />}
                <span>{screen ? 'Stop Share' : 'Share Screen'}</span>
              </button>
            </>
          )}
        </div>

        {error && (
          <div style={{ padding: '10px', borderRadius: '8px', background: 'rgba(244,63,94,0.1)', border: '1px solid rgba(244,63,94,0.3)', color: 'var(--accent-rose)', fontSize: '0.74rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span>{error}</span>
            <button type="button" onClick={recoverConnections} className="btn btn-danger sc-btn-sm" style={{ padding: '4px 8px', fontSize: '0.7rem' }}>
              <RefreshCw size={11} />
              <span>Retry</span>
            </button>
          </div>
        )}
      </div>

      <div style={{ padding: '8px 14px', fontSize: '0.68rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(var(--ink), 0.02)', borderTop: '1px solid var(--border-glass)' }}>
        <PhoneCall size={12} />
        <span>{isOneOnOne ? 'End-to-end 1-on-1 WebRTC peer stream.' : 'Multi-peer WebRTC mesh enabled for all room participants.'}</span>
      </div>
    </section>
  );
}
