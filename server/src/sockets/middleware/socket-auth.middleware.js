const mongoose = require('mongoose');
const { verifyToken } = require('../../shared/utils/jwt.utils');
const User = require('../../modules/auth/auth.model');
const Interview = require('../../modules/interviews/interview.model');
const DualCamSession = require('../../modules/monitoring/dual-cam-session.model');
const { isTerminalStatus } = require('../../modules/interviews/interview.status');
const { isSocketParticipantInRoom } = require('../../modules/collaboration/room-state.service');
const {
  getCachedSocketUser,
  setCachedSocketUser,
  isSessionRevoked
} = require('../../modules/auth/session-revocation.service');

const MAX_PAYLOAD_BYTES = {
  CODE: 72 * 1024,
  SDP: 64 * 1024,
  ICE: 8 * 1024,
  CHAT: 2048,
  SYSTEM_DESIGN: 256 * 1024,
  WHITEBOARD: 200 * 1024,
  WHITEBOARD_PREVIEW: 24 * 1024,
  DEFAULT: 32 * 1024
};

// Sliding-window rate limits per socket (events per 10 seconds)
const RATE_LIMIT_WINDOWS = {
  HIGH_FREQ: { limit: 150, windowMs: 10000 }, // code-change, webrtc:ice-candidate
  WHITEBOARD: { limit: 60, windowMs: 10000 }, // whiteboard:op (one per finished stroke/shape)
  WHITEBOARD_PREVIEW: { limit: 120, windowMs: 10000 }, // in-progress stroke previews (not stored)
  DEFAULT: { limit: 45, windowMs: 10000 }
};

function payloadExceedsLimit(payload, maxBytes) {
  try {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
    return Buffer.byteLength(serialized, 'utf8') > maxBytes;
  } catch (_) {
    return true;
  }
}

function checkSocketEventRateLimit(socket, bucket = 'DEFAULT') {
  const cfg = RATE_LIMIT_WINDOWS[bucket] || RATE_LIMIT_WINDOWS.DEFAULT;
  if (!socket._rateBuckets) socket._rateBuckets = new Map();
  const now = Date.now();
  const entry = socket._rateBuckets.get(bucket) || { count: 0, resetAt: now + cfg.windowMs };
  if (now >= entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + cfg.windowMs;
  }
  entry.count += 1;
  socket._rateBuckets.set(bucket, entry);
  return entry.count <= cfg.limit;
}

function isUserParticipantInInterview(interview, userIdStr, userEmail = '') {
  const isOwner = String(interview.createdBy?._id || interview.createdBy) === userIdStr;
  const isParticipant = (interview.participants || []).some(
    (p) => String(p.user?._id || p.user) === userIdStr
  );
  const isInvited =
    Boolean(interview.invitedCandidateEmail) &&
    Boolean(userEmail) &&
    String(interview.invitedCandidateEmail).toLowerCase() === String(userEmail).toLowerCase();
  return { isOwner, isParticipant, isInvited };
}

/**
 * Socket.IO connection authentication middleware.
 * Validates either a scoped persistent dual-camera pairing token (requires jti + DualCamSession)
 * or a regular user access JWT (requires tv + session revocation checks).
 */
