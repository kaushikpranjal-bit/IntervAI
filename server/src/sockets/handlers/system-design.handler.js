const roomState = require('../../modules/collaboration/room-state.service');
const { persistSystemDesignWithRetry } = require('../../modules/collaboration/workspace-persistence.service');
const { authorizeInterviewSocketEvent, MAX_PAYLOAD_BYTES } = require('../middleware/socket-auth.middleware');
const logger = require('../../shared/utilities/logger');

function sanitizeSystemDesignPayload({ nodes, edges, diagramNotes, canvasState }) {
  const safeNodes = (Array.isArray(nodes) ? nodes : []).slice(0, 200).map((n) => ({
    id: String(n?.id || '').slice(0, 64),
    type: String(n?.type || 'SERVICE').slice(0, 40),
    label: String(n?.label || '').slice(0, 120),
    x: Number.isFinite(Number(n?.x)) ? Math.max(-5000, Math.min(10000, Number(n.x))) : 100,
    y: Number.isFinite(Number(n?.y)) ? Math.max(-5000, Math.min(10000, Number(n.y))) : 100,
    notes: String(n?.notes || '').slice(0, 1000),
    config: n?.config && typeof n.config === 'object' ? n.config : undefined
  }));

  const safeEdges = (Array.isArray(edges) ? edges : []).slice(0, 400).map((e) => ({
    id: String(e?.id || '').slice(0, 80),
    from: String(e?.from || '').slice(0, 64),
    to: String(e?.to || '').slice(0, 64),
    label: String(e?.label || '').slice(0, 80)
  }));

  return {
    nodes: safeNodes,
    edges: safeEdges,
    diagramNotes: String(diagramNotes || '').slice(0, 10000),
    canvasState: canvasState && typeof canvasState === 'object' ? canvasState : {}
  };
}

function registerSystemDesignHandlers({ io, socket }) {
  socket.on('system-design:change', async (rawPayload = {}, ack) => {
    const { roomId, nodes, edges, diagramNotes, canvasState, canvasVersion } = rawPayload || {};
    const effectiveRoom = roomId || socket.currentRoom;

    if (!Array.isArray(nodes) || (edges !== undefined && !Array.isArray(edges))) {
      socket.emit('error-event', { code: 'INVALID_PAYLOAD', message: 'System design nodes and edges must be arrays.' });
      if (typeof ack === 'function') ack({ ok: false, code: 'INVALID_PAYLOAD' });
      return;
    }

    try {
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        roomCode: effectiveRoom,
        requireRoomJoined: true,
        payload: rawPayload,
        maxBytes: MAX_PAYLOAD_BYTES.SYSTEM_DESIGN,
        rateBucket: 'HIGH_FREQ'
      });
      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        if (typeof ack === 'function') ack({ ok: false, code: authz.code, message: authz.message });
        return;
      }

      const sanitized = sanitizeSystemDesignPayload({ nodes, edges, diagramNotes, canvasState });
      const updated = await roomState.updateSystemDesignState(authz.roomCode, sanitized, {
        clientCanvasVersion: canvasVersion
      });

      if (updated.finalized) {
        const msg = 'Interview has concluded and the workspace is finalized.';
        socket.emit('error-event', { code: 'ROOM_FINALIZED', message: msg });
        if (typeof ack === 'function') ack({ ok: false, code: 'ROOM_FINALIZED', message: msg });
        return;
      }

      if (updated.stale) {
        socket.emit('system-design:update', {
          ...(updated.systemDesign || {}),
          canvasVersion: updated.canvasVersion,
          staleRejected: true,
          reason: updated.reason || 'STALE_VERSION'
        });
        if (typeof ack === 'function') {
          ack({
            ok: false,
            stale: true,
            reason: updated.reason || 'STALE_VERSION',
            code: updated.invalidVersion ? 'VERSION_REQUIRED' : updated.reason,
            canvasVersion: updated.canvasVersion
          });
        }
        return;
      }

      persistSystemDesignWithRetry({
        interviewId: authz.interview._id,
        nodes: sanitized.nodes,
        edges: sanitized.edges,
        diagramNotes: sanitized.diagramNotes,
        canvasState: sanitized.canvasState,
        canvasVersion: updated.canvasVersion
      }).catch((persistErr) => {
        logger.error('async_design_snapshot_persistence_failed', {
          interviewId: String(authz.interview._id),
          canvasVersion: updated.canvasVersion,
          error: persistErr?.message
        });
      });

      socket.emit('system-design:ack', { canvasVersion: updated.canvasVersion });
      if (typeof ack === 'function') {
        ack({ ok: true, canvasVersion: updated.canvasVersion });
      }
      socket.to(authz.roomCode).emit('system-design:update', {
        ...sanitized,
        canvasVersion: updated.canvasVersion,
        senderSocketId: socket.id
      });
    } catch (err) {
      const code = err?.code || 'INTERNAL_ERROR';
      const message = err?.message || 'Unable to update system design.';
      socket.emit('error-event', { code, message });
      if (typeof ack === 'function') ack({ ok: false, code, message });
    }
  });
}

module.exports = {
  registerSystemDesignHandlers,
  sanitizeSystemDesignPayload
};
