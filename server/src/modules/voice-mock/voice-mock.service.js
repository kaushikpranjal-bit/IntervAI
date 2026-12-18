/**
 * Voice mock interview: one question at a time, spoken or typed answers, adaptive follow-ups and a
 * final report. Reuses the Interview, Question, Answer and InterviewReport models, the profile
 * resume, the interview lifecycle (completion and report) and the shared AI daily quota.
 *
 * Concurrency: a turn moves ASKED -> EVALUATING with one conditional update, so a double submit,
 * a submit racing a skip, or two tabs can never record two answers or create two next turns.
 */
const mongoose = require('mongoose');
const Interview = require('../interviews/interview.model');
const InterviewReport = require('../interviews/report.model');
const Answer = require('../interviews/answer.model');
const Resume = require('../interviews/resume.model');
const Question = require('../questions/question.model');
const Submission = require('../coding/submission.model');
const { sanitizeQuestionForClient } = require('../questions/question.service');
const { completeInterviewAtomic } = require('../interviews/lifecycle.service');
const { buildAndSaveReport } = require('../interviews/report.service');
const { isTerminalStatus } = require('../interviews/interview.status');
const { store } = require('../../integrations/redis/redis.client');
const ai = require('./voice-mock.ai');
const {
  LIMITS,
  normalizeSetup,
  planCounts,
  maxTurnsFor,
  decideNext,
  aggregateScores
} = require('./voice-mock.config');

