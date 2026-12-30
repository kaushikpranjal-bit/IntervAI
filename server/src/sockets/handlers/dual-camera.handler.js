const crypto = require('crypto');
const Interview = require('../../modules/interviews/interview.model');
const DualCamSession = require('../../modules/monitoring/dual-cam-session.model');
const { authorizeInterviewSocketEvent, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');
const { recordAuditLog } = require('../../modules/admin/audit-log.model');
const { disconnectMatchingSockets } = require('../../modules/auth/session-revocation.service');

// Long enough for any interview; the pairing is revoked as soon as the interview ends
const PAIRED_SESSION_HOURS = 8;

function registerDualCameraHandlers({ io, socket, activeDualCams }) {
  socket.on('dual-camera:join', async (rawPayload = {}) => {
    const { interviewId, roomCode } = rawPayload || {};
    if (!interviewId) return;

    // Only authenticated SECONDARY_CAM sockets scoped to this exact interview may register a secondary stream
    if (!socket.isDualCam || socket.pairingInterviewId !== String(interviewId)) {
      socket.emit('error-event', {
        code: 'FORBIDDEN_DUAL_CAM',
        message: 'A valid dual-camera pairing token for this interview is required.'
      });
      return;
    }

    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      interviewId: String(interviewId),
      roomCode: roomCode || null,
      pairingJoin: true,
      requireRoomJoined: false,
      allowDualCam: true,
      payload: rawPayload
    });
    if (!authz.ok) {
      socket.emit('error-event', { code: authz.code, message: authz.message });
      return;
    }

    // Enforce atomic pairing-token consumption & replay protection
    if (!socket.pairingJti) {
      socket.emit('dual-camera:revoked', { reason: 'Missing pairing session identifier.' });
      socket.disconnect(true);
      return;
    }

    const nextReconnectToken = crypto.randomBytes(24).toString('hex');
    const nextReconnectHash = crypto.createHash('sha256').update(nextReconnectToken).digest('hex');
    const providedReconnectToken = rawPayload?.reconnectToken || socket.handshake.auth?.reconnectToken || null;
    const providedReconnectHash = providedReconnectToken
      ? crypto.createHash('sha256').update(String(providedReconnectToken)).digest('hex')
      : null;

    const now = new Date();
    let claimedSession = null;

    const sessionExpiresAt = new Date(now.getTime() + PAIRED_SESSION_HOURS * 60 * 60 * 1000);
    const current = await DualCamSession.findOne({ jti: socket.pairingJti, revokedAt: null }).lean();
    const alreadyJoined = current?.status === 'ACTIVE' && current.activeSocketId === socket.id;

    if (alreadyJoined) {
      // "Reconnect" was pressed on a phone that is still paired: announce it again so video restarts
      claimedSession = current;
    } else if (providedReconnectHash) {
      claimedSession = await DualCamSession.findOneAndUpdate(
        {
          jti: socket.pairingJti,
          status: { $in: ['DISCONNECTED', 'ACTIVE'] },
          reconnectTokenHash: providedReconnectHash,
          revokedAt: null,
          expiresAt: { $gt: now }
        },
        {
          $set: {
            status: 'ACTIVE',
            activeSocketId: socket.id,
            reconnectTokenHash: nextReconnectHash,
            expiresAt: sessionExpiresAt,
            connectedAt: now
          },
          $inc: { connectionCount: 1 }
        },
        { new: true }
      );
    } else {
      claimedSession = await DualCamSession.findOneAndUpdate(
        {
          jti: socket.pairingJti,
          status: 'PENDING',
          revokedAt: null,
          expiresAt: { $gt: now }
        },
        {
          $set: {
            status: 'ACTIVE',
            activeSocketId: socket.id,
            reconnectTokenHash: nextReconnectHash,
            expiresAt: sessionExpiresAt,
            consumedAt: now,
            connectedAt: now
          },
          $inc: { connectionCount: 1 }
        },
        { new: true }
      );
    }

    if (!claimedSession) {
      socket.emit('error-event', {
        code: 'PAIRING_TOKEN_REPLAYED',
        message: 'Pairing token has already been used, replaced, or revoked.'
      });
      socket.emit('dual-camera:revoked', { reason: 'Pairing token already consumed or invalid.' });
      socket.disconnect(true);
      return;
    }

    if (!alreadyJoined) {
      // One phone per candidate: earlier pairings stop working once this one is in use
      await DualCamSession.updateMany(
        {
          interviewId: claimedSession.interviewId,
          studentId: claimedSession.studentId,
          jti: { $ne: claimedSession.jti },
          status: { $in: ['PENDING', 'ACTIVE', 'DISCONNECTED'] }
        },
        { $set: { status: 'REVOKED', revokedAt: now, revokedReason: 'SUPERSEDED' } }
      );
    }

    const sId = String(authz.interview._id);
    const effectiveRoom = authz.roomCode;

    // Replace any stale active socket on the same candidate+interview immediately
    const previousActive = activeDualCams.get(sId);
    if (previousActive && previousActive.socketId !== socket.id) {
      const oldSock = io?.sockets?.sockets?.get(previousActive.socketId);
      if (oldSock) {
        try {
          oldSock.emit('dual-camera:revoked', { reason: 'Replaced by another secondary camera connection.' });
          oldSock.disconnect(true);
        } catch (_) {}
      }
    }

    // Join ONLY the dedicated dual-camera signaling room (never auto-join the main collaboration room)
    socket.join(`dual-cam-${sId}`);
    if (effectiveRoom) {
      socket.join(`dual-cam-${effectiveRoom}`);
    }

    const payload = {
      socketId: socket.id,
      studentId: socket.user._id,
      deviceType: 'SECONDARY_CAM',
      interviewId: sId,
      roomCode: effectiveRoom,
      status: 'CONNECTED',
      connectedAt: now
    };

    activeDualCams.set(sId, payload);
    if (effectiveRoom) {
      activeDualCams.set(effectiveRoom, payload);
    }

    // Deliver single-use reconnectToken strictly to the paired phone socket (never broadcast)
    if (!alreadyJoined) {
      socket.emit('dual-camera:session', {
        jti: socket.pairingJti,
        reconnectToken: nextReconnectToken,
        connectionCount: claimedSession.connectionCount
      });
    }

    await recordAuditLog({
      actorId: socket.user._id,
      actorRole: 'SECONDARY_CAM',
      action: 'DUAL_CAM_CONNECTED',
      targetType: 'INTERVIEW',
      targetId: sId,
      status: 'SUCCESS'
    });

    io.to(sId).emit('dual-camera:joined', payload);
    io.to(sId).emit('dual-camera:status', { connected: true, socketId: socket.id, interviewId: sId });
    io.to(`dual-cam-${sId}`).emit('dual-camera:status', { connected: true, socketId: socket.id, interviewId: sId });

    if (effectiveRoom) {
      io.to(effectiveRoom).emit('dual-camera:joined', payload);
      io.to(effectiveRoom).emit('dual-camera:status', { connected: true, socketId: socket.id, interviewId: sId });
      io.to(`dual-cam-${effectiveRoom}`).emit('dual-camera:status', { connected: true, socketId: socket.id, interviewId: sId });
    }
  });

  socket.on('dual-camera:query', async (rawPayload = {}) => {
    const { interviewId, roomCode } = rawPayload || {};
    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      interviewId: interviewId || null,
      roomCode: roomCode || null,
      requireRoomJoined: false,
      allowDualCam: true,
      allowTerminal: true,
      payload: rawPayload
    });
    if (!authz.ok) {
      socket.emit('error-event', { code: authz.code, message: authz.message });
      return;
    }

    const sId = String(authz.interview._id);
    const rCode = authz.roomCode;
    const activeCam = activeDualCams.get(sId) || activeDualCams.get(rCode);
    if (activeCam) {
      socket.emit('dual-camera:status', { connected: true, socketId: activeCam.socketId, interviewId: sId });
      socket.emit('dual-camera:joined', activeCam);
    } else {
      socket.emit('dual-camera:status', { connected: false, interviewId: sId });
    }
  });

  const relayDualCamSignal = (eventName, maxBytes) => async (rawPayload = {}) => {
    const { interviewId, targetSocketId, sdp, candidate, callId = null } = rawPayload || {};
    if (!interviewId || (eventName !== 'dual-camera:ice-candidate' && !sdp) || (eventName === 'dual-camera:ice-candidate' && !candidate)) {
      return;
    }

    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      interviewId: String(interviewId),
      requireRoomJoined: !socket.isDualCam,
      allowDualCam: true,
      targetSocketId: targetSocketId || null,
      payload: rawPayload,
      maxBytes
    });
    if (!authz.ok) {
      socket.emit('error-event', { code: authz.code, message: authz.message });
      return;
    }

    const sId = String(authz.interview._id);
    const outbound = eventName === 'dual-camera:ice-candidate'
      ? { candidate, callId, senderSocketId: socket.id }
      : { sdp, callId, senderSocketId: socket.id };

    if (targetSocketId) {
      io.to(targetSocketId).emit(eventName, outbound);
    } else {
      socket.to(sId).to(`dual-cam-${sId}`).emit(eventName, outbound);
    }
  };

  socket.on('dual-camera:offer', relayDualCamSignal('dual-camera:offer', MAX_PAYLOAD_BYTES.SDP));
  socket.on('dual-camera:answer', relayDualCamSignal('dual-camera:answer', MAX_PAYLOAD_BYTES.SDP));
  socket.on('dual-camera:ice-candidate', relayDualCamSignal('dual-camera:ice-candidate', MAX_PAYLOAD_BYTES.ICE));

  socket.on('dual-camera:leave', async (rawPayload = {}) => {
    const { interviewId } = rawPayload || {};
    if (!interviewId) return;

    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      interviewId: String(interviewId),
      requireRoomJoined: !socket.isDualCam,
      allowDualCam: true,
      allowTerminal: true,
      payload: rawPayload
    });
    if (!authz.ok) {
      socket.emit('error-event', { code: authz.code, message: authz.message });
      return;
    }

    const sId = String(authz.interview._id);
    const existing = activeDualCams.get(sId);
    if (existing && (existing.socketId === socket.id || authz.isOwner || authz.isAdmin)) {
      activeDualCams.delete(sId);
      if (existing.roomCode) activeDualCams.delete(existing.roomCode);
      io.to(sId).emit('dual-camera:left', { socketId: existing.socketId, reason: 'DEVICE_DISCONNECTED' });
      io.to(sId).emit('dual-camera:status', { connected: false, socketId: existing.socketId, interviewId: sId });
      io.to(authz.roomCode).emit('dual-camera:left', { socketId: existing.socketId, reason: 'DEVICE_DISCONNECTED' });
      io.to(authz.roomCode).emit('dual-camera:status', { connected: false, socketId: existing.socketId, interviewId: sId });
    }
  });
}

module.exports = registerDualCameraHandlers;
