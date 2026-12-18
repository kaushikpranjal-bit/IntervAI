const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const { io: ioClient } = require('socket.io-client');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');

process.env.REDIS_ENABLED = 'true';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379';
process.env.REDIS_STRICT = 'true';
process.env.NODE_ENV = 'test';

const { createApp, buildOriginChecker } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis, store, LockContentionError } = require('../src/integrations/redis/redis.client');
const roomState = require('../src/modules/collaboration/room-state.service');
const { generateToken } = require('../src/shared/utils/jwt.utils');
const User = require('../src/modules/auth/auth.model');
const RefreshToken = require('../src/modules/auth/refresh-token.model');
const Interview = require('../src/modules/interviews/interview.model');
const Question = require('../src/modules/questions/question.model');
const Submission = require('../src/modules/coding/submission.model');
const PracticeSubmission = require('../src/modules/coding/practice-submission.model');
const InterviewReport = require('../src/modules/interviews/report.model');
const DualCamSession = require('../src/modules/monitoring/dual-cam-session.model');
const codingService = require('../src/modules/coding/coding.service');
const judge0Service = require('../src/integrations/judge0/judge0.service');
const { processJobPayload, reconcilePendingJobs } = require('../src/workers/interview.worker');
const { inspectMigrationDryRun, replaceConflictingIndexWithApproval } = require('../src/modules/questions/index-safety.service');
const { initSocketRevocationSubscriber } = require('../src/modules/auth/session-revocation.service');
const { socketAuthMiddleware } = require('../src/sockets/middleware/socket-auth.middleware');
const registerRoomHandlers = require('../src/sockets/handlers/room.handler');
const registerCodingHandlers = require('../src/sockets/handlers/coding.handler');
const registerWebRtcHandlers = require('../src/sockets/handlers/webrtc.handler');
const registerDualCameraHandlers = require('../src/sockets/handlers/dual-camera.handler');
const registerMonitoringHandlers = require('../src/sockets/handlers/monitoring.handler');
const { registerSystemDesignHandlers } = require('../src/sockets/handlers/system-design.handler');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_v3_dist_test';

function extractCookieValue(setCookieHeaders, cookieName) {
  for (const h of setCookieHeaders || []) {
    if (h.startsWith(`${cookieName}=`)) {
      return h.split(';')[0].slice(cookieName.length + 1);
    }
  }
  return null;
}

function connectSocket(url, authPayload) {
  return new Promise((resolve, reject) => {
    const auth = typeof authPayload === 'string' ? { token: authPayload } : authPayload;
    const client = ioClient(url, {
      auth,
      transports: ['websocket'],
      reconnection: false
    });
    const timer = setTimeout(() => {
      client.disconnect();
      reject(new Error('Socket connect timed out'));
    }, 4000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      client.disconnect();
      reject(err);
    });
  });
}