class VoiceMockError extends Error {
  constructor(statusCode, message, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const isVoiceMock = (interview) => interview?.aiMockConfiguration?.format === 'VOICE' && Boolean(interview.voiceSession);

/** Same budget and key as the shared daily AI quota middleware. Returns false when the quota is used up. */
async function consumeAiQuota(user) {
  if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_TEST_QUOTAS !== 'true') return true;
  try {
    const role = user?.accountRole || 'STUDENT';
    const limit = role === 'COMPANY' || role === 'ADMIN'
      ? Number(process.env.AI_DAILY_QUOTA_COMPANY || 250)
      : Number(process.env.AI_DAILY_QUOTA_STUDENT || 50);
    const key = `quota:AI:${String(user._id)}:${new Date().toISOString().slice(0, 10)}`;
    const count = await store.incrWithTtl(key, 86400);
    return count <= limit;
  } catch (_) {
    return true;
  }
}

function resumeProfileOf(resume) {
  if (!resume) return null;
  const pick = (list, n, max) => (Array.isArray(list) ? list : []).map((x) => String(x).slice(0, max)).filter(Boolean).slice(0, n);
  const profile = {
    skills: pick(resume.skills, 40, 80),
    technologies: pick(resume.technologies, 40, 80),
    projects: pick(resume.projects, 8, 600),
    experience: pick(resume.experience, 6, 600)
  };
  const hasContent = profile.skills.length || profile.technologies.length || profile.projects.length || profile.experience.length;
  return hasContent ? profile : null;
}

async function loadResume(user, resumeId) {
  const filter = resumeId && mongoose.Types.ObjectId.isValid(resumeId)
    ? { _id: resumeId, userId: user._id }
    : { userId: user._id, isProfileDefault: true };
  return Resume.findOne(filter).sort({ updatedAt: -1 }).lean();
}

/** Puts one resume question first, spreads coding problems among topic questions, keeps the rest of the resume questions for later. */
function orderPlan({ topic, resume, coding }) {
  const middle = [];
  const step = coding.length ? Math.max(1, Math.floor(topic.length / (coding.length + 1))) : Infinity;
  let c = 0;
  topic.forEach((q, i) => {
    middle.push(q);
    if (c < coding.length && (i + 1) % step === 0) middle.push(coding[c++]);
  });
  while (c < coding.length) middle.push(coding[c++]);
  return [...resume.slice(0, 1), ...middle, ...resume.slice(1)];
}

function questionDoc(q, { interviewId, userId, order }) {
  const prompt = String(q.prompt || '').trim();
  const base = {
    interview: interviewId,
    createdBy: userId,
    source: 'AI',
    prompt,
    normalizedPrompt: prompt.replace(/\s+/g, ' ').toLowerCase(),
    topic: q.topic || 'General',
    difficulty: q.difficulty || 'MEDIUM',
    order,
    expectedKeywords: q.expectedKeywords || []
  };
  if (q.type === 'CODING') {
    return {
      ...base,
      type: 'CODING',
      constraints: q.constraints || [],
      examples: q.examples || [],
      testCases: q.testCases || [],
      hiddenTests: q.hiddenTests || []
    };
  }
  return { ...base, type: 'TEXT' };
}

function newTurn({ kind, question, prompt, type, topic, source }) {
  return {
    _id: new mongoose.Types.ObjectId(),
    kind,
    question: question || null,
    prompt,
    type: type === 'CODING' ? 'CODING' : 'TEXT',
    topic: topic || '',
    source,
    status: 'ASKED',
    askedAt: new Date()
  };
}

const sourceOf = (q) => (q.type === 'CODING' ? 'CODING' : q.voiceSource || 'TOPIC');

async function createVoiceMock({ user, body }) {
  const setup = normalizeSetup(body);
  if (!setup.topics.length) throw new VoiceMockError(400, 'Choose at least one topic.');

  let profile = null;
  let resumeId = null;
  if (setup.useResume) {
    const resume = await loadResume(user, body.resumeId);
    if (!resume) throw new VoiceMockError(400, 'No resume found. Upload a resume or turn off resume-based questions.');
    profile = resumeProfileOf(resume);
    resumeId = resume._id;
    if (!profile) throw new VoiceMockError(400, 'Your resume has no skills or projects we could read. Re-upload it or turn off resume-based questions.');
  }

  const counts = planCounts(setup, Boolean(profile));
  let planned;
  let coding;
  try {
    [planned, coding] = await Promise.all([
      counts.topic + counts.resume > 0
        ? ai.planQuestions({
          topics: setup.topics,
          difficulty: setup.difficulty,
          topicQuestionCount: counts.topic,
          resumeQuestionCount: counts.resume,
          profile
        })
        : Promise.resolve([]),
      counts.coding > 0
        ? ai.generateCodingQuestions({ topics: setup.topics, difficulty: setup.difficulty, count: counts.coding })
        : Promise.resolve([])
    ]);
  } catch (err) {
    // No interview is created: the candidate is told plainly that the AI interviewer is unavailable
    throw new VoiceMockError(503, `The AI interviewer is unavailable right now, so the interview was not created. Please try again in a minute. (${err.message})`, 'AI_UNAVAILABLE');
  }

  const textQuestions = planned.map((q) => ({ ...q, type: 'TEXT', difficulty: setup.difficulty, voiceSource: q.source === 'RESUME' ? 'RESUME' : 'TOPIC' }));
  const ordered = orderPlan({
    topic: textQuestions.filter((q) => q.voiceSource === 'TOPIC'),
    resume: textQuestions.filter((q) => q.voiceSource === 'RESUME'),
    coding: coding.map((q) => ({ ...q, type: 'CODING', difficulty: q.difficulty || setup.difficulty }))
  });
  if (!ordered.length) {
    throw new VoiceMockError(503, 'The AI interviewer did not return any questions, so the interview was not created. Please try again.', 'AI_UNAVAILABLE');
  }

  const now = new Date();
  const interview = new Interview({
    title: `AI Voice Interview: ${setup.topics.slice(0, 3).join(', ')}`,
    description: `Voice mock interview · ${setup.difficulty} · ${setup.durationMinutes} min`,
    roomCode: `MOCK-${new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase()}`,
    createdBy: user._id,
    interviewType: setup.codingQuestions > 0 ? 'CODING' : 'TECHNICAL',
    mockMode: 'VOICE',
    durationMinutes: setup.durationMinutes,
    aiMockConfiguration: {
      format: 'VOICE',
      mode: 'VOICE',
      topics: setup.topics,
      durationMinutes: setup.durationMinutes,
      counts: { mcq: 0, theory: ordered.length - coding.length, coding: coding.length },
      difficulty: setup.difficulty,
      language: setup.language,
      followUpDepth: setup.followUpDepth === 'NONE' ? 'DISABLED' : setup.followUpDepth,
      hintsEnabled: false,
      includeResumeQuestions: Boolean(profile),
      isAdaptive: setup.followUpsPerQuestion > 0,
      questionCount: ordered.length,
      codingQuestions: coding.length,
      ...(resumeId ? { resumeId } : {})
    },
    participants: [{ user: user._id, role: 'STUDENT', inviteStatus: 'JOINED', joinedAt: now }],
    status: 'CREATED',
    aiGenerationStatus: 'COMPLETED'
  });

  const docs = ordered.map((q, i) => questionDoc(q, { interviewId: interview._id, userId: user._id, order: i + 1 }));
  const saved = await Question.insertMany(docs);
  const savedSources = ordered.map(sourceOf);

  interview.voiceSession = {
    status: 'READY',
    currentTurn: 0,
    nextPlanIndex: 0,
    plannedQuestionIds: saved.map((q) => q._id),
    maxTurns: maxTurnsFor({ questionCount: saved.length, followUpsPerQuestion: setup.followUpsPerQuestion }),
    followUpsPerQuestion: setup.followUpsPerQuestion,
    turns: [],
    resumeProfile: profile,
    planSources: savedSources,
    insights: null
  };
  try {
    await interview.save();
  } catch (err) {
    await Question.deleteMany({ _id: { $in: saved.map((q) => q._id) } }).catch(() => {});
    throw err;
  }
  return interview;
}

async function loadOwned(user, id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new VoiceMockError(404, 'Interview not found.');
  const interview = await Interview.findById(id);
  if (!interview || !isVoiceMock(interview)) throw new VoiceMockError(404, 'Interview not found.');
  if (String(interview.createdBy) !== String(user._id)) throw new VoiceMockError(403, 'This interview belongs to another user.');
  return interview;
}

function turnFromPlan(question, source) {
  return newTurn({ kind: 'MAIN', question: question._id, prompt: question.prompt, type: question.type, topic: question.topic, source });
}

async function startVoiceMock({ user, id }) {
  const interview = await loadOwned(user, id);
  if (interview.voiceSession.status !== 'READY') return interview;
  const firstId = interview.voiceSession.plannedQuestionIds[0];
  const first = await Question.findById(firstId).lean();
  if (!first) throw new VoiceMockError(409, 'The interview questions are missing. Please create a new interview.');
  const sources = interview.voiceSession.planSources || [];
  const startedAt = new Date();
  const updated = await Interview.findOneAndUpdate(
    { _id: interview._id, createdBy: user._id, status: 'CREATED', 'voiceSession.status': 'READY' },
    {
      $set: {
        status: 'ACTIVE',
        startedAt,
        expectedEndsAt: new Date(startedAt.getTime() + interview.durationMinutes * 60 * 1000),
        'voiceSession.status': 'IN_PROGRESS',
        'voiceSession.currentTurn': 0,
        'voiceSession.nextPlanIndex': 1,
        'voiceSession.turns': [turnFromPlan(first, sources[0] || sourceOf(first))]
      }
    },
    { new: true }
  );
  return updated || Interview.findById(interview._id);
}

const timeUp = (interview, now = Date.now()) =>
  Boolean(interview.expectedEndsAt) && new Date(interview.expectedEndsAt).getTime() <= now;
// An answer finished just as time runs out is still accepted (it was spoken while the clock was running)
const ANSWER_GRACE_MS = 60 * 1000;

/** Applies a decideNext() result: pushes the next turn or marks the session to finish. */
async function advance({ interview, turnIndex, turnSet, decision }) {
  // MongoDB cannot update an array element and append to the same array in one operation, so the new
  // turns array is built here and written with one conditional update: it only applies while this
  // request still owns the turn (EVALUATING) and nobody else changed the array.
  const prefix = `voiceSession.turns.${turnIndex}.`;
  const patch = {};
  for (const [key, value] of Object.entries(turnSet)) patch[key.slice(prefix.length)] = value;

  const fresh = await Interview.findById(interview._id).lean();
  const turns = (fresh?.voiceSession?.turns || []).map((t) => ({ ...t }));
  const owned = fresh?.voiceSession?.status === 'IN_PROGRESS' && turns[turnIndex]?.status === 'EVALUATING';
  if (owned) {
    const lengthBefore = turns.length;
    Object.assign(turns[turnIndex], patch);
    const set = {};
    if (decision.action === 'FOLLOW_UP') {
      const parent = turns[turnIndex];
      parent.followUpReason = decision.reason || '';
      turns.push(newTurn({ kind: 'FOLLOW_UP', question: parent.question, prompt: decision.question, type: 'TEXT', topic: parent.topic, source: 'FOLLOW_UP' }));
      set['voiceSession.currentTurn'] = turnIndex + 1;
    } else if (decision.action === 'NEXT') {
      const qid = fresh.voiceSession.plannedQuestionIds[decision.planIndex];
      const q = qid ? await Question.findById(qid).lean() : null;
      const sources = fresh.voiceSession.planSources || [];
      if (q) {
        turns.push(turnFromPlan(q, sources[decision.planIndex] || sourceOf(q)));
        set['voiceSession.currentTurn'] = turnIndex + 1;
        set['voiceSession.nextPlanIndex'] = decision.planIndex + 1;
      } else {
        decision = { action: 'FINISH', reason: 'COMPLETED' };
      }
    }
    if (decision.action === 'FINISH') set['voiceSession.pendingFinish'] = decision.reason;
    set['voiceSession.turns'] = turns;

    const updated = await Interview.findOneAndUpdate(
      {
        _id: interview._id,
        'voiceSession.status': 'IN_PROGRESS',
        'voiceSession.currentTurn': turnIndex,
        [`voiceSession.turns.${turnIndex}.status`]: 'EVALUATING',
        'voiceSession.turns': { $size: lengthBefore }
      },
      { $set: set },
      { new: true }
    );
    if (updated) return { interview: updated, decision };
  }

  // The session was finished meanwhile: keep the result of this answer, add no new question
  await Interview.updateOne({ _id: interview._id, [`voiceSession.turns.${turnIndex}.status`]: 'EVALUATING' }, { $set: turnSet });
  return { interview: await Interview.findById(interview._id), decision: { action: 'FINISH', reason: 'ENDED_EARLY' } };
}

async function latestCodeResult(interview, turn, user) {
  if (turn.type !== 'CODING' || !turn.question) return '';
  const sub = await Submission.findOne({ interviewId: interview._id, questionId: turn.question, studentId: user._id })
    .sort({ createdAt: -1 })
    .select('testResults status')
    .lean();
  if (!sub || !Array.isArray(sub.testResults) || !sub.testResults.length) return '';
  const passed = sub.testResults.filter((t) => t.passed).length;
  return `${passed}/${sub.testResults.length} tests passed`;
}

async function submitAnswer({ user, id, turnId, answer, code, inputMode }) {
  let interview = await loadOwned(user, id);
  const vs = interview.voiceSession;
  if (vs.status !== 'IN_PROGRESS' || isTerminalStatus(interview.status)) {
    throw new VoiceMockError(409, 'This interview has ended.');
  }
  const turnIndex = vs.currentTurn;
  const turn = vs.turns[turnIndex];
  if (!turn || String(turn._id) !== String(turnId)) {
    throw new VoiceMockError(409, 'This question has already been answered or skipped.', 'STALE_TURN');
  }
  const text = String(answer || '').trim();
  const sourceCode = turn.type === 'CODING' ? String(code || '').trim() : '';
  if (!text && !sourceCode) throw new VoiceMockError(400, 'Say or type an answer before submitting.');
  if (timeUp(interview, Date.now() - ANSWER_GRACE_MS)) {
    throw new VoiceMockError(409, 'Time is up for this interview.', 'TIME_UP');
  }

  const codeResult = await latestCodeResult(interview, turn, user);
  // Claim the turn: only one request can move it from ASKED to EVALUATING
  const claimed = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      'voiceSession.status': 'IN_PROGRESS',
      'voiceSession.currentTurn': turnIndex,
      [`voiceSession.turns.${turnIndex}._id`]: turn._id,
      [`voiceSession.turns.${turnIndex}.status`]: 'ASKED'
    },
    {
      $set: {
        [`voiceSession.turns.${turnIndex}.status`]: 'EVALUATING',
        [`voiceSession.turns.${turnIndex}.answer`]: text,
        [`voiceSession.turns.${turnIndex}.code`]: sourceCode,
        [`voiceSession.turns.${turnIndex}.codeResult`]: codeResult,
        [`voiceSession.turns.${turnIndex}.inputMode`]: ['VOICE', 'TEXT', 'MIXED'].includes(inputMode) ? inputMode : 'TEXT',
        [`voiceSession.turns.${turnIndex}.answeredAt`]: new Date(),
        [`voiceSession.turns.${turnIndex}.evaluationStatus`]: 'PENDING'
      }
    },
    { new: true }
  );
  if (!claimed) throw new VoiceMockError(409, 'This question has already been answered or skipped.', 'STALE_TURN');
  interview = claimed;

  const answerText = [text, sourceCode ? `Code:\n${sourceCode}` : ''].filter(Boolean).join('\n\n');
  const answerDoc = await Answer.create({
    interview: interview._id,
    question: turn.question || null,
    participant: user._id,
    answer: answerText.slice(0, 20000),
    evaluationStatus: 'PENDING',
    technicalScore: null,
    communicationScore: null,
    summary: 'Answer saved. Evaluation is running.'
  });

  const cfg = interview.aiMockConfiguration;
  const turns = interview.voiceSession.turns;
  let evaluation = null;
  let evaluationError = '';
  if (!(await consumeAiQuota(user))) {
    evaluationError = 'Daily AI limit reached: this answer was saved but not evaluated.';
  } else {
    try {
      evaluation = await ai.evaluateTurn({
        question: turn.prompt,
        questionType: turn.type,
        answer: text,
        ...(sourceCode ? { code: sourceCode } : {}),
        ...(codeResult ? { codeResult } : {}),
        ...(turn.topic ? { topic: turn.topic.slice(0, 80) } : {}),
        topics: cfg.topics,
        difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(cfg.difficulty) ? cfg.difficulty : 'MEDIUM',
        profile: interview.voiceSession.resumeProfile || null,
        history: turns.slice(0, turnIndex).filter((t) => t.status === 'ANSWERED').slice(-8).map((t) => ({
          question: t.prompt.slice(0, 2000),
          answer: (t.answer || (t.code ? '(code only)' : '')).slice(0, 2000),
          kind: t.kind,
          technicalScore: t.technicalScore,
          ...(t.summary ? { summary: t.summary.slice(0, 1000) } : {})
        })),
        askedQuestions: turns.map((t) => t.prompt.slice(0, 2000)),
        followUpAllowed: (interview.voiceSession.followUpsPerQuestion || 0) > 0
      });
    } catch (err) {
      evaluationError = `AI evaluation unavailable: ${err.message}`.slice(0, 300);
    }
  }

  const p = `voiceSession.turns.${turnIndex}`;
  const turnSet = evaluation
    ? {
      [`${p}.status`]: 'ANSWERED',
      [`${p}.evaluationStatus`]: 'COMPLETED',
      [`${p}.answerId`]: answerDoc._id,
      [`${p}.technicalScore`]: evaluation.technicalScore,
      [`${p}.relevanceScore`]: evaluation.relevanceScore,
      [`${p}.communicationScore`]: evaluation.communicationScore,
      [`${p}.summary`]: String(evaluation.summary || '').slice(0, 1000),
      [`${p}.strengths`]: (evaluation.strengths || []).slice(0, 5),
      [`${p}.improvements`]: (evaluation.improvements || []).slice(0, 5)
    }
    : {
      [`${p}.status`]: 'ANSWERED',
      [`${p}.evaluationStatus`]: 'FAILED',
      [`${p}.answerId`]: answerDoc._id,
      [`${p}.evaluationError`]: evaluationError
    };

  if (evaluation) {
    answerDoc.evaluationStatus = 'COMPLETED';
    answerDoc.technicalScore = evaluation.technicalScore;
    answerDoc.communicationScore = evaluation.communicationScore;
    answerDoc.summary = String(evaluation.summary || 'Evaluated').slice(0, 1000);
  } else {
    answerDoc.evaluationStatus = 'FAILED';
    answerDoc.summary = 'Your answer has been saved. It could not be marked automatically.';
  }
  await answerDoc.save();

  const decision = decideNext({
    session: interview.voiceSession,
    turnIndex,
    evaluation,
    endsAt: interview.expectedEndsAt
  });
  const result = await advance({ interview, turnIndex, turnSet, decision });
  return {
    interview: result.interview,
    outcome: {
      evaluated: Boolean(evaluation),
      message: evaluation ? 'Answer recorded.' : 'Your answer was saved, but it could not be evaluated right now.',
      next: result.decision.action,
      ...(result.decision.action === 'FINISH' ? { finishReason: result.decision.reason } : {})
    }
  };
}

