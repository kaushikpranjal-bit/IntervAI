const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const { socketAuthMiddleware } = require('./middleware/socket-auth.middleware');
const registerRoomHandlers = require('./handlers/room.handler');
const registerCodingHandlers = require('./handlers/coding.handler');
const registerWebRtcHandlers = require('./handlers/webrtc.handler');
const registerDualCameraHandlers = require('./handlers/dual-camera.handler');
const registerMonitoringHandlers = require('./handlers/monitoring.handler');
const { registerSystemDesignHandlers } = require('./handlers/system-design.handler');
const registerWhiteboardHandlers = require('./handlers/whiteboard.handler');
const { getRedisPubSubClients } = require('../integrations/redis/redis.client');
const { initSocketRevocationSubscriber } = require('../modules/auth/session-revocation.service');
const logger = require('../shared/utilities/logger');

async function attachSocketGateway({ server, isAllowedOrigin, app }) {
  const io = new Server(server, {
    maxHttpBufferSize: 512 * 1024, // 512 KB cap at transport level
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST'],
      credentials: true
    }
  });

  const pubSub = await getRedisPubSubClients();
  if (pubSub) {
    io.adapter(createAdapter(pubSub.pubClient, pubSub.subClient));
    logger.info('socket_redis_adapter_enabled');
  }

  await initSocketRevocationSubscriber(io);

  const activeDualCams = new Map();
  app.set('io', io);
  app.set('activeDualCams', activeDualCams);

  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    logger.info('socket_connected', {
      socketId: socket.id,
      userId: String(socket.user?._id || ''),
      role: socket.user?.accountRole,
      isDualCam: Boolean(socket.isDualCam)
    });

    // Enforce access-token expiration even on idle/read-only connections
    let expiryTimer = null;
    if (socket.tokenExpiresAt && Number.isFinite(socket.tokenExpiresAt)) {
      const msUntilExpiry = socket.tokenExpiresAt - Date.now();
      const maxTimeoutMs = 2147483647;
      if (msUntilExpiry <= 0) {
        socket.emit('auth-error', { code: 'TOKEN_EXPIRED', message: 'Session access token has expired. Please refresh.' });
        socket.disconnect(true);
        return;
      }
      if (msUntilExpiry <= maxTimeoutMs) {
        expiryTimer = setTimeout(() => {
          try {
            socket.emit('auth-error', { code: 'TOKEN_EXPIRED', message: 'Session access token has expired. Please refresh.' });
            socket.disconnect(true);
          } catch (_) {}
        }, msUntilExpiry);
        expiryTimer.unref?.();
      }
    }

    socket.on('disconnect', () => {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
    });

    registerRoomHandlers({ io, socket, activeDualCams });
    registerCodingHandlers({ io, socket });
    registerWebRtcHandlers({ io, socket });
    registerDualCameraHandlers({ io, socket, activeDualCams });
    registerWhiteboardHandlers({ io, socket });
    registerMonitoringHandlers({ io, socket });
    registerSystemDesignHandlers({ io, socket });
  });

  return io;
}

module.exports = { attachSocketGateway };