async function socketAuthMiddleware(socket, next) {
  try {
    const pairingToken = socket.handshake.auth?.pairingToken;
    if (pairingToken) {
      let decoded;
      try {
        decoded = verifyToken(pairingToken);
      } catch (err) {
        return next(new Error('Authentication error: Invalid or expired dual-camera pairing token'));
      }

      const pairedStudentId = decoded?.studentId || decoded?.candidateId;
      if (
        decoded?.type !== 'DUAL_CAM_PAIRING' ||
        !pairedStudentId ||
        !decoded?.interviewId ||
        !decoded?.jti
      ) {
        return next(new Error('Authentication error: Invalid dual-camera pairing token (missing required claims)'));
      }

      if (!mongoose.Types.ObjectId.isValid(decoded.interviewId) || !mongoose.Types.ObjectId.isValid(pairedStudentId)) {
        return next(new Error('Authentication error: Invalid pairing identifiers'));
      }

      const [targetInterview, studentUser, session] = await Promise.all([
        Interview.findById(decoded.interviewId)
          .select('_id roomCode status mockMode participants createdBy invitedCandidateEmail')
          .populate('createdBy', 'accountRole')
          .lean(),
        User.findById(pairedStudentId).select('_id fullName email isActive accountRole tokenVersion').lean(),
        DualCamSession.findOne({ jti: decoded.jti }).lean()
      ]);

      if (!targetInterview) {
        return next(new Error('Authentication error: Interview not found'));
      }
      if (!studentUser || !studentUser.isActive) {
        return next(new Error('Authentication error: Paired user is inactive or missing'));
      }
      if (isTerminalStatus(targetInterview.status)) {
        return next(new Error('Authentication error: Interview has already ended'));
      }

      // Mandatory persistent DualCamSession validation (no legacy bypass without jti/session)
      if (!session || session.revokedAt || session.status === 'REVOKED' || session.status === 'EXPIRED' || session.expiresAt <= new Date()) {
        return next(new Error('Authentication error: Dual-camera pairing session has been revoked or expired'));
      }
      if (String(session.interviewId) !== String(targetInterview._id) || String(session.studentId) !== String(pairedStudentId)) {
        return next(new Error('Authentication error: Pairing token scope mismatch'));
      }

      // Verify candidate remains an authorized participant in this interview
      const { isParticipant, isInvited } = isUserParticipantInInterview(
        targetInterview,
        String(pairedStudentId),
        studentUser.email
      );
      if (!isParticipant && !isInvited) {
        return next(new Error('Authentication error: Candidate is no longer an authorized participant'));
      }

      const hasCompanyParticipant = (targetInterview.participants || []).some((p) => p.role === 'COMPANY');
      const isCompanyCreated = targetInterview.createdBy?.accountRole === 'COMPANY';
      const isCompanyInterview = (hasCompanyParticipant || isCompanyCreated) && !targetInterview.mockMode;

      if (!isCompanyInterview) {
        return next(new Error('Authentication error: Dual-camera is only supported for company interviews'));
      }

      // Reject replay of an already-consumed pairing token unless presenting an explicit matching reconnectToken
      const providedReconnectToken = socket.handshake.auth?.reconnectToken || null;
      if (session.status !== 'PENDING') {
        const crypto = require('crypto');
        const providedHash = providedReconnectToken
          ? crypto.createHash('sha256').update(String(providedReconnectToken)).digest('hex')
          : null;
        const canReconnect =
          // After a network drop the old connection can still look active for a while
          ['DISCONNECTED', 'ACTIVE'].includes(session.status) &&
          providedHash &&
          session.reconnectTokenHash &&
          providedHash === session.reconnectTokenHash;

        if (!canReconnect) {
          return next(new Error('Authentication error: Dual-camera pairing token already used or active'));
        }
      }

      socket.user = {
        _id: studentUser._id,
        accountRole: 'SECONDARY_CAM',
        fullName: `${studentUser.fullName || 'Candidate'} (Secondary Camera)`,
        isActive: true
      };
      socket.isDualCam = true;
      socket.pairingInterviewId = String(decoded.interviewId);
      socket.pairingJti = decoded.jti;
      socket.pairingRoomCode = String(targetInterview.roomCode || '').toUpperCase();
      socket.tokenExpiresAt = decoded.exp ? decoded.exp * 1000 : session.expiresAt.getTime();
      return next();
    }

    const token =
      socket.handshake.auth?.token || socket.handshake.headers?.authorization?.split(' ')[1];

    if (!token) {
      return next(new Error('Authentication required'));
    }

    const decoded = verifyToken(token);

    if (decoded?.type === 'DUAL_CAM_PAIRING' || decoded?.tokenType === 'REFRESH') {
      return next(new Error('Authentication error: Invalid token type'));
    }

    if (!decoded?.id || !mongoose.Types.ObjectId.isValid(decoded.id)) {
      return next(new Error('Authentication error: Invalid user id'));
    }

    if (typeof decoded.tv !== 'number' || !Number.isInteger(decoded.tv)) {
      return next(new Error('Authentication error: Session version claim missing'));
    }

    if (await isSessionRevoked({ jti: decoded.jti, userId: decoded.id, tokenVersion: decoded.tv })) {
      return next(new Error('Authentication error: Session has been revoked'));
    }

    const user = await User.findById(decoded.id).select('-passwordHash');
    if (!user || !user.isActive) {
      return next(new Error('Authentication error: User not found or inactive'));
    }

    if (Number(decoded.tv) !== Number(user.tokenVersion || 0)) {
      return next(new Error('Authentication error: Session has been revoked'));
    }

    setCachedSocketUser(user._id, {
      isActive: user.isActive,
      accountRole: user.accountRole,
      tokenVersion: Number(user.tokenVersion || 0)
    });

    socket.user = user;
    socket.isDualCam = false;
    socket.sessionId = decoded.jti || null;
    socket.tokenVersion = decoded.tv;
    socket.tokenExpiresAt = decoded.exp ? decoded.exp * 1000 : null;
    return next();
  } catch (err) {
    return next(new Error(`Authentication error: ${err.message}`));
  }
}

