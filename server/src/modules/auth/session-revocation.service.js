const { store, getPrimaryRedisClient, getRedisPubSubClients } = require('../../integrations/redis/redis.client');
const logger = require('../../shared/utilities/logger');

const REVOCATION_CHANNEL = 'intervai:auth:revoked';
const USER_CACHE_TTL_MS = 5000;
const MAX_CACHE_SIZE = 2000;

const userAuthCache = new Map();
let subscriberAttached = false;
let localIoRef = null;
const registeredIos = new Set();

function setCachedSocketUser(userId, userRecord) {
  if (!userId || !userRecord) return;
  if (userAuthCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = userAuthCache.keys().next().value;
    if (oldestKey) userAuthCache.delete(oldestKey);
  }
  userAuthCache.set(String(userId), {
    data: userRecord,
    expiresAt: Date.now() + USER_CACHE_TTL_MS
  });
}

function getCachedSocketUser(userId) {
  const entry = userAuthCache.get(String(userId));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    userAuthCache.delete(String(userId));
    return null;
  }
  return entry.data;
}

function invalidateCachedUser(userId) {
  if (userId) {
    userAuthCache.delete(String(userId));
  }
}

function disconnectMatchingSockets(io, { userId = null, sessionId = null, dualCamInterviewId = null, reason = 'Session revoked. Please sign in again.' }) {
  const targetIo = io || localIoRef;
  if (!targetIo?.sockets?.sockets) return 0;

  let disconnected = 0;
  for (const sock of targetIo.sockets.sockets.values()) {
    const matchesUser = userId && String(sock.user?._id || '') === String(userId) && !sock.isDualCam;
    const matchesSession = sessionId && sock.sessionId && String(sock.sessionId) === String(sessionId);
    const matchesDualCam = dualCamInterviewId && sock.isDualCam && String(sock.pairingInterviewId) === String(dualCamInterviewId);

    if (matchesSession || matchesUser || matchesDualCam) {
      disconnected += 1;
      try {
        if (matchesDualCam) {
          sock.emit('dual-camera:revoked', { reason });
        } else {
          sock.emit('auth-error', { code: 'SESSION_REVOKED', message: reason });
        }
        sock.disconnect(true);
      } catch (_) {}
    }
  }
  return disconnected;
}

async function publishRevocationEvent(payload) {
  const client = getPrimaryRedisClient();
  if (client) {
    try {
      await client.publish(REVOCATION_CHANNEL, JSON.stringify(payload));
    } catch (err) {
      logger.warn('revocation_publish_failed', { message: err.message });
    }
  }
}

async function initSocketRevocationSubscriber(io) {
  if (io) {
    localIoRef = io;
    registeredIos.add(io);
  }
  if (subscriberAttached) return;

  const pubSub = await getRedisPubSubClients();
  if (!pubSub?.subClient) return;

  try {
    await pubSub.subClient.subscribe(REVOCATION_CHANNEL);
    pubSub.subClient.on('message', (channel, rawMessage) => {
      if (channel !== REVOCATION_CHANNEL) return;
      try {
        const msg = JSON.parse(rawMessage);
        if (msg.userId) invalidateCachedUser(msg.userId);
        for (const targetIo of registeredIos) {
          disconnectMatchingSockets(targetIo, msg);
        }
      } catch (_) {}
    });
    subscriberAttached = true;
  } catch (err) {
    logger.warn('revocation_subscriber_failed', { message: err.message });
  }
}

async function revokeJti(jti, userId = null, io = null, ttlSeconds = 3600, reason = 'Logged out') {
  if (!jti) return;
  try {
    await store.set(`auth:revoked:jti:${jti}`, '1', ttlSeconds);
  } catch (_) {}
  if (userId) invalidateCachedUser(userId);

  const event = { sessionId: String(jti), userId: null, reason };
  disconnectMatchingSockets(io, event);
  await publishRevocationEvent(event);
}

async function revokeUserVersion(userId, newTokenVersion, io = null, reason = 'Session revoked across all devices.') {
  if (!userId) return;
  const uid = String(userId);
  invalidateCachedUser(uid);
  try {
    await store.set(`auth:min_tv:${uid}`, String(Number(newTokenVersion) || 0), 86400);
  } catch (_) {}

  const event = { userId: uid, tokenVersion: Number(newTokenVersion) || 0, reason };
  disconnectMatchingSockets(io, event);
  await publishRevocationEvent(event);
}

async function revokeDualCamInterview(interviewId, io = null, reason = 'Dual-camera pairing session revoked.') {
  if (!interviewId) return;
  const sId = String(interviewId);
  const event = { dualCamInterviewId: sId, reason };
  disconnectMatchingSockets(io, event);
  await publishRevocationEvent(event);
}

async function isSessionRevoked({ jti, userId, tokenVersion }) {
  if (jti) {
    try {
      const revokedJti = await store.get(`auth:revoked:jti:${jti}`);
      if (revokedJti) return true;
    } catch (_) {}
  }
  if (userId !== undefined && userId !== null && typeof tokenVersion === 'number') {
    try {
      const minTv = await store.get(`auth:min_tv:${String(userId)}`);
      if (minTv !== null && Number(tokenVersion) < Number(minTv)) {
        return true;
      }
    } catch (_) {}
  }
  return false;
}

module.exports = {
  REVOCATION_CHANNEL,
  setCachedSocketUser,
  getCachedSocketUser,
  invalidateCachedUser,
  initSocketRevocationSubscriber,
  disconnectMatchingSockets,
  revokeJti,
  revokeUserVersion,
  revokeDualCamInterview,
  isSessionRevoked
};