async function skipTurn({ user, id, turnId }) {
  const interview = await loadOwned(user, id);
  const vs = interview.voiceSession;
  if (vs.status !== 'IN_PROGRESS' || isTerminalStatus(interview.status)) throw new VoiceMockError(409, 'This interview has ended.');
  const turnIndex = vs.currentTurn;
  const turn = vs.turns[turnIndex];
  if (!turn || String(turn._id) !== String(turnId)) {
    throw new VoiceMockError(409, 'This question has already been answered or skipped.', 'STALE_TURN');
  }
  const claimed = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      'voiceSession.currentTurn': turnIndex,
      [`voiceSession.turns.${turnIndex}._id`]: turn._id,
      [`voiceSession.turns.${turnIndex}.status`]: 'ASKED'
    },
    { $set: { [`voiceSession.turns.${turnIndex}.status`]: 'EVALUATING' } },
    { new: true }
  );
  if (!claimed) throw new VoiceMockError(409, 'This question has already been answered or skipped.', 'STALE_TURN');
  const decision = decideNext({ session: claimed.voiceSession, turnIndex, evaluation: null, skipped: true, endsAt: claimed.expectedEndsAt });
  const turnSet = {
    [`voiceSession.turns.${turnIndex}.status`]: 'SKIPPED',
    [`voiceSession.turns.${turnIndex}.answeredAt`]: new Date()
  };
  const result = await advance({ interview: claimed, turnIndex, turnSet, decision });
  return {
    interview: result.interview,
    outcome: { next: result.decision.action, ...(result.decision.action === 'FINISH' ? { finishReason: result.decision.reason } : {}) }
  };
}

