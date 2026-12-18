const {
  store,
  getPrimaryRedisClient,
  isRedisEnabled,
  isStrictRedisMode,
  RedisUnavailableError,
  LockContentionError,
  _memoryKV
} = require('../../integrations/redis/redis.client');

const MAX_SOURCE_CODE_BYTES = 64 * 1024;

const DEFAULT_ROOM_TTL_SECONDS = Math.max(60, Number(process.env.ROOM_STATE_TTL_SECONDS) || 6 * 60 * 60);
const DEFAULT_PARTICIPANT_STALE_MS = Math.max(15000, Number(process.env.PARTICIPANT_HEARTBEAT_TTL_MS) || 90000);

// Single-instance local state used ONLY when Redis is disabled (or non-strict dev without Redis)
const localRooms = new Map();

function normalizeRoomCode(roomId) {
  return String(roomId || '').trim().toUpperCase();
}

function fieldsKey(roomCode) {
  return `room:${normalizeRoomCode(roomCode)}:fields`;
}

function participantsKey(roomCode) {
  return `room:${normalizeRoomCode(roomCode)}:participants`;
}

function getLocalRoom(roomCode) {
  const code = normalizeRoomCode(roomCode);
  let room = localRooms.get(code);
  if (room && room.expiresAt && room.expiresAt <= Date.now()) {
    localRooms.delete(code);
    room = null;
  }
  if (!room) {
    room = {
      code: null,
      codeVersion: 0,
      language: 'javascript',
      systemDesign: null,
      canvasVersion: 0,
      token: null,
      finalized: false,
      participants: new Map(), // socketId -> participantInfo
      expiresAt: Date.now() + DEFAULT_ROOM_TTL_SECONDS * 1000,
      updatedAt: Date.now()
    };
    localRooms.set(code, room);
  }
  return room;
}

function roomFinalizedError() {
  const err = new LockContentionError('Interview has concluded and the workspace is finalized.');
  err.code = 'ROOM_FINALIZED';
  err.statusCode = 409;
  return err;
}

function useAuthoritativeRedis() {
  const client = getPrimaryRedisClient();
  if (client) return client;
  if (isRedisEnabled() && isStrictRedisMode()) {
    throw new RedisUnavailableError();
  }
  return null;
}

async function getRoomTtlSeconds(roomCode, client) {
  const code = normalizeRoomCode(roomCode);
  if (client) {
    const rawExp = await client.hget(fieldsKey(code), 'expiresAt');
    if (rawExp) {
      const remaining = Math.ceil((Number(rawExp) - Date.now()) / 1000);
      if (remaining > 0) return Math.min(remaining, DEFAULT_ROOM_TTL_SECONDS * 4);
    }
    return DEFAULT_ROOM_TTL_SECONDS;
  }
  const local = getLocalRoom(code);
  const remaining = Math.ceil(((local.expiresAt || Date.now() + DEFAULT_ROOM_TTL_SECONDS * 1000) - Date.now()) / 1000);
  return Math.max(60, remaining);
}

const LUA_SET_TOKEN = `
local fieldKey = KEYS[1]
local lockKey = KEYS[2]
local lockToken = ARGV[1]
local nextTokenJson = ARGV[2]
local expectMode = ARGV[3]
local expectedSocketId = ARGV[4]
local ttlSec = tonumber(ARGV[5]) or 21600
local nowMs = ARGV[6]

if redis.call("GET", lockKey) ~= lockToken then
  return cjson.encode({ conflict = true, reason = "LOCK_EXPIRED" })
end

if redis.call("HGET", fieldKey, "finalized") == "1" then
  return cjson.encode({ finalized = true, reason = "ROOM_FINALIZED" })
end

local rawCurrent = redis.call("HGET", fieldKey, "token")
local curTok = nil
if rawCurrent and rawCurrent ~= "" then
  local ok, parsed = pcall(cjson.decode, rawCurrent)
  if ok and parsed then curTok = parsed end
end

if expectMode == "ABSENT" then
  if curTok ~= nil then
    return cjson.encode({ conflict = true, reason = "TOKEN_ALREADY_HELD", current = curTok })
  end
elseif expectMode == "MATCH_SOCKET" then
  if curTok == nil or tostring(curTok.holderSocketId or "") ~= expectedSocketId then
    return cjson.encode({ conflict = true, reason = "TOKEN_OWNER_MISMATCH", current = curTok or cjson.null })
  end
end

local nextSeq = (tonumber(redis.call("HGET", fieldKey, "tokenSeq") or "0") or 0) + 1
redis.call("HSET", fieldKey, "tokenSeq", tostring(nextSeq), "updatedAt", nowMs)

if nextTokenJson == "" then
  redis.call("HDEL", fieldKey, "token")
  redis.call("EXPIRE", fieldKey, ttlSec)
  return cjson.encode({ conflict = false, token = cjson.null, tokenSeq = nextSeq })
end

local okNext, nextTok = pcall(cjson.decode, nextTokenJson)
if not okNext or not nextTok then
  return cjson.encode({ conflict = true, reason = "INVALID_TOKEN_PAYLOAD" })
end
nextTok.tokenSeq = nextSeq
local finalJson = cjson.encode(nextTok)
redis.call("HSET", fieldKey, "token", finalJson)
redis.call("EXPIRE", fieldKey, ttlSec)
return cjson.encode({ conflict = false, token = nextTok, tokenSeq = nextSeq })
`;

