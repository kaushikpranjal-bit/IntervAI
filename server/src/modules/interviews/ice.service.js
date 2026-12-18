const crypto = require('crypto');

const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

/**
 * Generates short-lived Coturn REST API HMAC-SHA1 TURN credentials bound to a user ID.
 * Never returns TURN_SECRET to clients.
 */
function buildIceServersForUser(userId) {
  const servers = [...DEFAULT_STUN_SERVERS];
  const turnUrlRaw = (process.env.TURN_SERVER_URL || '').trim();
  const turnSecret = (process.env.TURN_SECRET || '').trim();
  const ttlSeconds = Math.min(Math.max(Number(process.env.TURN_CREDENTIAL_TTL_SECONDS) || 3600, 60), 86400);

  if (turnUrlRaw && turnSecret) {
    const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
    const username = `${expiry}:${String(userId || 'anon')}`;
    const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');

    const urls = turnUrlRaw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (urls.length > 0) {
      servers.push({
        urls,
        username,
        credential
      });
    }
  }

  return {
    iceServers: servers,
    turnConfigured: Boolean(turnUrlRaw && turnSecret),
    ttlSeconds
  };
}

module.exports = {
  DEFAULT_STUN_SERVERS,
  buildIceServersForUser
};
