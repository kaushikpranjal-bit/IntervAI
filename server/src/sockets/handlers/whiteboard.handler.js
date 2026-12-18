const Interview = require('../../modules/interviews/interview.model');
const whiteboard = require('../../modules/collaboration/whiteboard.service');
const { resolveCollabConfig } = require('../../modules/collab-rooms/collab-room.config');
const { authorizeInterviewSocketEvent, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');
const logger = require('../../shared/utilities/logger');

/**
 * Collaborative Rooms whiteboard.
 *
 *   whiteboard:sync     client -> server (ack: { elements, seq, clearSeq })
 *   whiteboard:op       client -> server, op = { kind: 'add', elements } | { kind: 'remove', ids } | { kind: 'restore', ids }
 *                                                | { kind: 'clear', scope: 'all' | 'mine' }
 *                       'restore' (undo of an erase or clear) brings items back with their original author;
 *                       it is broadcast as an 'add' of the restored items.
 *                       server -> others  { op, seq, by }
 *   whiteboard:preview  in-progress stroke, relayed to others and never stored
 */
function registerWhiteboardHandlers({ io, socket }) {
  const reply = (ack, payload) => {
    if (typeof ack === 'function') ack(payload);
  };

  async function authorize(rawPayload, ack) {
    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      roomCode: rawPayload?.roomId || socket.currentRoom,
      requireRoomJoined: true,
      payload: rawPayload,
      maxBytes: MAX_PAYLOAD_BYTES.WHITEBOARD,
      rateBucket: 'WHITEBOARD'
    });
    if (!authz.ok) {
      reply(ack, { ok: false, code: authz.code, message: authz.message });
      return null;
    }
    const interview = await Interview.findById(authz.interview._id)
      .select('title description isCodingRoom mockMode createdBy participants p2pRoles collabRoom')
      .lean();
    const config = resolveCollabConfig(interview);
    if (!config) {
      reply(ack, { ok: false, code: 'NOT_A_COLLAB_ROOM', message: 'The whiteboard is only available in Collaborative Rooms.' });
      return null;
    }
    return { ...authz, config };
  }

  socket.on('whiteboard:sync', async (rawPayload = {}, ack) => {
    try {
      const ctx = await authorize(rawPayload, ack);
      if (!ctx) return;
      const board = await whiteboard.getBoard(ctx.interview._id);
      reply(ack, { ok: true, ...board });
    } catch (err) {
      logger.error('whiteboard_sync_failed', { error: err?.message });
      reply(ack, { ok: false, code: 'INTERNAL_ERROR', message: 'Whiteboard could not be loaded.' });
    }
  });

  socket.on('whiteboard:op', async (rawPayload = {}, ack) => {
    try {
      const ctx = await authorize(rawPayload, ack);
      if (!ctx) return;
      const op = rawPayload?.op || {};
      const interviewId = ctx.interview._id;
      const actorId = whiteboard.toObjectId(socket.user._id);
      const by = { userId: String(socket.user._id), name: socket.user.fullName || 'Participant' };
      let broadcastOp;
      let seq;

      if (op.kind === 'add') {
        const result = await whiteboard.addElements({ interviewId, authorId: actorId, elements: op.elements });
        seq = result.seq;
        broadcastOp = { kind: 'add', elements: result.elements };
      } else if (op.kind === 'remove') {
        const result = await whiteboard.removeElements({ interviewId, ids: op.ids });
        seq = result.seq;
        broadcastOp = { kind: 'remove', ids: result.ids };
      } else if (op.kind === 'restore') {
        const result = await whiteboard.restoreElements({ interviewId, ids: op.ids });
        seq = result.seq;
        broadcastOp = { kind: 'add', elements: result.elements };
      } else if (op.kind === 'clear') {
        const canClearAll = ctx.isOwner || ctx.isAdmin;
        const result = await whiteboard.clearBoard({ interviewId, actorId, scope: op.scope === 'all' ? 'all' : 'mine', canClearAll });
        seq = result.seq;
        broadcastOp = result.scope === 'all' ? { kind: 'clear', scope: 'all', clearSeq: result.clearSeq } : { kind: 'remove', ids: result.ids };
      } else {
        reply(ack, { ok: false, code: 'INVALID_PAYLOAD', message: 'Unknown whiteboard operation.' });
        return;
      }

      socket.to(ctx.roomCode).emit('whiteboard:op', { op: broadcastOp, seq, by });
      reply(ack, { ok: true, seq, op: broadcastOp });
    } catch (err) {
      const code = err?.code || 'INTERNAL_ERROR';
      const known = err?.statusCode && err.statusCode < 500;
      if (!known) logger.error('whiteboard_op_failed', { error: err?.message });
      reply(ack, { ok: false, code, message: known ? err.message : 'Whiteboard update failed.' });
    }
  });

  // Previews are cosmetic: only sockets already admitted to the room may relay them, and nothing is stored.
  socket.on('whiteboard:preview', async (rawPayload = {}) => {
    const room = String(rawPayload?.roomId || socket.currentRoom || '').trim().toUpperCase();
    if (!room || !socket.rooms.has(room) || socket.currentRoom !== room) return;
    const authz = await authorizeInterviewSocketEvent({
      socket,
      io,
      roomCode: room,
      requireRoomJoined: true,
      payload: rawPayload,
      maxBytes: MAX_PAYLOAD_BYTES.WHITEBOARD_PREVIEW,
      rateBucket: 'WHITEBOARD_PREVIEW'
    }).catch(() => ({ ok: false }));
    if (!authz.ok) return;
    try {
      const preview = rawPayload.element ? whiteboard.sanitizeElement(rawPayload.element) : null;
      socket.volatile.to(authz.roomCode).emit('whiteboard:preview', {
        userId: String(socket.user._id),
        name: socket.user.fullName || 'Participant',
        element: preview ? { id: preview.elementId, kind: preview.kind, ...preview.data } : null
      });
    } catch (_) {
      // Malformed previews are dropped silently; the final item is validated when it is added.
    }
  });
}

module.exports = registerWhiteboardHandlers;
