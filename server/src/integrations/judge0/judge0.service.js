const backup = require('./backup');
const logger = require('../../shared/utilities/logger');
const { store, isRedisEnabled, isStrictRedisMode } = require('../redis/redis.client');

function getJudge0BaseUrl() {
  return process.env.JUDGE0_API_URL || 'https://ce.judge0.com';
}
const MAX_SOURCE_CODE_BYTES = 64 * 1024; // 64 KB
const MAX_STDIN_BYTES = 16 * 1024; // 16 KB
const DEFAULT_CPU_TIME_LIMIT_SEC = 5;
const DEFAULT_WALL_TIME_LIMIT_SEC = 10;
const DEFAULT_MEMORY_LIMIT_KB = 256 * 1024; // 256 MB

let retryJudgeAt = 0;
let activeJudge0Requests = 0;
const MAX_CONCURRENT_JUDGE0 = Number(process.env.JUDGE0_MAX_CONCURRENT) || 5;
const userActiveRequests = new Map();
const MAX_PER_USER_CONCURRENT = 2;

class Judge0ExecutionError extends Error {
  constructor(message, statusCode = 503, code = 'JUDGE0_UNAVAILABLE') {
    super(message);
    this.name = 'Judge0ExecutionError';
    this.statusCode = statusCode;
    this.code = code;
    this.isProviderError = true;
  }
}

const LUA_ACQUIRE_USER_SLOT = `
local cur = tonumber(redis.call("get", KEYS[1]) or "0")
if cur >= tonumber(ARGV[1]) then
  return -1
end
cur = redis.call("incr", KEYS[1])
redis.call("expire", KEYS[1], tonumber(ARGV[2]))
return cur
`;

const LUA_RELEASE_USER_SLOT = `
local cur = tonumber(redis.call("get", KEYS[1]) or "0")
if cur <= 1 then
  redis.call("del", KEYS[1])
  return 0
end
return redis.call("decr", KEYS[1])
`;

async function acquireUserExecutionSlot(userKey) {
  if (isRedisEnabled()) {
    try {
      const slot = await store.eval(LUA_ACQUIRE_USER_SLOT, [`judge0:user-active:${userKey}`], [MAX_PER_USER_CONCURRENT, 90]);
      if (Number(slot) === -1) {
        throw new Judge0ExecutionError(
          'Too many concurrent code executions for this account. Please wait for the current run to finish.',
          429,
          'CONCURRENT_LIMIT'
        );
      }
      return 'redis';
    } catch (err) {
      if (err instanceof Judge0ExecutionError || isStrictRedisMode()) throw err;
    }
  }

  const currentUserCount = userActiveRequests.get(userKey) || 0;
  if (currentUserCount >= MAX_PER_USER_CONCURRENT) {
    throw new Judge0ExecutionError(
      'Too many concurrent code executions for this account. Please wait for the current run to finish.',
      429,
      'CONCURRENT_LIMIT'
    );
  }
  userActiveRequests.set(userKey, currentUserCount + 1);
  return 'memory';
}

async function releaseUserExecutionSlot(userKey, mode) {
  if (mode === 'redis') {
    await store.eval(LUA_RELEASE_USER_SLOT, [`judge0:user-active:${userKey}`], []).catch(() => {});
    return;
  }
  const updatedUserCount = (userActiveRequests.get(userKey) || 1) - 1;
  if (updatedUserCount <= 0) userActiveRequests.delete(userKey);
  else userActiveRequests.set(userKey, updatedUserCount);
}

const DEFAULT_SUPPORTED_LANGUAGES = [
  { id: 71, name: 'Python (3.8.1)', monacoLang: 'python', extension: 'py' },
  { id: 63, name: 'JavaScript (Node.js 12.14.0)', monacoLang: 'javascript', extension: 'js' },
  { id: 74, name: 'TypeScript (3.7.4)', monacoLang: 'typescript', extension: 'ts' },
  { id: 54, name: 'C++ (GCC 9.2.0)', monacoLang: 'cpp', extension: 'cpp' },
  { id: 62, name: 'Java (OpenJDK 13.0.1)', monacoLang: 'java', extension: 'java' },
  { id: 50, name: 'C (GCC 9.2.0)', monacoLang: 'c', extension: 'c' }
];