const LUA_ENSURE_DEFAULT_TOKEN = `
local fieldKey = KEYS[1]
local lockKey = KEYS[2]
local lockToken = ARGV[1]
local candidateJson = ARGV[2]
local ttlSec = tonumber(ARGV[3]) or 21600
local nowMs = ARGV[4]

if redis.call("GET", lockKey) ~= lockToken then
  return cjson.encode({ conflict = true, reason = "LOCK_EXPIRED" })
end

if redis.call("HGET", fieldKey, "finalized") == "1" then
  return cjson.encode({ finalized = true, reason = "ROOM_FINALIZED" })
end

local rawCurrent = redis.call("HGET", fieldKey, "token")
if rawCurrent and rawCurrent ~= "" then
  local ok, existing = pcall(cjson.decode, rawCurrent)
  if ok and existing then
    redis.call("EXPIRE", fieldKey, ttlSec)
    return cjson.encode({ conflict = false, created = false, token = existing })
  end
end

local nextSeq = (tonumber(redis.call("HGET", fieldKey, "tokenSeq") or "0") or 0) + 1
local okCand, cand = pcall(cjson.decode, candidateJson)
if not okCand or not cand then
  return cjson.encode({ conflict = true, reason = "INVALID_TOKEN_PAYLOAD" })
end
cand.tokenSeq = nextSeq
redis.call("HSET", fieldKey, "token", cjson.encode(cand), "tokenSeq", tostring(nextSeq), "updatedAt", nowMs)
redis.call("EXPIRE", fieldKey, ttlSec)
return cjson.encode({ conflict = false, created = true, token = cand })
`;

const LUA_UPDATE_CODE = `
local key = KEYS[1]
local nextCode = ARGV[1]
local nextLang = ARGV[2]
local hasValidClientVersion = ARGV[3] == "1"
local clientVersion = tonumber(ARGV[4])
local enforceToken = ARGV[5] == "1"
local actorUserId = ARGV[6]
local actorSocketId = ARGV[7]
local ttlSec = tonumber(ARGV[8]) or 21600
local nowMs = ARGV[9]

if redis.call("HGET", key, "finalized") == "1" then
  return cjson.encode({ finalized = true, reason = "ROOM_FINALIZED" })
end

if enforceToken then
  local rawToken = redis.call("HGET", key, "token")
  if not rawToken or rawToken == "" then
    return cjson.encode({ forbidden = true, reason = "TOKEN_REQUIRED" })
  end
  local ok, tok = pcall(cjson.decode, rawToken)
  if not ok or not tok then
    return cjson.encode({ forbidden = true, reason = "TOKEN_REQUIRED" })
  end
  if tostring(tok.holderUserId or "") ~= actorUserId or tostring(tok.holderSocketId or "") ~= actorSocketId then
    return cjson.encode({
      forbidden = true,
      reason = "TOKEN_NOT_HELD",
      holderUserId = tostring(tok.holderUserId or ""),
      holderSocketId = tostring(tok.holderSocketId or "")
    })
  end
end

local curVer = tonumber(redis.call("HGET", key, "codeVersion") or "0") or 0
local curCode = redis.call("HGET", key, "code")
local curLang = redis.call("HGET", key, "language") or "javascript"

if not hasValidClientVersion or clientVersion == nil or clientVersion < 0 or math.floor(clientVersion) ~= clientVersion then
  return cjson.encode({
    stale = true,
    invalidVersion = true,
    reason = "VERSION_REQUIRED",
    codeVersion = curVer,
    code = curCode == false and "" or curCode,
    language = curLang
  })
end

if clientVersion ~= curVer then
  return cjson.encode({
    stale = true,
    reason = clientVersion < curVer and "STALE_VERSION" or "FUTURE_VERSION",
    codeVersion = curVer,
    code = curCode == false and "" or curCode,
    language = curLang
  })
end

local newVer = curVer + 1
local effectiveLang = (nextLang ~= "" and nextLang) or curLang
redis.call("HSET", key, "code", nextCode, "codeVersion", tostring(newVer), "language", effectiveLang, "updatedAt", nowMs)
redis.call("HSETNX", key, "expiresAt", tostring(tonumber(nowMs) + ttlSec * 1000))
redis.call("EXPIRE", key, ttlSec)

return cjson.encode({
  stale = false,
  code = nextCode,
  codeVersion = newVer,
  language = effectiveLang
})
`;