/** Releases a turn left in EVALUATING (for example by a server restart) so the interview can continue. */
async function recoverStuckTurn(interview) {
  const vs = interview.voiceSession;
  if (!vs || vs.status !== 'IN_PROGRESS') return interview;
  const turnIndex = vs.currentTurn;
  const turn = vs.turns[turnIndex];
  if (!turn || turn.status !== 'EVALUATING') return interview;
  const since = new Date(turn.answeredAt || turn.askedAt).getTime();
  if (Date.now() - since < LIMITS.stuckEvaluationMs) return interview;
  const decision = decideNext({ session: vs, turnIndex, evaluation: null, endsAt: interview.expectedEndsAt });
  const turnSet = {
    [`voiceSession.turns.${turnIndex}.status`]: turn.answer || turn.code ? 'ANSWERED' : 'SKIPPED',
    [`voiceSession.turns.${turnIndex}.evaluationStatus`]: turn.answer || turn.code ? 'FAILED' : 'NONE',
    [`voiceSession.turns.${turnIndex}.evaluationError`]: 'Evaluation was interrupted.'
  };
  const result = await advance({ interview, turnIndex, turnSet, decision });
  return result.interview;
}

function fallbackInsightLists(turns) {
  const uniq = (list) => [...new Set(list)].slice(0, 6);
  return {
    strengths: uniq(turns.flatMap((t) => t.strengths || [])),
    weaknesses: uniq(turns.flatMap((t) => t.improvements || []))
  };
}

