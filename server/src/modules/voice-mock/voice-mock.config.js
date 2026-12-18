/**
 * Voice mock interview: setup normalisation and the rules that decide what happens after an answer.
 * Pure functions, so the limits (question count, follow-ups, time) are easy to test.
 */

const TOPICS = Object.freeze([
  'Data Structures & Algorithms',
  'DBMS',
  'Operating Systems',
  'Computer Networks',
  'OOP',
  'System Design Basics',
  'SQL',
  'Web Development',
  'JavaScript',
  'React',
  'Node.js',
  'Java',
  'Python',
  'Cloud & DevOps',
  'Machine Learning',
  'Behavioral'
]);

const LANGUAGES = Object.freeze(['javascript', 'python', 'java', 'cpp', 'c']);

const LIMITS = Object.freeze({
  minQuestions: 3,
  maxQuestions: 10,
  maxCodingQuestions: 2,
  minDuration: 10,
  maxDuration: 90,
  maxTopics: 6,
  maxTurnsHardCap: 30,
  // Below this, a follow-up is not started: the next planned question (or the end) comes instead
  followUpMinRemainingMs: 90 * 1000,
  // An answer stuck in evaluation (for example after a server restart) is released after this
  stuckEvaluationMs: 2 * 60 * 1000
});

const FOLLOW_UPS_BY_DEPTH = Object.freeze({ NONE: 0, MODERATE: 1, DEEP: 2 });

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

/** Turns a validated request body into the stored configuration. */
function normalizeSetup(body = {}) {
  const topics = [...new Set((body.topics || []).map((t) => String(t).trim()).filter(Boolean))].slice(0, LIMITS.maxTopics);
  const questionCount = clampInt(body.questionCount, LIMITS.minQuestions, LIMITS.maxQuestions, 5);
  const codingQuestions = Math.min(clampInt(body.codingQuestions, 0, LIMITS.maxCodingQuestions, 0), questionCount - 1);
  const followUpDepth = Object.prototype.hasOwnProperty.call(FOLLOW_UPS_BY_DEPTH, body.followUpDepth) ? body.followUpDepth : 'MODERATE';
  return {
    topics,
    difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(body.difficulty) ? body.difficulty : 'MEDIUM',
    durationMinutes: clampInt(body.durationMinutes, LIMITS.minDuration, LIMITS.maxDuration, 30),
    questionCount,
    codingQuestions,
    language: LANGUAGES.includes(body.language) ? body.language : 'javascript',
    useResume: Boolean(body.useResume),
    followUpDepth,
    followUpsPerQuestion: FOLLOW_UPS_BY_DEPTH[followUpDepth]
  };
}

/** How many questions of each kind to request from the AI. */
function planCounts({ questionCount, codingQuestions, useResume }, hasResume) {
  const text = questionCount - codingQuestions;
  const resume = useResume && hasResume ? Math.max(1, Math.round(text / 3)) : 0;
  return { topic: text - resume, resume, coding: codingQuestions };
}

function maxTurnsFor({ questionCount, followUpsPerQuestion }) {
  return Math.min(LIMITS.maxTurnsHardCap, questionCount * (1 + followUpsPerQuestion));
}

/** Follow-ups already asked for the main question that the turn at `turnIndex` belongs to. */
function followUpsForCurrentMain(turns, turnIndex) {
  let count = 0;
  for (let i = turnIndex; i >= 0; i -= 1) {
    if (turns[i].kind === 'MAIN') break;
    count += 1;
  }
  return count;
}

/**
 * Decides what comes after the turn at `turnIndex` was answered or skipped.
 * Returns { action: 'FOLLOW_UP', question } | { action: 'NEXT' , planIndex } | { action: 'FINISH', reason }.
 */
function decideNext({ session, turnIndex, evaluation, skipped = false, now = Date.now(), endsAt }) {
  const timeLeft = endsAt ? new Date(endsAt).getTime() - now : Infinity;
  if (timeLeft <= 0) return { action: 'FINISH', reason: 'TIME_UP' };

  const turns = session.turns || [];
  const withinTurnCap = turns.length < (session.maxTurns || LIMITS.maxTurnsHardCap);
  const followUpsSoFar = followUpsForCurrentMain(turns, turnIndex);
  const wantsFollowUp =
    !skipped &&
    evaluation &&
    evaluation.followUp &&
    evaluation.followUp.shouldAsk &&
    typeof evaluation.followUp.question === 'string' &&
    evaluation.followUp.question.trim().length >= 10;

  // Each planned question keeps its place: follow-ups may only use turns beyond the remaining plan
  const remainingPlanned = Math.max(0, (session.plannedQuestionIds || []).length - (session.nextPlanIndex || 0));
  const roomForFollowUp = turns.length + remainingPlanned < (session.maxTurns || LIMITS.maxTurnsHardCap);

  if (
    wantsFollowUp &&
    withinTurnCap &&
    roomForFollowUp &&
    followUpsSoFar < (session.followUpsPerQuestion || 0) &&
    timeLeft > LIMITS.followUpMinRemainingMs
  ) {
    return { action: 'FOLLOW_UP', question: evaluation.followUp.question.trim(), reason: evaluation.followUp.reason || '' };
  }

  if (withinTurnCap && remainingPlanned > 0) {
    return { action: 'NEXT', planIndex: session.nextPlanIndex };
  }
  return { action: 'FINISH', reason: 'COMPLETED' };
}

/** Averages of measured scores; unanswered or unscored turns are left out, never counted as zero or full marks. */
function aggregateScores(turns = []) {
  const avg = (key) => {
    const values = turns.map((t) => t[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  };
  const answered = turns.filter((t) => t.status === 'ANSWERED');
  return {
    technical: avg('technicalScore'),
    relevance: avg('relevanceScore'),
    communication: avg('communicationScore'),
    questionsAsked: turns.length,
    answered: answered.length,
    skipped: turns.filter((t) => t.status === 'SKIPPED').length,
    followUps: turns.filter((t) => t.kind === 'FOLLOW_UP').length,
    evaluated: answered.filter((t) => t.evaluationStatus === 'COMPLETED').length,
    notEvaluated: answered.filter((t) => t.evaluationStatus === 'FAILED').length
  };
}

module.exports = {
  TOPICS,
  LANGUAGES,
  LIMITS,
  FOLLOW_UPS_BY_DEPTH,
  normalizeSetup,
  planCounts,
  maxTurnsFor,
  followUpsForCurrentMain,
  decideNext,
  aggregateScores
};
