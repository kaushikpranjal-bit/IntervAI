/**
 * Voice mock interview: setup, question plan, one-question-at-a-time flow, adaptive follow-ups
 * within limits, honest AI failures, concurrency, time limit, report and access control.
 *
 * Needs a MongoDB (TEST_MONGODB_URI). The AI service is a local HTTP stub whose answers each test controls.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';

const {
  normalizeSetup,
  planCounts,
  maxTurnsFor,
  decideNext,
  aggregateScores,
  LIMITS
} = require('../src/modules/voice-mock/voice-mock.config');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_voice_mock_test';

// ---------------------------------------------------------------- pure rules (no database)
test('voice mock rules: setup, plan counts, follow-up and time limits, score aggregation', () => {
  const s = normalizeSetup({ topics: ['DBMS', 'DBMS', ' OS '], questionCount: 99, codingQuestions: 9, durationMinutes: 1, followUpDepth: 'WILD', language: 'cobol' });
  assert.deepEqual(s.topics, ['DBMS', 'OS']);
  assert.equal(s.questionCount, LIMITS.maxQuestions);
  assert.equal(s.codingQuestions, LIMITS.maxCodingQuestions);
  assert.equal(s.durationMinutes, LIMITS.minDuration);
  assert.equal(s.followUpDepth, 'MODERATE');
  assert.equal(s.followUpsPerQuestion, 1);
  assert.equal(s.language, 'javascript');
  assert.equal(normalizeSetup({ topics: ['x'], questionCount: 3, codingQuestions: 2 }).codingQuestions, 2);

  assert.deepEqual(planCounts({ questionCount: 6, codingQuestions: 0, useResume: true }, true), { topic: 4, resume: 2, coding: 0 });
  assert.deepEqual(planCounts({ questionCount: 6, codingQuestions: 1, useResume: true }, false), { topic: 5, resume: 0, coding: 1 });
  assert.equal(maxTurnsFor({ questionCount: 5, followUpsPerQuestion: 2 }), 15);
  assert.equal(maxTurnsFor({ questionCount: 10, followUpsPerQuestion: 2 }), LIMITS.maxTurnsHardCap);

  const followUp = { followUp: { shouldAsk: true, question: 'Why does fan-out keep the tree shallow?', reason: 'gap' } };
  const session = (turns, extra = {}) => ({ turns, plannedQuestionIds: [1, 2, 3], nextPlanIndex: 1, maxTurns: 6, followUpsPerQuestion: 1, ...extra });
  const main = { kind: 'MAIN' };
  const fu = { kind: 'FOLLOW_UP' };
  const endsAt = Date.now() + 10 * 60 * 1000;

  assert.equal(decideNext({ session: session([main]), turnIndex: 0, evaluation: followUp, endsAt }).action, 'FOLLOW_UP');
  // Limit of one follow-up per main question
  assert.deepEqual(decideNext({ session: session([main, fu]), turnIndex: 1, evaluation: followUp, endsAt }), { action: 'NEXT', planIndex: 1 });
  // Skipped answers never get a follow-up
  assert.equal(decideNext({ session: session([main]), turnIndex: 0, evaluation: followUp, skipped: true, endsAt }).action, 'NEXT');
  // AI failure (no evaluation) moves on
  assert.equal(decideNext({ session: session([main]), turnIndex: 0, evaluation: null, endsAt }).action, 'NEXT');
  // Follow-ups cannot take the places of questions still to come
  assert.equal(decideNext({ session: session([main, fu, main, fu], { maxTurns: 5, nextPlanIndex: 2 }), turnIndex: 2, evaluation: followUp, endsAt }).action, 'NEXT');
  // Too little time left for a follow-up
  assert.equal(decideNext({ session: session([main]), turnIndex: 0, evaluation: followUp, endsAt: Date.now() + 30 * 1000 }).action, 'NEXT');
  // Time up ends the interview; plan exhausted ends it
  assert.deepEqual(decideNext({ session: session([main]), turnIndex: 0, evaluation: followUp, endsAt: Date.now() - 1 }), { action: 'FINISH', reason: 'TIME_UP' });
  assert.deepEqual(decideNext({ session: session([main, main, main], { nextPlanIndex: 3 }), turnIndex: 2, evaluation: null, endsAt }), { action: 'FINISH', reason: 'COMPLETED' });
  // Follow-ups disabled
  assert.equal(decideNext({ session: session([main], { followUpsPerQuestion: 0 }), turnIndex: 0, evaluation: followUp, endsAt }).action, 'NEXT');

  const agg = aggregateScores([
    { status: 'ANSWERED', kind: 'MAIN', evaluationStatus: 'COMPLETED', technicalScore: 80, relevanceScore: 90, communicationScore: 70 },
    { status: 'ANSWERED', kind: 'FOLLOW_UP', evaluationStatus: 'FAILED', technicalScore: null, relevanceScore: null, communicationScore: null },
    { status: 'SKIPPED', kind: 'MAIN', technicalScore: null },
    { status: 'ANSWERED', kind: 'MAIN', evaluationStatus: 'COMPLETED', technicalScore: 61, relevanceScore: 40, communicationScore: 50 }
  ]);
  assert.deepEqual(agg, { technical: 71, relevance: 65, communication: 60, questionsAsked: 4, answered: 3, skipped: 1, followUps: 1, evaluated: 2, notEvaluated: 1 });
  assert.equal(aggregateScores([]).technical, null);
});

// ---------------------------------------------------------------- AI service stub
function startAiStub() {
  const state = {
    calls: [],
    plan: 'ok',
    coding: 'ok',
    turn: () => ({ followUp: { shouldAsk: false, question: '', reason: '' } }),
    report: 'ok',
    turnDelayMs: 0
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    state.calls.push({ url: req.url, body });
    const send = (status, json) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const fail = () => send(503, { success: false, message: 'AI provider temporarily unavailable' });
    if (req.url === '/api/ai/voice-mock/plan') {
      if (state.plan !== 'ok') return fail();
      const qs = [];
      for (let i = 0; i < body.resumeQuestionCount; i += 1) qs.push({ prompt: `Resume question ${i + 1}: walk me through the Kafka pipeline you built and its trade-offs.`, topic: 'Kafka', source: 'RESUME', expectedKeywords: ['partition'] });
      for (let i = 0; i < body.topicQuestionCount; i += 1) qs.push({ prompt: `Topic question ${i + 1}: explain how ${body.topics[i % body.topics.length]} handles concurrency.`, topic: body.topics[i % body.topics.length], source: 'TOPIC', expectedKeywords: ['locks'] });
      return send(200, { success: true, data: { questions: qs } });
    }
    if (req.url === '/api/ai/generate-questions') {
      if (state.coding !== 'ok') return fail();
      return send(200, {
        success: true,
        data: {
          questions: Array.from({ length: body.numberOfQuestions }, (_, i) => ({
            type: 'CODING',
            prompt: `Coding problem ${i + 1}: return the sum of two integers read from input.`,
            topic: 'Math',
            difficulty: body.difficulty,
            constraints: ['-1000 <= a, b <= 1000'],
            examples: [{ input: '1 2', output: '3' }, { input: '2 2', output: '4' }],
            testCases: [{ input: '2 3', expectedOutput: '5' }, { input: '4 4', expectedOutput: '8' }, { input: '0 0', expectedOutput: '0' }],
            hiddenTests: [{ input: '10 20', expectedOutput: '30' }]
          }))
        }
      });
    }
    if (req.url === '/api/ai/voice-mock/turn') {
      if (state.turnDelayMs) await new Promise((r) => setTimeout(r, state.turnDelayMs));
      const t = state.turn(body);
      if (t === 'fail') return fail();
      return send(200, {
        success: true,
        data: {
          evaluation: {
            technicalScore: 70,
            relevanceScore: 80,
            communicationScore: 60,
            summary: 'Covers the main idea.',
            strengths: ['Clear structure'],
            improvements: ['Mention isolation levels'],
            ...t
          }
        }
      });
    }
    if (req.url === '/api/ai/voice-mock/report') {
      if (state.report !== 'ok') return fail();
      return send(200, { success: true, data: { report: { summary: 'Solid fundamentals.', strengths: ['Concurrency basics'], weaknesses: ['Isolation levels'], suggestions: ['Practise explaining isolation anomalies aloud'] } } });
    }
    return send(404, { success: false, message: 'not stubbed' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

test('Voice mock interview API', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
  } catch (err) {
    t.skip(`BLOCKED: Test MongoDB unavailable (${err.message})`);
    return;
  }
  const stub = await startAiStub();
  process.env.AI_MONITORING_URL = stub.url;

  const { createApp } = require('../src/app');
  const { initRedis, closeRedis } = require('../src/integrations/redis/redis.client');
  const { generateToken } = require('../src/shared/utils/jwt.utils');
  const User = require('../src/modules/auth/auth.model');
  const Interview = require('../src/modules/interviews/interview.model');
  const Question = require('../src/modules/questions/question.model');
  const Answer = require('../src/modules/interviews/answer.model');
  const Resume = require('../src/modules/interviews/resume.model');
  const InterviewReport = require('../src/modules/interviews/report.model');

  await initRedis();
  const app = createApp();
  const suffix = Date.now();
  const mkUser = (name, role) => User.create({ fullName: name, email: `${name.toLowerCase()}_${suffix}@vm.test`, passwordHash: 'Passw0rd!x', accountRole: role, isActive: true, isEmailVerified: true });
  const student = await mkUser('Student', 'STUDENT');
  const other = await mkUser('Other', 'STUDENT');
  // The AI endpoints allow 20 requests per minute per user: later tests use a second candidate
  const second = await mkUser('Second', 'STUDENT');
  const company = await mkUser('Company', 'COMPANY');
  const tokenOf = (u) => generateToken({ id: String(u._id), role: u.accountRole, tv: u.tokenVersion || 0 });
  const as = (u) => ({
    get: (url) => request(app).get(url).set('Authorization', `Bearer ${tokenOf(u)}`),
    post: (url, body = {}) => request(app).post(url).set('Authorization', `Bearer ${tokenOf(u)}`).send(body)
  });
  const S = as(student);

  t.after(async () => {
    const ids = [student._id, other._id, second._id, company._id];
    const interviews = await Interview.find({ createdBy: { $in: ids } }).select('_id').lean();
    const ivIds = interviews.map((i) => i._id);
    await Promise.all([
      User.deleteMany({ _id: { $in: ids } }),
      Resume.deleteMany({ userId: { $in: ids } }),
      Interview.deleteMany({ _id: { $in: ivIds } }),
      Question.deleteMany({ interview: { $in: ivIds } }),
      Answer.deleteMany({ interview: { $in: ivIds } }),
      InterviewReport.deleteMany({ interviewId: { $in: ivIds } })
    ]);
    await closeRedis();
    await mongoose.disconnect();
    stub.server.close();
  });

  const create = (body, who = S) => who.post('/api/mock-interviews', { topics: ['DBMS', 'Operating Systems'], durationMinutes: 20, questionCount: 3, followUpDepth: 'MODERATE', ...body });
  const answer = (id, turnId, text, extra = {}, who = S) => who.post(`/api/mock-interviews/${id}/answer`, { turnId, answer: text, inputMode: 'VOICE', ...extra });

  await t.test('setup validation, roles and resume requirement', async () => {
    assert.equal((await S.post('/api/mock-interviews', { topics: [] })).status, 400);
    assert.equal((await as(company).post('/api/mock-interviews', { topics: ['DBMS'] })).status, 403);
    const noResume = await create({ useResume: true });
    assert.equal(noResume.status, 400);
    assert.match(noResume.body.message, /No resume found/);
    const opts = await S.get('/api/mock-interviews/options');
    assert.equal(opts.status, 200);
    assert.ok(opts.body.data.topics.includes('DBMS'));
  });

  await t.test('AI unavailable: honest 503 and nothing is created', async () => {
    stub.state.plan = 'fail';
    const before = await Interview.countDocuments({ createdBy: student._id });
    const res = await create({});
    stub.state.plan = 'ok';
    assert.equal(res.status, 503);
    assert.match(res.body.message, /AI interviewer is unavailable/);
    assert.equal(await Interview.countDocuments({ createdBy: student._id }), before);
  });

  let iv;
  await t.test('create with resume and a coding question: personalised plan, no personal data sent, nothing hidden leaked', async () => {
    await Resume.create({
      userId: student._id, isProfileDefault: true, fileName: 'cv.pdf', name: 'Student Name', email: 'private@example.test', phone: '+10000000000',
      skills: ['Kafka', 'Node.js'], technologies: ['MongoDB'], projects: ['Order pipeline on Kafka with exactly-once processing'], experience: ['Backend intern at Acme']
    });
    stub.state.calls = [];
    const res = await create({ useResume: true, questionCount: 4, codingQuestions: 1, difficulty: 'HARD' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    iv = res.body.data.session;
    assert.equal(iv.sessionStatus, 'READY');
    assert.equal(iv.currentQuestion, null);
    assert.equal(iv.config.questionCount, 4);
    assert.equal(iv.config.usesResume, true);

    const planCall = stub.state.calls.find((c) => c.url === '/api/ai/voice-mock/plan');
    assert.deepEqual([planCall.body.topicQuestionCount, planCall.body.resumeQuestionCount], [2, 1]);
    assert.equal(planCall.body.difficulty, 'HARD');
    assert.deepEqual(planCall.body.profile.skills, ['Kafka', 'Node.js']);
    const sent = JSON.stringify(planCall.body);
    assert.ok(!sent.includes('private@example.test') && !sent.includes('Student Name') && !sent.includes('+10000000000'), 'personal details were sent to the AI');
    assert.ok(stub.state.calls.some((c) => c.url === '/api/ai/generate-questions' && c.body.type === 'CODING'));

    const doc = await Interview.findById(iv.id).lean();
    assert.equal(doc.aiMockConfiguration.format, 'VOICE');
    assert.equal(doc.status, 'CREATED');
    assert.ok(!doc.expectedEndsAt, 'the clock must not start before the candidate starts');
    const questions = await Question.find({ interview: iv.id }).sort({ order: 1 }).lean();
    assert.equal(questions.length, 4);
    // Resume question opens the interview
    assert.match(questions[0].prompt, /^Resume question/);
    assert.equal(questions.filter((q) => q.type === 'CODING').length, 1);
  });

  await t.test('another user cannot read or drive the interview', async () => {
    assert.equal((await as(other).get(`/api/mock-interviews/${iv.id}`)).status, 403);
    assert.equal((await as(other).post(`/api/mock-interviews/${iv.id}/start`)).status, 403);
    assert.equal((await S.get('/api/mock-interviews/000000000000000000000000')).status, 404);
  });

  let session;
  await t.test('start: timer begins and the first question is asked; start is idempotent', async () => {
    const res = await S.post(`/api/mock-interviews/${iv.id}/start`);
    assert.equal(res.status, 200);
    session = res.body.data.session;
    assert.equal(session.sessionStatus, 'IN_PROGRESS');
    assert.equal(session.status, 'ACTIVE');
    assert.ok(session.expectedEndsAt);
    assert.equal(session.currentQuestion.kind, 'MAIN');
    assert.match(session.currentQuestion.prompt, /^Resume question/);
    const again = await S.post(`/api/mock-interviews/${iv.id}/start`);
    assert.equal(again.body.data.session.currentQuestion.turnId, session.currentQuestion.turnId);
    assert.equal(again.body.data.session.expectedEndsAt, session.expectedEndsAt);
  });

  await t.test('answer: empty refused; adaptive follow-up uses context; scores hidden until the end', async () => {
    assert.equal((await answer(iv.id, session.currentQuestion.turnId, '   ')).status, 400);
    stub.state.calls = [];
    stub.state.turn = () => ({ followUp: { shouldAsk: true, question: 'How did you guarantee exactly-once delivery when a consumer crashed mid-batch?', reason: 'claim to probe' } });
    const res = await answer(iv.id, session.currentQuestion.turnId, 'We used Kafka with idempotent producers and partitioned by order id.');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.outcome.next, 'FOLLOW_UP');
    const turnCall = stub.state.calls.find((c) => c.url === '/api/ai/voice-mock/turn');
    assert.equal(turnCall.body.followUpAllowed, true);
    assert.deepEqual(turnCall.body.topics, ['DBMS', 'Operating Systems']);
    assert.deepEqual(turnCall.body.profile.skills, ['Kafka', 'Node.js']);
    assert.ok(turnCall.body.askedQuestions.some((q) => /^Resume question/.test(q)));

    session = res.body.data.session;
    assert.equal(session.currentQuestion.kind, 'FOLLOW_UP');
    assert.match(session.currentQuestion.prompt, /exactly-once/);
    assert.equal(session.turns[0].technicalScore, undefined, 'scores must not be shown during the interview');
    assert.equal(session.turns[0].answer, 'We used Kafka with idempotent producers and partitioned by order id.');
    assert.equal(await Answer.countDocuments({ interview: iv.id }), 1);
  });

  await t.test('follow-up limit: a second follow-up is not asked; history is sent to the AI', async () => {
    stub.state.calls = [];
    const res = await answer(iv.id, session.currentQuestion.turnId, 'Offsets were committed after the database transaction.');
    assert.equal(res.status, 200);
    const turnCall = stub.state.calls.find((c) => c.url === '/api/ai/voice-mock/turn');
    assert.equal(turnCall.body.history.length, 1);
    assert.equal(res.body.data.outcome.next, 'NEXT');
    session = res.body.data.session;
    assert.equal(session.currentQuestion.kind, 'MAIN');
    assert.equal(session.progress.mainAsked, 2);
  });

  await t.test('double submit of the same question: one answer recorded, one next question', async () => {
    stub.state.turn = () => ({ followUp: { shouldAsk: false, question: '', reason: '' } });
    stub.state.turnDelayMs = 300;
    const turnId = session.currentQuestion.turnId;
    const [a, b] = await Promise.all([answer(iv.id, turnId, 'First copy of the answer about locks.'), answer(iv.id, turnId, 'Second copy of the answer about locks.')]);
    stub.state.turnDelayMs = 0;
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const doc = await Interview.findById(iv.id).lean();
    assert.equal(doc.voiceSession.turns.filter((t) => String(t._id) === turnId).length, 1);
    assert.equal(doc.voiceSession.turns.length, 4);
    session = (await S.get(`/api/mock-interviews/${iv.id}`)).body.data.session;
    // A stale turn id is refused
    assert.equal((await answer(iv.id, turnId, 'late')).status, 409);
  });

  await t.test('coding question: hidden tests not exposed, code sent for evaluation; AI failure saves the answer honestly', async () => {
    let cur = session.currentQuestion;
    if (cur.type !== 'CODING') {
      const r = await S.post(`/api/mock-interviews/${iv.id}/skip`, { turnId: cur.turnId });
      assert.equal(r.status, 200);
      session = r.body.data.session;
      cur = session.currentQuestion;
    }
    assert.equal(cur.type, 'CODING');
    const raw = JSON.stringify(session);
    assert.ok(!raw.includes('10 20') && !raw.includes('hiddenTests') && !raw.includes('testCases'), 'hidden tests leaked');
    assert.ok(cur.coding.examples.length >= 1);

    stub.state.calls = [];
    stub.state.turn = () => 'fail';
    const res = await answer(iv.id, cur.turnId, 'I read both numbers and print the sum.', { code: 'const [a,b]=require("fs").readFileSync(0,"utf8").split(" ").map(Number);console.log(a+b);', inputMode: 'MIXED' });
    stub.state.turn = () => ({ followUp: { shouldAsk: false, question: '', reason: '' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.outcome.evaluated, false);
    assert.match(res.body.data.outcome.message, /saved, but it could not be evaluated/);
    const turnCall = stub.state.calls.find((c) => c.url === '/api/ai/voice-mock/turn');
    assert.equal(turnCall.body.questionType, 'CODING');
    assert.match(turnCall.body.code, /console\.log/);
    const doc = await Interview.findById(iv.id).lean();
    const saved = doc.voiceSession.turns.find((t) => String(t._id) === cur.turnId);
    assert.equal(saved.status, 'ANSWERED');
    assert.equal(saved.evaluationStatus, 'FAILED');
    assert.equal(saved.technicalScore, null, 'a failed evaluation must not get a score');
    session = res.body.data.session;
  });

  await t.test('question limit: the interview ends after the planned questions, then finishes with a report', async () => {
    let guard = 0;
    while (session.currentQuestion && guard++ < 10) {
      const r = await answer(iv.id, session.currentQuestion.turnId, 'Final answer about deadlock prevention with lock ordering.');
      assert.equal(r.status, 200);
      session = r.body.data.session;
    }
    assert.equal(session.currentQuestion, null);
    assert.equal(session.pendingFinish, 'COMPLETED');
    const doc = await Interview.findById(iv.id).lean();
    assert.ok(doc.voiceSession.turns.length <= doc.voiceSession.maxTurns);
    assert.equal(doc.voiceSession.turns.filter((t) => t.kind === 'MAIN').length, 4);

    const fin = await S.post(`/api/mock-interviews/${iv.id}/finish`, { reason: 'COMPLETED' });
    assert.equal(fin.status, 200, JSON.stringify(fin.body));
    const done = fin.body.data.session;
    assert.equal(done.sessionStatus, 'FINISHED');
    assert.equal(done.status, 'COMPLETED');
    assert.equal(done.finishReason, 'COMPLETED');
    assert.equal(done.insights.status, 'COMPLETED');
    assert.deepEqual(done.insights.suggestions, ['Practise explaining isolation anomalies aloud']);
    // Measured averages only: the failed evaluation is left out
    assert.equal(done.insights.scores.technical, 70);
    assert.equal(done.insights.scores.relevance, 80);
    assert.equal(done.insights.scores.notEvaluated, 1);
    assert.ok(done.turns.some((t) => t.technicalScore === 70), 'scores are shown after the interview');

    const report = await InterviewReport.findOne({ interviewId: iv.id }).lean();
    assert.ok(report, 'standard report was created');
    assert.equal(report.voiceInsights.status, 'COMPLETED');
    assert.deepEqual(report.voiceInsights.weaknesses, ['Isolation levels']);
    const viaApi = await S.get(`/api/interviews/${iv.id}/report`);
    assert.equal(viaApi.status, 200);

    // Finishing again changes nothing and does not call the AI again
    stub.state.calls = [];
    const again = await S.post(`/api/mock-interviews/${iv.id}/finish`, {});
    assert.equal(again.status, 200);
    assert.equal(stub.state.calls.length, 0);
    assert.equal((await answer(iv.id, 'x', 'too late')).status, 409);
  });

  await t.test('time limit: answers after time are refused, follow-ups never exceed it, finish records TIME_UP', async () => {
    const created = await create({ followUpDepth: 'DEEP' });
    const id = created.body.data.session.id;
    const started = (await S.post(`/api/mock-interviews/${id}/start`)).body.data.session;
    await Interview.updateOne({ _id: id }, { $set: { expectedEndsAt: new Date(Date.now() - 5 * 60 * 1000) } });
    const late = await answer(id, started.currentQuestion.turnId, 'An answer after the end.');
    assert.equal(late.status, 409);
    const view = (await S.get(`/api/mock-interviews/${id}`)).body.data.session;
    assert.equal(view.timeUp, true);
    const fin = await S.post(`/api/mock-interviews/${id}/finish`, { reason: 'ENDED_EARLY' });
    assert.equal(fin.body.data.session.finishReason, 'TIME_UP');
    assert.equal(fin.body.data.session.insights.status, 'NO_ANSWERS');
  });

  await t.test('report AI unavailable: measured scores kept, no invented suggestions', async () => {
    const S2 = as(second);
    const id = (await create({}, S2)).body.data.session.id;
    const s1 = (await S2.post(`/api/mock-interviews/${id}/start`)).body.data.session;
    await answer(id, s1.currentQuestion.turnId, 'Row-level locks with two-phase locking.', {}, S2);
    stub.state.report = 'fail';
    const fin = await S2.post(`/api/mock-interviews/${id}/finish`, {});
    stub.state.report = 'ok';
    const ins = fin.body.data.session.insights;
    assert.equal(ins.status, 'UNAVAILABLE');
    assert.equal(ins.scores.technical, 70);
    assert.deepEqual(ins.suggestions, []);
    assert.deepEqual(ins.strengths, ['Clear structure']);
    assert.equal(fin.body.data.session.finishReason, 'ENDED_EARLY');
  });

  await t.test('existing room-format mock interviews still work and are not voice interviews', async () => {
    const S2 = as(second);
    const res = await S2.post('/api/interviews/mock', { mode: 'DBMS', counts: { coding: 0, theory: 2, mcq: 0 } });
    assert.equal(res.status, 201);
    const doc = await Interview.findById(res.body.data.interview._id).lean();
    assert.notEqual(doc.aiMockConfiguration.format, 'VOICE');
    assert.equal(doc.voiceSession, null);
    assert.equal((await S2.get(`/api/mock-interviews/${doc._id}`)).status, 404);
  });
});