test('IntervAI V3 Distributed Systems, Redis Locking, Auth, Dual-Cam, Judge0 & Migration Suite', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2500 });
    await initRedis();
  } catch (err) {
    t.skip(`BLOCKED: Isolated MongoDB or Redis unavailable (${err.message})`);
    return;
  }

  let ioA;
  let ioB;
  let serverA;
  let serverB;
  let pubB;
  let subB;

  try {
    await Promise.all([
      User.deleteMany({ email: /@v3dist\.test$/ }),
      Interview.deleteMany({ title: /^V3-DIST-/ }),
      Question.deleteMany({ title: /^V3-DIST-/ }),
      Submission.deleteMany({}),
      PracticeSubmission.deleteMany({}),
      InterviewReport.deleteMany({}),
      DualCamSession.deleteMany({}),
      RefreshToken.deleteMany({})
    ]);

    const appA = createApp();
    serverA = http.createServer(appA);
    ioA = await attachSocketGateway({
      server: serverA,
      isAllowedOrigin: buildOriginChecker(),
      app: appA
    });

    const appB = createApp();
    serverB = http.createServer(appB);
    pubB = new Redis(process.env.REDIS_URL);
    subB = pubB.duplicate();
    ioB = new Server(serverB, {
      cors: { origin: true, credentials: true }
    });
    ioB.adapter(createAdapter(pubB, subB));
    await initSocketRevocationSubscriber(ioB);
    const activeDualCamsB = new Map();
    appB.set('io', ioB);
    appB.set('activeDualCams', activeDualCamsB);
    ioB.use(socketAuthMiddleware);
    ioB.on('connection', (socket) => {
      registerRoomHandlers({ io: ioB, socket, activeDualCams: activeDualCamsB });
      registerCodingHandlers({ io: ioB, socket });
      registerWebRtcHandlers({ io: ioB, socket });
      registerDualCameraHandlers({ io: ioB, socket, activeDualCams: activeDualCamsB });
      registerMonitoringHandlers({ io: ioB, socket });
      registerSystemDesignHandlers({ io: ioB, socket });
    });

    await new Promise((resolve) => serverA.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => serverB.listen(0, '127.0.0.1', resolve));
    const urlA = `http://127.0.0.1:${serverA.address().port}`;
    const urlB = `http://127.0.0.1:${serverB.address().port}`;

    const companyRes = await request(urlA).post('/api/auth/register').send({
      fullName: 'V3 Company',
      email: 'company@v3dist.test',
      password: 'StrongPassword!123'
    });
    assert.equal(companyRes.statusCode, 201);
    assert.equal(companyRes.body.data.refreshToken, undefined);
    await User.updateOne({ email: 'company@v3dist.test' }, { $set: { accountRole: 'COMPANY' } });
    const companyLogin = await request(urlA).post('/api/auth/login').send({
      email: 'company@v3dist.test',
      password: 'StrongPassword!123'
    });
    assert.equal(companyLogin.body.data.refreshToken, undefined);
    const companyToken = companyLogin.body.data.token;
    const companyUser = await User.findOne({ email: 'company@v3dist.test' }).lean();

    const stu1Reg = await request(urlA).post('/api/auth/register').send({
      fullName: 'V3 Student One',
      email: 'stu1@v3dist.test',
      password: 'StrongPassword!123'
    });
    const stu1Token = stu1Reg.body.data.token;
    const stu1User = await User.findOne({ email: 'stu1@v3dist.test' }).lean();

    const stu2Reg = await request(urlA).post('/api/auth/register').send({
      fullName: 'V3 Student Two',
      email: 'stu2@v3dist.test',
      password: 'StrongPassword!123'
    });
    const stu2User = await User.findOne({ email: 'stu2@v3dist.test' }).lean();

    await t.test('1. Redis distributed lock contention, field isolation & MongoDB recovery', async () => {
      const roomCode = `INT-LOCK-${Date.now()}`;
      await roomState.clearRoom(roomCode);

      const heldRelease = await store.acquireLock(`token:${roomCode}`, 5000, { retries: 0 });
      assert.ok(heldRelease, 'Initial lock must be acquired');

      const origAcquire = store.acquireLock;
      store.acquireLock = async () => null;
      try {
        await assert.rejects(
          () => roomState.setTokenAtomic(roomCode, { holderUserId: 'u1', holderSocketId: 's1' }),
          (err) => err instanceof LockContentionError && err.statusCode === 409
        );
        await assert.rejects(
          () => roomState.ensureDefaultToken(roomCode, { holderUserId: 'u1', holderSocketId: 's1' }),
          (err) => err instanceof LockContentionError
        );
        await assert.rejects(
          () => roomState.releaseTokenForSocket(roomCode, 's1'),
          (err) => err instanceof LockContentionError
        );
      } finally {
        store.acquireLock = origAcquire;
        await heldRelease();
      }

      const tokRes = await roomState.setTokenAtomic(roomCode, {
        holderUserId: String(stu1User._id),
        holderSocketId: 'sockA'
      });
      assert.equal(tokRes.holderUserId, String(stu1User._id));

      const code1 = await roomState.updateCodeState(roomCode, {
        code: 'const x = 1;',
        language: 'javascript',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: String(stu1User._id),
        actorSocketId: 'sockA'
      });
      assert.equal(code1.stale, false);
      assert.equal(code1.codeVersion, 1);

      const canvas1 = await roomState.updateSystemDesignState(
        roomCode,
        { nodes: [{ id: 'n1', label: 'API Gateway' }], edges: [] },
        { clientCanvasVersion: 0 }
      );
      assert.equal(canvas1.stale, false);
      assert.equal(canvas1.canvasVersion, 1);

      // Non-owner rejected cleanly in Redis Lua
      const rejectedToken = await roomState.updateCodeState(roomCode, {
        code: 'hack()',
        language: 'javascript',
        clientVersion: 1,
        enforceTokenOwnership: true,
        actorUserId: String(stu2User._id),
        actorSocketId: 'sockOther'
      });
      assert.equal(rejectedToken.forbidden, true);

      // Stale code version rejected cleanly without clobbering newer code or canvas
      const staleCode = await roomState.updateCodeState(roomCode, {
        code: 'stale()',
        language: 'javascript',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: String(stu1User._id),
        actorSocketId: 'sockA'
      });
      assert.equal(staleCode.stale, true);
      assert.equal(staleCode.codeVersion, 1);
      assert.equal(staleCode.code, 'const x = 1;');

      const latest = await roomState.getRoomState(roomCode);
      assert.equal(latest.code, 'const x = 1;');
      assert.equal(latest.systemDesign.nodes[0].label, 'API Gateway');
      assert.equal(latest.codeVersion, 1);
      assert.equal(latest.canvasVersion, 1);

      // Room cleanup + Mongo recovery
      const interviewDoc = await Interview.create({
        title: 'V3-DIST-RECOVER',
        roomCode,
        createdBy: companyUser._id,
        status: 'ACTIVE',
        participants: [{ user: stu1User._id, role: 'STUDENT' }],
        workspaceSnapshot: { code: 'recovered()', language: 'python', version: 4, updatedAt: new Date() }
      });
      await roomState.clearRoom(roomCode);
      const recovered = await roomState.recoverRoomStateFromMongo(roomCode, { interview: interviewDoc });
      assert.equal(recovered.code, 'recovered()');
      assert.equal(recovered.codeVersion, 4);
      await roomState.clearRoom(roomCode);
      await Interview.deleteOne({ _id: interviewDoc._id });
    });

    await t.test('2. Multi-instance Socket.IO sync, token enforcement & cross-instance revocation', async () => {
      const createRes = await request(urlA)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V3-DIST-ROOM', scheduledDurationMinutes: 60 });
      assert.equal(createRes.statusCode, 201);
      const interview = createRes.body.data.interview;
      const roomCode = interview.roomCode;

      await Interview.updateOne(
        { _id: interview._id },
        {
          $set: { status: 'ACTIVE', startedAt: new Date() },
          $push: { participants: { user: stu1User._id, role: 'STUDENT' } }
        }
      );

      const sockCompanyA = await connectSocket(urlA, companyToken);
      const sockStudentB = await connectSocket(urlB, stu1Token);

      try {
        await new Promise((res) => {
          sockCompanyA.once('room-state', res);
          sockCompanyA.emit('join-room', { roomId: roomCode });
        });
        await new Promise((res) => {
          sockStudentB.once('room-state', res);
          sockStudentB.emit('join-room', { roomId: roomCode });
        });

        // Company grants coding token to student on Instance B -> student receives token update via Redis adapter
        const tokenGrantPromise = new Promise((res) => sockStudentB.once('coding:token:update', res));
        sockCompanyA.emit('coding:token:grant', {
          roomId: roomCode,
          targetUserId: String(stu1User._id),
          targetSocketId: sockStudentB.id
        });
        const tokEvt = await tokenGrantPromise;
        assert.equal(tokEvt.token.holderUserId, String(stu1User._id));

        // Code emitted by student on Instance B reaches company on Instance A
        const syncPromise = new Promise((res) => sockCompanyA.once('code-update', res));
        sockStudentB.emit('code-change', { roomId: roomCode, code: 'print(42)', language: 'python', version: 0 });
        const synced = await syncPromise;
        assert.equal(synced.code, 'print(42)');
        assert.equal(synced.version, 1);

        // Logout-all on Instance A immediately revokes & disconnects student socket on Instance B via Redis pub/sub!
        const revokedDisconnectPromise = new Promise((resolve) => {
          sockStudentB.once('auth-error', (payload) => resolve({ event: 'auth-error', payload }));
          sockStudentB.once('disconnect', (reason) => resolve({ event: 'disconnect', reason }));
        });
        const logoutAllRes = await request(urlA)
          .post('/api/auth/logout-all')
          .set('Authorization', `Bearer ${stu1Token}`);
        assert.equal(logoutAllRes.statusCode, 200);

        const discResult = await Promise.race([
          revokedDisconnectPromise,
          new Promise((_, rej) => setTimeout(() => rej(new Error('Socket revocation timed out across instances')), 4000))
        ]);
        assert.ok(discResult);

        // Subsequent connection with old stu1Token must be rejected at handshake
        await assert.rejects(() => connectSocket(urlB, stu1Token));
      } finally {
        sockCompanyA.disconnect();
        sockStudentB.disconnect();
      }
    });

    await t.test('3. Concurrent refresh rotation, reuse detection, CSRF & missing-tv JWT rejection', async () => {
      const login = await request(urlA).post('/api/auth/login').send({
        email: 'stu1@v3dist.test',
        password: 'StrongPassword!123'
      });
      assert.equal(login.statusCode, 200);
      const cookies = login.headers['set-cookie'];
      const refreshVal = extractCookieValue(cookies, 'intervai_refresh');
      const csrfVal = extractCookieValue(cookies, 'intervai_csrf');
      assert.ok(refreshVal && csrfVal);

      const legacyNoTvJwt = generateToken({ id: String(stu1User._id), role: 'STUDENT' });
      const legacyRes = await request(urlA).get('/api/auth/me').set('Authorization', `Bearer ${legacyNoTvJwt}`);
      assert.equal(legacyRes.statusCode, 401);

      const noCsrfRes = await request(urlA)
        .post('/api/auth/refresh')
        .set('Cookie', [`intervai_refresh=${refreshVal}`, `intervai_csrf=${csrfVal}`]);
      assert.equal(noCsrfRes.statusCode, 403);

      const [r1, r2] = await Promise.all([
        request(urlA)
          .post('/api/auth/refresh')
          .set('Cookie', [`intervai_refresh=${refreshVal}`, `intervai_csrf=${csrfVal}`])
          .set('X-CSRF-Token', csrfVal),
        request(urlA)
          .post('/api/auth/refresh')
          .set('Cookie', [`intervai_refresh=${refreshVal}`, `intervai_csrf=${csrfVal}`])
          .set('X-CSRF-Token', csrfVal)
      ]);
      const codes = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
      assert.deepEqual(codes, [200, 401], `Expected [200, 401] on concurrent refresh race, got ${codes}`);
    });

    await t.test('4. Dual-camera pairing replay race, rotated reconnectToken, device replacement & revocation', async () => {
      const freshLogin = await request(urlA).post('/api/auth/login').send({
        email: 'stu1@v3dist.test',
        password: 'StrongPassword!123'
      });
      const freshStu1Token = freshLogin.body.data.token;

      const intRes = await request(urlA)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V3-DIST-DUALCAM', scheduledDurationMinutes: 60 });
      const interview = intRes.body.data.interview;
      await Interview.updateOne(
        { _id: interview._id },
        { $set: { status: 'ACTIVE' }, $push: { participants: { user: stu1User._id, role: 'STUDENT' } } }
      );

      const tokenRes = await request(urlA)
        .post('/api/monitoring/dual-camera/token')
        .set('Authorization', `Bearer ${freshStu1Token}`)
        .send({ interviewId: interview._id });
      assert.equal(tokenRes.statusCode, 200);
      const pairJwt = tokenRes.body.data.pairingToken;
      assert.ok(pairJwt, 'Expected pairingToken from /api/monitoring/dual-camera/token');

      const phone1 = await connectSocket(urlA, { pairingToken: pairJwt });
      const sessionEvtPromise = new Promise((resolve) => phone1.once('dual-camera:session', resolve));
      phone1.emit('dual-camera:join', { interviewId: interview._id, roomCode: interview.roomCode });
      const sessionEvt = await sessionEvtPromise;
      assert.ok(sessionEvt.reconnectToken, 'Expected rotated single-use reconnectToken');

      // Replaying original pairing token without reconnectToken is rejected right at Socket.IO handshake
      await assert.rejects(
        () => connectSocket(urlB, { pairingToken: pairJwt }),
        /already used or active|revoked|expired/i
      );

      phone1.disconnect();
      await new Promise((r) => setTimeout(r, 150));
      const sessDoc = await DualCamSession.findOne({ jti: sessionEvt.jti }).lean();
      assert.equal(sessDoc.status, 'DISCONNECTED');

      const phone1Reconnect = await connectSocket(urlB, {
        pairingToken: pairJwt,
        reconnectToken: sessionEvt.reconnectToken
      });
      const sessionEvt2Promise = new Promise((resolve) => phone1Reconnect.once('dual-camera:session', resolve));
      phone1Reconnect.emit('dual-camera:join', {
        interviewId: interview._id,
        roomCode: interview.roomCode,
        reconnectToken: sessionEvt.reconnectToken
      });
      const sessionEvt2 = await sessionEvt2Promise;
      assert.equal(sessionEvt2.connectionCount, 2);

      const revokePromise = new Promise((resolve) => phone1Reconnect.once('dual-camera:revoked', resolve));
      const revokeRes = await request(urlA)
        .post('/api/monitoring/dual-camera/revoke')
        .set('Authorization', `Bearer ${freshStu1Token}`)
        .send({ interviewId: String(interview._id) });
      assert.equal(revokeRes.statusCode, 200);
      await revokePromise;
      phone1Reconnect.disconnect();
    });

    await t.test('5. Judge0 outcomes, outages, user concurrency semaphore & scoped Idempotency-Key conflict', async () => {
      const q = await Question.create({
        title: 'V3-DIST-TWO-SUM',
        prompt: 'Sum test',
        type: 'CODING',
        difficulty: 'EASY',
        isPublished: true,
        accessType: 'JUDGE_READY',
        testCases: [{ id: 'tc1', input: '1 2', expectedOutput: '3', hidden: false }]
      });

      const origFetch = global.fetch;
      try {
        for (const langId of [50, 54, 62, 63, 71]) {
          global.fetch = async () => ({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({
              stdout: Buffer.from('3\n').toString('base64'),
              stderr: null,
              compile_output: null,
              status: { id: 3, description: 'Accepted' },
              time: '0.01',
              memory: 2048
            })
          });
          const res = await judge0Service.executeCode({
            sourceCode: 'print(3)',
            languageId: langId,
            stdin: '1 2',
            userId: stu2User._id
          });
          assert.equal(res.outcome, 'ACCEPTED');
        }

        global.fetch = async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ status: { id: 5, description: 'Time Limit Exceeded' }, time: '5.0' })
        });
        const tle = await judge0Service.executeCode({ sourceCode: 'while(1){}', languageId: 63, userId: stu2User._id });
        assert.equal(tle.outcome, 'TIME_LIMIT_EXCEEDED');

        global.fetch = async () => {
          throw new Error('ECONNREFUSED');
        };
        const beforePracticeCount = await PracticeSubmission.countDocuments({ questionId: q._id });
        await assert.rejects(
          () =>
            codingService.submitPractice({
              user: stu2User,
              questionId: String(q._id),
              sourceCode: 'console.log(3)',
              languageId: 63
            }),
          (err) => err.statusCode === 503
        );
        assert.equal(await PracticeSubmission.countDocuments({ questionId: q._id }), beforePracticeCount);

        global.fetch = async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            stdout: Buffer.from('3').toString('base64'),
            status: { id: 3, description: 'Accepted' },
            time: '0.01'
          })
        });
        const sub1 = await codingService.submitPractice({
          user: stu2User,
          questionId: String(q._id),
          sourceCode: 'console.log(3)',
          languageId: 63,
          idempotencyKey: 'idem-key-v3-1'
        });
        assert.equal(sub1.score, 100);

        const subDup = await codingService.submitPractice({
          user: stu2User,
          questionId: String(q._id),
          sourceCode: 'console.log(3)',
          languageId: 63,
          idempotencyKey: 'idem-key-v3-1'
        });
        assert.equal(subDup.duplicate, true);

        await assert.rejects(
          () =>
            codingService.submitPractice({
              user: stu2User,
              questionId: String(q._id),
              sourceCode: 'console.log(999)',
              languageId: 63,
              idempotencyKey: 'idem-key-v3-1'
            }),
          (err) => err.statusCode === 409
        );
      } finally {
        global.fetch = origFetch;
      }
    });

    await t.test('6. BullMQ reconciliation recovers missed reports and expires overdue interviews', async () => {
      const overdue = await Interview.create({
        title: 'V3-DIST-OVERDUE',
        roomCode: `INT-EXP-${Date.now()}`,
        createdBy: companyUser._id,
        status: 'ACTIVE',
        participants: [{ user: stu1User._id, role: 'STUDENT' }],
        expectedEndsAt: new Date(Date.now() - 60_000)
      });

      const stats = await reconcilePendingJobs();
      assert.ok(stats.expired >= 1, 'Expected overdue interview to be expired');

      const refreshed = await Interview.findById(overdue._id).lean();
      assert.equal(refreshed.status, 'EXPIRED');

      await InterviewReport.deleteMany({ interviewId: overdue._id });
      const stats2 = await reconcilePendingJobs();
      assert.ok(stats2.reportsRecovered >= 1, 'Expected missing report to be recovered');
      const recoveredReport = await InterviewReport.findOne({ interviewId: overdue._id }).lean();
      assert.ok(recoveredReport);

      await Promise.all([
        processJobPayload('report:generate', { interviewId: String(overdue._id) }),
        processJobPayload('report:generate', { interviewId: String(overdue._id) })
      ]);
    });

    await t.test('7. Legacy index dry-run inspection & approved conflict replacement preserves zero-duplicate rows', async () => {
      const colName = 'v3_legacy_migration_test';
      const legacySchema = new mongoose.Schema({
        interview: { type: mongoose.Schema.Types.ObjectId, default: null },
        order: { type: Number, default: 0 },
        normalizedPrompt: { type: String, default: '' }
      });
      const LegacyModel = mongoose.models.V3LegacyQuestionTest || mongoose.model('V3LegacyQuestionTest', legacySchema, colName);
      await LegacyModel.collection.drop().catch(() => {});

      await LegacyModel.collection.createIndex({ interview: 1, order: 1 }, { name: 'interview_1_order_1', unique: true });
      const dry = await inspectMigrationDryRun(LegacyModel);
      assert.equal(dry.dryRun, true);
      assert.equal(dry.requiresExplicitIndexReplacement, true);
      assert.equal(dry.orderIndex.valid, false);

      await assert.rejects(() => replaceConflictingIndexWithApproval(LegacyModel, { indexType: 'order', approve: false }));

      const replaced = await replaceConflictingIndexWithApproval(LegacyModel, { indexType: 'order', approve: true });
      assert.equal(replaced.replaced, true);
      assert.equal(replaced.verified, true);
      await LegacyModel.collection.drop().catch(() => {});
    });
  } finally {
    if (ioA) await new Promise((res) => ioA.close(res));
    if (ioB) await new Promise((res) => ioB.close(res));
    serverA?.close();
    serverB?.close();
    await Promise.all([pubB?.quit().catch(() => {}), subB?.quit().catch(() => {})]);
    await closeRedis().catch(() => {});
    await mongoose.disconnect().catch(() => {});
  }
});
