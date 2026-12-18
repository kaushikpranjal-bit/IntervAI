const crypto = require('crypto');
const mongoose = require('mongoose');
const Interview = require('../interviews/interview.model');
const Question = require('../questions/question.model');
const roomState = require('../collaboration/room-state.service');
const { store } = require('../../integrations/redis/redis.client');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const {
  AppError,
  ValidationError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ServiceUnavailableError
} = require('../../shared/errors/AppError');
const { testCaseSchema } = require('./collab-room.validation');
const {
  SESSION_TYPES,
  EVALUATION_MODES,
  maxParticipantsFor,
  isCollabRoom,
  resolveCollabConfig,
  toClientConfig,
  describeSeats
} = require('./collab-room.config');

const AI_SERVICE_URL = process.env.AI_MONITORING_URL || 'http://localhost:5050';
const AI_TIMEOUT_MS = 30000;
const ACTIVE_STATUSES = ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE'];

const idStr = (v) => (v && v._id ? String(v._id) : v ? String(v) : '');

// ---------------------------------------------------------------------------
// Problem library
// ---------------------------------------------------------------------------

/** Published, room-independent CODING problems: the same set students see in the Question Bank. */
const LIBRARY_FILTER = Object.freeze({
  interview: null,
  isPublished: true,
  type: 'CODING'
});

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Never exposes hidden tests, reference solutions or author-only fields. */
function toProblemPreview(q) {
  return {
    _id: String(q._id),
    externalId: q.externalId || null,
    title: q.title || '',
    prompt: q.prompt || '',
    difficulty: q.difficulty || 'MEDIUM',
    topic: q.topic || '',
    tags: q.tags || [],
    constraints: q.constraints || [],
    examples: (q.examples || []).map((ex) => ({
      input: ex.input ?? '',
      output: ex.output ?? ex.expectedOutput ?? '',
      explanation: ex.explanation || ''
    })),
    accessType: q.accessType || 'JUDGE_READY',
    sourceUrl: q.sourceUrl || '',
    sourceName: q.sourceName || '',
    testCaseCount: Array.isArray(q.testCases) ? q.testCases.length : 0,
    hiddenTestCount: Array.isArray(q.hiddenTests) ? q.hiddenTests.length : 0
  };
}

async function listLibraryProblems({ search, difficulty, page = 1, limit = 20 } = {}) {
  const filter = { ...LIBRARY_FILTER, reviewStatus: { $in: ['PUBLISHED', null] } };
  if (difficulty && difficulty !== 'ALL') filter.difficulty = difficulty;
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ title: rx }, { topic: rx }, { tags: rx }, { externalId: rx }];
  }
  const [total, docs] = await Promise.all([
    Question.countDocuments(filter),
    Question.find(filter)
      .select('title prompt difficulty topic tags constraints examples accessType sourceUrl sourceName externalId testCases hiddenTests')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
  ]);
  return { total, page, limit, problems: docs.map(toProblemPreview) };
}