async function verifyActiveSocketSession(socket, pairingJoin = false) {
  if (socket.tokenExpiresAt && socket.tokenExpiresAt <= Date.now()) {
    return { ok: false, code: 'TOKEN_EXPIRED', message: 'Session access token has expired. Please refresh.' };
  }

  if (socket.isDualCam) {
    if (!socket.pairingJti) {
      return { ok: false, code: 'SESSION_REVOKED', message: 'Missing dual-camera session identifier.' };
    }
    const session = await DualCamSession.findOne({ jti: socket.pairingJti })
      .select('status revokedAt expiresAt activeSocketId reconnectTokenHash')
      .lean();
    // Only the join handler may replace an old socket. The rotated secret must
    // match here and again in the atomic claim before the new phone can signal.
    const reconnect = pairingJoin && socket.handshake?.auth?.reconnectToken;
    const replacing = reconnect && session?.reconnectTokenHash &&
      require('crypto').createHash('sha256').update(String(reconnect)).digest('hex') === session.reconnectTokenHash;
    if (
      !session ||
      session.revokedAt ||
      session.status === 'REVOKED' ||
      session.status === 'EXPIRED' ||
      session.expiresAt <= new Date() ||
      (session.activeSocketId && session.activeSocketId !== socket.id && session.status === 'ACTIVE' && !replacing)
    ) {
      return { ok: false, code: 'SESSION_REVOKED', message: 'Dual-camera pairing session has been revoked or replaced.' };
    }
    return { ok: true };
  }

  if (await isSessionRevoked({ jti: socket.sessionId, userId: socket.user._id, tokenVersion: socket.tokenVersion })) {
    return { ok: false, code: 'SESSION_REVOKED', message: 'Session has been revoked.' };
  }

  let cached = getCachedSocketUser(socket.user._id);
  if (!cached) {
    const freshUser = await User.findById(socket.user._id).select('isActive accountRole tokenVersion').lean();
    if (!freshUser) {
      return { ok: false, code: 'ACCOUNT_INACTIVE', message: 'User account is inactive or missing.' };
    }
    cached = {
      isActive: Boolean(freshUser.isActive),
      accountRole: freshUser.accountRole,
      tokenVersion: Number(freshUser.tokenVersion || 0)
    };
    setCachedSocketUser(socket.user._id, cached);
  }

  if (!cached.isActive) {
    return { ok: false, code: 'ACCOUNT_INACTIVE', message: 'User account has been deactivated.' };
  }
  if (Number(socket.tokenVersion) !== Number(cached.tokenVersion)) {
    return { ok: false, code: 'SESSION_REVOKED', message: 'Session has been revoked. Please sign in again.' };
  }
  socket.user.accountRole = cached.accountRole;
  return { ok: true };
}

/**
 * Reusable authorization verifier for interview socket events.
 */
