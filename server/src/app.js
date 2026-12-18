const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const mongoose = require('mongoose');

const errorHandler = require('./shared/middlewares/error.middleware');
const requestContextMiddleware = require('./shared/middlewares/requestContext.middleware');
const { mongoSanitizeMiddleware } = require('./shared/middlewares/sanitize.middleware');
const { getRedisStatus, isRedisEnabled } = require('./integrations/redis/redis.client');
const { checkJudge0Health } = require('./integrations/judge0/judge0.service');
const { getWorkerHealth } = require('./workers/interview.worker');

// Routes
const authRoutes = require('./modules/auth/auth.routes');
const interviewRoutes = require('./modules/interviews/interview.routes');
const monitoringRoutes = require('./modules/monitoring/monitoring.routes');
const codingRoutes = require('./modules/coding/coding.routes');
const aiRoutes = require('./modules/ai/ai.routes');
const questionRoutes = require('./modules/questions/question.routes');
const adminRoutes = require('./modules/admin/admin.routes');

const isPrivateLanHost = (hostname) =>
  hostname === 'localhost' ||
  hostname === '127.0.0.1' ||
  /^192\.168\.\d+\.\d+$/.test(hostname) ||
  /^10\.\d+\.\d+\.\d+$/.test(hostname) ||
  /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(hostname);

function buildOriginChecker() {
  const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:3000,http://localhost:5179')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return (origin) => {
    if (!origin) return true;
    if (allowedOrigins.includes(origin)) return true;
    if (process.env.ALLOW_LAN_ORIGINS === 'false') return false;
    if (process.env.NODE_ENV === 'production') return false;
    try {
      const url = new URL(origin);
      if (isPrivateLanHost(url.hostname)) return true;
      if (
        url.hostname.endsWith('.trycloudflare.com') ||
        url.hostname.endsWith('.serveousercontent.com') ||
        url.hostname.endsWith('.loca.lt') ||
        url.hostname.endsWith('.ngrok-free.app') ||
        url.hostname.endsWith('.pinggy.net') ||
        url.hostname.endsWith('.pinggy-free.link')
      ) {
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  };
}

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  const isAllowedOrigin = buildOriginChecker();
  app.set('isAllowedOrigin', isAllowedOrigin);

  // Security headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id', 'Idempotency-Key']
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: true, limit: '512kb' }));
  app.use(mongoSanitizeMiddleware);
  app.use(requestContextMiddleware);

  // Liveness endpoint (process alive)
  app.get('/api/health', (req, res) => {
    res.status(200).json({
      status: 'OK',
      timestamp: new Date().toISOString(),
      service: 'Collaborative Technical Interview Backend'
    });
  });

  app.get('/api/health/live', (req, res) => {
    res.status(200).json({
      status: 'LIVE',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    });
  });

  // Readiness endpoint (verifies database, redis if required, AI service, workers, Judge0)
  app.get('/api/health/ready', async (req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    const redis = getRedisStatus();
    const workers = getWorkerHealth();

    let ai = { configured: Boolean(process.env.AI_SERVICE_TOKEN), reachable: false, status: 'UNAVAILABLE' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const aiRes = await fetch(`${process.env.AI_MONITORING_URL || 'http://localhost:5050'}/health`, {
        signal: controller.signal
      });
      clearTimeout(timeout);
      const aiBody = await aiRes.json();
      ai = {
        configured: Boolean(aiBody.serviceAuthenticationConfigured && aiBody.geminiConfigured),
        reachable: aiRes.ok,
        status: aiBody.status || (aiRes.ok ? 'OK' : 'DEGRADED')
      };
    } catch (_) {}

    const judge0 = await checkJudge0Health();
    const redisRequiredAndDown = isRedisEnabled() && !redis.connected;
    const ready = dbReady && !redisRequiredAndDown;

    res.status(ready ? 200 : 503).json({
      status: ready ? 'READY' : 'DEGRADED',
      timestamp: new Date().toISOString(),
      dependencies: {
        mongodb: { status: dbReady ? 'CONNECTED' : 'DISCONNECTED' },
        redis,
        workers,
        aiService: ai,
        judge0
      }
    });
  });

  // Mount REST Routes
  app.use('/api/assessments', require('./modules/assessments'));
  app.use('/api/auth', authRoutes);
  app.use('/api/interviews', interviewRoutes);
  app.use('/api/mock-interviews', require('./modules/voice-mock/voice-mock.routes'));
  app.use('/api/collab-rooms', require('./modules/collab-rooms/collab-room.routes'));
  app.use('/api/monitoring', monitoringRoutes);
  app.use('/api/coding', codingRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/questions', questionRoutes);
  app.use('/api/admin', adminRoutes);

  // Hosted as one service: this server also serves the built website
  if (process.env.FRONTEND_DIST) {
    const dist = path.resolve(process.env.FRONTEND_DIST);
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(dist, { index: false }));
    app.get(/^\/(?!api(\/|$)|socket\.io(\/|$))/, (req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html'));
    });
  }

  // Global Error Handler
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp,
  buildOriginChecker
};
