/**
 * Collaborative Rooms: room creation, problem sources, test-case modes, peer roles, capacity,
 * participant removal, evaluation rules, the shared whiteboard and the AI endpoints' failure path.
 *
 * Needs a MongoDB (TEST_MONGODB_URI). Judge0 is stubbed; the AI service is deliberately unreachable.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const request = require('supertest');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

process.env.NODE_ENV = 'test';
process.env.REDIS_ENABLED = 'false';
// Nothing listens here: every AI call must fail, and must fail honestly.
process.env.AI_MONITORING_URL = 'http://127.0.0.1:9';
process.env.COLLAB_GROUP_MAX_PARTICIPANTS = '3';

const { createApp } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis } = require('../src/integrations/redis/redis.client');
const { generateToken } = require('../src/shared/utils/jwt.utils');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const Question = require('../src/modules/questions/question.model');
const ChatMessage = require('../src/modules/collaboration/chat-message.model');
const { Whiteboard, WhiteboardElement } = require('../src/modules/collaboration/whiteboard.model');
const codingService = require('../src/modules/coding/coding.service');
const {
  resolveCollabConfig,
  isCollabRoom,
  detectLegacySessionType
} = require('../src/modules/collab-rooms/collab-room.config');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_collab_rooms_test';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

const emitAck = (socket, event, payload, timeoutMs = 5000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), timeoutMs);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });

let idCounter = 0;
const newId = (prefix = 'el') => `${prefix}_${Date.now().toString(36)}_${(idCounter++).toString(36)}_abcdef`;
const stroke = (id, x = 10) => ({ id, kind: 'pen', color: '#2563eb', width: 3, points: [x, 10, x + 5, 15, x + 10, 30] });

test('Collaborative Rooms', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000 });
  } catch (err) {
    t.skip(`BLOCKED: Test MongoDB unavailable (${err.message})`);
    return;
  }

  await initRedis();
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = await attachSocketGateway({ server: httpServer, isAllowedOrigin: () => true, app });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  // Judge0 stub: records how many executions each run makes
  const originalFetch = global.fetch;
  let judgeCalls = 0;
  global.fetch = async (url, init) => {
    if (String(url).includes('/submissions')) {
      judgeCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          stdout: Buffer.from('42').toString('base64'),
          stderr: null,
          compile_output: null,
          status: { id: 3, description: 'Accepted' },
          time: '0.01',
          memory: 1024
        })
      };
    }
    return originalFetch(url, init);
  };

  const suffix = Date.now();
  const users = {};
  const tokens = {};
  const sockets = [];
  const createdUserIds = [];

  async function makeUser(key, role = 'STUDENT') {
    const u = await User.create({
      fullName: `Collab ${key}`,
      email: `collab_${key}_${suffix}@test.com`,
      passwordHash: 'StrongPass!123',
      accountRole: role,
      isActive: true
    });
    users[key] = u;
    tokens[key] = generateToken({ id: u._id, role, tv: 0 });
    createdUserIds.push(u._id);
    return u;
  }

  const api = (key) => ({
    get: (url) => request(app).get(url).set('Authorization', `Bearer ${tokens[key]}`),
    post: (url, body) => request(app).post(url).set('Authorization', `Bearer ${tokens[key]}`).send(body)
  });

  function connect(key) {
    const s = ioClient(baseUrl, { auth: { token: tokens[key] }, transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(s);
    return new Promise((resolve, reject) => {
      s.once('connect', () => resolve(s));
      s.once('connect_error', reject);
    });
  }

  async function joinSocket(socket, room) {
    const result = Promise.race([
      waitForEvent(socket, 'room-state').then((state) => ({ ok: true, state })),
      waitForEvent(socket, 'room:error').then((error) => ({ ok: false, error }))
    ]);
    socket.emit('join-room', { roomId: room.roomCode, interviewId: room._id });
    return result;
  }

  async function createRoom(key, body) {
    const res = await api(key).post('/api/collab-rooms', body);
    return res;
  }

  for (const key of ['host', 'peer', 'third', 'g1', 'g2', 'g3', 'g4', 'ai', 'aiRate']) await makeUser(key);
  await makeUser('company', 'COMPANY');

  // A published library problem (as a company publishes it to the Question Bank) and an unpublished draft
  const libraryProblem = await Question.create({
    title: 'Add Two Numbers',
    prompt: 'Read two integers and print their sum.',
    type: 'CODING',
    difficulty: 'EASY',
    topic: 'Math',
    createdBy: users.company._id,
    companyId: users.company._id,
    isPublished: true,
    reviewStatus: 'PUBLISHED',
    externalId: `collab-ext-${suffix}`,
    constraints: ['-1000 <= a, b <= 1000'],
    examples: [{ input: '1 2', output: '3' }],
    testCases: [{ input: '2 3', expectedOutput: '5' }],
    hiddenTests: [{ input: '10 20', expectedOutput: '30' }],
    referenceSolution: 'SECRET_REFERENCE'
  });
  const draftProblem = await Question.create({
    title: 'Unpublished draft',
    prompt: 'Not visible to students.',
    type: 'CODING',
    createdBy: users.company._id,
    companyId: users.company._id,
    isPublished: false,
    reviewStatus: 'DRAFT'
  });

  t.after(async () => {
    global.fetch = originalFetch;
    sockets.forEach((s) => s.connected && s.disconnect());
    io.close();
    await closeRedis();
    await new Promise((resolve) => httpServer.close(resolve));
    const rooms = await Interview.find({ createdBy: { $in: createdUserIds } }).select('_id').lean();
    const roomIds = rooms.map((r) => r._id);
    await Promise.all([
      User.deleteMany({ _id: { $in: createdUserIds } }),
      Interview.deleteMany({ _id: { $in: roomIds } }),
      Question.deleteMany({ $or: [{ interview: { $in: roomIds } }, { _id: { $in: [libraryProblem._id, draftProblem._id] } }] }),
      ChatMessage.deleteMany({ interviewId: { $in: roomIds } }),
      Whiteboard.deleteMany({ interviewId: { $in: roomIds } }),
      WhiteboardElement.deleteMany({ interviewId: { $in: roomIds } })
    ]);
    await mongoose.disconnect();
  });

  await t.test('legacy rooms are classified by the same rule the old pages used', () => {
    // Shapes of the three coding rooms that existed in production before this change
    const legacyPeer = { title: 'P2P Mock: Algorithms & Data Structures', description: 'Peer-to-peer collaborative practice on Algorithms', isCodingRoom: true, participants: [{ role: 'STUDENT' }] };
    const legacyGroupPrivate = { title: 'RANDIBAZI', description: 'Peer-to-peer collaborative practice on RANDIBAZI.', isCodingRoom: true, visibility: 'PRIVATE', participants: [{ role: 'STUDENT' }] };
    const legacyGroupPublic = { title: 'dppppp', description: 'Peer-to-peer collaborative practice on dppppp.', isCodingRoom: true, visibility: 'PUBLIC', participants: [{ role: 'STUDENT' }] };
    assert.equal(detectLegacySessionType(legacyPeer), 'PEER_INTERVIEW');
    assert.equal(detectLegacySessionType(legacyGroupPrivate), 'GROUP_CODING');
    assert.equal(detectLegacySessionType(legacyGroupPublic), 'GROUP_CODING');
    assert.equal(resolveCollabConfig(legacyPeer).legacy, true);
    assert.equal(resolveCollabConfig(legacyPeer).evaluationMode, 'TESTS');

    // Not collaborative rooms
    assert.equal(isCollabRoom({ title: 'AI Mock: DSA (45m)', mockMode: 'DSA', isCodingRoom: false }), false);
    assert.equal(isCollabRoom({ title: 'P2P Mock: x', isCodingRoom: true, participants: [{ role: 'COMPANY' }] }), false);
    assert.equal(isCollabRoom({ title: 'Backend round', isCodingRoom: false, createdBy: { accountRole: 'COMPANY' } }), false);
  });

  await t.test('library problems: list, preview by ID or external ID, never leaking hidden tests', async () => {
    const list = await api('host').get('/api/collab-rooms/problems?search=Add%20Two');
    assert.equal(list.status, 200);
    assert.ok(list.body.data.problems.some((p) => p._id === String(libraryProblem._id)));
    assert.ok(!list.body.data.problems.some((p) => p._id === String(draftProblem._id)));

    const byId = await api('host').get(`/api/collab-rooms/problems/${libraryProblem._id}`);
    assert.equal(byId.status, 200);
    assert.equal(byId.body.data.problem.title, 'Add Two Numbers');
    assert.equal(byId.body.data.problem.testCaseCount, 1);
    assert.equal(byId.body.data.problem.hiddenTestCount, 1);
    const raw = JSON.stringify(byId.body);
    assert.ok(!raw.includes('SECRET_REFERENCE'));
    assert.ok(!raw.includes('"30"'));

    const byExternal = await api('host').get(`/api/collab-rooms/problems/collab-ext-${suffix}`);
    assert.equal(byExternal.status, 200);
    assert.equal(byExternal.body.data.problem._id, String(libraryProblem._id));

    const missing = await api('host').get('/api/collab-rooms/problems/does-not-exist-123');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'PROBLEM_NOT_FOUND');
    assert.match(missing.body.message, /No published coding problem matches/);

    const draft = await api('host').get(`/api/collab-rooms/problems/${draftProblem._id}`);
    assert.equal(draft.status, 404, 'unpublished problems are not reachable by ID');
  });

  let peerRoom;
  await t.test('Scenario 1: peer interview with a library problem and its own test cases', async () => {
    const res = await createRoom('host', {
      sessionType: 'PEER_INTERVIEW',
      creatorRole: 'INTERVIEWER',
      durationMinutes: 45,
      problem: { source: 'LIBRARY', questionId: String(libraryProblem._id) },
      testCases: { mode: 'PROBLEM' }
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    peerRoom = res.body.data.interview;
    assert.equal(res.body.data.collab.sessionType, 'PEER_INTERVIEW');
    assert.equal(res.body.data.collab.evaluationMode, 'TESTS');
    assert.equal(res.body.data.collab.maxParticipants, 2);
    assert.equal(res.body.data.collab.interviewerUserId, String(users.host._id));
    assert.equal(res.body.data.collab.candidateUserId, null);
    assert.equal(peerRoom.visibility, 'PRIVATE');

    const q = await Question.findOne({ interview: peerRoom._id }).lean();
    assert.equal(q.title, 'Add Two Numbers');
    assert.equal(q.testCases.length, 1);
    assert.equal(q.hiddenTests.length, 1);
    assert.equal(String(q.sourceQuestionId), String(libraryProblem._id));
    assert.equal(q.referenceSolution, '', 'reference solutions are not copied into rooms');

    // The second person becomes the candidate
    const join = await api('peer').post('/api/interviews/join', { roomCode: peerRoom.roomCode });
    assert.equal(join.status, 200, JSON.stringify(join.body));
    assert.equal(join.body.data.interview.collab.candidateUserId, String(users.peer._id));
    assert.equal(join.body.data.interview.collab.interviewerUserId, String(users.host._id));

    // Re-joining does not change anything
    const rejoin = await api('peer').post('/api/interviews/join', { roomCode: peerRoom.roomCode });
    assert.equal(rejoin.body.data.interview.collab.candidateUserId, String(users.peer._id));

    // A third person is refused: peer interviews have exactly two participants
    const third = await api('third').post('/api/interviews/join', { roomCode: peerRoom.roomCode });
    assert.equal(third.status, 409);
    assert.equal(third.body.code, 'ROOM_FULL');
    const stored = await Interview.findById(peerRoom._id).lean();
    assert.equal(stored.participants.length, 2);
  });

  await t.test('peer interview: real-time editor, chat, identities and candidate-only submit', async () => {
    const sHost = await connect('host');
    const sPeer = await connect('peer');
    const hostJoin = await joinSocket(sHost, peerRoom);
    assert.equal(hostJoin.ok, true, JSON.stringify(hostJoin.error));
    assert.equal(hostJoin.state.collab.sessionType, 'PEER_INTERVIEW');
    const peerJoin = await joinSocket(sPeer, peerRoom);
    assert.equal(peerJoin.ok, true, JSON.stringify(peerJoin.error));
    assert.equal(peerJoin.state.collab.candidateUserId, String(users.peer._id));

    // Members broadcast carries both identities
    const members = await api('host').get(`/api/collab-rooms/${peerRoom._id}/members`);
    assert.equal(members.status, 200);
    const names = members.body.data.participants.map((p) => p.user.fullName).sort();
    assert.deepEqual(names, ['Collab host', 'Collab peer']);

    // Chat reaches the other participant
    const chatSeen = waitForEvent(sPeer, 'chat:message', (m) => m.text === 'hello candidate');
    sHost.emit('chat:message', { roomId: peerRoom.roomCode, text: 'hello candidate' });
    assert.equal((await chatSeen).sender, 'Collab host');

    // Shared editor: the token holder's edits reach the other participant
    const holderSocket = hostJoin.state.token?.holderSocketId === sHost.id ? sHost : sPeer;
    const otherSocket = holderSocket === sHost ? sPeer : sHost;
    const codeSeen = waitForEvent(otherSocket, 'code-update', (u) => String(u.code || '').includes('shared edit'));
    const ack = await emitAck(holderSocket, 'code:change', { roomId: peerRoom.roomCode, code: '// shared edit', language: 'javascript', version: hostJoin.state.codeVersion || 0 });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    await codeSeen;

    // Only the candidate submits
    await assert.rejects(
      codingService.submitInterviewCode({ user: users.host, interviewId: String(peerRoom._id), questionId: null, sourceCode: 'x', languageId: 63 }),
      (err) => err.code === 'CANDIDATE_ONLY'
    );

    // Swap Roles no longer exists
    const swap = await api('host').post(`/api/interviews/${peerRoom._id}/p2p/swap-roles`, {});
    assert.equal(swap.status, 404);

    sHost.disconnect();
    sPeer.disconnect();
  });

  await t.test('a creator can take the candidate seat; the joiner becomes the interviewer', async () => {
    const res = await createRoom('third', {
      sessionType: 'PEER_INTERVIEW',
      creatorRole: 'CANDIDATE',
      problem: { source: 'CUSTOM', custom: { title: 'Echo', description: 'Print the input line back unchanged.' } },
      testCases: { mode: 'MANUAL', cases: [{ input: 'abc', expectedOutput: 'abc' }] }
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const room = res.body.data.interview;
    assert.equal(res.body.data.collab.candidateUserId, String(users.third._id));
    const join = await api('host').post('/api/interviews/join', { roomCode: room.roomCode });
    assert.equal(join.body.data.interview.collab.interviewerUserId, String(users.host._id));
    assert.equal(join.body.data.interview.collab.candidateUserId, String(users.third._id));
  });

  let groupRoom;
  await t.test('Scenario 2 + 4: group room with a custom problem and manual (incl. hidden) test cases', async () => {
    const res = await createRoom('g1', {
      sessionType: 'GROUP_CODING',
      visibility: 'PUBLIC',
      title: 'DP doubt session',
      problem: {
        source: 'CUSTOM',
        custom: {
          title: 'Climbing stairs',
          description: 'You can climb 1 or 2 steps. In how many ways can you reach step n?',
          inputFormat: 'A single integer n.',
          outputFormat: 'The number of ways.',
          constraints: ['1 <= n <= 45'],
          examples: [{ input: '3', output: '3' }],
          difficulty: 'EASY'
        }
      },
      testCases: {
        mode: 'MANUAL',
        cases: [
          { input: '2', expectedOutput: '2' },
          { input: '2', expectedOutput: '2' },
          { input: '5', expectedOutput: '8', hidden: true }
        ]
      }
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    groupRoom = res.body.data.interview;
    assert.equal(groupRoom.title, 'DP doubt session');
    assert.equal(res.body.data.collab.sessionType, 'GROUP_CODING');
    assert.equal(res.body.data.collab.maxParticipants, 3);
    assert.equal(res.body.data.collab.interviewerUserId, null);

    const q = await Question.findOne({ interview: groupRoom._id }).lean();
    assert.equal(q.source, 'MANUAL');
    assert.match(q.prompt, /Input format:\nA single integer n\./);
    assert.equal(q.testCases.length, 1, 'exact duplicate cases are dropped');
    assert.equal(q.hiddenTests.length, 1);
    assert.equal(q.testCases[0].origin, 'MANUAL');

    // Everyone who joins sees the same problem
    for (const key of ['g2', 'g3']) {
      const join = await api(key).post('/api/interviews/join', { roomCode: groupRoom.roomCode });
      assert.equal(join.status, 200);
      const qs = await api(key).get(`/api/questions/interview/${groupRoom._id}`);
      assert.equal(qs.status, 200);
      assert.equal(qs.body.data.questions[0].title, 'Climbing stairs');
    }
  });

  await t.test('group capacity counts people connected at the same time; full rooms refuse politely', async () => {
    const s1 = await connect('g1');
    const s2 = await connect('g2');
    const s3 = await connect('g3');
    for (const s of [s1, s2, s3]) {
      const j = await joinSocket(s, groupRoom);
      assert.equal(j.ok, true, JSON.stringify(j.error));
    }

    const rest = await api('g4').post('/api/interviews/join', { roomCode: groupRoom.roomCode });
    assert.equal(rest.status, 409);
    assert.equal(rest.body.code, 'ROOM_FULL');
    assert.match(rest.body.message, /full \(3 people at a time\)/);

    // Skipping the REST check does not help: the socket join enforces the same limit
    const s4 = await connect('g4');
    const direct = await joinSocket(s4, groupRoom);
    assert.equal(direct.ok, false);
    assert.equal(direct.error.code, 'ROOM_FULL');

    // When someone leaves, the seat frees up
    s3.emit('leave-room', { roomId: groupRoom.roomCode });
    await wait(150);
    const retry = await joinSocket(s4, groupRoom);
    assert.equal(retry.ok, true, JSON.stringify(retry.error));

    [s1, s2, s3, s4].forEach((s) => s.disconnect());
    await wait(150);
  });

  await t.test('regression: People seat count uses who is connected, not everyone who ever joined', async () => {
    // By now four people have joined this 3-seat group room at some point (g1..g4); the old People
    // tab showed "4 of 3 places taken". Capacity is about people connected at the same time.
    const s1 = await connect('g1');
    const s2 = await connect('g2');
    assert.equal((await joinSocket(s1, groupRoom)).ok, true);
    assert.equal((await joinSocket(s2, groupRoom)).ok, true);

    const members = await api('g1').get(`/api/collab-rooms/${groupRoom._id}/members`);
    assert.equal(members.status, 200);
    const m = members.body.data;
    assert.ok(m.participants.length > m.seats.max, 'the room has more members than seats (the old miscount case)');
    assert.deepEqual(m.seats, { basis: 'ONLINE', used: 2, max: 3 });
    assert.deepEqual([...m.onlineUserIds].sort(), [String(users.g1._id), String(users.g2._id)].sort());

    // The joining broadcast carries the same live view
    const s3 = await connect('g3');
    const broadcast = waitForEvent(s1, 'collab:members', (p) => p.seats?.used === 3);
    assert.equal((await joinSocket(s3, groupRoom)).ok, true);
    assert.deepEqual((await broadcast).seats, { basis: 'ONLINE', used: 3, max: 3 });

    // Someone leaves: their seat is free again and the count drops (they stay a member)
    s2.emit('leave-room', { roomId: groupRoom.roomCode });
    await wait(150);
    const afterLeave = (await api('g1').get(`/api/collab-rooms/${groupRoom._id}/members`)).body.data;
    assert.deepEqual(afterLeave.seats, { basis: 'ONLINE', used: 2, max: 3 });
    assert.ok(afterLeave.participants.some((p) => String(p.user?._id || p.user) === String(users.g2._id)));
    assert.ok(afterLeave.seats.used <= afterLeave.seats.max);

    // Peer interviews keep two fixed seats held by their two members, online or not
    const peer = (await api('host').get(`/api/collab-rooms/${peerRoom._id}/members`)).body.data;
    assert.deepEqual(peer.seats, { basis: 'MEMBERS', used: 2, max: 2 });

    [s1, s2, s3].forEach((s) => s.disconnect());
    await wait(150);
  });

  await t.test('whiteboard: simultaneous drawing never overwrites another participant', async () => {
    const s1 = await connect('g1');
    const s2 = await connect('g2');
    assert.equal((await joinSocket(s1, groupRoom)).ok, true);
    assert.equal((await joinSocket(s2, groupRoom)).ok, true);

    const seenByS2 = [];
    s2.on('whiteboard:op', (m) => m.op.kind === 'add' && seenByS2.push(...m.op.elements.map((e) => e.id)));

    const idsA = Array.from({ length: 12 }, () => newId('a'));
    const idsB = Array.from({ length: 12 }, () => newId('b'));
    const results = await Promise.all([
      ...idsA.map((id, i) => emitAck(s1, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [stroke(id, i * 20)] } })),
      ...idsB.map((id, i) => emitAck(s2, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [stroke(id, i * 20)] } }))
    ]);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results.find((r) => !r.ok)));
    const seqs = results.map((r) => r.seq);
    assert.equal(new Set(seqs).size, seqs.length, 'every operation gets its own sequence number');

    const board = await emitAck(s1, 'whiteboard:sync', { roomId: groupRoom.roomCode });
    assert.equal(board.ok, true);
    const ids = new Set(board.elements.map((e) => e.id));
    for (const id of [...idsA, ...idsB]) assert.ok(ids.has(id), `item ${id} was lost`);
    await wait(100);
    for (const id of idsA) assert.ok(seenByS2.includes(id), 'the other participant receives every item');

    // Retrying an add with the same id is harmless (idempotent)
    const retry = await emitAck(s1, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [stroke(idsA[0])] } });
    assert.equal(retry.ok, true);
    assert.equal(await WhiteboardElement.countDocuments({ interviewId: groupRoom._id, deletedAt: null }), 24);

    // Text, shapes and arrows are stored; unknown fields are dropped; bad input is rejected
    const textId = newId('t');
    const shapes = await emitAck(s2, 'whiteboard:op', {
      roomId: groupRoom.roomCode,
      op: { kind: 'add', elements: [
        { id: textId, kind: 'text', x: 5, y: 5, text: 'n = 3 -> 3 ways', fontSize: 18, color: '#111827', evil: '<script>' },
        { id: newId('r'), kind: 'rect', x1: 0, y1: 0, x2: 50, y2: 40, color: '#ef4444', width: 2 },
        { id: newId('ar'), kind: 'arrow', x1: 0, y1: 0, x2: 90, y2: 40, color: '#ef4444', width: 2 }
      ] }
    });
    assert.equal(shapes.ok, true);
    assert.equal(shapes.op.elements[0].evil, undefined);
    const bad = await emitAck(s1, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [{ id: newId('x'), kind: 'pen', points: [1, 2, 3] }] } });
    assert.equal(bad.ok, false);
    const badKind = await emitAck(s1, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [{ id: newId('x'), kind: 'loadbalancer', x1: 0, y1: 0, x2: 1, y2: 1 }] } });
    assert.equal(badKind.ok, false);

    // Erasing removes exactly the chosen items
    const erase = await emitAck(s2, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'remove', ids: [idsA[1], idsB[1]] } });
    assert.equal(erase.ok, true);
    assert.equal(await WhiteboardElement.countDocuments({ interviewId: groupRoom._id, deletedAt: null }), 25);

    // "Clear my drawings" only touches the caller's own items
    const mine = await emitAck(s2, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'clear', scope: 'mine' } });
    assert.equal(mine.ok, true);
    const left = await WhiteboardElement.find({ interviewId: groupRoom._id, deletedAt: null }).lean();
    assert.ok(left.length === 11 && left.every((e) => String(e.authorId) === String(users.g1._id)));

    // Only the moderator clears the whole board
    const forbidden = await emitAck(s2, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'clear', scope: 'all' } });
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.code, 'FORBIDDEN_CLEAR');
    const clearSeen = waitForEvent(s2, 'whiteboard:op', (m) => m.op.kind === 'clear');
    const clearAll = await emitAck(s1, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'clear', scope: 'all' } });
    assert.equal(clearAll.ok, true);
    assert.equal((await clearSeen).op.clearSeq, clearAll.seq);
    assert.equal(await WhiteboardElement.countDocuments({ interviewId: groupRoom._id, deletedAt: null }), 0);
    const after = await emitAck(s2, 'whiteboard:sync', { roomId: groupRoom.roomCode });
    assert.equal(after.clearSeq, clearAll.seq);

    s1.disconnect();
    s2.disconnect();
    await wait(150);
  });

  await t.test('regression: whiteboard undo restores items with their original author', async () => {
    const s1 = await connect('g1'); // room moderator
    const s2 = await connect('g2');
    const s3 = await connect('g3');
    for (const s of [s1, s2, s3]) assert.equal((await joinSocket(s, groupRoom)).ok, true);
    const op = (s, o) => emitAck(s, 'whiteboard:op', { roomId: groupRoom.roomCode, op: o });
    const live = () => WhiteboardElement.find({ interviewId: groupRoom._id, deletedAt: null }).lean();
    const authorOf = async (id) => String((await WhiteboardElement.findOne({ interviewId: groupRoom._id, elementId: id }).lean())?.authorId);

    const a = newId('ra');
    const b = newId('rb');
    const c = newId('rc');
    assert.equal((await op(s1, { kind: 'add', elements: [stroke(a, 10)] })).ok, true);
    assert.equal((await op(s2, { kind: 'add', elements: [stroke(b, 40)] })).ok, true);
    assert.equal((await op(s3, { kind: 'add', elements: [stroke(c, 70)] })).ok, true);

    // The moderator clears the board, then undoes it
    const cleared = await op(s1, { kind: 'clear', scope: 'all' });
    assert.equal(cleared.ok, true);
    assert.equal((await live()).length, 0);
    const seenByG2 = waitForEvent(s2, 'whiteboard:op', (m) => m.op.kind === 'add' && m.op.elements.length === 3);
    const restored = await op(s1, { kind: 'restore', ids: [a, b, c] });
    assert.equal(restored.ok, true);
    assert.ok(restored.seq > cleared.clearSeq || restored.seq > cleared.seq, 'restored items are newer than the clear');
    const byId = Object.fromEntries(restored.op.elements.map((e) => [e.id, e.authorId]));
    assert.deepEqual(byId, { [a]: String(users.g1._id), [b]: String(users.g2._id), [c]: String(users.g3._id) });
    const broadcast = await seenByG2;
    assert.deepEqual(Object.fromEntries(broadcast.op.elements.map((e) => [e.id, e.authorId])), byId);
    assert.deepEqual(restored.op.elements.map((e) => e.id), [a, b, c], 'drawing order is kept');

    // Because authors are kept, "clear mine" still means each person's own drawings
    const g2Mine = await op(s2, { kind: 'clear', scope: 'mine' });
    assert.deepEqual(g2Mine.op.ids, [b]);
    const modMine = await op(s1, { kind: 'clear', scope: 'mine' });
    assert.deepEqual(modMine.op.ids, [a], "the moderator's 'clear mine' does not take other people's work");
    assert.deepEqual((await live()).map((e) => e.elementId), [c]);

    // Undo of erasing someone else's stroke also keeps its author
    assert.equal((await op(s1, { kind: 'remove', ids: [c] })).ok, true);
    const back = await op(s1, { kind: 'restore', ids: [c] });
    assert.equal(back.op.elements[0].authorId, String(users.g3._id));
    assert.equal(await authorOf(c), String(users.g3._id));

    // Restore is a no-op for items already on the board or unknown in this room
    const noop = await op(s1, { kind: 'restore', ids: [c, newId('unknown')] });
    assert.equal(noop.ok, true);
    assert.equal(noop.op.elements.length, 0);
    assert.equal((await live()).length, 1);

    // Two people undoing the same erase at once bring it back once
    assert.equal((await op(s1, { kind: 'remove', ids: [c] })).ok, true);
    const [r1, r2] = await Promise.all([op(s1, { kind: 'restore', ids: [c] }), op(s2, { kind: 'restore', ids: [c] })]);
    assert.equal(r1.ok && r2.ok, true);
    assert.equal(r1.op.elements.length + r2.op.elements.length, 1);
    assert.equal((await live()).length, 1);

    // Input limits
    const tooMany = await op(s1, { kind: 'restore', ids: Array.from({ length: 501 }, (_, i) => `bulkid_${i}_abcdef`) });
    assert.equal(tooMany.ok, false);
    const empty = await op(s1, { kind: 'restore', ids: [] });
    assert.equal(empty.ok, false);

    // Undo of a large clear is a few operations, not one per 20 items, and keeps every author
    const bulk = [];
    for (let i = 0; i < 5; i += 1) {
      const owner = i % 2 === 0 ? s2 : s3;
      const els = Array.from({ length: 20 }, (_, j) => stroke(newId(`bk${i}`), j));
      bulk.push(...els.map((e) => e.id));
      assert.equal((await op(owner, { kind: 'add', elements: els })).ok, true);
    }
    assert.equal((await op(s1, { kind: 'clear', scope: 'all' })).ok, true);
    const bulkBack = await op(s1, { kind: 'restore', ids: [c, ...bulk] });
    assert.equal(bulkBack.ok, true);
    assert.equal(bulkBack.op.elements.length, 101);
    const owners = new Set(bulkBack.op.elements.map((e) => e.authorId));
    assert.ok(owners.has(String(users.g2._id)) && owners.has(String(users.g3._id)) && !owners.has(String(users.g1._id)));

    // A fresh sync shows exactly the restored board
    const sync = await emitAck(s2, 'whiteboard:sync', { roomId: groupRoom.roomCode });
    assert.equal(sync.elements.length, 101);

    // Clean up for the following tests
    assert.equal((await op(s1, { kind: 'clear', scope: 'all' })).ok, true);
    [s1, s2, s3].forEach((s) => s.disconnect());
    await wait(150);
  });

  await t.test('whiteboard is closed to non-members and to non-collaborative rooms', async () => {
    const outsider = await connect('ai');
    const res = await emitAck(outsider, 'whiteboard:sync', { roomId: groupRoom.roomCode });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'NOT_IN_ROOM');
    outsider.disconnect();
  });

  await t.test('removing a participant: they are evicted, lose access, and cannot rejoin', async () => {
    const s1 = await connect('g1');
    const s3 = await connect('g3');
    assert.equal((await joinSocket(s1, groupRoom)).ok, true);
    assert.equal((await joinSocket(s3, groupRoom)).ok, true);

    const evicted = waitForEvent(s3, 'room:participant-removed', (m) => m.userId === String(users.g3._id));
    const kick = await api('g1').post(`/api/interviews/${groupRoom._id}/room/kick`, { targetUserId: String(users.g3._id) });
    assert.equal(kick.status, 200, JSON.stringify(kick.body));
    const notice = await evicted;
    assert.equal(notice.targetUserId, String(users.g3._id));

    // The removed socket can no longer act in the room
    const wb = await emitAck(s3, 'whiteboard:op', { roomId: groupRoom.roomCode, op: { kind: 'add', elements: [stroke(newId('k'))] } });
    assert.equal(wb.ok, false);

    // ...and cannot get back in, through either door
    const rest = await api('g3').post('/api/interviews/join', { roomCode: groupRoom.roomCode });
    assert.equal(rest.status, 403);
    assert.equal(rest.body.code, 'REMOVED_FROM_ROOM');
    const again = await joinSocket(s3, groupRoom);
    assert.equal(again.ok, false);
    assert.equal(again.error.code, 'REMOVED_FROM_ROOM');

    // Only the moderator may remove people
    const notMod = await api('g2').post(`/api/interviews/${groupRoom._id}/room/kick`, { targetUserId: String(users.g1._id) });
    assert.equal(notMod.status, 403);

    const removedPublic = await api('g3').get('/api/collab-rooms');
    assert.ok(!removedPublic.body.data.publicRooms.some((r) => r._id === String(groupRoom._id)));

    s1.disconnect();
    s3.disconnect();
    await wait(150);
  });

  let discussionRoom;
  await t.test('Scenario 6: discussion-only room has no tests and never evaluates', async () => {
    const withTests = await createRoom('host', {
      sessionType: 'GROUP_CODING',
      problem: { source: 'DISCUSSION', topic: 'Explain Dijkstra' },
      testCases: { mode: 'MANUAL', cases: [{ input: '1', expectedOutput: '1' }] }
    });
    assert.equal(withTests.status, 400);
    assert.match(withTests.body.message, /Discussion rooms do not use test cases/);

    const res = await createRoom('host', {
      sessionType: 'GROUP_CODING',
      problem: { source: 'DISCUSSION', topic: 'Explain Dijkstra', notes: 'Walk through the priority queue version.' }
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    discussionRoom = res.body.data.interview;
    assert.equal(res.body.data.collab.evaluationMode, 'NONE');
    assert.equal(res.body.data.collab.problemSource, 'DISCUSSION');
    assert.equal(discussionRoom.title, 'Discussion: Explain Dijkstra');

    const join = await api('peer').post('/api/interviews/join', { roomCode: discussionRoom.roomCode });
    assert.equal(join.status, 200);

    // Submit is refused on the server
    await assert.rejects(
      codingService.submitInterviewCode({ user: users.peer, interviewId: String(discussionRoom._id), questionId: null, sourceCode: 'x', languageId: 63 }),
      (err) => err.code === 'EVALUATION_DISABLED'
    );

    // Run executes the code once and compares nothing, even though the problem text exists
    const q = await Question.findOne({ interview: discussionRoom._id }).lean();
    assert.equal(q.testCases.length + q.hiddenTests.length, 0);
    await Question.updateOne({ _id: q._id }, { $set: { examples: [{ input: '1', output: '999' }] } });
    judgeCalls = 0;
    const run = await codingService.executeAdHocCode({ user: users.peer, sourceCode: 'console.log(42)', languageId: 63, stdin: '', questionId: String(q._id) });
    assert.equal(judgeCalls, 1);
    assert.deepEqual(run.testResults, []);
  });

  await t.test('rooms with tests still run visible cases (existing behaviour kept)', async () => {
    const q = await Question.findOne({ interview: groupRoom._id }).lean();
    judgeCalls = 0;
    const run = await codingService.executeAdHocCode({ user: users.g1, sourceCode: 'console.log(42)', languageId: 63, stdin: '', questionId: String(q._id) });
    assert.equal(run.testResults.length, 1);
    assert.equal(judgeCalls, 1);
  });

  await t.test('Scenario 5: problem ID source, valid and invalid', async () => {
    const ok = await createRoom('host', {
      sessionType: 'GROUP_CODING',
      problem: { source: 'PROBLEM_ID', problemId: `collab-ext-${suffix}` },
      testCases: { mode: 'NONE' }
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.data.question.title, 'Add Two Numbers');
    assert.equal(ok.body.data.collab.evaluationMode, 'NONE');

    const bad = await createRoom('host', {
      sessionType: 'GROUP_CODING',
      problem: { source: 'PROBLEM_ID', problemId: 'nope-404' },
      testCases: { mode: 'NONE' }
    });
    assert.equal(bad.status, 404);
    assert.equal(bad.body.code, 'PROBLEM_NOT_FOUND');
  });

  await t.test('test-case validation rejects incomplete or mismatched input', async () => {
    const base = { sessionType: 'GROUP_CODING', problem: { source: 'CUSTOM', custom: { title: 'Sum', description: 'Print the sum of two numbers.' } } };
    const empty = await createRoom('host', { ...base, testCases: { mode: 'MANUAL', cases: [{ input: '1 2', expectedOutput: '   ' }] } });
    assert.equal(empty.status, 400);
    assert.match(empty.body.message, /expected output/);
    const none = await createRoom('host', { ...base, testCases: { mode: 'MANUAL', cases: [] } });
    assert.equal(none.status, 400);
    const problemTestsOnCustom = await createRoom('host', { ...base, testCases: { mode: 'PROBLEM' } });
    assert.equal(problemTestsOnCustom.status, 400);
    const tooMany = await createRoom('host', { ...base, testCases: { mode: 'MANUAL', cases: Array.from({ length: 31 }, (_, i) => ({ input: String(i), expectedOutput: String(i) })) } });
    assert.equal(tooMany.status, 400);
    const shortTitle = await createRoom('host', { ...base, problem: { source: 'CUSTOM', custom: { title: 'ab', description: 'Print the sum of two numbers.' } } });
    assert.equal(shortTitle.status, 400);
  });

  await t.test('only students create rooms', async () => {
    const res = await createRoom('company', { sessionType: 'GROUP_CODING', problem: { source: 'DISCUSSION', topic: 'Anything' } });
    assert.equal(res.status, 403);
  });

  await t.test('Scenario 3 (AI unavailable): honest errors, no invented content, strict limits', async () => {
    const problem = await api('ai').post('/api/collab-rooms/ai/problem', { topic: 'Graphs', difficulty: 'MEDIUM' });
    assert.equal(problem.status, 503);
    assert.equal(problem.body.code, 'AI_UNAVAILABLE');
    assert.equal(problem.body.data, undefined);

    const cases = await api('ai').post('/api/collab-rooms/ai/test-cases', {
      problem: { title: 'Sum', description: 'Print the sum of two numbers.' },
      count: 5
    });
    assert.equal(cases.status, 503);
    assert.equal(cases.body.code, 'AI_UNAVAILABLE');

    const invalid = await api('ai').post('/api/collab-rooms/ai/problem', { topic: 'x', difficulty: 'IMPOSSIBLE' });
    assert.equal(invalid.status, 400);

    const company = await api('company').post('/api/collab-rooms/ai/problem', { topic: 'Graphs', difficulty: 'MEDIUM' });
    assert.equal(company.status, 403);

    // Per-user limit: 5 a minute
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await api('aiRate').post('/api/collab-rooms/ai/problem', { topic: 'Trees', difficulty: 'EASY' })).status);
    }
    assert.deepEqual(statuses.slice(0, 5), [503, 503, 503, 503, 503]);
    assert.equal(statuses[5], 429);
  });

  await t.test('room listing: my recent rooms and joinable public group rooms', async () => {
    const mine = await api('g1').get('/api/collab-rooms');
    assert.equal(mine.status, 200);
    const recent = mine.body.data.recent.find((r) => r._id === String(groupRoom._id));
    assert.ok(recent);
    assert.equal(recent.isHost, true);
    assert.equal(recent.collab.sessionType, 'GROUP_CODING');
    assert.deepEqual(mine.body.data.limits, { peer: 2, group: 3 });

    const other = await api('third').get('/api/collab-rooms');
    assert.ok(other.body.data.publicRooms.some((r) => r._id === String(groupRoom._id)));
    assert.ok(!other.body.data.publicRooms.some((r) => r._id === String(peerRoom._id)));
    // Public listings do not reveal who is inside
    assert.equal(JSON.stringify(other.body.data.publicRooms).includes(String(users.g2._id)), false);
  });

  await t.test('the old /p2p endpoint still works and now records the session type', async () => {
    const peer = await api('host').post('/api/interviews/p2p', { topic: 'Arrays', title: 'P2P Mock: Arrays', durationMinutes: 30 });
    assert.equal(peer.status, 201);
    const peerDoc = await Interview.findById(peer.body.data.interview._id).lean();
    assert.equal(peerDoc.collabRoom.sessionType, 'PEER_INTERVIEW');
    assert.equal(String(peerDoc.p2pRoles.interviewerUserId), String(users.host._id));

    const group = await api('host').post('/api/interviews/p2p', { title: 'Friday doubts', topic: 'Friday doubts', visibility: 'PUBLIC', durationMinutes: 90 });
    const groupDoc = await Interview.findById(group.body.data.interview._id).lean();
    assert.equal(groupDoc.collabRoom.sessionType, 'GROUP_CODING');
    assert.equal(groupDoc.p2pRoles.interviewerUserId, null, 'group rooms no longer get an interviewer');
  });

  await t.test('legacy rooms (no collabRoom field) keep working through the same join path', async () => {
    const legacy = await Interview.create({
      title: 'P2P Mock: Legacy - 12/18/2026',
      description: 'Peer-to-peer collaborative practice on Legacy.',
      roomCode: `INT-L${String(suffix).slice(-5)}`,
      createdBy: users.host._id,
      interviewType: 'CODING',
      isCodingRoom: true,
      p2pRoles: { interviewerUserId: users.host._id, candidateUserId: null },
      participants: [{ user: users.host._id, role: 'STUDENT', inviteStatus: 'JOINED' }],
      status: 'ACTIVE',
      startedAt: new Date(),
      expectedEndsAt: new Date(Date.now() + 3600 * 1000)
    });
    assert.equal(legacy.collabRoom, undefined);
    const join = await api('peer').post('/api/interviews/join', { roomCode: legacy.roomCode });
    assert.equal(join.status, 200);
    assert.equal(join.body.data.interview.collab.legacy, true);
    assert.equal(join.body.data.interview.collab.sessionType, 'PEER_INTERVIEW');
    assert.equal(join.body.data.interview.collab.candidateUserId, String(users.peer._id));
    // No collabRoom document was written by joining
    assert.equal((await Interview.findById(legacy._id).lean()).collabRoom, undefined);
  });

  await t.test('company and AI-mock interviews never get a collabRoom field', async () => {
    const company = await Interview.create({
      title: 'Company round',
      roomCode: `INT-C${String(suffix).slice(-5)}`,
      createdBy: users.company._id,
      interviewType: 'CODING',
      participants: [{ user: users.company._id, role: 'COMPANY' }]
    });
    assert.equal(company.toObject().collabRoom, undefined);
    await Interview.deleteOne({ _id: company._id });
  });
});
