/* eslint-disable no-console */
const http = require('http');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

process.env.REDIS_ENABLED = process.env.REDIS_ENABLED || 'true';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || process.env.REDIS_URL || 'redis://127.0.0.1:6379';
process.env.NODE_ENV = 'test';

const { createApp, buildOriginChecker } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis } = require('../src/integrations/redis/redis.client');
const roomState = require('../src/modules/collaboration/room-state.service');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const { generateToken } = require('../src/shared/utils/jwt.utils');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_load_bench_test';
const ROOM_COUNT = Number(process.env.LOAD_ROOMS) || 20;
const REST_REQUESTS = Number(process.env.LOAD_REST_REQUESTS) || 80;

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function runBenchmark() {
  await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 5000 });
  await initRedis();

  await Promise.all([
    User.deleteMany({ email: /@loadbench\.test$/ }),
    Interview.deleteMany({ title: /^LOAD-BENCH-/ })
  ]);

  const app = createApp();
  const server = http.createServer(app);
  const io = await attachSocketGateway({
    server,
    isAllowedOrigin: buildOriginChecker(),
    app
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const startHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const startRssMb = process.memoryUsage().rss / (1024 * 1024);

  const company = await User.create({
    fullName: 'Load Bench Company',
    email: 'company@loadbench.test',
    passwordHash: 'BenchmarkNotUsed123!',
    accountRole: 'COMPANY',
    isActive: true
  });
  const student = await User.create({
    fullName: 'Load Bench Student',
    email: 'student@loadbench.test',
    passwordHash: 'BenchmarkNotUsed123!',
    accountRole: 'STUDENT',
    isActive: true
  });

  const companyJwt = generateToken({ id: company._id, role: 'COMPANY', tv: 0 });
  const studentJwt = generateToken({ id: student._id, role: 'STUDENT', tv: 0 });

  // Seed ROOM_COUNT active interviews
  const rooms = [];
  for (let i = 0; i < ROOM_COUNT; i += 1) {
    const code = `INT-LD${String(i).padStart(4, '0')}`;
    const doc = await Interview.create({
      title: `LOAD-BENCH-${i}`,
      roomCode: code,
      createdBy: company._id,
      status: 'ACTIVE',
      participants: [{ user: student._id, role: 'STUDENT' }]
    });
    rooms.push({ code, id: doc._id });
  }

  // 1. Concurrent REST latency benchmark
  const restLatencies = [];
  let restErrors = 0;
  await Promise.all(
    Array.from({ length: REST_REQUESTS }, async (_, idx) => {
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${idx % 2 === 0 ? companyJwt : studentJwt}` }
        });
        if (!res.ok) restErrors += 1;
      } catch (_) {
        restErrors += 1;
      } finally {
        restLatencies.push(performance.now() - t0);
      }
    })
  );

  // 2. Concurrent Socket.IO room join + real-time code broadcast latency
  const syncLatencies = [];
  let syncErrors = 0;
  const sockets = [];

  await Promise.all(
    rooms.map(async (r, i) => {
      const sComp = ioClient(baseUrl, { auth: { token: companyJwt }, transports: ['websocket'], reconnection: false });
      const sStud = ioClient(baseUrl, { auth: { token: studentJwt }, transports: ['websocket'], reconnection: false });
      sockets.push(sComp, sStud);

      await Promise.all([
        new Promise((res) => { sComp.once('connect', res); }),
        new Promise((res) => { sStud.once('connect', res); })
      ]);

      await new Promise((res) => { sComp.once('room-state', res); sComp.emit('join-room', { roomId: r.code }); });
      await new Promise((res) => { sStud.once('room-state', res); sStud.emit('join-room', { roomId: r.code }); });

      const t0 = performance.now();
      try {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('sync timeout')), 5000);
          sStud.once('code-update', (payload) => {
            clearTimeout(timeout);
            if (payload?.code?.includes(`bench-${i}`)) {
              syncLatencies.push(performance.now() - t0);
              resolve();
            } else {
              reject(new Error('unexpected payload'));
            }
          });
          sComp.emit('code-change', { roomId: r.code, code: `// bench-${i}`, language: 'javascript', version: 0 });
        });
      } catch (_) {
        syncErrors += 1;
      }
    })
  );

  const endHeapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  const endRssMb = process.memoryUsage().rss / (1024 * 1024);

  const summary = {
    roomsTested: ROOM_COUNT,
    concurrentSocketClients: sockets.length,
    restRequests: REST_REQUESTS,
    restErrors,
    restP50Ms: percentile(restLatencies, 50),
    restP95Ms: percentile(restLatencies, 95),
    restMaxMs: percentile(restLatencies, 100),
    socketSyncCompleted: syncLatencies.length,
    socketSyncErrors: syncErrors,
    socketSyncP50Ms: percentile(syncLatencies, 50),
    socketSyncP95Ms: percentile(syncLatencies, 95),
    socketSyncMaxMs: percentile(syncLatencies, 100),
    heapDeltaMb: Number((endHeapMb - startHeapMb).toFixed(2)),
    rssEndMb: Number(endRssMb.toFixed(2)),
    rssDeltaMb: Number((endRssMb - startRssMb).toFixed(2))
  };

  console.log(JSON.stringify(summary, null, 2));

  // Teardown
  for (const s of sockets) s.disconnect();
  for (const r of rooms) await roomState.clearRoom(r.code).catch(() => {});
  await Promise.all([
    User.deleteMany({ email: /@loadbench\.test$/ }),
    Interview.deleteMany({ title: /^LOAD-BENCH-/ })
  ]);
  await new Promise((res) => io.close(res));
  server.close();
  await closeRedis();
  await mongoose.disconnect();

  if (restErrors > 0 || syncErrors > 0) {
    process.exitCode = 1;
  }
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