const SUPPORTED_LANGUAGE_IDS = new Set([71, 63, 74, 54, 62, 50, 92, 93, 102, 103]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decodeBase64 = (str) => {
  if (!str) return '';
  try {
    return Buffer.from(str, 'base64').toString('utf-8');
  } catch (_) {
    return String(str);
  }
};

function classifyJudge0Outcome(result) {
  const statusId = Number(result?.status?.id || 0);
  if (statusId === 3) return 'ACCEPTED';
  if (statusId === 4) return 'WRONG_ANSWER';
  if (statusId === 5) return 'TIME_LIMIT_EXCEEDED';
  if (statusId === 6) return 'COMPILATION_ERROR';
  if (statusId >= 7 && statusId <= 12) return 'RUNTIME_ERROR';
  if (statusId === 13 || statusId === 14) return 'INTERNAL_ERROR';
  const desc = String(result?.status?.description || '').toLowerCase();
  if (desc.includes('memory')) return 'MEMORY_LIMIT_EXCEEDED';
  return 'UNKNOWN';
}

function buildHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const apiKey = process.env.JUDGE0_API_KEY || null;
  const apiHost = process.env.JUDGE0_API_HOST || 'judge0-ce.p.rapidapi.com';
  if (apiKey) {
    headers['X-RapidAPI-Key'] = apiKey;
    headers['X-RapidAPI-Host'] = apiHost;
  }
  return headers;
}

