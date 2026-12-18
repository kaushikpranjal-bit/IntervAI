const { authorizeInterviewSocketEvent, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');

function registerWebRtcHandlers({ io, socket }) {
  const handleError = (err) => {
    socket.emit('error-event', {
      code: err?.code || 'SIGNALING_ERROR',
      message: err?.message || 'Unable to process WebRTC signaling event.'
    });
  };

  socket.on('webrtc:offer', async (rawPayload = {}) => {
    try {
      const { roomId, targetSocketId, sdp, media } = rawPayload || {};
      if (!sdp || typeof sdp !== 'object') {
        socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'Valid SDP offer is required.' });
        return;
      }

      const effectiveRoom = roomId || socket.currentRoom;
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        targetSocketId: targetSocketId || null,
        payload: rawPayload,
        maxBytes: MAX_PAYLOAD_BYTES.SDP
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      const payload = {
        sdp,
        media: media || {},
        senderSocketId: socket.id,
        senderRole: socket.user?.accountRole || 'STUDENT'
      };

      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:offer', payload);
      } else {
        socket.to(authz.roomCode).emit('webrtc:offer', payload);
      }
    } catch (err) {
      handleError(err);
    }
  });

  socket.on('webrtc:answer', async (rawPayload = {}) => {
    try {
      const { roomId, targetSocketId, sdp, media } = rawPayload || {};
      if (!targetSocketId || !sdp || typeof sdp !== 'object') {
        socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'targetSocketId and valid SDP answer are required.' });
        return;
      }

      const effectiveRoom = roomId || socket.currentRoom;
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        targetSocketId,
        payload: rawPayload,
        maxBytes: MAX_PAYLOAD_BYTES.SDP
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      io.to(targetSocketId).emit('webrtc:answer', {
        sdp,
        media: media || {},
        senderSocketId: socket.id
      });
    } catch (err) {
      handleError(err);
    }
  });

  socket.on('webrtc:ice-candidate', async (rawPayload = {}) => {
    try {
      const { targetSocketId, roomId, candidate } = rawPayload || {};
      if (!candidate || typeof candidate !== 'object') {
        socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'Valid ICE candidate is required.' });
        return;
      }

      const effectiveRoom = roomId || socket.currentRoom;
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        targetSocketId: targetSocketId || null,
        payload: rawPayload,
        maxBytes: MAX_PAYLOAD_BYTES.ICE,
        rateBucket: 'HIGH_FREQ'
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:ice-candidate', { candidate, senderSocketId: socket.id });
      } else {
        socket.to(authz.roomCode).emit('webrtc:ice-candidate', { candidate, senderSocketId: socket.id });
      }
    } catch (err) {
      handleError(err);
    }
  });

  socket.on('webrtc:request-offer', async (rawPayload = {}) => {
    try {
      const { roomId, targetSocketId } = rawPayload || {};
      const effectiveRoom = roomId || socket.currentRoom;
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        targetSocketId: targetSocketId || null,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      if (targetSocketId) {
        io.to(targetSocketId).emit('webrtc:request-offer', { requesterSocketId: socket.id });
      } else {
        socket.to(authz.roomCode).emit('webrtc:request-offer', { requesterSocketId: socket.id });
      }
    } catch (err) {
      handleError(err);
    }
  });

  socket.on('webrtc:screen-share', async (rawPayload = {}) => {
    try {
      const { roomId, sharing, streamId, trackId } = rawPayload || {};
      const effectiveRoom = roomId || socket.currentRoom;
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      socket.to(authz.roomCode).emit('webrtc:screen-share', {
        sharing: Boolean(sharing),
        streamId: streamId ? String(streamId).slice(0, 128) : null,
        trackId: trackId ? String(trackId).slice(0, 128) : null,
        senderSocketId: socket.id
      });
    } catch (err) {
      handleError(err);
    }
  });
}

module.exports = registerWebRtcHandlers;
