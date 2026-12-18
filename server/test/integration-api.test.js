const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

const { createApp } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis } = require('../src/integrations/redis/redis.client');
const User = require('../src/modules/auth/auth.model');
const RefreshToken = require('../src/modules/auth/refresh-token.model');
const Interview = require('../src/modules/interviews/interview.model');
const Question = require('../src/modules/questions/question.model');
const Submission = require('../src/modules/coding/submission.model');
const InterviewReport = require('../src/modules/interviews/report.model');
const ViolationLog = require('../src/modules/monitoring/violation.model');
const { AuditLog } = require('../src/modules/admin/audit-log.model');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_integration_test';

test('Full End-to-End Backend API & Socket.IO Integration Suite', async (t) => {
  let mongoConnected = false;
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
    mongoConnected = true;
  } catch (err) {
    t.skip(`BLOCKED: Test MongoDB unavailable (${err.message})`);
    return;
  }

  // Mock external fetch calls to Judge0 and AI Service so integration tests run deterministically offline
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    const strUrl = String(url);
    if (strUrl.includes('/submissions')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          stdout: Buffer.from('[0,1]').toString('base64'),
          stderr: null,
          compile_output: null,
          status: { id: 3, description: 'Accepted' },
          time: '0.02',
          memory: 2048
        })
      };
    }
    if (strUrl.includes('/api/ai/coding-evaluation')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            aiFeedback: {
              timeComplexity: 'O(n)',
              spaceComplexity: 'O(n)',
              codeQualityScore: 90,
              summary: 'Clean hash map solution.',
              suggestions: ['Handle empty arrays defensively.']
            }
          }
        })
      };
    }
    if (strUrl.includes('/api/ai/final-report')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { summary: 'Candidate solved coding problem cleanly with O(n) complexity.' }
        })
      };
    }
    if (strUrl.includes('/api/ai/generate-questions')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            questions: [
              {
                title: 'Hash Map Lookup',
                prompt: 'Explain hash collisions and open addressing.',
                type: 'TEXT',
                topic: 'Data Structures',
                difficulty: 'MEDIUM',
                expectedKeywords: ['hashing', 'collision']
              }
            ]
          }
        })
      };
    }
    if (strUrl.includes('/health')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, status: 'CONFIGURED', geminiConfigured: true, serviceAuthenticationConfigured: true })
      };
    }
    return originalFetch(url, init);
  };

  await initRedis();
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = await attachSocketGateway({ server: httpServer, isAllowedOrigin: () => true, app });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  const createdUserIds = [];
  const createdInterviewIds = [];

  let studentToken;
  let studentRefreshToken;
  let companyToken;
  let adminToken;
  let studentEmail;
  let companyEmail;
  let interviewId;
  let roomCode;
  let questionId;

  t.before(async () => {
    const suffix = Date.now();
    studentEmail = `int_student_${suffix}@test.com`;
    companyEmail = `int_company_${suffix}@test.com`;

    const adminUser = await User.create({
      fullName: 'Integration Admin',
      email: `int_admin_${suffix}@test.com`,
      passwordHash: 'AdminPass!123',
      accountRole: 'ADMIN',
      isActive: true,
      isEmailVerified: true
    });
    const companyUser = await User.create({
      fullName: 'Integration Company',
      email: companyEmail,
      passwordHash: 'CompanyPass!123',
      accountRole: 'COMPANY',
      isActive: true,
      isEmailVerified: true
    });
    createdUserIds.push(adminUser._id, companyUser._id);

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: adminUser.email,
      password: 'AdminPass!123'
    });
    adminToken = adminLogin.body.data.token;

    const compLogin = await request(app).post('/api/auth/login').send({
      email: companyEmail,
      password: 'CompanyPass!123'
    });
    companyToken = compLogin.body.data.token;
  });

  t.after(async () => {
    global.fetch = originalFetch;
    io.close();
    await closeRedis();
    await new Promise((resolve) => httpServer.close(resolve));
    if (mongoConnected) {
      await Promise.all([
        User.deleteMany({ _id: { $in: createdUserIds } }),
        RefreshToken.deleteMany({ userId: { $in: createdUserIds } }),
        Interview.deleteMany({ _id: { $in: createdInterviewIds } }),
        Question.deleteMany({ interview: { $in: createdInterviewIds } }),
        Submission.deleteMany({ interviewId: { $in: createdInterviewIds } }),
        InterviewReport.deleteMany({ interviewId: { $in: createdInterviewIds } }),
        ViolationLog.deleteMany({ interviewId: { $in: createdInterviewIds } }),
        AuditLog.deleteMany({ actorId: { $in: createdUserIds } })
      ]);
      await mongoose.disconnect();
    }
  });

  await t.test('1. Student registration, login, HttpOnly cookie refresh rotation, CSRF & reuse detection', async () => {
    const extractCookies = (setCookieHeaders = []) => {
      const cookies = {};
      for (const line of Array.isArray(setCookieHeaders) ? setCookieHeaders : []) {
        const [pair] = line.split(';');
        const idx = pair.indexOf('=');
        if (idx > 0) cookies[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
      }
      return cookies;
    };

    const reg = await request(app).post('/api/auth/register').send({
      fullName: 'Integration Student',
      email: studentEmail,
      password: 'StudentPass!123'
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.data.user.accountRole, 'STUDENT');
    // Browser-facing responses must NEVER expose raw refreshToken in JSON body
    assert.equal(reg.body.data.refreshToken, undefined);
    studentToken = reg.body.data.token;
    const regCookies = extractCookies(reg.headers['set-cookie']);
    assert.ok(regCookies.intervai_refresh);
    assert.ok(regCookies.intervai_csrf);
    createdUserIds.push(reg.body.data.user.id);

    // Missing CSRF header with cookie must fail with 403
    const badCsrf = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [`intervai_refresh=${regCookies.intervai_refresh}`, `intervai_csrf=${regCookies.intervai_csrf}`])
      .send({});
    assert.equal(badCsrf.status, 403);

    // Rotate refresh token once via HttpOnly cookie + CSRF header
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [`intervai_refresh=${regCookies.intervai_refresh}`, `intervai_csrf=${regCookies.intervai_csrf}`])
      .set('X-CSRF-Token', regCookies.intervai_csrf)
      .send({});
    assert.equal(refreshRes.status, 200);
    assert.equal(refreshRes.body.data.refreshToken, undefined);
    const rotCookies = extractCookies(refreshRes.headers['set-cookie']);
    assert.ok(rotCookies.intervai_refresh);
    assert.notEqual(rotCookies.intervai_refresh, regCookies.intervai_refresh);
    studentToken = refreshRes.body.data.token;

    // Presenting old refresh cookie again must trigger reuse detection and revoke family!
    const reuseRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [`intervai_refresh=${regCookies.intervai_refresh}`, `intervai_csrf=${rotCookies.intervai_csrf}`])
      .set('X-CSRF-Token', rotCookies.intervai_csrf)
      .send({});
    assert.equal(reuseRes.status, 401);

    // Log back in cleanly
    const loginRes = await request(app).post('/api/auth/login').send({
      email: studentEmail,
      password: 'StudentPass!123'
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.refreshToken, undefined);
    studentToken = loginRes.body.data.token;
  });

  await t.test('2. Company creates interview, invites student, student joins waiting room, interviewer admits & starts', async () => {
    const createRes = await request(app)
      .post('/api/interviews')
      .set('Authorization', `Bearer ${companyToken}`)
      .send({
        title: 'Fullstack Integration Round',
        interviewType: 'CODING',
        durationMinutes: 60,
        invitedCandidateEmail: studentEmail,
        questions: [
          {
            title: 'Two Sum',
            prompt: 'Return indices of two numbers summing to target.',
            type: 'CODING',
            difficulty: 'EASY',
            testCases: [{ input: '[2,7,11,15], 9', expectedOutput: '[0,1]', hidden: false }],
            hiddenTests: [{ input: '[3,3], 6', expectedOutput: '[0,1]' }]
          }
        ]
      });

    assert.equal(createRes.status, 201);
    interviewId = createRes.body.data.interview._id;
    roomCode = createRes.body.data.interview.roomCode;
    questionId = createRes.body.data.questions[0]._id;
    createdInterviewIds.push(interviewId);

    const joinRes = await request(app)
      .post('/api/interviews/join')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ roomCode });
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.data.interview.status, 'WAITING');

    const admitRes = await request(app)
      .post(`/api/interviews/${interviewId}/admit`)
      .set('Authorization', `Bearer ${companyToken}`);
    assert.equal(admitRes.status, 200);
    assert.equal(admitRes.body.data.interview.status, 'ACTIVE');
  });

  await t.test('3. Socket room sync, code sync, follow-up push, monitoring violation + human review', async () => {
    const sockCompany = ioClient(baseUrl, { auth: { token: companyToken }, transports: ['websocket'] });
    const sockStudent = ioClient(baseUrl, { auth: { token: studentToken }, transports: ['websocket'] });

    await Promise.all([
      new Promise((r) => sockCompany.on('connect', r)),
      new Promise((r) => sockStudent.on('connect', r))
    ]);

    try {
      sockCompany.emit('join-room', { roomId: roomCode, interviewId });
      sockStudent.emit('join-room', { roomId: roomCode, interviewId });
      await new Promise((r) => setTimeout(r, 200));

      // Grant coding token to student
      const tokenPromise = new Promise((resolve) => sockStudent.once('coding:token:update', resolve));
      sockCompany.emit('coding:token:grant', {
        roomId: roomCode,
        targetUserId: createdUserIds[createdUserIds.length - 1],
        targetSocketId: sockStudent.id
      });
      const tokenUpdate = await tokenPromise;
      assert.equal(tokenUpdate.token.holderSocketId, sockStudent.id);

      // Student syncs code to company
      const codePromise = new Promise((resolve) => sockCompany.once('code-update', resolve));
      sockStudent.emit('code-change', { roomId: roomCode, code: 'function twoSum() { return [0,1]; }', version: 0 });
      const codeEvt = await codePromise;
      assert.ok(codeEvt.code.includes('twoSum'));

      // Company pushes follow-up question to student
      const followUpPromise = new Promise((resolve) => sockStudent.once('question:followup:received', resolve));
      sockCompany.emit('question:followup:push', {
        roomId: roomCode,
        interviewId,
        followUpQuestion: 'What is the space complexity of your hash map approach?',
        difficulty: 'MEDIUM'
      });
      const followUpEvt = await followUpPromise;
      assert.ok(followUpEvt.question.includes('space complexity'));

      // Student emits monitoring violation, company receives alert and dismisses false positive
      const alertPromise = new Promise((resolve) => sockCompany.once('violation-alert', resolve));
      sockStudent.emit('monitoring:violation', {
        interviewId,
        violationType: 'TAB_HIDDEN',
        severity: 'MEDIUM',
        metadata: { reason: 'E2E test' }
      });
      const alertEvt = await alertPromise;
      assert.equal(alertEvt.violationType, 'TAB_HIDDEN');

      const reviewRes = await request(app)
        .patch(`/api/monitoring/violations/${alertEvt.logId}/review`)
        .set('Authorization', `Bearer ${companyToken}`)
        .send({ reviewStatus: 'DISMISSED', reviewNote: 'False positive in test' });
      assert.equal(reviewRes.status, 200);
      assert.equal(reviewRes.body.data.violation.reviewStatus, 'DISMISSED');
    } finally {
      sockCompany.disconnect();
      sockStudent.disconnect();
    }
  });

  await t.test('4. Authoritative code submission masks hidden test cases and supports idempotency', async () => {
    const idempKey = `sub-${Date.now()}`;
    const sub1 = await request(app)
      .post('/api/coding/submit')
      .set('Authorization', `Bearer ${studentToken}`)
      .set('Idempotency-Key', idempKey)
      .send({
        interviewId,
        questionId,
        sourceCode: 'function twoSum(nums, target) { return [0,1]; }',
        languageId: 63,
        languageName: 'javascript'
      });
    assert.equal(sub1.status, 201);
    assert.equal(sub1.body.data.score, 100);
    const hiddenCase = sub1.body.data.testResults.find((tc) => tc.hidden);
    assert.equal(hiddenCase.input, '[Hidden Test Case]');
    assert.equal(hiddenCase.expectedOutput, '[Hidden]');

    const sub2 = await request(app)
      .post('/api/coding/submit')
      .set('Authorization', `Bearer ${studentToken}`)
      .set('Idempotency-Key', idempKey)
      .send({
        interviewId,
        questionId,
        sourceCode: 'function twoSum(nums, target) { return [0,1]; }',
        languageId: 63,
        languageName: 'javascript'
      });
    assert.equal(sub2.status, 200);
    assert.equal(String(sub2.body.data.submissionId), String(sub1.body.data.submissionId));
  });

  await t.test('5. Interview completes, report generates & retrieves, terminal submissions rejected, AI mock & Admin health work', async () => {
    const completeRes = await request(app)
      .post(`/api/interviews/${interviewId}/complete`)
      .set('Authorization', `Bearer ${companyToken}`);
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.data.interview.status, 'COMPLETED');
    assert.ok(completeRes.body.data.report);

    const reportRes = await request(app)
      .get(`/api/interviews/${interviewId}/report`)
      .set('Authorization', `Bearer ${studentToken}`);
    assert.equal(reportRes.status, 200);
    assert.equal(reportRes.body.data.report.codingScore, 100);

    // Submissions after completion must be rejected
    const closedSub = await request(app)
      .post('/api/coding/submit')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        interviewId,
        questionId,
        sourceCode: 'function twoSum() {}',
        languageId: 63
      });
    assert.equal(closedSub.status, 409);

    // AI mock interview creation
    const mockRes = await request(app)
      .post('/api/interviews/mock')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ mode: 'CORE_CS', durationMinutes: 30 });
    assert.equal(mockRes.status, 201);
    createdInterviewIds.push(mockRes.body.data.interview._id);

    // Admin portal access
    const adminUsers = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(adminUsers.status, 200);
    assert.ok(adminUsers.body.data.users.length > 0);

    // Readiness endpoint
    const readyRes = await request(app).get('/api/health/ready');
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.body.status, 'READY');
  });
});
