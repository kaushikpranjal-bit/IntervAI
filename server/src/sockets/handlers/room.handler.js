const mongoose = require('mongoose');
const Interview = require('../../modules/interviews/interview.model');
const SystemDesign = require('../../modules/interviews/systemDesign.model');
const ChatMessage = require('../../modules/collaboration/chat-message.model');
const DualCamSession = require('../../modules/monitoring/dual-cam-session.model');
const roomState = require('../../modules/collaboration/room-state.service');
const { isTerminalStatus } = require('../../modules/interviews/interview.status');
const { authorizeInterviewSocketEvent, verifyActiveSocketSession, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');
const { recordAuditLog } = require('../../modules/admin/audit-log.model');
const collabRoomService = require('../../modules/collab-rooms/collab-room.service');
const { resolveCollabConfig, toClientConfig } = require('../../modules/collab-rooms/collab-room.config');

const COLLAB_ADMISSION_CODES = new Set(['ROOM_FULL', 'REMOVED_FROM_ROOM', 'ROOM_BUSY', 'FORBIDDEN_ROLE']);

function registerRoomHandlers({ io, socket, activeDualCams }) {
  socket.on('join-room', async (rawPayload = {}) => {
    const { roomId, interviewId } = rawPayload || {};
    if (!roomId || !socket.user?._id) return;

    if (socket.isDualCam) {
      socket.emit('room:error', { message: 'Secondary camera sessions cannot join the main interview room.' });
      return;
    }

    const normalizedRoom = roomState.normalizeRoomCode(roomId);
    try {
      const interview = await Interview.findOne({ roomCode: normalizedRoom })
        .select('_id title description status isCodingRoom mockMode createdBy participants invitedCandidateEmail expectedEndsAt workspaceSnapshot p2pRoles collabRoom')
        .populate('createdBy', 'accountRole')
        .lean();

      if (!interview || (interviewId && String(interview._id) !== String(interviewId))) {
        socket.emit('room:error', { message: 'Interview room not found.' });
        return;
      }

      if (isTerminalStatus(interview.status)) {
        socket.emit('room:error', { message: `Interview is ${interview.status.toLowerCase()} and can no longer be joined.` });
        return;
      }

      const userIdStr = String(socket.user._id);
      const isOwner = String(interview.createdBy?._id || interview.createdBy) === userIdStr;
      const isAdmin = socket.user.accountRole === 'ADMIN';
      const isParticipant = (interview.participants || []).some((p) => String(p.user) === userIdStr);

      const collabConfig = resolveCollabConfig(interview);
      const isCompanyInterview = Boolean(
        interview.createdBy?.accountRole === 'COMPANY' ||
        (interview.participants || []).some((p) => p.role === 'COMPANY')
      );

      // Collaborative rooms are admitted below (capacity, removed users, peer roles).
      if (!collabConfig && !isParticipant && !isOwner && !isAdmin) {
        if (interview.mockMode) {
          socket.emit('room:error', { message: 'This AI mock interview is private to its creator.' });
          return;
        }
        if (isCompanyInterview) {
          if (socket.user.accountRole === 'COMPANY') {
            socket.emit('room:error', { message: 'This company interview is a 1-on-1 session between the interviewer and candidate.' });
            return;
          }
          if (
            interview.invitedCandidateEmail &&
            String(interview.invitedCandidateEmail).toLowerCase() !== String(socket.user.email || '').toLowerCase()
          ) {
            socket.emit('room:error', { message: 'This interview is restricted to the invited candidate.' });
            return;
          }
          const hasStudent = (interview.participants || []).some((p) => p.role === 'STUDENT');
          if (hasStudent) {
            socket.emit('room:error', { message: 'This company interview is a private 1-on-1 session and already has an assigned candidate.' });
            return;
          }
        } else {
          const hasStudent = (interview.participants || []).some((p) => p.role === 'STUDENT');
          if (hasStudent) {
            socket.emit('room:error', { message: 'This interview is a private 1-on-1 session and already has an assigned candidate.' });
            return;
          }
        }

        await Interview.updateOne(
          { _id: interview._id, 'participants.user': { $ne: socket.user._id } },
          {
            $push: {
              participants: {
                user: socket.user._id,
                role: 'STUDENT',
                inviteStatus: 'JOINED',
                joinedAt: new Date()
              }
            }
          }
        );
      }

      const participant = {
        socketId: socket.id,
        userId: userIdStr,
        userName: socket.user.fullName,
        role: socket.user.accountRole || 'STUDENT'
      };

      let participants = [];
      const enterRoom = async () => {
        socket.join(normalizedRoom);
        socket.join(String(interview._id));
        socket.currentRoom = normalizedRoom;
        socket.currentInterviewId = String(interview._id);
        await roomState.recoverRoomStateFromMongo(normalizedRoom, {
          interview,
          SystemDesignModel: SystemDesign
        });
        participants = await roomState.addParticipant(normalizedRoom, participant);
      };

      let admittedConfig = null;
      if (collabConfig) {
        admittedConfig = await collabRoomService.admitViaSocket({
          interviewId: interview._id,
          roomCode: normalizedRoom,
          user: socket.user,
          registerPresence: enterRoom
        });
      } else {
        await enterRoom();
      }

      const tokenState = await roomState.ensureDefaultToken(normalizedRoom, participant);
      const currentState = await roomState.getRoomState(normalizedRoom);

      socket.to(normalizedRoom).emit('user-joined', {
        socketId: socket.id,
        userId: socket.user._id,
        userName: socket.user.fullName,
        role: socket.user.accountRole || 'STUDENT',
        participants
      });

      let chatHistory = [];
      try {
        if (mongoose.connection.readyState === 1) {
          const docs = await ChatMessage.find({ interviewId: interview._id })
            .sort({ createdAt: -1 })
            .limit(50)
            .lean();
          chatHistory = docs.reverse().map((m) => ({
            id: String(m._id),
            userId: m.userId,
            sender: m.senderName,
            role: m.senderRole,
            text: m.text,
            timestamp: m.createdAt
          }));
        }
      } catch (_) {}

      socket.emit('room-state', {
        code: currentState.code !== undefined ? currentState.code : null,
        codeVersion: currentState.codeVersion || 0,
        language: currentState.language || 'javascript',
        systemDesign: currentState.systemDesign !== undefined ? currentState.systemDesign : null,
        canvasVersion: currentState.canvasVersion || 0,
        participants,
        token: tokenState,
        chatHistory,
        collab: toClientConfig(admittedConfig)
      });

      if (admittedConfig) {
        collabRoomService.broadcastMembers({ io, interviewId: interview._id }).catch(() => {});
      }

      const activeCam =
        activeDualCams.get(String(interview._id)) ||
        activeDualCams.get(normalizedRoom);
      if (activeCam) {
        socket.emit('dual-camera:status', {
          connected: true,
          socketId: activeCam.socketId,
          interviewId: activeCam.interviewId
        });
        socket.emit('dual-camera:joined', activeCam);
      }
    } catch (err) {
      const known = COLLAB_ADMISSION_CODES.has(err?.code) || err?.statusCode === 503;
      socket.emit('room:error', {
        code: err?.code || 'ROOM_JOIN_ERROR',
        message: known ? err.message : 'Unable to validate interview room access.'
      });
    }
  });

  socket.on('room:heartbeat', async (rawPayload = {}) => {
    const sessionCheck = await verifyActiveSocketSession(socket).catch(() => ({ ok: false, code: 'SESSION_REVOKED' }));
    if (!sessionCheck.ok) {
      socket.emit('auth-error', { code: sessionCheck.code, message: sessionCheck.message });
      if (sessionCheck.code === 'SESSION_REVOKED' || sessionCheck.code === 'ACCOUNT_INACTIVE' || sessionCheck.code === 'TOKEN_EXPIRED') {
        socket.disconnect(true);
      }
      return;
    }
    const room = roomState.normalizeRoomCode(rawPayload?.roomId || socket.currentRoom);
    if (!room || !socket.rooms.has(room)) return;
    await roomState.updateHeartbeat(room, socket.id);
  });

  socket.on('chat:message', async (rawPayload = {}) => {
    const { roomId, text } = rawPayload || {};
    const trimmed = String(text || '').trim();
    if (!trimmed) return;

    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      roomCode: roomId,
      requireRoomJoined: true,
      payload: rawPayload,
      maxBytes: MAX_PAYLOAD_BYTES.CHAT
    });
    if (!authz.ok) {
      socket.emit('error-event', { code: authz.code, message: authz.message });
      return;
    }

    let msgId = `${socket.id}-${Date.now()}`;
    const timestamp = new Date().toISOString();

    try {
      if (mongoose.connection.readyState === 1) {
        const saved = await ChatMessage.create({
          interviewId: authz.interview._id,
          roomCode: authz.roomCode,
          userId: socket.user._id,
          senderName: socket.user.fullName || 'Participant',
          senderRole: socket.user.accountRole || 'STUDENT',
          text: trimmed.slice(0, 2000)
        });
        msgId = String(saved._id);
      }
    } catch (_) {}

    io.to(authz.roomCode).emit('chat:message', {
      id: msgId,
      userId: socket.user._id,
      sender: socket.user.fullName || 'Participant',
      role: socket.user.accountRole || 'STUDENT',
      text: trimmed.slice(0, 2000),
      timestamp
    });
  });

  const handleLeaveRoom = async (rawRoomId) => {
    const room = roomState.normalizeRoomCode(rawRoomId || socket.currentRoom);
    if (!room || !socket.rooms.has(room)) return;

    socket.leave(room);
    if (socket.currentInterviewId) {
      socket.leave(socket.currentInterviewId);
    }

    const participants = await roomState.removeParticipant(room, socket.id);
    socket.to(room).emit('user-left', {
      socketId: socket.id,
      userId: socket.user?._id,
      userName: socket.user?.fullName,
      participants
    });

    // Multi-tab safe: release ONLY if this exact socketId holds the token
    const releaseResult = await roomState.releaseTokenForSocket(room, socket.id);
    if (releaseResult.released) {
      io.to(room).emit('coding:token:update', { token: null });
    }

    socket.currentRoom = null;
    socket.currentInterviewId = null;
  };

  socket.on('leave-room', async (rawPayload = {}) => {
    await handleLeaveRoom(rawPayload?.roomId);
  });

  socket.on('disconnect', async () => {
    if (socket.isDualCam && socket.pairingInterviewId) {
      const sId = String(socket.pairingInterviewId);
      const existing = activeDualCams.get(sId);
      // When the phone has already reconnected, its old connection closing must not hide the new one
      const replaced = Boolean(existing) && existing.socketId !== socket.id;
      if (!replaced) {
        activeDualCams.delete(sId);
        if (socket.pairingRoomCode) activeDualCams.delete(socket.pairingRoomCode);
      }

      if (socket.pairingJti) {
        await DualCamSession.updateOne(
          { jti: socket.pairingJti, status: 'ACTIVE', activeSocketId: socket.id },
          { $set: { status: 'DISCONNECTED', activeSocketId: null, disconnectedAt: new Date() } }
        ).catch(() => {});
      }

      if (!replaced && !activeDualCams.has(sId)) {
        for (const room of [sId, socket.pairingRoomCode].filter(Boolean)) {
          io.to(room).emit('dual-camera:left', { socketId: socket.id, reason: 'DEVICE_DISCONNECTED' });
          io.to(room).emit('dual-camera:status', { connected: false, socketId: socket.id, interviewId: sId });
        }
      }
      await recordAuditLog({
        actorId: socket.user?._id,
        actorRole: 'SECONDARY_CAM',
        action: 'DUAL_CAM_DISCONNECTED',
        targetType: 'INTERVIEW',
        targetId: sId,
        status: 'SUCCESS'
      });
    }

    if (socket.currentRoom) {
      const room = socket.currentRoom;
      try {
        const participants = await roomState.removeParticipant(room, socket.id);
        socket.to(room).emit('user-left', {
          socketId: socket.id,
          userId: socket.user?._id,
          userName: socket.user?.fullName,
          participants
        });

        const releaseResult = await roomState.releaseTokenForSocket(room, socket.id);
        if (releaseResult.released) {
          io.to(room).emit('coding:token:update', { token: null });
        }
      } catch (_) {}
    }
  });
}

module.exports = registerRoomHandlers;