async function authorizeInterviewSocketEvent({
  socket,
  io,
  roomCode = null,
  interviewId = null,
  allowedRoles = null,
  requireOwner = false,
  requireRoomJoined = true,
  allowDualCam = false,
  pairingJoin = false,
  allowTerminal = false,
  targetSocketId = null,
  payload = null,
  maxBytes = MAX_PAYLOAD_BYTES.DEFAULT,
  rateBucket = 'DEFAULT'
}) {
  if (!socket?.user?._id) {
    return { ok: false, code: 'UNAUTHENTICATED', message: 'Authentication required.' };
  }

  if (!checkSocketEventRateLimit(socket, rateBucket)) {
    return { ok: false, code: 'RATE_LIMITED', message: 'Too many real-time events. Please slow down.' };
  }

  if (socket.isDualCam && !allowDualCam) {
    return { ok: false, code: 'FORBIDDEN_DUAL_CAM', message: 'Secondary camera sessions may only send dual-camera signaling.' };
  }

  if (payload !== null && payloadExceedsLimit(payload, maxBytes)) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Event payload exceeds maximum allowed size.' };
  }

  const sessionCheck = await verifyActiveSocketSession(socket, pairingJoin);
  if (!sessionCheck.ok) {
    if (sessionCheck.code === 'SESSION_REVOKED' || sessionCheck.code === 'ACCOUNT_INACTIVE') {
      try {
        socket.emit('auth-error', { code: sessionCheck.code, message: sessionCheck.message });
        socket.disconnect(true);
      } catch (_) {}
    }
    return sessionCheck;
  }

  if (allowedRoles && !allowedRoles.includes(socket.user.accountRole)) {
    return { ok: false, code: 'FORBIDDEN_ROLE', message: 'You do not have permission for this action.' };
  }

  let normalizedRoom = roomCode ? String(roomCode).trim().toUpperCase() : null;
  if (requireRoomJoined && normalizedRoom && !socket.rooms.has(normalizedRoom)) {
    return { ok: false, code: 'NOT_IN_ROOM', message: 'You must join the interview room before performing this action.' };
  }

  let interview = null;
  if (interviewId) {
    if (!mongoose.Types.ObjectId.isValid(interviewId)) {
      return { ok: false, code: 'INVALID_INTERVIEW_ID', message: 'Invalid interview ID.' };
    }
    interview = await Interview.findById(interviewId)
      .select('_id roomCode status createdBy participants mockMode settings')
      .lean();
  } else if (normalizedRoom) {
    interview = await Interview.findOne({ roomCode: normalizedRoom })
      .select('_id roomCode status createdBy participants mockMode settings')
      .lean();
  }

  if (!interview) {
    return { ok: false, code: 'INTERVIEW_NOT_FOUND', message: 'Interview room not found.' };
  }

  const interviewRoom = String(interview.roomCode).toUpperCase();
  if (normalizedRoom && normalizedRoom !== interviewRoom) {
    return { ok: false, code: 'ROOM_MISMATCH', message: 'Room code does not match the interview.' };
  }
  normalizedRoom = interviewRoom;

  if (requireRoomJoined && !socket.rooms.has(normalizedRoom)) {
    return { ok: false, code: 'NOT_IN_ROOM', message: 'You are not an active member of this interview room.' };
  }

  if (!allowTerminal && isTerminalStatus(interview.status)) {
    return { ok: false, code: 'INTERVIEW_ENDED', message: `Interview is ${interview.status.toLowerCase()} and no longer accepts updates.` };
  }

  const userIdStr = String(socket.user._id);
  const isOwner = String(interview.createdBy?._id || interview.createdBy) === userIdStr;
  const isAdmin = socket.user.accountRole === 'ADMIN';
  const isParticipant = (interview.participants || []).some((p) => String(p.user?._id || p.user) === userIdStr);
  const isAuthorizedDualCam = Boolean(
    allowDualCam && socket.isDualCam && socket.pairingInterviewId === String(interview._id)
  );

  if (!isOwner && !isAdmin && !isParticipant && !isAuthorizedDualCam) {
    return { ok: false, code: 'FORBIDDEN_MEMBERSHIP', message: 'You are not a participant of this interview.' };
  }

  if (requireOwner && !isOwner && !isAdmin) {
    return { ok: false, code: 'FORBIDDEN_OWNERSHIP', message: 'Only the owning interviewer or admin can perform this action.' };
  }

  // Validate targetSocketId belongs to the SAME interview room / dual-cam room
  if (targetSocketId) {
    const targetSocket = io?.sockets?.sockets?.get(targetSocketId);
    const inMainRoom = targetSocket
      ? targetSocket.rooms.has(normalizedRoom)
      : await isSocketParticipantInRoom(normalizedRoom, targetSocketId);
    const inDualCamRoom = targetSocket
      ? targetSocket.rooms.has(`dual-cam-${String(interview._id)}`)
      : false;

    if (!inMainRoom && !inDualCamRoom) {
      return { ok: false, code: 'INVALID_TARGET_SOCKET', message: 'Target participant is not in this interview.' };
    }
  }

  return {
    ok: true,
    interview,
    roomCode: normalizedRoom,
    isOwner,
    isAdmin,
    isParticipant
  };
}

module.exports = {
  MAX_PAYLOAD_BYTES,
  payloadExceedsLimit,
  socketAuthMiddleware,
  authorizeInterviewSocketEvent,
  verifyActiveSocketSession
};