/** Accepts a problem's database ID or its external ID (e.g. from the question repository). */
async function findLibraryProblem(problemId, { lean = true } = {}) {
  const ref = String(problemId || '').trim();
  if (!ref) throw new ValidationError('Enter a problem ID.');
  const or = [{ externalId: ref }];
  if (mongoose.Types.ObjectId.isValid(ref) && /^[a-f0-9]{24}$/i.test(ref)) or.push({ _id: ref });
  const query = Question.findOne({
    ...LIBRARY_FILTER,
    reviewStatus: { $in: ['PUBLISHED', null] },
    $or: or
  });
  const doc = await (lean ? query.lean() : query);
  if (!doc) {
    throw new NotFoundError(
      `No published coding problem matches "${ref.slice(0, 64)}". Check the ID, or use a custom problem instead.`,
      'PROBLEM_NOT_FOUND'
    );
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Room creation
// ---------------------------------------------------------------------------

const generateRoomCode = () => 'INT-' + crypto.randomBytes(3).toString('hex').toUpperCase();

function normalizeCase(tc) {
  return {
    input: String(tc.input ?? '').replace(/\r\n/g, '\n'),
    expectedOutput: String(tc.expectedOutput ?? '').replace(/\r\n/g, '\n').trim()
  };
}

/** Splits room test cases into visible and hidden sets, dropping exact duplicates. */
function buildTestCaseSets(cases, origin) {
  const seen = new Set();
  const visible = [];
  const hidden = [];
  for (const raw of cases || []) {
    const tc = normalizeCase(raw);
    if (!tc.expectedOutput) continue;
    const key = `${tc.input}\u0000${tc.expectedOutput}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = { ...tc, origin, ...(raw.category ? { category: raw.category } : {}) };
    (raw.hidden ? hidden : visible).push(entry);
  }
  return { visible, hidden };
}

function buildCustomPrompt(custom) {
  return [
    custom.description,
    custom.inputFormat ? `Input format:\n${custom.inputFormat}` : '',
    custom.outputFormat ? `Output format:\n${custom.outputFormat}` : ''
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function resolveProblemSpec(input) {
  const { problem, testCases } = input;
  const mode = testCases.mode;
  const spec = { sourceQuestionId: null, question: null, testCaseSource: mode, evaluationMode: EVALUATION_MODES.TESTS };

  if (problem.source === 'LIBRARY' || problem.source === 'PROBLEM_ID') {
    const src = await findLibraryProblem(problem.source === 'LIBRARY' ? problem.questionId : problem.problemId);
    spec.sourceQuestionId = src._id;
    spec.question = {
      source: 'CURATED',
      type: 'CODING',
      title: src.title || 'Library problem',
      prompt: src.prompt,
      topic: src.topic || 'General',
      difficulty: src.difficulty || 'MEDIUM',
      constraints: src.constraints || [],
      examples: src.examples || [],
      starterCode: src.starterCode || '',
      driverCode: src.driverCode || '',
      tags: src.tags || [],
      sourceUrl: src.sourceUrl || '',
      sourceName: src.sourceName || '',
      sourceQuestionId: src._id,
      testCases: [],
      hiddenTests: []
    };
    if (mode === 'PROBLEM') {
      const own = (src.testCases || []).length + (src.hiddenTests || []).length;
      if (own === 0) {
        throw new ValidationError(
          'This problem has no test cases of its own. Add AI-generated or manual test cases, or choose "No test cases".'
        );
      }
      spec.question.testCases = src.testCases || [];
      spec.question.hiddenTests = src.hiddenTests || [];
    }
  } else if (problem.source === 'CUSTOM' || problem.source === 'AI') {
    const c = problem.custom;
    spec.question = {
      source: problem.source === 'AI' ? 'AI_GENERATED' : 'MANUAL',
      type: 'CODING',
      title: c.title,
      prompt: buildCustomPrompt(c),
      topic: c.topic || 'General',
      difficulty: c.difficulty || 'MEDIUM',
      constraints: c.constraints || [],
      examples: c.examples || [],
      testCases: [],
      hiddenTests: []
    };
  } else {
    // DISCUSSION: a CODING-type item so the shared editor is shown; it never has test cases.
    spec.question = {
      source: 'MANUAL',
      type: 'CODING',
      title: problem.topic,
      prompt: problem.notes || problem.topic,
      topic: 'Discussion',
      difficulty: 'MEDIUM',
      constraints: [],
      examples: [],
      testCases: [],
      hiddenTests: []
    };
  }

  if (mode === 'AI' || mode === 'MANUAL') {
    const { visible, hidden } = buildTestCaseSets(testCases.cases, mode);
    if (visible.length + hidden.length === 0) {
      throw new ValidationError('Add at least one valid test case, or choose "No test cases".');
    }
    spec.question.testCases = visible;
    spec.question.hiddenTests = hidden;
  }

  if (mode === 'NONE') {
    spec.evaluationMode = EVALUATION_MODES.NONE;
    spec.question.testCases = [];
    spec.question.hiddenTests = [];
  }
  return spec;
}

function defaultRoomTitle(input, questionTitle) {
  if (input.problem.source === 'DISCUSSION') return `Discussion: ${questionTitle}`.slice(0, 120);
  const prefix = input.sessionType === SESSION_TYPES.PEER_INTERVIEW ? 'Peer Interview' : 'Group Coding';
  return `${prefix}: ${questionTitle}`.slice(0, 120);
}

async function createCollabRoom({ user, input }) {
  if (user.accountRole !== 'STUDENT') {
    throw new ForbiddenError('Collaborative Rooms are available to student accounts.');
  }

  const spec = await resolveProblemSpec(input);
  const isPeer = input.sessionType === SESSION_TYPES.PEER_INTERVIEW;
  const startedAt = new Date();
  const durationMinutes = input.durationMinutes;
  const title = input.title && input.title.trim() ? input.title.trim() : defaultRoomTitle(input, spec.question.title);

  const interview = await Interview.create({
    title,
    description: input.problem.source === 'DISCUSSION' ? 'Collaborative discussion room.' : 'Collaborative coding room.',
    roomCode: generateRoomCode(),
    createdBy: user._id,
    interviewType: 'CODING',
    isCodingRoom: true,
    visibility: isPeer ? 'PRIVATE' : input.visibility,
    p2pRoles: {
      interviewerUserId: isPeer && input.creatorRole === 'INTERVIEWER' ? user._id : null,
      candidateUserId: isPeer && input.creatorRole === 'CANDIDATE' ? user._id : null
    },
    collabRoom: {
      sessionType: input.sessionType,
      problemSource: input.problem.source,
      evaluationMode: spec.evaluationMode,
      testCaseSource: spec.evaluationMode === EVALUATION_MODES.NONE ? 'NONE' : spec.testCaseSource,
      maxParticipants: maxParticipantsFor(input.sessionType),
      discussionTopic: input.problem.source === 'DISCUSSION' ? input.problem.topic : undefined,
      sourceQuestionId: spec.sourceQuestionId || undefined,
      removedUserIds: [],
      schemaVersion: 1
    },
    durationMinutes,
    participants: [{ user: user._id, role: 'STUDENT', inviteStatus: 'JOINED', joinedAt: startedAt }],
    status: 'ACTIVE',
    startedAt,
    expectedEndsAt: new Date(startedAt.getTime() + durationMinutes * 60 * 1000)
  });

  let question;
  try {
    question = await Question.create({
      ...spec.question,
      interview: interview._id,
      createdBy: user._id,
      order: 1
    });
  } catch (err) {
    // Remove only the room this request just created, so no half-built room is left behind.
    await Interview.deleteOne({ _id: interview._id }).catch(() => {});
    throw err;
  }

  return { interview, question, collab: toClientConfig(resolveCollabConfig(interview.toObject())) };
}

// ---------------------------------------------------------------------------
// Joining and capacity
// ---------------------------------------------------------------------------

class CollabAdmissionError extends AppError {
  constructor(statusCode, message, code) {
    super(statusCode, message, code);
  }
}

const roomFullError = (config) =>
  new CollabAdmissionError(
    409,
    config.sessionType === SESSION_TYPES.PEER_INTERVIEW
      ? 'This peer interview already has its two participants.'
      : `This room is full (${config.maxParticipants} people at a time). Try again when someone leaves.`,
    'ROOM_FULL'
  );

/** Distinct users currently connected to the room (stale heartbeats pruned), excluding `exceptUserId`. */
async function countLiveUsers(roomCode, exceptUserId) {
  const live = await roomState.pruneStaleParticipants(roomCode);
  return new Set(live.map((p) => String(p.userId)).filter((id) => id && id !== String(exceptUserId))).size;
}

/**
 * Admits a user to a collaborative room: blocks removed users, enforces capacity and assigns the
 * missing peer-interview role. Membership changes are atomic in MongoDB.
 *
 * Capacity rules:
 *  - Peer interview: at most 2 members, ever (fixed interviewer/candidate identities).
 *  - Group coding: at most `maxParticipants` users connected at the same time (the WebRTC mesh limit).
 *    `checkLiveCapacity` is false when called from the REST join; the socket join re-checks under a lock.
 *
 * Returns the effective collab config after admission, or null for rooms that are not collaborative.
 */
async function admitCollabParticipant({ interviewId, user, checkLiveCapacity = true }) {
  const interview = await Interview.findById(interviewId)
    .select('title description isCodingRoom mockMode createdBy participants p2pRoles collabRoom roomCode status')
    .populate('createdBy', 'accountRole')
    .lean();
  if (!interview) throw new NotFoundError('Room not found.');
  const config = resolveCollabConfig(interview);
  if (!config) return null;

  const uid = String(user._id);
  const isAdmin = user.accountRole === 'ADMIN';
  if (config.removedUserIds.includes(uid)) {
    throw new CollabAdmissionError(403, 'You were removed from this room by its moderator.', 'REMOVED_FROM_ROOM');
  }

  const isCreator = idStr(interview.createdBy) === uid;
  const isMember = isCreator || (interview.participants || []).some((p) => idStr(p.user) === uid);

  if (!isMember && !isAdmin) {
    if (user.accountRole !== 'STUDENT') {
      throw new CollabAdmissionError(403, 'Collaborative Rooms are available to student accounts.', 'FORBIDDEN_ROLE');
    }
    const participant = { user: user._id, role: 'STUDENT', inviteStatus: 'JOINED', joinedAt: new Date() };
    if (config.sessionType === SESSION_TYPES.PEER_INTERVIEW) {
      const capIndex = `participants.${config.maxParticipants - 1}`;
      const res = await Interview.updateOne(
        { _id: interview._id, 'participants.user': { $ne: user._id }, [capIndex]: { $exists: false } },
        { $push: { participants: participant } }
      );
      if (res.modifiedCount === 0) {
        const fresh = await Interview.findById(interview._id).select('participants').lean();
        if (!(fresh?.participants || []).some((p) => idStr(p.user) === uid)) throw roomFullError(config);
      }
    } else {
      if (checkLiveCapacity && (await countLiveUsers(interview.roomCode, uid)) >= config.maxParticipants) {
        throw roomFullError(config);
      }
      await Interview.updateOne(
        { _id: interview._id, 'participants.user': { $ne: user._id } },
        { $push: { participants: participant } }
      );
    }
  } else if (checkLiveCapacity && config.sessionType === SESSION_TYPES.GROUP_CODING && !isAdmin) {
    if ((await countLiveUsers(interview.roomCode, uid)) >= config.maxParticipants) throw roomFullError(config);
  }

  if (config.sessionType === SESSION_TYPES.PEER_INTERVIEW && !isAdmin) {
    await assignPeerRole(interview._id, uid, config);
  }

  const updated = await Interview.findById(interview._id)
    .select('title description isCodingRoom mockMode createdBy participants p2pRoles collabRoom')
    .populate('createdBy', 'accountRole')
    .lean();
  return resolveCollabConfig(updated);
}

/** Gives the second person the role the creator did not take. Atomic; never reassigns a taken role. */
async function assignPeerRole(interviewId, uid, config) {
  if (config.interviewerUserId === uid || config.candidateUserId === uid) return;
  const uidObj = new mongoose.Types.ObjectId(uid);
  if (!config.candidateUserId) {
    await Interview.updateOne(
      { _id: interviewId, 'p2pRoles.candidateUserId': null, 'p2pRoles.interviewerUserId': { $ne: uidObj } },
      { $set: { 'p2pRoles.candidateUserId': uidObj } }
    );
  } else if (!config.interviewerUserId) {
    await Interview.updateOne(
      { _id: interviewId, 'p2pRoles.interviewerUserId': null, 'p2pRoles.candidateUserId': { $ne: uidObj } },
      { $set: { 'p2pRoles.interviewerUserId': uidObj } }
    );
  }
}

/** The REST-side pre-check used by the join API: membership + friendly capacity message. */
async function admitViaRest({ interviewId, user }) {
  return admitCollabParticipant({ interviewId, user, checkLiveCapacity: true });
}

/**
 * Socket-side admission: the capacity check and the presence registration happen under one room lock,
 * so two people cannot both take the last seat.
 */
async function admitViaSocket({ interviewId, roomCode, user, registerPresence }) {
  const release = await store.acquireLock(`collab-join:${roomState.normalizeRoomCode(roomCode)}`, 5000, { retries: 40 });
  if (!release) {
    throw new CollabAdmissionError(503, 'The room is busy. Please try joining again.', 'ROOM_BUSY');
  }
  try {
    const config = await admitCollabParticipant({ interviewId, user, checkLiveCapacity: true });
    await registerPresence();
    return config;
  } finally {
    await release();
  }
}

// ---------------------------------------------------------------------------
// Removing a participant
// ---------------------------------------------------------------------------

/**
 * Moves every local socket of `userId` out of the room and tells the room. Sockets on other
 * server instances lose access on their next event (membership is re-checked in MongoDB).
 */
async function evictUserSockets({ io, roomCode, interviewId, userId }) {
  if (!io) return;
  const code = roomState.normalizeRoomCode(roomCode);
  for (const s of io.sockets.sockets.values()) {
    if (!s.rooms.has(code) || idStr(s.user?._id) !== String(userId)) continue;
    s.emit('room:participant-removed', { interviewId: String(interviewId), userId: String(userId), targetUserId: String(userId), self: true });
    s.leave(code);
    s.leave(String(interviewId));
    s.currentRoom = null;
    s.currentInterviewId = null;
    const participants = await roomState.removeParticipant(code, s.id);
    io.to(code).emit('user-left', { socketId: s.id, userId: String(userId), userName: s.user?.fullName, participants });
    const released = await roomState.releaseTokenForSocket(code, s.id).catch(() => ({ released: false }));
    if (released?.released) io.to(code).emit('coding:token:update', { token: null });
  }
}

async function removeParticipant({ interviewId, actor, targetUserId, io }) {
  if (!mongoose.Types.ObjectId.isValid(String(targetUserId || ''))) throw new ValidationError('targetUserId is required.');
  const interview = await Interview.findById(interviewId)
    .select('title description isCodingRoom mockMode createdBy participants p2pRoles collabRoom roomCode')
    .populate('createdBy', 'accountRole')
    .lean();
  if (!interview) throw new NotFoundError('Room not found.');

  const isOwner = idStr(interview.createdBy) === String(actor._id);
  if (!isOwner && actor.accountRole !== 'ADMIN') {
    throw new ForbiddenError('Only the room moderator or an admin can remove participants.');
  }
  if (String(targetUserId) === idStr(interview.createdBy)) {
    throw new ValidationError('The room creator cannot be removed.');
  }

  const target = new mongoose.Types.ObjectId(String(targetUserId));
  const update = { $pull: { participants: { user: target } } };
  const config = resolveCollabConfig(interview);
  if (config) {
    update.$addToSet = { 'collabRoom.removedUserIds': target };
    // A removed peer frees their role so someone else can take the seat
    const unset = {};
    if (config.interviewerUserId === String(target)) unset['p2pRoles.interviewerUserId'] = null;
    if (config.candidateUserId === String(target)) unset['p2pRoles.candidateUserId'] = null;
    if (Object.keys(unset).length) update.$set = unset;
  }
  await Interview.updateOne({ _id: interview._id }, update);

  if (io && interview.roomCode) {
    const code = roomState.normalizeRoomCode(interview.roomCode);
    io.to(code).emit('room:participant-removed', {
      interviewId: String(interview._id),
      userId: String(target),
      targetUserId: String(target),
      removedBy: String(actor._id)
    });
    await evictUserSockets({ io, roomCode: code, interviewId: interview._id, userId: target });
    if (config) await broadcastMembers({ io, interviewId: interview._id });
  }
  return { targetUserId: String(target) };
}

// ---------------------------------------------------------------------------
// Membership broadcast and listings
// ---------------------------------------------------------------------------

async function getMembers(interviewId) {
  const interview = await Interview.findById(interviewId)
    .select('title description isCodingRoom mockMode createdBy participants p2pRoles collabRoom roomCode')
    .populate('createdBy', 'accountRole fullName')
    .populate('participants.user', 'fullName avatarUrl')
    .lean();
  if (!interview) return null;
  const config = resolveCollabConfig(interview);
  // Who is connected right now (stale heartbeats pruned): the same source admission uses for capacity
  let onlineUserIds = [];
  if (interview.roomCode) {
    const live = await roomState.pruneStaleParticipants(roomState.normalizeRoomCode(interview.roomCode)).catch(() => []);
    onlineUserIds = [...new Set(live.map((p) => String(p.userId)).filter(Boolean))];
  }
  return {
    interviewId: String(interview._id),
    roomCode: interview.roomCode,
    collab: toClientConfig(config),
    onlineUserIds,
    seats: describeSeats(config, { memberCount: (interview.participants || []).length, onlineCount: onlineUserIds.length }),
    participants: (interview.participants || []).map((p) => ({
      user: p.user && p.user._id ? { _id: String(p.user._id), fullName: p.user.fullName || 'Participant', avatarUrl: p.user.avatarUrl || '' } : idStr(p.user),
      role: p.role,
      inviteStatus: p.inviteStatus,
      joinedAt: p.joinedAt
    }))
  };
}

/** Tells everyone in the room the current members and peer roles. */
async function broadcastMembers({ io, interviewId }) {
  if (!io) return;
  const members = await getMembers(interviewId);
  if (members?.roomCode) io.to(roomState.normalizeRoomCode(members.roomCode)).emit('collab:members', members);
}

function summarizeRoom(iv, uid, liveCount) {
  const config = resolveCollabConfig(iv);
  const isMine = idStr(iv.createdBy) === uid || (iv.participants || []).some((p) => idStr(p.user) === uid);
  let myRole = null;
  if (isMine && config.sessionType === SESSION_TYPES.PEER_INTERVIEW) {
    myRole = config.interviewerUserId === uid ? 'INTERVIEWER' : config.candidateUserId === uid ? 'CANDIDATE' : null;
  }
  return {
    _id: String(iv._id),
    roomCode: iv.roomCode,
    title: iv.title,
    status: iv.status,
    visibility: iv.visibility || 'PRIVATE',
    createdAt: iv.createdAt,
    expectedEndsAt: iv.expectedEndsAt,
    hostName: iv.createdBy?.fullName || 'Student',
    isHost: idStr(iv.createdBy) === uid,
    isMember: isMine,
    myRole,
    memberCount: (iv.participants || []).length,
    liveCount,
    collab: toClientConfig(config)
  };
}

async function listRooms({ user }) {
  const uid = String(user._id);
  const projection = 'title description roomCode status visibility createdAt expectedEndsAt isCodingRoom mockMode createdBy participants p2pRoles collabRoom';
  const [mine, publicRooms] = await Promise.all([
    Interview.find({ isCodingRoom: true, $or: [{ createdBy: user._id }, { 'participants.user': user._id }] })
      .select(projection)
      .populate('createdBy', 'fullName accountRole')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    Interview.find({
      isCodingRoom: true,
      visibility: 'PUBLIC',
      status: { $in: ACTIVE_STATUSES },
      createdBy: { $ne: user._id },
      'participants.user': { $ne: user._id },
      'collabRoom.removedUserIds': { $ne: user._id },
      $or: [{ expectedEndsAt: null }, { expectedEndsAt: { $gt: new Date() } }]
    })
      .select(projection)
      .populate('createdBy', 'fullName accountRole')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()
  ]);

  const live = async (iv) => (ACTIVE_STATUSES.includes(iv.status) ? countLiveUsers(iv.roomCode, null).catch(() => null) : 0);
  const summarize = async (list) => {
    const rooms = list.filter(isCollabRoom);
    const counts = await Promise.all(rooms.map(live));
    return rooms.map((iv, i) => summarizeRoom(iv, uid, counts[i]));
  };
  const [recent, available] = await Promise.all([summarize(mine), summarize(publicRooms)]);
  return {
    recent,
    publicRooms: available.filter((r) => r.collab.sessionType === SESSION_TYPES.GROUP_CODING),
    limits: { peer: maxParticipantsFor(SESSION_TYPES.PEER_INTERVIEW), group: maxParticipantsFor(SESSION_TYPES.GROUP_CODING) }
  };
}

// ---------------------------------------------------------------------------
// AI drafts (never persisted here; never replaced with made-up content on failure)
// ---------------------------------------------------------------------------

const AI_UNAVAILABLE_MESSAGE = 'AI generation is unavailable right now. Choose another problem source, or add test cases manually.';

async function callAiService(path, body) {
  let response;
  let payload = null;
  try {
    response = await fetch(`${AI_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: getAiServiceHeaders(),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      body: JSON.stringify(body)
    });
    payload = await response.json().catch(() => null);
  } catch (err) {
    throw new ServiceUnavailableError(AI_UNAVAILABLE_MESSAGE, 'AI_UNAVAILABLE');
  }
  if (response.status === 422) {
    throw new AppError(502, 'The AI response did not contain usable test cases. Try again, or add them manually.', 'AI_INVALID_OUTPUT');
  }
  if (!response.ok || !payload?.success) {
    throw new ServiceUnavailableError(AI_UNAVAILABLE_MESSAGE, 'AI_UNAVAILABLE');
  }
  return payload.data;
}

function deriveTitle(prompt, topic) {
  const firstSentence = String(prompt || '').split(/(?<=[.!?])\s|\n/)[0].trim();
  if (firstSentence && firstSentence.length <= 80) return firstSentence.replace(/[.!?]$/, '');
  return `${topic || 'Coding'} problem`.slice(0, 120);
}

/** Server-side re-validation of the AI's problem: anything incomplete is rejected, not patched. */
function toProblemDraft(aiQuestion, request) {
  if (!aiQuestion || aiQuestion.type !== 'CODING' || !String(aiQuestion.prompt || '').trim()) {
    throw new AppError(502, 'The AI returned an incomplete problem. Try again, or use another problem source.', 'AI_INVALID_OUTPUT');
  }
  const examples = (aiQuestion.examples || [])
    .map((ex) => ({ input: String(ex.input ?? '').slice(0, 2000), output: String(ex.output ?? '').trim().slice(0, 2000), explanation: String(ex.explanation || '').slice(0, 1000) }))
    .filter((ex) => ex.output);
  const testCases = [];
  for (const tc of aiQuestion.testCases || []) {
    const parsed = testCaseSchema.safeParse({ input: String(tc.input ?? ''), expectedOutput: String(tc.expectedOutput ?? '') });
    if (parsed.success) testCases.push({ input: parsed.data.input, expectedOutput: parsed.data.expectedOutput.trim(), category: 'BASIC' });
  }
  if (examples.length === 0) {
    throw new AppError(502, 'The AI returned a problem without examples. Try again, or use another problem source.', 'AI_INVALID_OUTPUT');
  }
  const prompt = String(aiQuestion.prompt).trim().slice(0, 10000);
  return {
    title: deriveTitle(prompt, aiQuestion.topic || request.topic).slice(0, 120),
    description: prompt,
    inputFormat: '',
    outputFormat: '',
    constraints: (aiQuestion.constraints || []).map((c) => String(c).trim().slice(0, 300)).filter(Boolean).slice(0, 20),
    examples: examples.slice(0, 10),
    difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(aiQuestion.difficulty) ? aiQuestion.difficulty : request.difficulty,
    topic: String(aiQuestion.topic || request.topic).slice(0, 80),
    suggestedTestCases: testCases.slice(0, 15)
  };
}

async function generateAiProblemDraft(request) {
  const data = await callAiService('/api/ai/generate-questions', {
    role: 'Programming practice partner',
    skills: [request.topic, request.category].filter(Boolean),
    type: 'CODING',
    difficulty: request.difficulty,
    numberOfQuestions: 1,
    mode: 'DSA',
    ...(request.description ? { focus: request.description } : {})
  });
  const question = Array.isArray(data?.questions) ? data.questions[0] : null;
  return { draft: toProblemDraft(question, request), source: 'AI', verified: false };
}

async function generateAiTestCases({ problem, count }) {
  const data = await callAiService('/api/ai/generate-test-cases', {
    problem: {
      title: problem.title,
      description: problem.description,
      inputFormat: problem.inputFormat,
      outputFormat: problem.outputFormat,
      constraints: problem.constraints,
      examples: (problem.examples || []).map((ex) => ({ input: ex.input, output: ex.output }))
    },
    count
  });
  const accepted = [];
  let rejected = Number(data?.rejectedCount) || 0;
  const seen = new Set();
  for (const tc of data?.testCases || []) {
    const parsed = testCaseSchema.safeParse({ input: String(tc.input ?? ''), expectedOutput: String(tc.expectedOutput ?? ''), category: tc.category });
    const key = parsed.success ? parsed.data.input.trim() : null;
    if (!parsed.success || seen.has(key)) {
      rejected += 1;
      continue;
    }
    seen.add(key);
    accepted.push({ input: parsed.data.input, expectedOutput: parsed.data.expectedOutput.trim(), category: parsed.data.category || 'BASIC' });
  }
  if (accepted.length === 0) {
    throw new AppError(502, 'The AI response did not contain usable test cases. Try again, or add them manually.', 'AI_INVALID_OUTPUT');
  }
  return { testCases: accepted.slice(0, count), rejectedCount: rejected, verified: false };
}

module.exports = {
  LIBRARY_FILTER,
  toProblemPreview,
  listLibraryProblems,
  findLibraryProblem,
  buildTestCaseSets,
  createCollabRoom,
  CollabAdmissionError,
  admitCollabParticipant,
  admitViaRest,
  admitViaSocket,
  removeParticipant,
  evictUserSockets,
  getMembers,
  broadcastMembers,
  listRooms,
  generateAiProblemDraft,
  generateAiTestCases,
  toProblemDraft
};
