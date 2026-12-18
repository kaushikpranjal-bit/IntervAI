const crypto = require('crypto');
const logger = require('../utilities/logger');

const requestContextMiddleware = (req, res, next) => {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = String(requestId);
  res.setHeader('X-Request-Id', req.requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    if (process.env.NODE_ENV === 'test' && process.env.LOG_TESTS !== 'true') return;
    const durationMs = Date.now() - startedAt;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    logger[level]('http_request', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0] || req.path,
      statusCode: res.statusCode,
      durationMs,
      userId: req.user?._id ? String(req.user._id) : undefined,
      interviewId: req.params?.id || req.params?.interviewId || req.body?.interviewId || undefined
    });
  });

  next();
};

module.exports = requestContextMiddleware;