const LUA_UPDATE_CANVAS = `
local key = KEYS[1]
local nextDesign = ARGV[1]
local hasValidClientVersion = ARGV[2] == "1"
local clientVersion = tonumber(ARGV[3])
local ttlSec = tonumber(ARGV[4]) or 21600
local nowMs = ARGV[5]

if redis.call("HGET", key, "finalized") == "1" then
  return cjson.encode({ finalized = true, reason = "ROOM_FINALIZED" })
end

local curVer = tonumber(redis.call("HGET", key, "canvasVersion") or "0") or 0
local rawDesign = redis.call("HGET", key, "systemDesign")

if not hasValidClientVersion or clientVersion == nil or clientVersion < 0 or math.floor(clientVersion) ~= clientVersion then
  return cjson.encode({
    stale = true,
    invalidVersion = true,
    reason = "VERSION_REQUIRED",
    canvasVersion = curVer,
    systemDesign = rawDesign == false and cjson.null or rawDesign
  })
end

if clientVersion ~= curVer then
  return cjson.encode({
    stale = true,
    reason = clientVersion < curVer and "STALE_VERSION" or "FUTURE_VERSION",
    canvasVersion = curVer,
    systemDesign = rawDesign == false and cjson.null or rawDesign
  })
end

local newVer = curVer + 1
redis.call("HSET", key, "systemDesign", nextDesign, "canvasVersion", tostring(newVer), "updatedAt", nowMs)
redis.call("HSETNX", key, "expiresAt", tostring(tonumber(nowMs) + ttlSec * 1000))
redis.call("EXPIRE", key, ttlSec)

return cjson.encode({
  stale = false,
  canvasVersion = newVer,
  systemDesign = nextDesign
})
`;

const LUA_RELEASE_TOKEN_IF_SOCKET = `
local fieldKey = KEYS[1]
local lockKey = KEYS[2]
local lockToken = ARGV[1]
local targetSocketId = ARGV[2]
local nowMs = ARGV[3]

if redis.call("GET", lockKey) ~= lockToken then
  return cjson.encode({ conflict = true, reason = "LOCK_EXPIRED" })
end

if redis.call("HGET", fieldKey, "finalized") == "1" then
  return cjson.encode({ finalized = true, reason = "ROOM_FINALIZED" })
end

local rawToken = redis.call("HGET", fieldKey, "token")
if not rawToken or rawToken == "" then
  return cjson.encode({ conflict = false, released = false, token = cjson.null })
end
local ok, tok = pcall(cjson.decode, rawToken)
if not ok or not tok then
  return cjson.encode({ conflict = false, released = false, token = cjson.null })
end
if tostring(tok.holderSocketId or "") ~= targetSocketId then
  return cjson.encode({ conflict = false, released = false, token = tok })
end
redis.call("HDEL", fieldKey, "token")
redis.call("HSET", fieldKey, "updatedAt", nowMs)
return cjson.encode({ conflict = false, released = true, token = cjson.null })
`;