async function generateInsights({ user, interview }) {
  const turns = interview.voiceSession.turns || [];
  const scores = aggregateScores(turns);
  const base = {
    scores,
    finishReason: interview.voiceSession.finishReason,
    generatedAt: new Date()
  };
  const answered = turns.filter((t) => t.status === 'ANSWERED' || t.status === 'SKIPPED');
  if (!answered.some((t) => t.status === 'ANSWERED')) {
    return { ...base, status: 'NO_ANSWERS', summary: 'No questions were answered, so there is nothing to evaluate.', strengths: [], weaknesses: [], suggestions: [] };
  }
  if (!(await consumeAiQuota(user))) {
    return { ...base, status: 'UNAVAILABLE', reason: 'Daily AI limit reached.', summary: '', ...fallbackInsightLists(turns), suggestions: [] };
  }
  try {
    const cfg = interview.aiMockConfiguration;
    const report = await ai.buildReport({
      topics: cfg.topics,
      difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(cfg.difficulty) ? cfg.difficulty : 'MEDIUM',
      profile: interview.voiceSession.resumeProfile || null,
      turns: answered.slice(0, 40).map((t) => ({
        question: t.prompt.slice(0, 2000),
        kind: t.kind,
        answer: [t.answer, t.code ? `Code:\n${t.code}` : ''].filter(Boolean).join('\n').slice(0, 12000),
        technicalScore: t.technicalScore,
        relevanceScore: t.relevanceScore,
        communicationScore: t.communicationScore,
        ...(t.summary ? { summary: t.summary.slice(0, 1000) } : {}),
        skipped: t.status === 'SKIPPED'
      }))
    });
    return { ...base, status: 'COMPLETED', ...report };
  } catch (err) {
    return { ...base, status: 'UNAVAILABLE', reason: `AI report unavailable: ${err.message}`.slice(0, 300), summary: '', ...fallbackInsightLists(turns), suggestions: [] };
  }
}

