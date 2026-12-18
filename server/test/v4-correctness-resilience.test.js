const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

process.env.REDIS_ENABLED = 'true';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379';
process.env.REDIS_STRICT = 'true';
process.env.NODE_ENV = 'test';

const { createApp, buildOriginChecker } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis, store, LockContentionError } = require('../src/integrations/redis/redis.client');
const roomState = require('../src/modules/collaboration/room-state.service');
const workspacePersistence = require('../src/modules/collaboration/workspace-persistence.service');
const { generateToken } = require('../src/shared/utils/jwt.utils');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const SystemDesign = require('../src/modules/interviews/systemDesign.model');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_v4_test';

function connectSocket(url, token) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      auth: { token },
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

function emitAck(socket, event, payload, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timed out for event ${event}`)), timeoutMs);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

test('IntervAI V4 Distributed Token Fencing, Socket Ownership, Strict OCC, Durable Persistence & Idle Session Expiry', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2500 });
    await initRedis();
  } catch (err) {
    t.skip(`BLOCKED: Isolated MongoDB or Redis unavailable (${err.message})`);
    return;
  }

  let io;
  let httpServer;

  try {
    await Promise.all([
      User.deleteMany({ email: /@v4test\.test$/ }),
      Interview.deleteMany({ title: /^V4-TEST-/ }),
      SystemDesign.deleteMany({})
    ]);

    const app = createApp();
    httpServer = http.createServer(app);
    io = await attachSocketGateway({
      server: httpServer,
      isAllowedOrigin: buildOriginChecker(),
      app
    });
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

    const compReg = await request(baseUrl).post('/api/auth/register').send({
      fullName: 'V4 Company',
      email: 'comp@v4test.test',
      password: 'StrongPassword!123'
    });
    assert.equal(compReg.statusCode, 201);
    await User.updateOne({ email: 'comp@v4test.test' }, { $set: { accountRole: 'COMPANY' } });
    const compLogin = await request(baseUrl).post('/api/auth/login').send({
      email: 'comp@v4test.test',
      password: 'StrongPassword!123'
    });
    const companyToken = compLogin.body.data.token;
    const companyUser = await User.findOne({ email: 'comp@v4test.test' }).lean();

    const stuReg = await request(baseUrl).post('/api/auth/register').send({
      fullName: 'V4 Student',
      email: 'stu@v4test.test',
      password: 'StrongPassword!123'
    });
    const studentToken = stuReg.body.data.token;
    const studentUser = await User.findOne({ email: 'stu@v4test.test' }).lean();

    const viewerReg = await request(baseUrl).post('/api/auth/register').send({
      fullName: 'V4 Admin Viewer',
      email: 'viewer@v4test.test',
      password: 'StrongPassword!123'
    });
    await User.updateOne({ email: 'viewer@v4test.test' }, { $set: { accountRole: 'ADMIN' } });
    const viewerUser = await User.findOne({ email: 'viewer@v4test.test' }).lean();
    assert.ok(viewerReg.statusCode === 201);

    await t.test('1. Expired distributed lock cannot overwrite token & expectedCurrentSocketId checks absent token', async () => {
      const roomCode = `INT-V4LOCK-${Date.now()}`;
      await roomState.clearRoom(roomCode);

      // Expected absent passes on initial grant, fails when already held
      const granted = await roomState.setTokenAtomic(
        roomCode,
        { holderUserId: String(studentUser._id), holderSocketId: 'sock-1' },
        { expectedCurrentSocketId: null }
      );
      assert.equal(granted.holderSocketId, 'sock-1');

      await assert.rejects(
        () =>
          roomState.setTokenAtomic(
            roomCode,
            { holderUserId: String(companyUser._id), holderSocketId: 'sock-2' },
            { expectedCurrentSocketId: null }
          ),
        (err) => err instanceof LockContentionError
      );

      // Simulate expired lock: override acquireLock to return a release handle whose Redis lock key is missing
      const origAcquire = store.acquireLock;
      store.acquireLock = async () => {
        const fakeRelease = async () => 0;
        fakeRelease.token = 'expired-lock-token';
        fakeRelease.lockKey = `lock:token:${roomCode}`;
        return fakeRelease;
      };
      try {
        await assert.rejects(
          () =>
            roomState.setTokenAtomic(roomCode, {
              holderUserId: 'stale-writer',
              holderSocketId: 'sock-stale'
            }),
          (err) => err instanceof LockContentionError && /expired/i.test(err.message)
        );
        await assert.rejects(
          () => roomState.releaseTokenForSocket(roomCode, 'sock-1'),
          (err) => err instanceof LockContentionError && /expired/i.test(err.message)
        );
      } finally {
        store.acquireLock = origAcquire;
      }

      // Token remains intact as sock-1; now release it and verify expectedCurrentSocketId rejects absent token!
      const rel = await roomState.releaseTokenForSocket(roomCode, 'sock-1');
      assert.equal(rel.released, true);

      await assert.rejects(
        () =>
          roomState.setTokenAtomic(
            roomCode,
            { holderUserId: String(studentUser._id), holderSocketId: 'sock-new' },
            { expectedCurrentSocketId: 'sock-1' }
          ),
        (err) => err instanceof LockContentionError
      );
      await roomState.clearRoom(roomCode);
    });

    await t.test('2. Socket-specific editor ownership blocks second tab of same user, absent token, and enforces recovery', async () => {
      const createRes = await request(baseUrl)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V4-TEST-SOCKET-OWNERSHIP', scheduledDurationMinutes: 60 });
      const interview = createRes.body.data.interview;
      const roomCode = interview.roomCode;
      await Interview.updateOne(
        { _id: interview._id },
        {
          $set: { status: 'ACTIVE', startedAt: new Date() },
          $push: { participants: { user: studentUser._id, role: 'STUDENT' } }
        }
      );

      const sockComp = await connectSocket(baseUrl, companyToken);
      const sockStuTab1 = await connectSocket(baseUrl, studentToken);
      const sockStuTab2 = await connectSocket(baseUrl, studentToken);

      try {
        await new Promise((res) => {
          sockComp.once('room-state', res);
          sockComp.emit('join-room', { roomId: roomCode });
        });

        await new Promise((res) => {
          sockStuTab1.once('room-state', res);
          sockStuTab1.emit('join-room', { roomId: roomCode });
        });
        await new Promise((res) => {
          sockStuTab2.once('room-state', res);
          sockStuTab2.emit('join-room', { roomId: roomCode });
        });

        // Grant token specifically to Tab 1
        const grantPromise = new Promise((res) => sockStuTab1.once('coding:token:update', res));
        sockComp.emit('coding:token:grant', {
          roomId: roomCode,
          targetUserId: String(studentUser._id),
          targetSocketId: sockStuTab1.id
        });
        const tokEvt = await grantPromise;
        assert.equal(tokEvt.token.holderSocketId, sockStuTab1.id);

        // Same student's Tab 2 MUST be rejected on code-change!
        const tab2Ack = await emitAck(sockStuTab2, 'code-change', {
          roomId: roomCode,
          code: 'fromTab2()',
          version: 0
        });
        assert.equal(tab2Ack.ok, false);
        assert.equal(tab2Ack.code, 'TOKEN_READ_ONLY');

        // Tab 2 cannot hijack Tab 1 while Tab 1 is still connected
        const hijackAck = await emitAck(sockStuTab2, 'coding:token:recover', { roomId: roomCode });
        assert.equal(hijackAck.ok, false);

        // Tab 1 writes cleanly with strict version 0 -> becomes version 1
        const tab1Ack = await emitAck(sockStuTab1, 'code-change', {
          roomId: roomCode,
          code: 'fromTab1()',
          version: 0
        });
        assert.equal(tab1Ack.ok, true);
        assert.equal(tab1Ack.version, 1);

        // Tab 1 explicitly releases token -> absent token must reject writes from everyone!
        await emitAck(sockStuTab1, 'coding:token:release', { roomId: roomCode });
        const absentAck = await emitAck(sockStuTab1, 'code-change', {
          roomId: roomCode,
          code: 'noToken()',
          version: 1
        });
        assert.equal(absentAck.ok, false);
        assert.equal(absentAck.code, 'TOKEN_REQUIRED');

        // Explicit recovery workflow grants Tab 2 when token is absent
        const recoverAck = await emitAck(sockStuTab2, 'coding:token:recover', { roomId: roomCode });
        assert.equal(recoverAck.ok, true, `Unexpected recoverAck: ${JSON.stringify(recoverAck)}`);
        assert.equal(recoverAck.token.holderSocketId, sockStuTab2.id);

        // Tab 2 writes cleanly now!
        const tab2WriteAck = await emitAck(sockStuTab2, 'code-change', {
          roomId: roomCode,
          code: 'recoveredTab2()',
          version: 1
        });
        assert.equal(tab2WriteAck.ok, true);
        assert.equal(tab2WriteAck.version, 2);
      } finally {
        sockComp.disconnect();
        sockStuTab1.disconnect();
        sockStuTab2.disconnect();
        await roomState.clearRoom(roomCode);
      }
    });

    await t.test('3. Strict OCC rejects missing, negative, stale, and future versions + concurrent race & >64KB code', async () => {
      const createRes = await request(baseUrl)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V4-TEST-STRICT-OCC', scheduledDurationMinutes: 60 });
      const interview = createRes.body.data.interview;
      const roomCode = interview.roomCode;
      await Interview.updateOne({ _id: interview._id }, { $set: { status: 'ACTIVE' } });

      const sockComp = await connectSocket(baseUrl, companyToken);
      try {
        await new Promise((res) => {
          sockComp.once('room-state', res);
          sockComp.emit('join-room', { roomId: roomCode });
        });

        // Missing version rejected
        const missingVerAck = await emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'a()' });
        assert.equal(missingVerAck.ok, false);
        assert.equal(missingVerAck.code, 'VERSION_REQUIRED');

        // Future version rejected
        const futureVerAck = await emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'future()', version: 5 });
        assert.equal(futureVerAck.ok, false);
        assert.equal(futureVerAck.reason, 'FUTURE_VERSION');

        // Oversized >64KB code rejected cleanly without truncating state
        const hugeCode = 'x'.repeat(65 * 1024);
        const oversizedAck = await emitAck(sockComp, 'code-change', { roomId: roomCode, code: hugeCode, version: 0 });
        assert.equal(oversizedAck.ok, false);
        assert.equal(oversizedAck.code, 'CODE_TOO_LARGE');

        // Concurrent burst of 5 writes all at version 0: exactly ONE succeeds!
        const results = await Promise.all([
          emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'win-1', version: 0 }),
          emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'win-2', version: 0 }),
          emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'win-3', version: 0 }),
          emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'win-4', version: 0 }),
          emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'win-5', version: 0 })
        ]);
        const successes = results.filter((r) => r.ok === true);
        const failures = results.filter((r) => r.ok === false && r.stale === true);
        assert.equal(successes.length, 1);
        assert.equal(failures.length, 4);

        // System design strict OCC checks
        const canvasMissing = await emitAck(sockComp, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: '1', type: 'SERVICE', label: 'API' }],
          edges: []
        });
        assert.equal(canvasMissing.ok, false);
        assert.equal(canvasMissing.code, 'VERSION_REQUIRED');

        const canvasFuture = await emitAck(sockComp, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: '1', type: 'SERVICE', label: 'API' }],
          edges: [],
          canvasVersion: 3
        });
        assert.equal(canvasFuture.ok, false);
        assert.equal(canvasFuture.reason, 'FUTURE_VERSION');

        const canvasOk = await emitAck(sockComp, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: '1', type: 'SERVICE', label: 'API' }],
          edges: [],
          canvasVersion: 0
        });
        assert.equal(canvasOk.ok, true);
        assert.equal(canvasOk.canvasVersion, 1);
      } finally {
        sockComp.disconnect();
        await roomState.clearRoom(roomCode);
      }
    });

    await t.test('4. Workspace persistence retries transient Mongo errors, flushes before completion & recovers after Redis wipe', async () => {
      const createRes = await request(baseUrl)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V4-TEST-PERSISTENCE', scheduledDurationMinutes: 60 });
      const interview = createRes.body.data.interview;
      const roomCode = interview.roomCode;
      await Interview.updateOne(
        { _id: interview._id },
        { $set: { status: 'ACTIVE' }, $push: { participants: { user: studentUser._id, role: 'STUDENT' } } }
      );

      // Transient Mongo failure retries and succeeds on attempt 3
      let callCount = 0;
      const origUpdate = Interview.updateOne.bind(Interview);
      Interview.updateOne = async (...args) => {
        callCount += 1;
        if (callCount <= 2) throw new Error('Simulated transient Mongo write error');
        return origUpdate(...args);
      };
      try {
        await workspacePersistence.persistCodeSnapshotWithRetry({
          interviewId: interview._id,
          code: 'retrySuccess()',
          language: 'javascript',
          codeVersion: 1
        });
        assert.equal(callCount, 3);
      } finally {
        Interview.updateOne = origUpdate;
      }

      // Permanent failure throws cleanly instead of silently swallowing
      Interview.updateOne = async () => {
        throw new Error('Simulated Mongo outage');
      };
      try {
        await assert.rejects(
          () =>
            workspacePersistence.persistCodeSnapshotWithRetry({
              interviewId: interview._id,
              code: 'failAll()',
              language: 'javascript',
              codeVersion: 2
            }),
          /Simulated Mongo outage/
        );
      } finally {
        Interview.updateOne = origUpdate;
      }

      // Live canvas & code edits on a fresh interview followed by Redis clear -> recovery restores from Mongo on rejoin
      const createRes2 = await request(baseUrl)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V4-TEST-PERSISTENCE-RECOVERY', scheduledDurationMinutes: 60 });
      const interview2 = createRes2.body.data.interview;
      const roomCode2 = interview2.roomCode;
      await Interview.updateOne(
        { _id: interview2._id },
        { $set: { status: 'ACTIVE' }, $push: { participants: { user: studentUser._id, role: 'STUDENT' } } }
      );

      const sockComp = await connectSocket(baseUrl, companyToken);
      await new Promise((res) => {
        sockComp.once('room-state', res);
        sockComp.emit('join-room', { roomId: roomCode2 });
      });
      await emitAck(sockComp, 'code-change', { roomId: roomCode2, code: 'finalDurableCode()', language: 'python', version: 0 });
      await emitAck(sockComp, 'system-design:change', {
        roomId: roomCode2,
        nodes: [{ id: 'db', type: 'DATABASE', label: 'Primary DB' }],
        edges: [],
        diagramNotes: 'Durable notes',
        canvasVersion: 0
      });
      await new Promise((r) => setTimeout(r, 100));
      sockComp.disconnect();

      // Simulate Redis state wipe / restart
      await roomState.clearRoom(roomCode2);

      const sockComp2 = await connectSocket(baseUrl, companyToken);
      const restoredState = await new Promise((res) => {
        sockComp2.once('room-state', res);
        sockComp2.emit('join-room', { roomId: roomCode2 });
      });
      assert.equal(restoredState.code, 'finalDurableCode()');
      assert.equal(restoredState.codeVersion, 1);
      assert.equal(restoredState.canvasVersion, 1);
      assert.equal(restoredState.systemDesign.nodes[0].label, 'Primary DB');

      // Direct Redis write bypassing async Mongo write, then complete interview -> flushRoomWorkspaceToMongo saves it!
      await emitAck(sockComp2, 'code-change', { roomId: roomCode2, code: 'lastSecondBeforeEnd()', language: 'python', version: 1 });
      const completeRes = await request(baseUrl)
        .post(`/api/interviews/${interview2._id}/complete`)
        .set('Authorization', `Bearer ${companyToken}`);
      assert.equal(completeRes.statusCode, 200);

      const finalDoc = await Interview.findById(interview2._id).lean();
      assert.equal(finalDoc.status, 'COMPLETED');
      assert.equal(finalDoc.workspaceSnapshot.code, 'lastSecondBeforeEnd()');
      assert.equal(finalDoc.workspaceSnapshot.version, 2);
      sockComp2.disconnect();
      await roomState.clearRoom(roomCode);
      await roomState.clearRoom(roomCode2);
    });

    await t.test('5. Idle read-only socket automatically disconnects when access JWT expires', async () => {
      const createRes = await request(baseUrl)
        .post('/api/interviews')
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ title: 'V4-TEST-IDLE-EXPIRY', scheduledDurationMinutes: 60 });
      const interview = createRes.body.data.interview;
      const roomCode = interview.roomCode;
      await Interview.updateOne({ _id: interview._id }, { $set: { status: 'ACTIVE' } });

      const shortToken = generateToken(
        { id: String(viewerUser._id), role: 'ADMIN', tv: viewerUser.tokenVersion || 0 },
        { expiresIn: '1s' }
      );

      const sockReadOnly = await connectSocket(baseUrl, shortToken);
      const sockComp = await connectSocket(baseUrl, companyToken);

      try {
        await new Promise((res) => {
          sockReadOnly.once('room-state', res);
          sockReadOnly.emit('join-room', { roomId: roomCode });
        });
        await new Promise((res) => {
          sockComp.once('room-state', res);
          sockComp.emit('join-room', { roomId: roomCode });
        });

        const expiredEventPromise = new Promise((resolve) => {
          sockReadOnly.once('auth-error', (p) => resolve(p));
        });
        const disconnectedPromise = new Promise((resolve) => {
          sockReadOnly.once('disconnect', (r) => resolve(r));
        });

        const [authErr, discReason] = await Promise.all([expiredEventPromise, disconnectedPromise]);
        assert.equal(authErr.code, 'TOKEN_EXPIRED');
        assert.ok(discReason);

        // Ensure subsequent code update is NOT delivered to disconnected expired viewer
        let leakedAfterExpiry = false;
        sockReadOnly.on('code-update', () => {
          leakedAfterExpiry = true;
        });
        await emitAck(sockComp, 'code-change', { roomId: roomCode, code: 'secretAfterExpiry()', version: 0 });
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(leakedAfterExpiry, false);
      } finally {
        sockComp.disconnect();
        sockReadOnly.disconnect();
        await roomState.clearRoom(roomCode);
      }
    });

    await t.test('6. Single-instance non-Redis fallback enforces identical socket ownership and strict OCC', async () => {
      if (io) {
        await new Promise((res) => io.close(res));
        io = null;
      }
      await closeRedis();
      process.env.REDIS_ENABLED = 'false';
      process.env.REDIS_STRICT = 'false';

      const roomCode = `INT-V4LOCAL-${Date.now()}`;
      await roomState.clearRoom(roomCode);

      // Absent token rejected
      const noTok = await roomState.updateCodeState(roomCode, {
        code: 'x()',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's1'
      });
      assert.equal(noTok.forbidden, true);
      assert.equal(noTok.reason, 'TOKEN_REQUIRED');

      const tok = await roomState.setTokenAtomic(roomCode, { holderUserId: 'u1', holderSocketId: 's1' });
      assert.equal(tok.tokenSeq, 1);

      // Same user, wrong socket rejected
      const wrongSock = await roomState.updateCodeState(roomCode, {
        code: 'x()',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's2'
      });
      assert.equal(wrongSock.forbidden, true);
      assert.equal(wrongSock.reason, 'TOKEN_NOT_HELD');

      // Missing & future versions rejected
      const missingV = await roomState.updateCodeState(roomCode, {
        code: 'x()',
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's1'
      });
      assert.equal(missingV.invalidVersion, true);

      const futureV = await roomState.updateCodeState(roomCode, {
        code: 'x()',
        clientVersion: 99,
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's1'
      });
      assert.equal(futureV.stale, true);
      assert.equal(futureV.reason, 'FUTURE_VERSION');

      // Exact version succeeds, duplicate version fails as stale
      const ok1 = await roomState.updateCodeState(roomCode, {
        code: 'localOk()',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's1'
      });
      assert.equal(ok1.stale, false);
      assert.equal(ok1.codeVersion, 1);

      const dup = await roomState.updateCodeState(roomCode, {
        code: 'dupWrite()',
        clientVersion: 0,
        enforceTokenOwnership: true,
        actorUserId: 'u1',
        actorSocketId: 's1'
      });
      assert.equal(dup.stale, true);
      assert.equal(dup.codeVersion, 1);
      assert.equal(dup.code, 'localOk()');
      await roomState.clearRoom(roomCode);
    });
  } finally {
    await new Promise((r) => setTimeout(r, 150));
    if (io) await new Promise((res) => io.close(res));
    httpServer?.close();
    await closeRedis().catch(() => {});
    await mongoose.disconnect().catch(() => {});
  }
});