async function getRoomState(roomCode) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();

  if (client) {
    const [fields, rawParticipants] = await Promise.all([
      client.hgetall(fieldsKey(code)),
      client.hgetall(participantsKey(code))
    ]);

    let systemDesign = null;
    if (fields?.systemDesign) {
      try {
        systemDesign = JSON.parse(fields.systemDesign);
      } catch (_) {
        systemDesign = null;
      }
    }

    let token = null;
    if (fields?.token) {
      try {
        token = JSON.parse(fields.token);
      } catch (_) {
        token = null;
      }
    }

    const participants = Object.values(rawParticipants || {})
      .map((item) => {
        try {
          return JSON.parse(item);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return {
      code: fields?.code !== undefined ? fields.code : null,
      codeVersion: Number(fields?.codeVersion || 0),
      language: fields?.language || 'javascript',
      systemDesign,
      canvasVersion: Number(fields?.canvasVersion || 0),
      participants,
      token,
      finalized: fields?.finalized === '1',
      expiresAt: fields?.expiresAt ? Number(fields.expiresAt) : null
    };
  }

  const local = getLocalRoom(code);
  return {
    code: local.code,
    codeVersion: local.codeVersion,
    language: local.language,
    systemDesign: local.systemDesign,
    canvasVersion: local.canvasVersion,
    participants: Array.from(local.participants.values()),
    token: local.token,
    finalized: Boolean(local.finalized),
    expiresAt: local.expiresAt
  };
}

async function recoverRoomStateFromMongo(roomCode, { interview, SystemDesignModel } = {}) {
  const code = normalizeRoomCode(roomCode);
  if (!interview?._id) return getRoomState(code);

  const client = useAuthoritativeRedis();
  const snap = interview.workspaceSnapshot || {};

  let designDoc = null;
  if (SystemDesignModel) {
    try {
      designDoc = await SystemDesignModel.findOne({ interviewId: interview._id })
        .select('nodes edges diagramNotes canvasVersion updatedAt')
        .lean();
    } catch (_) {}
  }

  if (client) {
    const release = await store.acquireLock(`recover:${code}`, 3000, { retries: 3 });
    if (release) {
      try {
        const key = fieldsKey(code);
        const ttlSec = interview.expectedEndsAt
          ? Math.max(300, Math.ceil((new Date(interview.expectedEndsAt).getTime() - Date.now()) / 1000) + 3600)
          : DEFAULT_ROOM_TTL_SECONDS;

        const existingCode = await client.hget(key, 'code');
        if (existingCode === null && (snap.code || snap.language || snap.version)) {
          await client.hsetnx(key, 'code', snap.code || '');
          await client.hsetnx(key, 'codeVersion', String(Number(snap.version) || 0));
          await client.hsetnx(key, 'language', snap.language || 'javascript');
        }

        const existingDesign = await client.hget(key, 'systemDesign');
        if (existingDesign === null && designDoc) {
          const payload = {
            nodes: designDoc.nodes || [],
            edges: designDoc.edges || [],
            diagramNotes: designDoc.diagramNotes || ''
          };
          await client.hsetnx(key, 'systemDesign', JSON.stringify(payload));
          await client.hsetnx(key, 'canvasVersion', String(Number(designDoc.canvasVersion) || 0));
        }

        await client.hsetnx(key, 'expiresAt', String(Date.now() + ttlSec * 1000));
        await client.expire(key, ttlSec);
      } finally {
        await release();
      }
    }
    return getRoomState(code);
  }

  const local = getLocalRoom(code);
  if (local.code === null && (snap.code || snap.language || snap.version)) {
    local.code = snap.code || '';
    local.codeVersion = Number(snap.version) || 0;
    local.language = snap.language || 'javascript';
  }
  if (local.systemDesign === null && designDoc) {
    local.systemDesign = {
      nodes: designDoc.nodes || [],
      edges: designDoc.edges || [],
      diagramNotes: designDoc.diagramNotes || ''
    };
    local.canvasVersion = Number(designDoc.canvasVersion) || 0;
  }
  return getRoomState(code);
}

async function setRoomExpiration(roomCode, ttlSeconds) {
  const code = normalizeRoomCode(roomCode);
  const safeTtl = Math.max(60, Math.ceil(Number(ttlSeconds) || DEFAULT_ROOM_TTL_SECONDS));
  const expiresAt = Date.now() + safeTtl * 1000;
  const client = useAuthoritativeRedis();

  if (client) {
    await Promise.all([
      client.hset(fieldsKey(code), 'expiresAt', String(expiresAt)),
      client.expire(fieldsKey(code), safeTtl),
      client.expire(participantsKey(code), safeTtl)
    ]);
    return expiresAt;
  }

  const local = getLocalRoom(code);
  local.expiresAt = expiresAt;
  return expiresAt;
}

async function pruneStaleParticipants(roomCode, maxIdleMs = DEFAULT_PARTICIPANT_STALE_MS) {
  const code = normalizeRoomCode(roomCode);
  const cutoff = Date.now() - Math.max(5000, maxIdleMs);
  const client = useAuthoritativeRedis();

  if (client) {
    const raw = await client.hgetall(participantsKey(code));
    const active = [];
    const staleSocketIds = [];
    for (const [sockId, item] of Object.entries(raw || {})) {
      try {
        const parsed = JSON.parse(item);
        if (parsed && (!parsed.lastHeartbeatAt || parsed.lastHeartbeatAt >= cutoff)) {
          active.push(parsed);
        } else {
          staleSocketIds.push(sockId);
        }
      } catch {
        staleSocketIds.push(sockId);
      }
    }
    if (staleSocketIds.length > 0) {
      await client.hdel(participantsKey(code), ...staleSocketIds);
      for (const staleSockId of staleSocketIds) {
        try {
          await releaseTokenForSocket(code, staleSockId);
        } catch (_) {}
      }
    }
    return active;
  }

  const local = getLocalRoom(code);
  for (const [sockId, entry] of local.participants.entries()) {
    if (entry.lastHeartbeatAt && entry.lastHeartbeatAt < cutoff) {
      local.participants.delete(sockId);
      if (local.token?.holderSocketId === sockId) {
        local.token = null;
      }
    }
  }
  return Array.from(local.participants.values());
}

async function addParticipant(roomCode, participant) {
  const code = normalizeRoomCode(roomCode);
  const entry = {
    socketId: participant.socketId,
    userId: String(participant.userId),
    userName: participant.userName || 'Participant',
    role: participant.role || 'STUDENT',
    joinedAt: new Date().toISOString(),
    lastHeartbeatAt: Date.now()
  };

  const client = useAuthoritativeRedis();
  if (client) {
    const ttlSec = await getRoomTtlSeconds(code, client);
    await client.hset(participantsKey(code), participant.socketId, JSON.stringify(entry));
    await client.expire(participantsKey(code), ttlSec);
    return pruneStaleParticipants(code);
  }

  const local = getLocalRoom(code);
  local.participants.set(participant.socketId, entry);
  return pruneStaleParticipants(code);
}

async function removeParticipant(roomCode, socketId) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();

  if (client) {
    await client.hdel(participantsKey(code), socketId);
    return getParticipants(code);
  }

  const local = getLocalRoom(code);
  local.participants.delete(socketId);
  return Array.from(local.participants.values());
}

async function getParticipants(roomCode) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();

  if (client) {
    const raw = await client.hgetall(participantsKey(code));
    return Object.values(raw || {})
      .map((item) => {
        try {
          return JSON.parse(item);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  return Array.from(getLocalRoom(code).participants.values());
}

async function updateHeartbeat(roomCode, socketId) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();

  if (client) {
    const raw = await client.hget(participantsKey(code), socketId);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw);
      parsed.lastHeartbeatAt = Date.now();
      await client.hset(participantsKey(code), socketId, JSON.stringify(parsed));
      return true;
    } catch {
      return false;
    }
  }

  const local = getLocalRoom(code);
  const existing = local.participants.get(socketId);
  if (!existing) return false;
  existing.lastHeartbeatAt = Date.now();
  return true;
}

async function isSocketParticipantInRoom(roomCode, socketId) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();
  if (client) {
    const raw = await client.hget(participantsKey(code), socketId);
    return Boolean(raw);
  }
  return getLocalRoom(code).participants.has(socketId);
}