async function finishVoiceMock({ user, id, reason = 'ENDED_EARLY', io = null }) {
  let interview = await loadOwned(user, id);
  const vs = interview.voiceSession;
  if (vs.status === 'READY') throw new VoiceMockError(409, 'This interview has not started yet.');

  if (vs.status === 'IN_PROGRESS') {
    const finishReason = vs.pendingFinish || (timeUp(interview) ? 'TIME_UP' : ['COMPLETED', 'TIME_UP', 'ENDED_EARLY'].includes(reason) ? reason : 'ENDED_EARLY');
    await Interview.updateOne(
      { _id: interview._id, 'voiceSession.status': 'IN_PROGRESS' },
      { $set: { 'voiceSession.status': 'FINISHED', 'voiceSession.finishedAt': new Date(), 'voiceSession.finishReason': finishReason } }
    );
    interview = await Interview.findById(interview._id);
  }

  // Completion and the standard report reuse the interview lifecycle (status change, report record)
  if (!isTerminalStatus(interview.status)) {
    try {
      await completeInterviewAtomic({ interviewId: interview._id, user, io });
    } catch (err) {
      if (err.statusCode !== 409) throw err;
    }
    interview = await Interview.findById(interview._id);
  }

  // One request generates the insights; others see GENERATING and poll
  const insights = interview.voiceSession.insights || null;
  if (insights?.status && insights.status !== 'GENERATING') return interview;
  const claim = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      $or: [
        { 'voiceSession.insights': null },
        { 'voiceSession.insights.status': 'GENERATING', 'voiceSession.insights.claimedAt': { $lt: new Date(Date.now() - 2 * 60 * 1000) } }
      ]
    },
    { $set: { 'voiceSession.insights': { status: 'GENERATING', claimedAt: new Date() } } },
    { new: true }
  );
  if (!claim) return Interview.findById(interview._id);

  const result = await generateInsights({ user, interview: claim });
  const updated = await Interview.findOneAndUpdate(
    { _id: interview._id },
    { $set: { 'voiceSession.insights': result } },
    { new: true }
  );
  let report = await InterviewReport.findOne({ interviewId: interview._id }).select('_id').lean();
  if (!report) {
    await buildAndSaveReport(updated).catch(() => null);
    report = await InterviewReport.findOne({ interviewId: interview._id }).select('_id').lean();
  }
  if (report) {
    await InterviewReport.updateOne({ _id: report._id }, { $set: { voiceInsights: result } });
  }
  return updated;
}

