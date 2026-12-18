const Redis = require('ioredis');
const crypto = require('crypto');
const logger = require('../../shared/utilities/logger');

let primaryClient = null;
let pubClient = null;
let subClient = null;
let redisReady = false;
let redisConfigured = false;

// In-memory store strictly for single-instance dev/test when Redis is not configured
const memoryKV = new Map();
const memoryHashes = new Map();
const memorySets = new Map();

class RedisUnavailableError extends Error {
  constructor(message = 'Distributed coordination store (Redis) is temporarily unavailable.') {
    super(message);
    this.name = 'RedisUnavailableError';
    this.statusCode = 503;
    this.code = 'REDIS_UNAVAILABLE';
  }
}

class LockContentionError extends Error {
  constructor(message = 'Concurrent operation in progress. Please retry.') {
    super(message);
    this.name = 'LockContentionError';
    this.statusCode = 409;
    this.code = 'LOCK_CONTENTION';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function purgeExpiredMemoryKey(key) {
  const entry = memoryKV.get(key);
  if (entry && entry.expiresAt && entry.expiresAt <= Date.now()) {
    memoryKV.delete(key);
    return true;
  }
  return false;
}

function purgeExpiredMemoryHash(key) {
  const entry = memoryHashes.get(key);
  if (entry && entry.expiresAt && entry.expiresAt <= Date.now()) {
    memoryHashes.delete(key);
    return true;
  }
  return false;
}

function isRedisEnabled() {
  return Boolean(process.env.REDIS_URL && process.env.REDIS_ENABLED !== 'false');
}

function isStrictRedisMode() {
  return isRedisEnabled() && (process.env.NODE_ENV === 'production' || process.env.REDIS_STRICT === 'true');
}

function assertRedisAvailableForStrictMode() {
  if (isRedisEnabled() && (!primaryClient || !redisReady)) {
    if (isStrictRedisMode()) {
      throw new RedisUnavailableError();
    }
  }
}

async function initRedis() {
  if (!isRedisEnabled()) {
    redisConfigured = false;
    redisReady = false;
    return { enabled: false, connected: false, strictMode: false };
  }

  if (primaryClient && redisReady) {
    return { enabled: true, connected: true, strictMode: isStrictRedisMode() };
  }

  redisConfigured = true;
  const redisUrl = process.env.REDIS_URL;

  try {
    primaryClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: true,
      retryStrategy(times) {
        if (times > 8) return null;
        return Math.min(times * 250, 2000);
      }
    });

    primaryClient.on('ready', () => {
      redisReady = true;
      logger.info('redis_connected', { mode: 'primary' });
    });

    primaryClient.on('error', (err) => {
      redisReady = false;
      logger.warn('redis_error', { message: err.message });
    });

    primaryClient.on('close', () => {
      redisReady = false;
    });

    primaryClient.on('end', () => {
      redisReady = false;
    });

    await primaryClient.connect();
    await primaryClient.ping();
    redisReady = true;
    return { enabled: true, connected: true, strictMode: isStrictRedisMode() };
  } catch (err) {
    redisReady = false;
    logger.warn(isStrictRedisMode() ? 'redis_unavailable_degraded_mode' : 'redis_unavailable_fallback_memory', {
      message: err.message
    });
    try {
      await primaryClient?.quit();
    } catch (_) {}
    primaryClient = null;
    return { enabled: true, connected: false, strictMode: isStrictRedisMode() };
  }
}

async function getRedisPubSubClients() {
  if (!isRedisEnabled() || !redisReady || !primaryClient) return null;
  if (pubClient && subClient) return { pubClient, subClient };

  try {
    pubClient = primaryClient.duplicate();
    subClient = primaryClient.duplicate();
    pubClient.on('error', (err) => logger.warn('redis_pubsub_error', { client: 'pub', message: err.message }));
    subClient.on('error', (err) => logger.warn('redis_pubsub_error', { client: 'sub', message: err.message }));
    await Promise.all([pubClient.connect().catch(() => {}), subClient.connect().catch(() => {})]);
    return { pubClient, subClient };
  } catch (err) {
    logger.warn('redis_pubsub_init_failed', { message: err.message });
    return null;
  }
}

function getRedisStatus() {
  const configured = isRedisEnabled();
  const connected = Boolean(primaryClient && redisReady);
  const strictMode = isStrictRedisMode();
  return {
    configured,
    connected,
    strictMode,
    degraded: configured && !connected,
    mode: connected ? 'redis' : strictMode ? 'degraded-unavailable' : 'memory-fallback'
  };
}

function getPrimaryRedisClient() {
  return primaryClient && redisReady ? primaryClient : null;
}