async function executeCode(
  {
    sourceCode,
    languageId,
    stdin = '',
    userId = 'anonymous',
    mockPython = null,
    voiceRun = null,
    cpuTimeLimit = DEFAULT_CPU_TIME_LIMIT_SEC,
    memoryLimit = DEFAULT_MEMORY_LIMIT_KB
  },
  maxRetries = 2
) {
  if (!sourceCode || typeof sourceCode !== 'string') {
    throw new Error('sourceCode must be a non-empty string.');
  }
  if (Buffer.byteLength(sourceCode, 'utf8') > MAX_SOURCE_CODE_BYTES) {
    throw new Error(`Source code exceeds maximum length of ${MAX_SOURCE_CODE_BYTES} bytes.`);
  }
  const normalizedStdin = String(stdin ?? '');
  if (Buffer.byteLength(normalizedStdin, 'utf8') > MAX_STDIN_BYTES) {
    throw new Error(`Input exceeds maximum length of ${MAX_STDIN_BYTES} bytes.`);
  }
  const numericLangId = Number(languageId);
  if (!SUPPORTED_LANGUAGE_IDS.has(numericLangId)) {
    throw new Error(`Unsupported languageId: ${languageId}`);
  }

  const userKey = String(userId);
  const slotMode = await acquireUserExecutionSlot(userKey);

  try {
    while (activeJudge0Requests >= MAX_CONCURRENT_JUDGE0) {
      await sleep(100 + Math.random() * 150);
    }

    activeJudge0Requests += 1;
    const startedAt = Date.now();
    const baseUrl = getJudge0BaseUrl();

    try {
      const python = numericLangId === 71 && mockPython && process.env.MOCK_PYTHON_WASI !== 'false';
      const scope = process.env.WANDBOX_SCOPE || 'off';
      const external = backup.supports(numericLangId) &&
        (scope === 'all' || (scope === 'voice' && voiceRun));
      const canFallback = python || external;
      const fallback = async () => {
        if (python && voiceRun?.runner !== 'Wandbox') {
          mockPython.active = true;
          try {
            return await require('./python-wasi').runPythonWasi(sourceCode, normalizedStdin);
          } catch {
            if (!external) throw new Judge0ExecutionError('Python sandbox unavailable.', 503, 'PYTHON_WASI_UNAVAILABLE');
          }
        }
        try {
          const result = await backup.runBackup(numericLangId, sourceCode, normalizedStdin);
          if (voiceRun) voiceRun.runner = 'Wandbox';
          return { ...result, outcome: classifyJudge0Outcome(result) };
        } catch {
          throw new Judge0ExecutionError('Backup compiler unavailable.', 503, 'BACKUP_UNAVAILABLE');
        }
      };
      if ((external && Date.now() < retryJudgeAt) || (python && mockPython.active) || (external && voiceRun?.runner === 'Wandbox')) {
        return await fallback();
      }
      const headers = buildHeaders();
      const timeoutMs = Number(process.env.JUDGE0_TIMEOUT_MS) || 15000;

      let attempt = 0;
      while (attempt <= maxRetries) {
        attempt += 1;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(`${baseUrl}/submissions?base64_encoded=true&wait=true`, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              source_code: Buffer.from(sourceCode, 'utf8').toString('base64'),
              language_id: numericLangId,
              stdin: Buffer.from(normalizedStdin, 'utf8').toString('base64'),
              cpu_time_limit: cpuTimeLimit,
              wall_time_limit: DEFAULT_WALL_TIME_LIMIT_SEC,
              memory_limit: memoryLimit
            })
          });
          clearTimeout(timeoutId);

          if (response.status === 429) {
            const retryAfterSec = Number(response.headers.get('Retry-After')) || 1;
            if (attempt <= maxRetries) {
              await sleep(retryAfterSec * 1000 + Math.random() * 400);
              continue;
            }
            throw new Judge0ExecutionError(
              'Judge0 rate limit exceeded. Please wait a few seconds before resubmitting.',
              429,
              'JUDGE0_RATE_LIMITED'
            );
          }

          if (canFallback && [502, 503, 504].includes(response.status)) {
            if (external) retryJudgeAt = Date.now() + 30000;
            return await fallback();
          }
          if (!response.ok) {
            if (response.status >= 500 && attempt <= maxRetries) {
              await sleep(500 * Math.pow(2, attempt) + Math.random() * 200);
              continue;
            }
            throw new Judge0ExecutionError(
              `Compiler backend returned HTTP ${response.status}`,
              response.status >= 500 ? 503 : 502,
              'JUDGE0_HTTP_ERROR'
            );
          }

          let result;
          try {
            result = await response.json();
          } catch (_) {
            throw new Judge0ExecutionError('Compiler backend returned invalid JSON.', 502, 'JUDGE0_INVALID_RESPONSE');
          }

          if (!result || typeof result !== 'object' || !result.status || typeof result.status.id !== 'number') {
            throw new Judge0ExecutionError('Compiler backend returned a malformed execution payload.', 502, 'JUDGE0_INVALID_RESPONSE');
          }

          const durationMs = Date.now() - startedAt;
          logger.debug('judge0_execution', {
            languageId: numericLangId,
            statusId: result?.status?.id,
            durationMs
          });

          return {
            stdout: decodeBase64(result.stdout),
            stderr: decodeBase64(result.stderr),
            compileOutput: decodeBase64(result.compile_output),
            status: result.status || {},
            outcome: classifyJudge0Outcome(result),
            time: result.time || '0.0',
            memory: result.memory || 0,
            exitCode: result.exit_code,
            exitSignal: result.exit_signal
          };
        } catch (err) {
          clearTimeout(timeoutId);
          if (err.code === 'PYTHON_WASI_UNAVAILABLE' || err.code === 'BACKUP_UNAVAILABLE') throw err;
          if (canFallback && (err.name === 'AbortError' || err instanceof TypeError)) {
            if (external) retryJudgeAt = Date.now() + 30000;
            return await fallback();
          }
          if (err.name === 'AbortError') {
            if (attempt <= maxRetries) {
              await sleep(300 * attempt);
              continue;
            }
            throw new Judge0ExecutionError('Code execution timed out waiting for compiler backend.', 504, 'JUDGE0_TIMEOUT');
          }
          if (err.statusCode === 429 || err.code === 'JUDGE0_INVALID_RESPONSE') throw err;
          if (attempt > maxRetries) {
            throw err instanceof Judge0ExecutionError
              ? err
              : new Judge0ExecutionError(`Compiler backend unavailable: ${err.message}`, 503, 'JUDGE0_UNAVAILABLE');
          }
          await sleep(400 * attempt);
        }
      }
    } finally {
      activeJudge0Requests = Math.max(0, activeJudge0Requests - 1);
    }
  } finally {
    await releaseUserExecutionSlot(userKey, slotMode);
  }
}

async function discoverSupportedLanguages() {
  return DEFAULT_SUPPORTED_LANGUAGES;
}

async function checkJudge0Health() {
  const baseUrl = getJudge0BaseUrl();
  const configured = Boolean(baseUrl);
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${baseUrl}/about`, {
      headers: buildHeaders(),
      signal: controller.signal
    });
    clearTimeout(timeout);
    return {
      configured,
      reachable: res.ok,
      status: res.ok ? 'OPERATIONAL' : 'DEGRADED',
      url: baseUrl
    };
  } catch (err) {
    return {
      configured,
      reachable: false,
      status: 'UNAVAILABLE',
      url: baseUrl,
      error: err.message
    };
  }
}

module.exports = {
  MAX_SOURCE_CODE_BYTES,
  MAX_STDIN_BYTES,
  SUPPORTED_LANGUAGE_IDS,
  DEFAULT_SUPPORTED_LANGUAGES,
  Judge0ExecutionError,
  executeCode,
  discoverSupportedLanguages,
  checkJudge0Health,
  classifyJudge0Outcome,
  decodeBase64
};