/** What the candidate's browser receives. Scores appear only after the interview has finished. */
async function toClientSession(interview) {
  const vs = interview.voiceSession;
  const cfg = interview.aiMockConfiguration || {};
  const finished = vs.status === 'FINISHED';
  const turns = vs.turns || [];
  const atTurn = !finished && vs.status === 'IN_PROGRESS' ? turns[vs.currentTurn] : null;
  // Only a question that is waiting for an answer is shown as the current question
  const current = atTurn && atTurn.status === 'ASKED' && !vs.pendingFinish ? atTurn : null;

  let currentQuestion = null;
  if (current) {
    currentQuestion = {
      turnId: String(current._id),
      kind: current.kind,
      prompt: current.prompt,
      type: current.type,
      topic: current.topic,
      source: current.source,
      status: current.status
    };
    if (current.type === 'CODING' && current.question) {
      const q = await Question.findById(current.question).lean();
      if (q) {
        const safe = sanitizeQuestionForClient(q, false);
        currentQuestion.questionId = String(q._id);
        currentQuestion.coding = {
          title: safe.title,
          constraints: safe.constraints || [],
          examples: safe.examples || [],
          starterCode: safe.starterCode || ''
        };
      }
    }
  }

  const mainTotal = (vs.plannedQuestionIds || []).length;
  const mainAsked = turns.filter((t) => t.kind === 'MAIN').length;
  return {
    id: String(interview._id),
    title: interview.title,
    status: interview.status,
    sessionStatus: vs.status,
    finishReason: vs.finishReason || null,
    pendingFinish: vs.pendingFinish || null,
    config: {
      topics: cfg.topics || [],
      difficulty: cfg.difficulty,
      durationMinutes: interview.durationMinutes,
      questionCount: mainTotal,
      codingQuestions: cfg.codingQuestions || 0,
      language: cfg.language,
      followUpDepth: cfg.followUpDepth,
      usesResume: Boolean(vs.resumeProfile)
    },
    startedAt: interview.startedAt || null,
    expectedEndsAt: interview.expectedEndsAt || null,
    serverNow: new Date().toISOString(),
    timeUp: vs.status === 'IN_PROGRESS' && timeUp(interview),
    progress: {
      mainAsked,
      mainTotal,
      turnNumber: current ? vs.currentTurn + 1 : turns.length,
      maxTurns: vs.maxTurns
    },
    currentQuestion,
    turns: turns
      .filter((t) => t.status !== 'ASKED' || finished)
      .map((t) => ({
        turnId: String(t._id),
        kind: t.kind,
        prompt: t.prompt,
        type: t.type,
        topic: t.topic,
        source: t.source,
        status: t.status,
        answer: t.answer,
        code: t.code,
        codeResult: t.codeResult,
        inputMode: t.inputMode,
        ...(finished
          ? {
            evaluationStatus: t.evaluationStatus,
            evaluationError: t.evaluationError,
            technicalScore: t.technicalScore,
            relevanceScore: t.relevanceScore,
            communicationScore: t.communicationScore,
            summary: t.summary,
            strengths: t.strengths,
            improvements: t.improvements
          }
          : {})
      })),
    insights: finished && vs.insights?.status ? (({ claimedAt, ...rest }) => rest)(vs.insights) : null
  };
}

async function getSession({ user, id }) {
  let interview = await loadOwned(user, id);
  interview = await recoverStuckTurn(interview);
  return interview;
}

module.exports = {
  VoiceMockError,
  isVoiceMock,
  createVoiceMock,
  startVoiceMock,
  submitAnswer,
  skipTurn,
  finishVoiceMock,
  getSession,
  toClientSession,
  orderPlan,
  resumeProfileOf
};