const store = {
  async get(key) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.get(key);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryKey(key);
    return memoryKV.get(key)?.value ?? null;
  },

  async set(key, value, ttlSeconds = null) {
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        if (ttlSeconds && ttlSeconds > 0) {
          return primaryClient.set(key, strVal, 'EX', Math.ceil(ttlSeconds));
        }
        return primaryClient.set(key, strVal);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    memoryKV.set(key, {
      value: strVal,
      expiresAt: ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null
    });
    return 'OK';
  },

  async setIfNotExists(key, value, ttlSeconds = 60) {
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        const res = await primaryClient.set(key, strVal, 'EX', Math.ceil(ttlSeconds), 'NX');
        return res === 'OK';
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryKey(key);
    if (memoryKV.has(key)) return false;
    memoryKV.set(key, { value: strVal, expiresAt: Date.now() + ttlSeconds * 1000 });
    return true;
  },

  async del(key) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.del(key);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    memoryHashes.delete(key);
    memorySets.delete(key);
    return memoryKV.delete(key) ? 1 : 0;
  },

  async incrWithTtl(key, ttlSeconds) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        const val = await primaryClient.incr(key);
        if (val === 1 && ttlSeconds > 0) {
          await primaryClient.expire(key, Math.ceil(ttlSeconds));
        }
        return val;
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryKey(key);
    const current = Number(memoryKV.get(key)?.value || 0) + 1;
    const existingExpiry = memoryKV.get(key)?.expiresAt;
    memoryKV.set(key, {
      value: String(current),
      expiresAt: existingExpiry || (ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null)
    });
    return current;
  },

  async hset(key, field, value) {
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.hset(key, String(field), strVal);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryHash(key);
    if (!memoryHashes.has(key)) memoryHashes.set(key, { map: new Map(), expiresAt: null });
    memoryHashes.get(key).map.set(String(field), strVal);
    return 1;
  },

  async hsetnx(key, field, value) {
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.hsetnx(key, String(field), strVal);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryHash(key);
    if (!memoryHashes.has(key)) memoryHashes.set(key, { map: new Map(), expiresAt: null });
    const h = memoryHashes.get(key).map;
    if (h.has(String(field))) return 0;
    h.set(String(field), strVal);
    return 1;
  },

  async hget(key, field) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.hget(key, String(field));
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryHash(key);
    return memoryHashes.get(key)?.map?.get(String(field)) ?? null;
  },

  async hdel(key, field) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.hdel(key, String(field));
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryHash(key);
    return memoryHashes.get(key)?.map?.delete(String(field)) ? 1 : 0;
  },

  async hgetall(key) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.hgetall(key);
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    purgeExpiredMemoryHash(key);
    const entry = memoryHashes.get(key);
    if (!entry?.map) return {};
    return Object.fromEntries(entry.map.entries());
  },

  async expire(key, ttlSeconds) {
    if (isRedisEnabled()) {
      if (primaryClient && redisReady) {
        return primaryClient.expire(key, Math.ceil(ttlSeconds));
      }
      if (isStrictRedisMode()) throw new RedisUnavailableError();
    }
    const existingKV = memoryKV.get(key);
    if (existingKV) {
      existingKV.expiresAt = Date.now() + ttlSeconds * 1000;
    }
    const existingHash = memoryHashes.get(key);
    if (existingHash) {
      existingHash.expiresAt = Date.now() + ttlSeconds * 1000;
    }
    return 1;
  },

  async eval(script, keys = [], args = []) {
    assertRedisAvailableForStrictMode();
    if (!primaryClient || !redisReady) {
      throw new RedisUnavailableError('Redis eval requires an active Redis connection.');
    }
    return primaryClient.eval(script, keys.length, ...keys, ...args);
  },

  /**
   * Acquires a fenced distributed lock with bounded retries + jitter.
   * Returns a release() callback ONLY on lock acquisition; returns null on contention exhaustion.
   * Throws RedisUnavailableError when Redis is required (strict mode) and disconnected.
   */
  async acquireLock(lockKey, ttlMs = 5000, options = {}) {
    const retries = Number.isInteger(options.retries) ? Math.max(0, options.retries) : 8;
    const retryDelayMs = Number(options.retryDelayMs) || 30;
    const retryJitterMs = Number(options.retryJitterMs) || 25;
    const safeTtlMs = Math.max(250, Math.min(Number(ttlMs) || 5000, 60000));
    const token = crypto.randomUUID();
    const key = `lock:${lockKey}`;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (isRedisEnabled()) {
        if (!primaryClient || !redisReady) {
          if (isStrictRedisMode()) throw new RedisUnavailableError();
        } else {
          const ok = await primaryClient.set(key, token, 'PX', safeTtlMs, 'NX');
          if (ok === 'OK') {
            const release = async () => {
              try {
                const script =
                  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';
                return await primaryClient.eval(script, 1, key, token);
              } catch (_) {
                return 0;
              }
            };
            release.token = token;
            release.lockKey = key;
            return release;
          }
          if (attempt < retries) {
            await sleep(retryDelayMs + Math.floor(Math.random() * retryJitterMs));
          }
          continue;
        }
      }

      // Single-instance explicit non-strict dev/test fallback
      purgeExpiredMemoryKey(key);
      if (!memoryKV.has(key)) {
        memoryKV.set(key, { value: token, expiresAt: Date.now() + safeTtlMs });
        const release = async () => {
          const entry = memoryKV.get(key);
          if (entry?.value === token) {
            memoryKV.delete(key);
            return 1;
          }
          return 0;
        };
        release.token = token;
        release.lockKey = key;
        return release;
      }

      if (attempt < retries) {
        await sleep(retryDelayMs + Math.floor(Math.random() * retryJitterMs));
      }
    }

    return null;
  }
};

async function closeRedis() {
  const clients = [pubClient, subClient, primaryClient].filter(Boolean);
  pubClient = null;
  subClient = null;
  primaryClient = null;
  redisReady = false;
  await Promise.all(
    clients.map(async (c) => {
      try {
        await c.quit();
      } catch (_) {
        try { c.disconnect(); } catch (_2) {}
      }
    })
  );
}

module.exports = {
  initRedis,
  getRedisPubSubClients,
  getRedisStatus,
  getPrimaryRedisClient,
  isRedisEnabled,
  isStrictRedisMode,
  RedisUnavailableError,
  LockContentionError,
  store,
  closeRedis,
  _memoryKV: memoryKV,
  _memoryHashes: memoryHashes
};
