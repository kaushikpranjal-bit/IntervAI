const http = require('http');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const { validateEnv } = require('./config/env');
const { createApp } = require('./app');
const { attachSocketGateway } = require('./sockets');
const { initRedis, closeRedis } = require('./integrations/redis/redis.client');
const { initBackgroundWorkers, closeBackgroundWorkers } = require('./workers/interview.worker');
const logger = require('./shared/utilities/logger');

async function startServer() {
  validateEnv(process.env);
  await connectDB();
  await initRedis();

  const app = createApp();
  const server = http.createServer(app);
  const io = await attachSocketGateway({
    server,
    isAllowedOrigin: app.get('isAllowedOrigin'),
    app
  });

  await initBackgroundWorkers({
    io,
    activeDualCams: app.get('activeDualCams')
  });

  const PORT = Number(process.env.PORT || 5001);
  await new Promise((resolve) => {
    server.listen(PORT, '0.0.0.0', () => {
      logger.info('server_started', { port: PORT });
      console.log(`=======================================================`);
      console.log(`IntervAI Backend Server Live on http://localhost:${PORT}`);
      console.log(`Health Check: http://localhost:${PORT}/api/health`);
      console.log(`Readiness:    http://localhost:${PORT}/api/health/ready`);
      console.log(`=======================================================`);
      resolve();
    });
  });

  const shutdown = async (signal) => {
    logger.info('graceful_shutdown_started', { signal });
    try {
      await closeBackgroundWorkers();
      io.close();
      await new Promise((resolve) => server.close(() => resolve()));
      await closeRedis();
      await mongoose.disconnect().catch(() => {});
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return { app, server, io };
}

module.exports = { startServer };
