const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

const { createApp } = require('../src/app');
const { generateToken, generateRefreshToken } = require('../src/shared/utils/jwt.utils');
const { sanitizeValue } = require('../src/shared/middlewares/sanitize.middleware');
const { validateFileSignature, minimizeResumePii } = require('../src/modules/interviews/resume.service');
const { buildIceServersForUser } = require('../src/modules/interviews/ice.service');
const { assertTransition, isTerminalStatus } = require('../src/modules/interviews/interview.status');
const roomState = require('../src/modules/collaboration/room-state.service');
const { authorizeInterviewSocketEvent } = require('../src/sockets/middleware/socket-auth.middleware');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis } = require('../src/integrations/redis/redis.client');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const Question = require('../src/modules/questions/question.model');
const DualCamSession = require('../src/modules/monitoring/dual-cam-session.model');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_security_test';

test('Security Unit & Middleware Regressions', async (t) => {
  await t.test('Mongo sanitize strips $ operators and prototype pollution keys', () => {
    const dirty = {
      email: { $ne: '' },
      nested: { $gt: 0, safe: 'ok' },
      __proto__: { polluted: true },
      constructor: { prototype: { hacked: true } }
    };
    const clean = sanitizeValue(dirty);
    assert.deepEqual(clean, { email: {}, nested: { safe: 'ok' } });
    assert.equal(({}).polluted, undefined);
  });

  await t.test('Resume signature validator rejects spoofed extensions and PII minimizer strips contacts', () => {
    assert.throws(() => validateFileSignature(Buffer.from('<html>not pdf</html>'), '.pdf'), /Invalid PDF file signature/);
    assert.throws(() => validateFileSignature(Buffer.from('not zip bytes'), '.docx'), /Invalid DOCX file signature/);
    assert.doesNotThrow(() => validateFileSignature(Buffer.from('%PDF-1.7 sample content'), '.pdf'));
    assert.doesNotThrow(() => validateFileSignature(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), '.docx'));

    const minimized = minimizeResumePii('Contact: jane.doe@example.com or +1 (555) 123-4567 for projects.');
    assert.ok(!minimized.includes('jane.doe@example.com'));
    assert.ok(!minimized.includes('555'));
    assert.ok(minimized.includes('[REDACTED_EMAIL]'));
    assert.ok(minimized.includes('[REDACTED_PHONE]'));
  });

  await t.test('TURN credential builder generates short-lived HMAC credentials without leaking TURN_SECRET', () => {
    const prevUrl = process.env.TURN_SERVER_URL;
    const prevSecret = process.env.TURN_SECRET;
    process.env.TURN_SERVER_URL = 'turn:turn.example.com:3478';
    process.env.TURN_SECRET = 'super_secret_coturn_key_never_expose';

    const ice = buildIceServersForUser('user123');
    assert.equal(ice.turnConfigured, true);
    const turnEntry = ice.iceServers.find((s) => Array.isArray(s.urls));
    assert.ok(turnEntry);
    assert.ok(turnEntry.username.endsWith(':user123'));
    assert.ok(turnEntry.credential);
    assert.ok(!JSON.stringify(ice).includes('super_secret_coturn_key_never_expose'));

    process.env.TURN_SERVER_URL = prevUrl || '';
    process.env.TURN_SECRET = prevSecret || '';
  });

  await t.test('Interview lifecycle transitions reject terminal-to-active jumps', () => {
    assert.equal(isTerminalStatus('COMPLETED'), true);
    assert.equal(isTerminalStatus('CANCELLED'), true);
    assert.equal(isTerminalStatus('EXPIRED'), true);
    assert.throws(() => assertTransition('COMPLETED', 'ACTIVE'), /cannot move/);
    assert.throws(() => assertTransition('EXPIRED', 'ACTIVE'), /cannot move/);
    assert.throws(() => assertTransition('CANCELLED', 'WAITING'), /cannot move/);
  });

  await t.test('Multi-tab coding token release protects active tab from another tab disconnect', async () => {
    const room = 'INT-MULTITAB';
    await roomState.clearRoom(room);
    await roomState.setTokenAtomic(room, {
      holderUserId: 'user-1',
      holderUserName: 'Student One',
      holderSocketId: 'socket-tab-active'
    });

    // Disconnecting second tab with same userId but different socketId MUST NOT release token
    const resOtherTab = await roomState.releaseTokenForSocket(room, 'socket-tab-other');
    assert.equal(resOtherTab.released, false);
    assert.equal((await roomState.getToken(room)).holderSocketId, 'socket-tab-active');

    // Disconnecting the holding socket DOES release the token
    const resHoldingTab = await roomState.releaseTokenForSocket(room, 'socket-tab-active');
    assert.equal(resHoldingTab.released, true);
    assert.equal(await roomState.getToken(room), null);
    await roomState.clearRoom(room);
  });

  await t.test('HTTP validation & token-type guards reject malformed bodies and dual-cam/refresh tokens', async () => {
    const app = createApp();

    const badReg = await request(app)
      .post('/api/auth/register')
      .send({ fullName: 'A', email: 'not-an-email', password: 'weak' });
    assert.equal(badReg.status, 400);

    const dualCamToken = generateToken({
      interviewId: new mongoose.Types.ObjectId().toString(),
      studentId: new mongoose.Types.ObjectId().toString(),
      type: 'DUAL_CAM_PAIRING'
    });
    const restWithDualCam = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${dualCamToken}`);
    assert.equal(restWithDualCam.status, 401);

    const refreshToken = generateRefreshToken({ id: new mongoose.Types.ObjectId().toString(), familyId: 'fam1' });
    const restWithRefresh = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refreshToken}`);
    assert.equal(restWithRefresh.status, 401);

    const missingAuth = await request(app).get('/api/interviews');
    assert.equal(missingAuth.status, 401);
  });

  await t.test('Socket authorization middleware rejects unjoined room & dual-cam privilege escalation', async () => {
    const fakeSocket = {
      id: 'sock-1',
      user: { _id: new mongoose.Types.ObjectId().toString(), accountRole: 'SECONDARY_CAM', isActive: true },
      isDualCam: true,
      rooms: new Set(['sock-1'])
    };
    const resDualCam = await authorizeInterviewSocketEvent({
      socket: fakeSocket,
      roomCode: 'INT-ABC123',
      allowDualCam: false
    });
    assert.equal(resDualCam.ok, false);
    assert.equal(resDualCam.code, 'FORBIDDEN_DUAL_CAM');

    const unjoinedSocket = {
      id: 'sock-2',
      user: { _id: new mongoose.Types.ObjectId().toString(), accountRole: 'STUDENT', isActive: true },
      isDualCam: false,
      rooms: new Set(['sock-2'])
    };
    const resPayload = await authorizeInterviewSocketEvent({
      socket: unjoinedSocket,
      roomCode: 'INT-ABC123',
      payload: { code: 'x'.repeat(200000) },
      maxBytes: 100 * 1024
    });
    assert.equal(resPayload.ok, false);
    assert.equal(resPayload.code, 'PAYLOAD_TOO_LARGE');
  });
});

