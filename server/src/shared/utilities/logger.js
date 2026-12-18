const { sanitizeErrorMessage, sanitizeMongoUri } = require('../utils/sanitize-uri.utils');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE_KEY_PATTERN = /(password|secret|token|authorization|cookie|apikey|api_key|credential|refresh|pairing|resumeText|sourceCode|jwt)/i;

function redactValue(key, value) {
  if (value === null || value === undefined) return value;
  if (typeof key === 'string' && SENSITIVE_KEY_PATTERN.test(key)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    if (value.includes('mongodb://') || value.includes('mongodb+srv://')) {
      return sanitizeMongoUri(value);
    }
    return sanitizeErrorMessage(value);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactObject(item));
  }
  if (typeof value === 'object') {
    return redactObject(value);
  }
  return value;
}

function redactObject(obj, depth = 0) {
  if (!obj || typeof obj !== 'object') return obj;
  if (depth > 4) return '[TRUNCATED]';
  if (obj instanceof Error) {
    return {
      name: obj.name,
      message: sanitizeErrorMessage(obj.message)
    };
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = redactValue(k, v);
  }
  return out;
}

function writeLog(level, message, meta = {}) {
  const configuredLevel = process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'error' : 'info');
  if ((LEVELS[level] || 20) < (LEVELS[configuredLevel] || 20)) return;

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'intervai-backend',
    message: sanitizeErrorMessage(String(message || '')),
    ...redactObject(meta)
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

const logger = {
  debug: (msg, meta) => writeLog('debug', msg, meta),
  info: (msg, meta) => writeLog('info', msg, meta),
  warn: (msg, meta) => writeLog('warn', msg, meta),
  error: (msg, meta) => writeLog('error', msg, meta),
  redactObject
};

module.exports = logger;
