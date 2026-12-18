const roomState = require('../../modules/collaboration/room-state.service');
const { persistCodeSnapshotWithRetry } = require('../../modules/collaboration/workspace-persistence.service');
const { executeQuestionChange } = require('../../modules/interviews/question-nav.service');
const { executeFollowUpPush } = require('../../modules/interviews/followup.service');
const { authorizeInterviewSocketEvent, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');
const logger = require('../../shared/utilities/logger');

function registerCodingHandlers({ io, socket }) {
  const emitHandlerError = (eventChannel, err, ack) => {
    const code = err?.code || 'INTERNAL_ERROR';
    const message = err?.message || 'Unable to process coding event.';
    socket.emit(eventChannel, { code, message });
    if (typeof ack === 'function') ack({ ok: false, code, message });
  };

  const handleCodeChange = async (rawPayload = {}, ack) => {
    const { roomId, code, language, version } = rawPayload || {};
    if (typeof code !== 'string') {
      socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'Code payload must be a string.' });
      if (typeof ack === 'function') ack({ ok: false, code: 'INVALID_PAYLOAD' });
      return;
    }
    if (language !== undefined && (typeof language !== 'string' || language.length > 40)) {
      socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'Language must be a valid short identifier.' });
      if (typeof ack === 'function') ack({ ok: false, code: 'INVALID_PAYLOAD' });
      return;
    }
    if (Buffer.byteLength(code, 'utf8') > roomState.MAX_SOURCE_CODE_BYTES) {
      socket.emit('error-event', {
        code: 'CODE_TOO_LARGE',
        message: `Source code exceeds ${roomState.MAX_SOURCE_CODE_BYTES} bytes.`
      });
      if (typeof ack === 'function') ack({ ok: false, code: 'CODE_TOO_LARGE' });
      return;
    }

    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        requireRoomJoined: true,
        payload: rawPayload,
        maxBytes: MAX_PAYLOAD_BYTES.CODE,
        rateBucket: 'HIGH_FREQ'
      });
      if (!authz.ok) {
        socket.emit('coding:token:rejected', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const userId = String(socket.user._id);
      const updated = await roomState.updateCodeState(authz.roomCode, {
        code,
        language,
        clientVersion: version,
        actorUserId: userId,
        actorSocketId: socket.id,
        enforceTokenOwnership: true
      });

      if (updated.finalized) {
        const msg = 'Interview has concluded and the workspace is finalized.';
        socket.emit('error-event', { code: 'ROOM_FINALIZED', message: msg });
        if (typeof ack === 'function') ack({ ok: false, code: 'ROOM_FINALIZED', message: msg });
        return;
      }

      if (updated.tooLarge) {
        socket.emit('error-event', {
          code: 'CODE_TOO_LARGE',
          message: `Source code exceeds ${updated.maxBytes} bytes.`
        });
        if (typeof ack === 'function') ack({ ok: false, code: 'CODE_TOO_LARGE' });
        return;
      }

      if (updated.forbidden) {
        const rejectCode = updated.reason === 'TOKEN_REQUIRED' ? 'TOKEN_REQUIRED' : 'TOKEN_READ_ONLY';
        const rejectMsg =
          updated.reason === 'TOKEN_REQUIRED'
            ? 'An active editing token is required before editing.'
            : 'Editing access belongs to another active tab or participant.';
        socket.emit('coding:token:rejected', {
          code: rejectCode,
          message: rejectMsg
        });
        if (typeof ack === 'function') ack({ ok: false, code: rejectCode, message: rejectMsg });
        return;
      }

      if (updated.stale) {
        socket.emit('code-update', {
          code: updated.code,
          version: updated.codeVersion,
          language: updated.language,
          staleRejected: true,
          reason: updated.reason || 'STALE_VERSION'
        });
        if (typeof ack === 'function') {
          ack({
            ok: false,
            stale: true,
            reason: updated.reason || 'STALE_VERSION',
            code: updated.invalidVersion ? 'VERSION_REQUIRED' : updated.reason,
            version: updated.codeVersion,
            authoritativeCode: updated.code,
            language: updated.language
          });
        }
        return;
      }

      // Persist latest workspace snapshot with bounded retries + version guard (non-blocking for live frame)
      persistCodeSnapshotWithRetry({
        interviewId: authz.interview._id,
        code,
        language: updated.language,
        codeVersion: updated.codeVersion
      }).catch((persistErr) => {
        logger.error('async_code_snapshot_persistence_failed', {
          interviewId: String(authz.interview._id),
          codeVersion: updated.codeVersion,
          error: persistErr?.message
        });
      });

      socket.emit('code:ack', {
        version: updated.codeVersion,
        language: updated.language
      });
      if (typeof ack === 'function') {
        ack({ ok: true, version: updated.codeVersion, language: updated.language });
      }

      socket.to(authz.roomCode).emit('code-update', {
        code,
        version: updated.codeVersion,
        language: updated.language,
        senderSocketId: socket.id
      });
    } catch (err) {
      emitHandlerError('coding:token:rejected', err, ack);
    }
  };

  socket.on('code-change', handleCodeChange);
  socket.on('code:change', handleCodeChange);

  // The editor opens after the room is joined (and again when returning to a coding question),
  // so it asks for the current code and edit access instead of relying on the join-time message.
  socket.on('workspace:sync', async (rawPayload = {}, ack) => {
    if (typeof ack !== 'function') return;
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: rawPayload?.roomId,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        ack({ ok: false, code: authz.code });
        return;
      }
      const [state, token] = await Promise.all([
        roomState.getRoomState(authz.roomCode),
        roomState.getToken(authz.roomCode)
      ]);
      ack({
        ok: true,
        code: state?.code ?? null,
        codeVersion: state?.codeVersion || 0,
        language: state?.language || 'javascript',
        token: token || null
      });
    } catch (err) {
      ack({ ok: false, code: err?.code || 'INTERNAL_ERROR' });
    }
  });

  socket.on('coding:token:request', async (rawPayload = {}, ack) => {
    const { roomId } = rawPayload || {};
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('coding:token:rejected', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const currentToken = await roomState.getToken(authz.roomCode);
      const requester = {
        userId: String(socket.user._id),
        userName: socket.user.fullName || 'Participant',
        socketId: socket.id
      };

      io.to(authz.roomCode).emit('coding:token:requested', { requester, currentToken });
      if (typeof ack === 'function') ack({ ok: true, currentToken });
    } catch (err) {
      emitHandlerError('coding:token:rejected', err, ack);
    }
  });

  socket.on('coding:token:grant', async (rawPayload = {}, ack) => {
    const { roomId, targetUserId, targetUserName, targetSocketId } = rawPayload || {};
    if (!roomId || !targetUserId) return;

    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        requireRoomJoined: true,
        targetSocketId: targetSocketId || null,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('coding:token:rejected', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const currentToken = await roomState.getToken(authz.roomCode);
      const userId = String(socket.user._id);
      const isCompanyUser = socket.user.accountRole === 'COMPANY' || socket.user.accountRole === 'ADMIN';
      const isCurrentHolder = currentToken?.holderUserId === userId;

      if (!isCompanyUser && !isCurrentHolder) {
        const msg = 'Only the company or current token holder can grant coding access.';
        socket.emit('coding:token:rejected', { code: 'FORBIDDEN_TOKEN_GRANT', message: msg });
        if (typeof ack === 'function') ack({ ok: false, code: 'FORBIDDEN_TOKEN_GRANT', message: msg });
        return;
      }

      const participants = await roomState.getParticipants(authz.roomCode);
      const matchedTarget = participants.find(
        (p) => String(p.userId) === String(targetUserId) && (!targetSocketId || p.socketId === targetSocketId)
      );
      if (!matchedTarget) {
        const msg = 'The selected participant is not in this room.';
        socket.emit('coding:token:rejected', { code: 'TARGET_NOT_IN_ROOM', message: msg });
        if (typeof ack === 'function') ack({ ok: false, code: 'TARGET_NOT_IN_ROOM', message: msg });
        return;
      }

      const newToken = {
        holderUserId: String(targetUserId),
        holderUserName: targetUserName || matchedTarget.userName || 'Participant',
        holderSocketId: targetSocketId || matchedTarget.socketId || null,
        grantedAt: new Date().toISOString()
      };

      await roomState.setTokenAtomic(authz.roomCode, newToken);
      io.to(authz.roomCode).emit('coding:token:update', { token: newToken });
      if (typeof ack === 'function') ack({ ok: true, token: newToken });
    } catch (err) {
      emitHandlerError('coding:token:rejected', err, ack);
    }
  });

  socket.on('coding:token:release', async (rawPayload = {}, ack) => {
    const { roomId } = rawPayload || {};
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('coding:token:rejected', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const currentToken = await roomState.getToken(authz.roomCode);
      const userId = String(socket.user._id);
      if (
        currentToken &&
        (currentToken.holderSocketId === socket.id ||
          (currentToken.holderUserId === userId && !currentToken.holderSocketId))
      ) {
        const releaseRes = await roomState.releaseTokenForSocket(authz.roomCode, currentToken.holderSocketId || socket.id);
        if (releaseRes.released) {
          io.to(authz.roomCode).emit('coding:token:update', { token: null });
        }
        if (typeof ack === 'function') ack({ ok: true, released: releaseRes.released, token: releaseRes.token });
        return;
      }
      if (typeof ack === 'function') ack({ ok: true, released: false, token: currentToken });
    } catch (err) {
      emitHandlerError('coding:token:rejected', err, ack);
    }
  });

  socket.on('coding:token:recover', async (rawPayload = {}, ack) => {
    const { roomId } = rawPayload || {};
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('coding:token:rejected', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const role = socket.user.accountRole || 'STUDENT';
      const isOwnerOrCompany = authz.isOwner || role === 'COMPANY' || role === 'ADMIN';
      const rec = await roomState.recoverTokenForSocket(authz.roomCode, {
        actorUserId: String(socket.user._id),
        actorSocketId: socket.id,
        userName: socket.user.fullName || 'Participant',
        isOwnerOrCompany
      });

      if (!rec.recovered) {
        socket.emit('coding:token:rejected', {
          code: rec.reason || 'TOKEN_HELD_BY_OTHER',
          message: 'Editing token is currently held by another active socket.'
        });
        if (typeof ack === 'function') ack({ ok: false, code: rec.reason, token: rec.token });
        return;
      }

      io.to(authz.roomCode).emit('coding:token:update', { token: rec.token });
      if (typeof ack === 'function') ack({ ok: true, token: rec.token });
    } catch (err) {
      emitHandlerError('coding:token:rejected', err, ack);
    }
  });

  socket.on('question:change', async (rawPayload = {}, ack) => {
    const { roomId, interviewId, questionIndex } = rawPayload || {};
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        interviewId,
        allowedRoles: ['COMPANY', 'ADMIN'],
        requireOwner: true,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const result = await executeQuestionChange({
        roomId: authz.roomCode,
        interviewId: String(authz.interview._id),
        questionIndex,
        user: socket.user,
        socketRooms: socket.rooms,
        io
      });

      if (!result.success) {
        socket.emit('error-event', { code: result.code, message: result.error });
        if (typeof ack === 'function') ack({ ok: false, code: result.code, message: result.error });
      } else if (typeof ack === 'function') {
        ack({ ok: true, questionIndex });
      }
    } catch (err) {
      emitHandlerError('error-event', err, ack);
    }
  });

  socket.on('question:followup:push', async (rawPayload = {}, ack) => {
    const { roomId, interviewId, followUpQuestion, difficulty } = rawPayload || {};
    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: roomId,
        interviewId,
        allowedRoles: ['COMPANY', 'ADMIN'],
        requireOwner: true,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const result = await executeFollowUpPush({
        roomId: authz.roomCode,
        interviewId: String(authz.interview._id),
        followUpQuestion,
        difficulty,
        user: socket.user,
        socketRooms: socket.rooms,
        socket,
        io
      });

      if (!result.success) {
        socket.emit('error-event', { code: result.code, message: result.error });
        if (typeof ack === 'function') ack({ ok: false, code: result.code, message: result.error });
      } else if (typeof ack === 'function') {
        ack({ ok: true, question: result.question });
      }
    } catch (err) {
      emitHandlerError('error-event', err, ack);
    }
  });
}

module.exports = registerCodingHandlers;