async function getToken(roomCode) {
  const code = normalizeRoomCode(roomCode);
  const client = useAuthoritativeRedis();

  if (client) {
    const raw = await client.hget(fieldsKey(code), 'token');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  return getLocalRoom(code).token;
}

async function requireTokenLock(roomCode) {
  const code = normalizeRoomCode(roomCode);
  const release = await store.acquireLock(`token:${code}`, 4000, {
    retries: 8,
    retryDelayMs: 30,
    retryJitterMs: 25
  });
  if (!release) {
    throw new LockContentionError('Unable to acquire coding token lock due to concurrent contention.');
  }
  return release;
}

function assertLocalLockStillHeld(release) {
  const entry = _memoryKV.get(release.lockKey);
  if (!entry || entry.value !== release.token || (entry.expiresAt && entry.expiresAt <= Date.now())) {
    throw new LockContentionError('Distributed lock expired before completing token mutation.');
  }
}

async function setTokenAtomic(roomCode, nextToken, { expectedCurrentSocketId = undefined } = {}) {
  const code = normalizeRoomCode(roomCode);
  const release = await requireTokenLock(code);
  try {
    const client = useAuthoritativeRedis();
    let expectMode = 'ANY';
    let expectedSocketStr = '';
    if (expectedCurrentSocketId === null) {
      expectMode = 'ABSENT';
    } else if (typeof expectedCurrentSocketId === 'string') {
      expectMode = 'MATCH_SOCKET';
      expectedSocketStr = expectedCurrentSocketId;
    }

    if (client) {
      const key = fieldsKey(code);
      const ttlSec = await getRoomTtlSeconds(code, client);
      const rawRes = await client.eval(
        LUA_SET_TOKEN,
        2,
        key,
        release.lockKey,
        release.token,
        nextToken ? JSON.stringify(nextToken) : '',
        expectMode,
        expectedSocketStr,
        String(ttlSec),
        String(Date.now())
      );
      const parsed = JSON.parse(rawRes);
      if (parsed.finalized) {
        throw roomFinalizedError();
      }
      if (parsed.conflict) {
        throw new LockContentionError(
          parsed.reason === 'LOCK_EXPIRED'
            ? 'Lock expired before coding token mutation completed.'
            : 'Coding token ownership changed concurrently.'
        );
      }
      return parsed.token;
    }

    assertLocalLockStillHeld(release);
    const local = getLocalRoom(code);
    if (local.finalized) {
      throw roomFinalizedError();
    }
    const current = local.token;
    if (expectMode === 'ABSENT' && current) {
      throw new LockContentionError('Coding token is already held.');
    }
    if (expectMode === 'MATCH_SOCKET' && (!current || current.holderSocketId !== expectedSocketStr)) {
      throw new LockContentionError('Coding token ownership changed concurrently.');
    }

    local.tokenSeq = (local.tokenSeq || 0) + 1;
    const finalTok = nextToken ? { ...nextToken, tokenSeq: local.tokenSeq } : null;
    local.token = finalTok;
    local.updatedAt = Date.now();
    return finalTok;
  } finally {
    await release();
  }
}

async function ensureDefaultToken(roomCode, participant) {
  const code = normalizeRoomCode(roomCode);
  const release = await requireTokenLock(code);
  try {
    const candidate = {
      holderUserId: String(participant.userId),
      holderUserName: participant.userName || 'Participant',
      holderSocketId: String(participant.socketId || ''),
      grantedAt: new Date().toISOString()
    };

    const client = useAuthoritativeRedis();
    if (client) {
      const key = fieldsKey(code);
      const ttlSec = await getRoomTtlSeconds(code, client);
      const rawRes = await client.eval(
        LUA_ENSURE_DEFAULT_TOKEN,
        2,
        key,
        release.lockKey,
        release.token,
        JSON.stringify(candidate),
        String(ttlSec),
        String(Date.now())
      );
      const parsed = JSON.parse(rawRes);
      if (parsed.finalized) {
        throw roomFinalizedError();
      }
      if (parsed.conflict) {
        throw new LockContentionError('Lock expired during default coding token allocation.');
      }
      return parsed.token;
    }

    assertLocalLockStillHeld(release);
    const local = getLocalRoom(code);
    if (local.finalized) {
      throw roomFinalizedError();
    }
    if (local.token) return local.token;
    local.tokenSeq = (local.tokenSeq || 0) + 1;
    local.token = { ...candidate, tokenSeq: local.tokenSeq };
    local.updatedAt = Date.now();
    return local.token;
  } finally {
    await release();
  }
}

/**
 * Releases token ONLY if held by the specific socketId (prevents multi-tab from releasing
 * another active tab's token!) and ALWAYS validates the fenced distributed lock inside Lua.
 */
async function releaseTokenForSocket(roomCode, socketId) {
  const code = normalizeRoomCode(roomCode);
  const release = await requireTokenLock(code);
  try {
    const client = useAuthoritativeRedis();
    if (client) {
      const rawRes = await client.eval(
        LUA_RELEASE_TOKEN_IF_SOCKET,
        2,
        fieldsKey(code),
        release.lockKey,
        release.token,
        String(socketId || ''),
        String(Date.now())
      );
      const parsed = JSON.parse(rawRes);
      if (parsed.finalized) {
        return { released: false, finalized: true, token: null };
      }
      if (parsed.conflict) {
        throw new LockContentionError('Lock expired before releasing coding token.');
      }
      return parsed;
    }

    assertLocalLockStillHeld(release);
    const local = getLocalRoom(code);
    if (local.finalized) {
      return { released: false, finalized: true, token: local.token };
    }
    const current = local.token;
    if (!current) return { released: false, token: null };
    if (current.holderSocketId !== socketId) {
      return { released: false, token: current };
    }
    local.token = null;
    local.updatedAt = Date.now();
    return { released: true, token: null };
  } finally {
    await release();
  }
}

/**
 * Explicit authorized recovery workflow for reconnecting users whose prior socket disconnected
 * or when no participant currently holds the editing token. Never lets a second active tab hijack
 * a connected socket's token without company/owner override.
 */
async function recoverTokenForSocket(
  roomCode,
  { actorUserId, actorSocketId, userName = 'Participant', isOwnerOrCompany = false }
) {
  const code = normalizeRoomCode(roomCode);
  const release = await requireTokenLock(code);
  try {
    const current = await getToken(code);
    const participants = await getParticipants(code);
    const activeSocketIds = new Set(participants.map((p) => String(p.socketId || '')));

    const candidate = {
      holderUserId: String(actorUserId),
      holderUserName: userName,
      holderSocketId: String(actorSocketId),
      grantedAt: new Date().toISOString()
    };

    const client = useAuthoritativeRedis();
    const runRecoveryMutation = async (expectMode, expectedSocketId) => {
      if (client) {
        const ttlSec = await getRoomTtlSeconds(code, client);
        const rawRes = await client.eval(
          LUA_SET_TOKEN,
          2,
          fieldsKey(code),
          release.lockKey,
          release.token,
          JSON.stringify(candidate),
          expectMode,
          expectedSocketId || '',
          String(ttlSec),
          String(Date.now())
        );
        const parsed = JSON.parse(rawRes);
        if (parsed.finalized) {
          throw roomFinalizedError();
        }
        if (parsed.conflict) {
          throw new LockContentionError(`Coding token ownership changed concurrently during recovery (${parsed.reason || 'UNKNOWN'}).`);
        }
        return { recovered: true, token: parsed.token };
      }

      assertLocalLockStillHeld(release);
      const local = getLocalRoom(code);
      if (local.finalized) {
        throw roomFinalizedError();
      }
      if (expectMode === 'ABSENT' && local.token) {
        throw new LockContentionError('Coding token ownership changed concurrently during recovery.');
      }
      if (expectMode === 'MATCH_SOCKET' && (!local.token || local.token.holderSocketId !== expectedSocketId)) {
        throw new LockContentionError('Coding token ownership changed concurrently during recovery.');
      }
      local.tokenSeq = (local.tokenSeq || 0) + 1;
      local.token = { ...candidate, tokenSeq: local.tokenSeq };
      local.updatedAt = Date.now();
      return { recovered: true, token: local.token };
    };

    if (!current) {
      return await runRecoveryMutation('ABSENT', '');
    }
    if (current.holderSocketId === String(actorSocketId) && current.holderUserId === String(actorUserId)) {
      return { recovered: true, token: current };
    }
    const previousSocketDisconnected = !activeSocketIds.has(String(current.holderSocketId || ''));
    if (
      (current.holderUserId === String(actorUserId) && previousSocketDisconnected) ||
      isOwnerOrCompany
    ) {
      return await runRecoveryMutation('MATCH_SOCKET', String(current.holderSocketId || ''));
    }

    return { recovered: false, reason: 'TOKEN_HELD_BY_OTHER', token: current };
  } finally {
    await release();
  }
}

async function updateCodeState(
  roomCode,
  { code: sourceCode, language, clientVersion, actorUserId = null, actorSocketId = null, enforceTokenOwnership = false }
) {
  const room = normalizeRoomCode(roomCode);
  const strCode = typeof sourceCode === 'string' ? sourceCode : String(sourceCode ?? '');
  if (Buffer.byteLength(strCode, 'utf8') > MAX_SOURCE_CODE_BYTES) {
    return { tooLarge: true, maxBytes: MAX_SOURCE_CODE_BYTES };
  }

  const isValidVersion = typeof clientVersion === 'number' && Number.isInteger(clientVersion) && clientVersion >= 0;
  const client = useAuthoritativeRedis();

  if (client) {
    const ttlSec = await getRoomTtlSeconds(room, client);
    const rawRes = await client.eval(
      LUA_UPDATE_CODE,
      1,
      fieldsKey(room),
      strCode,
      language ? String(language) : '',
      isValidVersion ? '1' : '0',
      String(isValidVersion ? clientVersion : -1),
      enforceTokenOwnership ? '1' : '0',
      String(actorUserId || ''),
      String(actorSocketId || ''),
      String(ttlSec),
      String(Date.now())
    );
    return JSON.parse(rawRes);
  }

  const local = getLocalRoom(room);
  if (local.finalized) {
    return { finalized: true, reason: 'ROOM_FINALIZED' };
  }
  if (enforceTokenOwnership) {
    if (!local.token) {
      return { forbidden: true, reason: 'TOKEN_REQUIRED' };
    }
    if (
      local.token.holderUserId !== String(actorUserId || '') ||
      local.token.holderSocketId !== String(actorSocketId || '')
    ) {
      return {
        forbidden: true,
        reason: 'TOKEN_NOT_HELD',
        holderUserId: local.token.holderUserId,
        holderSocketId: local.token.holderSocketId
      };
    }
  }

  const curVer = local.codeVersion || 0;
  if (!isValidVersion) {
    return {
      stale: true,
      invalidVersion: true,
      reason: 'VERSION_REQUIRED',
      codeVersion: curVer,
      code: local.code ?? '',
      language: local.language
    };
  }
  if (clientVersion !== curVer) {
    return {
      stale: true,
      reason: clientVersion < curVer ? 'STALE_VERSION' : 'FUTURE_VERSION',
      codeVersion: curVer,
      code: local.code ?? '',
      language: local.language
    };
  }

  local.code = strCode;
  if (language) local.language = language;
  local.codeVersion = curVer + 1;
  local.updatedAt = Date.now();

  return {
    stale: false,
    code: local.code,
    codeVersion: local.codeVersion,
    language: local.language
  };
}

async function updateSystemDesignState(roomCode, systemDesignPayload, { clientCanvasVersion } = {}) {
  const room = normalizeRoomCode(roomCode);
  const isValidVersion =
    typeof clientCanvasVersion === 'number' &&
    Number.isInteger(clientCanvasVersion) &&
    clientCanvasVersion >= 0;
  const client = useAuthoritativeRedis();

  if (client) {
    const ttlSec = await getRoomTtlSeconds(room, client);
    const rawRes = await client.eval(
      LUA_UPDATE_CANVAS,
      1,
      fieldsKey(room),
      JSON.stringify(systemDesignPayload),
      isValidVersion ? '1' : '0',
      String(isValidVersion ? clientCanvasVersion : -1),
      String(ttlSec),
      String(Date.now())
    );
    const parsed = JSON.parse(rawRes);
    let parsedDesign = systemDesignPayload;
    if (typeof parsed.systemDesign === 'string') {
      try {
        parsedDesign = JSON.parse(parsed.systemDesign);
      } catch (_) {}
    } else if (parsed.systemDesign === null) {
      parsedDesign = null;
    }
    return {
      finalized: Boolean(parsed.finalized),
      stale: Boolean(parsed.stale),
      invalidVersion: Boolean(parsed.invalidVersion),
      reason: parsed.reason || null,
      canvasVersion: Number(parsed.canvasVersion || 0),
      systemDesign: parsedDesign
    };
  }

  const local = getLocalRoom(room);
  if (local.finalized) {
    return { finalized: true, reason: 'ROOM_FINALIZED' };
  }
  const curVer = local.canvasVersion || 0;
  if (!isValidVersion) {
    return {
      stale: true,
      invalidVersion: true,
      reason: 'VERSION_REQUIRED',
      canvasVersion: curVer,
      systemDesign: local.systemDesign
    };
  }
  if (clientCanvasVersion !== curVer) {
    return {
      stale: true,
      reason: clientCanvasVersion < curVer ? 'STALE_VERSION' : 'FUTURE_VERSION',
      canvasVersion: curVer,
      systemDesign: local.systemDesign
    };
  }

  local.systemDesign = systemDesignPayload;
  local.canvasVersion = curVer + 1;
  local.updatedAt = Date.now();

  return {
    stale: false,
    canvasVersion: local.canvasVersion,
    systemDesign: local.systemDesign
  };
}

async function freezeRoomForFinalization(roomCode, retentionSeconds = 86400) {
  const room = normalizeRoomCode(roomCode);
  const ttlSec = Math.max(3600, Number(retentionSeconds) || 86400);
  const minExpiresAt = Date.now() + ttlSec * 1000;

  const local = localRooms.get(room);
  if (local) {
    local.finalized = true;
    local.expiresAt = Math.max(local.expiresAt || 0, minExpiresAt);
    local.updatedAt = Date.now();
  }

  const client = useAuthoritativeRedis();
  if (client) {
    const key = fieldsKey(room);
    const existingExpRaw = await client.hget(key, 'expiresAt');
    const existingExp = existingExpRaw ? Number(existingExpRaw) : 0;
    const nextExpiresAt = Math.max(Number.isFinite(existingExp) ? existingExp : 0, minExpiresAt);
    await client.hset(
      key,
      'finalized',
      '1',
      'expiresAt',
      String(nextExpiresAt),
      'updatedAt',
      String(Date.now())
    );
    await client.expire(key, ttlSec);
    return { finalized: true, expiresAt: nextExpiresAt };
  }

  const createdLocal = getLocalRoom(room);
  createdLocal.finalized = true;
  createdLocal.expiresAt = Math.max(createdLocal.expiresAt || 0, minExpiresAt);
  return { finalized: true, expiresAt: createdLocal.expiresAt };
}

async function clearRoom(roomCode) {
  const room = normalizeRoomCode(roomCode);
  localRooms.delete(room);
  const client = getPrimaryRedisClient();
  if (client) {
    await client.del(fieldsKey(room), participantsKey(room), `room:${room}:state`, `room:${room}:token`);
    return;
  }
  await Promise.all([
    store.del(fieldsKey(room)),
    store.del(participantsKey(room)),
    store.del(`room:${room}:state`),
    store.del(`room:${room}:token`)
  ]);
}

module.exports = {
  MAX_SOURCE_CODE_BYTES,
  normalizeRoomCode,
  getRoomState,
  recoverRoomStateFromMongo,
  setRoomExpiration,
  pruneStaleParticipants,
  addParticipant,
  removeParticipant,
  getParticipants,
  updateHeartbeat,
  isSocketParticipantInRoom,
  getToken,
  setTokenAtomic,
  ensureDefaultToken,
  releaseTokenForSocket,
  recoverTokenForSocket,
  updateCodeState,
  updateSystemDesignState,
  freezeRoomForFinalization,
  clearRoom,
  LockContentionError,
  RedisUnavailableError
};
