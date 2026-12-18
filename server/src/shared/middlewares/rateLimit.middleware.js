const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { store } = require('../../integrations/redis/redis.client');
const { sendError } = require('../utils/response.utils');

const createRateLimiter = ({ windowMs = 60 * 1000, max = 60, keyPrefix = 'rl', message = 'Too many requests. Please try again shortly.' }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `${keyPrefix}:${req.user?._id ? String(req.user._id) : ipKeyGenerator(req.ip || '127.0.0.1')}`,
    handler: (req, res) => sendError(res, 429, message)
  });

const executionLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.CODING_EXEC_RATE_LIMIT_PER_MIN) || 30,
  keyPrefix: 'coding-exec',
  message: 'Too many code execution requests. Please try again shortly.'
});

const aiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyPrefix: 'ai-req',
  message: 'Too many AI requests. Please wait a moment before retrying.'
});

const dailyQuotaMiddleware = (quotaType = 'AI') => async (req, res, next) => {
  if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_TEST_QUOTAS !== 'true') {
    return next();
  }
  try {
    const userId = req.user?._id ? String(req.user._id) : req.ip;
    const role = req.user?.accountRole || 'STUDENT';
    const dayKey = new Date().toISOString().slice(0, 10);
    const key = `quota:${quotaType}:${userId}:${dayKey}`;

    let limit = 300;
    if (quotaType === 'AI') {
      limit = role === 'COMPANY' || role === 'ADMIN'
        ? Number(process.env.AI_DAILY_QUOTA_COMPANY || 250)
        : Number(process.env.AI_DAILY_QUOTA_STUDENT || 50);
    } else if (quotaType === 'COLLAB_AI') {
      // Collaborative Rooms AI drafts (problems and test cases); also counted in the AI quota
      limit = Number(process.env.COLLAB_AI_DAILY_QUOTA || 20);
    }

    const count = await store.incrWithTtl(key, 86400);
    res.setHeader(`X-${quotaType}-Quota-Limit`, String(limit));
    res.setHeader(`X-${quotaType}-Quota-Remaining`, String(Math.max(0, limit - count)));

    if (count > limit) {
      return sendError(res, 429, `Daily ${quotaType} request quota (${limit}) exceeded. Please try again tomorrow.`);
    }
    next();
  } catch (_) {
    next();
  }
};

module.exports = {
  createRateLimiter,
  executionLimiter,
  aiRateLimiter,
  dailyQuotaMiddleware
};
