const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const judge = require('../integrations/judge0/judge0.service');

const model = (name, fields, options = {}) => {
  if (mongoose.models[name]) return mongoose.models[name];
  return mongoose.model(
    name,
    new mongoose.Schema(
      {
        _id: { type: String, default: () => randomUUID() },
        ...fields
      },
      { timestamps: true, versionKey: false, ...options }
    )
  );
};

const Contest = model('Assessment', {
  title: String,
  description: String,
  startTime: Date,
  endTime: Date,
  duration: Number,
  status: { type: String, default: 'DRAFT' },
  createdBy: { type: String, default: null },
  passingPercentage: { type: Number, default: 50 },
  invitedEmails: [{ type: String }],
  shortlistedCandidates: [
    {
      _id: false,
      userId: String,
      username: String,
      email: String,
      score: Number,
      note: { type: String, default: '' },
      shortlistedBy: String,
      shortlistedAt: { type: Date, default: Date.now },
      interviewId: { type: String, default: null },
      interviewRoomCode: { type: String, default: null }
    }
  ],
  problems: [{ _id: false, problemId: String, displayOrder: Number, points: Number }]
});

const Problem = model('AssessmentProblem', {
  title: String,
  description: String,
  constraints: String,
  inputFormat: String,
  outputFormat: String,
  sampleInput1: String,
  sampleOutput1: String,
  difficulty: { type: String, default: 'EASY' },
  createdBy: { type: String, default: null },
  cases: [{ input: String, expectedOutput: String }]
});

const Entry = model('AssessmentEntry', {
  contestId: String,
  userId: String,
  username: String,
  email: String,
  status: String,
  startedAt: Date,
  deadline: Date
});

const Submission = model('AssessmentSubmission', {
  contestId: String,
  userId: String,
  username: String,
  problemId: String,
  problemTitle: String,
  languageId: Number,
  sourceCode: String,
  status: { type: String, default: 'QUEUED' },
  score: { type: Number, default: 0 },
  passed: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
  executionTimeMs: { type: Number, default: 0 },
  memoryKb: { type: Number, default: 0 },
  error: { type: String, default: '' },
  gradedAt: { type: Date, default: null },
  claimToken: { type: String, default: null },
  testCaseResults: Array
});

const normalize = (s) => String(s ?? '').replace(/\r\n/g, '\n').trimEnd();

async function gradeAssessmentSubmissionById(submissionId) {
  const claimToken = randomUUID();
  const sub = await Submission.findOneAndUpdate(
    {
      _id: submissionId,
      gradedAt: null,
      status: { $in: ['QUEUED', 'JUDGING'] }
    },
    {
      $set: {
        status: 'JUDGING',
        claimToken
      }
    },
    { new: true }
  );

  if (!sub) {
    return null;
  }

  try {
    const [contest, problem] = await Promise.all([
      Contest.findById(sub.contestId).lean(),
      Problem.findById(sub.problemId).lean()
    ]);

    if (!contest || !problem || !Array.isArray(problem.cases) || problem.cases.length === 0) {
      sub.status = 'INTERNAL_ERROR';
      sub.score = 0;
      sub.error = 'Problem test cases are unavailable.';
      sub.gradedAt = new Date();
      await sub.save();
      return sub;
    }

    const mapped = (contest.problems || []).find((p) => p.problemId === sub.problemId);
    const points = Number(mapped?.points || 100);
    const results = [];
    let passed = 0;
    let maxTimeMs = 0;
    let maxMemoryKb = 0;
    let compileOrRuntimeError = '';

    for (const t of problem.cases) {
      const result = await judge.executeCode({
        sourceCode: sub.sourceCode,
        languageId: sub.languageId,
        stdin: t.input || '',
        userId: sub.userId
      });
      const status =
        result.outcome === 'ACCEPTED' && normalize(result.stdout) !== normalize(t.expectedOutput)
          ? 'WRONG_ANSWER'
          : result.outcome;
      if (status === 'ACCEPTED') passed++;
      const tMs = Math.round((Number(result.time) || 0) * 1000);
      if (tMs > maxTimeMs) maxTimeMs = tMs;
      if ((Number(result.memory) || 0) > maxMemoryKb) maxMemoryKb = Number(result.memory) || 0;
      if (!compileOrRuntimeError && (status === 'COMPILATION_ERROR' || status === 'RUNTIME_ERROR')) {
        compileOrRuntimeError = String(result.compileOutput || result.stderr || '').slice(0, 2000);
      }

      // Never expose hidden test inputs or stdout of hidden cases to the client
      results.push({ status, time: result.time, memory: result.memory || 0 });
      if (status === 'COMPILATION_ERROR') break;
    }

    sub.testCaseResults = results;
    sub.passed = passed;
    sub.total = problem.cases.length;
    sub.executionTimeMs = maxTimeMs;
    sub.memoryKb = maxMemoryKb;
    sub.error = compileOrRuntimeError;
    sub.status = results.find((r) => r.status !== 'ACCEPTED')?.status || 'ACCEPTED';
    sub.score = sub.total > 0 ? Math.floor((points * passed) / sub.total) : 0;
    sub.gradedAt = new Date();
  } catch (err) {
    sub.status = 'INTERNAL_ERROR';
    sub.score = 0;
    sub.error = String(err?.message || 'Execution backend error').slice(0, 1000);
    sub.gradedAt = new Date();
  }

  await sub.save();
  return sub;
}

module.exports = {
  Contest,
  Problem,
  Entry,
  Submission,
  gradeAssessmentSubmissionById
};