test('Real DB + Socket.IO Security Regression Suite', async (t) => {
  let mongoConnected = false;
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
    mongoConnected = true;
  } catch (err) {
    t.skip(`BLOCKED: Test MongoDB unavailable (${err.message})`);
    return;
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = await attachSocketGateway({
    server: httpServer,
    isAllowedOrigin: () => true,
    app
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = httpServer.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let companyUser;
  let studentA;
  let studentB;
  let companyToken;
  let studentAToken;
  let studentBToken;
  let privateInterview;
  let otherInterview;
  let privateUnpublishedQuestion;

  t.before(async () => {
    const suffix = Date.now();
    companyUser = await User.create({
      fullName: 'Sec Company',
      email: `sec_comp_${suffix}@test.com`,
      passwordHash: 'StrongPass!123',
      accountRole: 'COMPANY',
      isActive: true
    });
    studentA = await User.create({
      fullName: 'Sec Student A',
      email: `sec_stud_a_${suffix}@test.com`,
      passwordHash: 'StrongPass!123',
      accountRole: 'STUDENT',
      isActive: true
    });
    studentB = await User.create({
      fullName: 'Sec Student B',
      email: `sec_stud_b_${suffix}@test.com`,
      passwordHash: 'StrongPass!123',
      accountRole: 'STUDENT',
      isActive: true
    });

    companyToken = generateToken({ id: companyUser._id, role: 'COMPANY', tv: 0 });
    studentAToken = generateToken({ id: studentA._id, role: 'STUDENT', tv: 0 });
    studentBToken = generateToken({ id: studentB._id, role: 'STUDENT', tv: 0 });

    privateInterview = await Interview.create({
      title: 'Private 1-on-1 Interview',
      roomCode: `SEC-A-${String(suffix).slice(-4)}`,
      createdBy: companyUser._id,
      interviewType: 'CODING',
      status: 'ACTIVE',
      participants: [
        { user: companyUser._id, role: 'COMPANY', inviteStatus: 'JOINED' },
        { user: studentA._id, role: 'STUDENT', inviteStatus: 'JOINED' }
      ]
    });

    otherInterview = await Interview.create({
      title: 'Other Interview Room',
      roomCode: `SEC-B-${String(suffix).slice(-4)}`,
      createdBy: companyUser._id,
      interviewType: 'CODING',
      status: 'ACTIVE',
      participants: [
        { user: companyUser._id, role: 'COMPANY', inviteStatus: 'JOINED' },
        { user: studentB._id, role: 'STUDENT', inviteStatus: 'JOINED' }
      ]
    });

    privateUnpublishedQuestion = await Question.create({
      title: 'Secret Company Question',
      prompt: `Private draft problem ${suffix}`,
      type: 'CODING',
      companyId: companyUser._id,
      createdBy: companyUser._id,
      isPublished: false,
      reviewStatus: 'DRAFT',
      accessType: 'JUDGE_READY',
      isJudgeReady: true,
      hiddenTests: [{ input: 'secret', expectedOutput: '42' }]
    });
  });

  await initRedis();
  t.after(async () => {
    io.close();
    await closeRedis();
    await new Promise((resolve) => httpServer.close(resolve));
    if (mongoConnected) {
      await Promise.all([
        User.deleteMany({ _id: { $in: [companyUser?._id, studentA?._id, studentB?._id].filter(Boolean) } }),
        Interview.deleteMany({ _id: { $in: [privateInterview?._id, otherInterview?._id].filter(Boolean) } }),
        Question.deleteMany({ _id: privateUnpublishedQuestion?._id }),
        DualCamSession.deleteMany({ interviewId: privateInterview?._id })
      ]);
      await mongoose.disconnect();
    }
  });

  await t.test('Privilege escalation via public registration is rejected with 403', async () => {
    const res = await request(app).post('/api/auth/register').send({
      fullName: 'Attacker',
      email: `attacker_${Date.now()}@test.com`,
      password: 'StrongPassword!123',
      accountRole: 'ADMIN'
    });
    assert.equal(res.status, 403);
  });

  await t.test('Student cannot bypass unpublished question filter using accessType=JUDGE_READY', async () => {
    const res = await request(app)
      .get('/api/questions/practice?accessType=JUDGE_READY')
      .set('Authorization', `Bearer ${studentAToken}`);
    assert.equal(res.status, 200);
    const leaked = (res.body.data?.questions || []).some(
      (q) => String(q._id) === String(privateUnpublishedQuestion._id)
    );
    assert.equal(leaked, false, 'Unpublished company question must NEVER leak to students');
  });

  await t.test('Unauthorized student cannot generate dual-cam token or view status for another interview', async () => {
    const tokenRes = await request(app)
      .post('/api/monitoring/dual-camera/token')
      .set('Authorization', `Bearer ${studentBToken}`)
      .send({ interviewId: String(privateInterview._id) });
    assert.equal(tokenRes.status, 403);

    const statusRes = await request(app)
      .get(`/api/monitoring/dual-camera/status/${privateInterview._id}`)
      .set('Authorization', `Bearer ${studentBToken}`);
    assert.equal(statusRes.status, 403);
  });

  await t.test('Socket.IO rejects unauthorized room join, auto-join via WebRTC, cross-room signaling, and unauthorized system-design updates', async () => {
    const sockCompany = ioClient(baseUrl, { auth: { token: companyToken }, transports: ['websocket'] });
    const sockStudentA = ioClient(baseUrl, { auth: { token: studentAToken }, transports: ['websocket'] });
    const sockAttacker = ioClient(baseUrl, { auth: { token: studentBToken }, transports: ['websocket'] });

    await Promise.all([
      new Promise((res) => sockCompany.on('connect', res)),
      new Promise((res) => sockStudentA.on('connect', res)),
      new Promise((res) => sockAttacker.on('connect', res))
    ]);

    try {
      // Company and Student A legitimately join privateInterview
      sockCompany.emit('join-room', { roomId: privateInterview.roomCode, interviewId: String(privateInterview._id) });
      sockStudentA.emit('join-room', { roomId: privateInterview.roomCode, interviewId: String(privateInterview._id) });
      await new Promise((r) => setTimeout(r, 200));

      // Attacker (Student B) tries to join privateInterview room -> must get room:error
      const attackerJoinErr = new Promise((resolve) => sockAttacker.once('room:error', resolve));
      sockAttacker.emit('join-room', { roomId: privateInterview.roomCode, interviewId: String(privateInterview._id) });
      const joinErrPayload = await attackerJoinErr;
      assert.ok(joinErrPayload.message);

      // Attacker joins their OWN room (otherInterview), then tries cross-room targeted WebRTC offer to Student A!
      sockAttacker.emit('join-room', { roomId: otherInterview.roomCode, interviewId: String(otherInterview._id) });
      await new Promise((r) => setTimeout(r, 150));

      let studentAReceivedOffer = false;
      let studentAReceivedDesign = false;
      sockStudentA.once('webrtc:offer', () => { studentAReceivedOffer = true; });
      sockStudentA.once('system-design:update', () => { studentAReceivedDesign = true; });

      // 1. Attempt auto-join via webrtc:offer to privateInterview
      const offerErr = new Promise((resolve) => sockAttacker.once('error-event', resolve));
      sockAttacker.emit('webrtc:offer', {
        roomId: privateInterview.roomCode,
        sdp: { type: 'offer', sdp: 'v=0...' }
      });
      const offerErrRes = await offerErr;
      assert.equal(offerErrRes.code, 'NOT_IN_ROOM');

      // 2. Attempt cross-room targeted signaling to Student A's socketId
      const targetErr = new Promise((resolve) => sockAttacker.once('error-event', resolve));
      sockAttacker.emit('webrtc:offer', {
        roomId: otherInterview.roomCode,
        targetSocketId: sockStudentA.id,
        sdp: { type: 'offer', sdp: 'v=0...' }
      });
      const targetErrRes = await targetErr;
      assert.equal(targetErrRes.code, 'INVALID_TARGET_SOCKET');

      // 3. Attempt unauthorized system-design:change on privateInterview
      const designErr = new Promise((resolve) => sockAttacker.once('error-event', resolve));
      sockAttacker.emit('system-design:change', {
        roomId: privateInterview.roomCode,
        nodes: [{ id: 'hack', type: 'DATABASE', label: 'Hacked' }],
        edges: []
      });
      const designErrRes = await designErr;
      assert.equal(designErrRes.code, 'NOT_IN_ROOM');

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(studentAReceivedOffer, false, 'Student A must NEVER receive cross-room WebRTC offer');
      assert.equal(studentAReceivedDesign, false, 'Student A must NEVER receive unauthorized system design update');

      // 4. Attacker cannot emit dual-camera:join for privateInterview
      const dualErr = new Promise((resolve) => sockAttacker.once('error-event', resolve));
      sockAttacker.emit('dual-camera:join', { interviewId: String(privateInterview._id) });
      const dualErrRes = await dualErr;
      assert.equal(dualErrRes.code, 'FORBIDDEN_DUAL_CAM');
    } finally {
      sockCompany.disconnect();
      sockStudentA.disconnect();
      sockAttacker.disconnect();
    }
  });

  await t.test('Expired/revoked dual-camera pairing token is rejected at Socket.IO handshake', async () => {
    const expiredToken = generateToken(
      {
        interviewId: String(privateInterview._id),
        studentId: String(studentA._id),
        type: 'DUAL_CAM_PAIRING',
        jti: 'expired-jti-test'
      },
      { expiresIn: '-10s' }
    );

    const sock = ioClient(baseUrl, { auth: { pairingToken: expiredToken }, transports: ['websocket'] });
    const err = await new Promise((resolve) => sock.once('connect_error', resolve));
    assert.ok(err.message.includes('Authentication error'));
    sock.close();
  });
});
