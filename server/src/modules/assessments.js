const router = require('express').Router();
const crypto = require('node:crypto');
const rateLimit = require('express-rate-limit');
const judge = require('../integrations/judge0/judge0.service');
const auth = require('../shared/middlewares/auth.middleware');
const Interview = require('./interviews/interview.model');
const Question = require('./questions/question.model');
const User = require('./auth/auth.model');
const { isEmailConfigured, sendInterviewInvitationEmail } = require('../integrations/email/email.service');
const {
  Contest,
  Problem,
  Entry,
  Submission
} = require('./assessments.models');
const { enqueueAssessmentGrading } = require('../workers/interview.worker');

const ALLOWED_ASSESSMENT_LANGUAGES = [50, 54, 62, 63, 71];

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { http: status });
};
const view = (doc) => ({ ...doc.toObject(), id: doc._id });
const state = (c) =>
  c.status !== 'PUBLISHED'
    ? c.status
    : Date.now() < c.startTime
    ? 'UPCOMING'
    : Date.now() >= c.endTime
    ? 'ENDED'
    : 'LIVE';
const summary = (c) => ({ ...view(c), status: state(c) });
const required = (x) => (typeof x === 'string' && x.trim() ? x.trim() : fail('A required field is missing'));
const canManageAssessments = (r) => ['ADMIN', 'COMPANY'].includes(r.user?.accountRole);
const isAdmin = (r) => r.user?.accountRole === 'ADMIN';
const key = (r) => r.params.id + ':' + r.user._id;

async function contest(r) {
  const c = await Contest.findById(r.params.id);
  if (!c || (!canManageAssessments(r) && c.status !== 'PUBLISHED')) {
    fail('Contest unavailable', 404);
  }
  return c;
}

async function entry(r) {
  const e = await Entry.findById(key(r));
  if (e?.status === 'STARTED' && e.deadline <= Date.now()) {
    e.status = 'COMPLETED';
    await e.save();
  }
  return e;
}

function assertContestAccessForStudent(c, user) {
  if (canManageAssessments({ user })) return;
  const invited = Array.isArray(c.invitedEmails) ? c.invitedEmails.filter(Boolean) : [];
  if (invited.length > 0 && !invited.includes(String(user.email || '').toLowerCase())) {
    fail('This assessment is restricted to invited candidates', 403);
  }
}

router.use(auth);
router.use('/admin', (r, s, next) =>
  canManageAssessments(r) ? next() : s.status(403).json({ message: 'Administrator or interviewer access required' })
);

function route(method, path, fn) {
  router[method](path, async (r, s, next) => {
    try {
      s.json(await fn(r, r.body));
    } catch (err) {
      if (err.http) s.status(err.http).json({ message: err.message });
      else next(err);
    }
  });
}

// Assessment management routes (Admin & Interviewer/Company)
route('get', '/admin/contests', async (r) => {
  const filter = isAdmin(r) ? {} : { $or: [{ createdBy: String(r.user._id) }, { createdBy: null }] };
  return (await Contest.find(filter).sort({ createdAt: -1 })).map(summary);
});

route('get', '/contests', async (r) => {
  const all = await Contest.find({ status: 'PUBLISHED' }).sort({ startTime: -1 });
  const userEmail = String(r.user?.email || '').toLowerCase();
  const visible = canManageAssessments(r)
    ? all
    : all.filter((c) => !c.invitedEmails?.length || c.invitedEmails.includes(userEmail));
  return visible.map(summary);
});

route('get', '/my', async (r) => {
  const entries = await Entry.find({ userId: String(r.user._id) }).sort({ updatedAt: -1 }).lean();
  const contestIds = entries.map((e) => e.contestId);
  const contests = await Contest.find({ _id: { $in: contestIds } });
  const contestMap = new Map(contests.map((c) => [c._id, summary(c)]));
  return entries.map((e) => ({
    ...e,
    id: e._id,
    contest: contestMap.get(e.contestId) || null
  }));
});

route('get', '/contests/:id', async (r) => {
  const c = await contest(r);
  assertContestAccessForStudent(c, r.user);
  return summary(c);
});

route('post', '/admin/contests', async (r, b) => {
  const startTime = new Date(b.startTime);
  const endTime = new Date(b.endTime);
  if (!(endTime > startTime && Number.isInteger(Number(b.duration)) && Number(b.duration) > 0)) {
    fail('Invalid dates or duration');
  }
  const passingPercentage =
    b.passingPercentage !== undefined ? Math.min(100, Math.max(0, Number(b.passingPercentage) || 0)) : 50;
  const invitedEmails = Array.isArray(b.invitedEmails)
    ? [...new Set(b.invitedEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))]
    : [];

  return view(
    await Contest.create({
      title: required(b.title),
      description: b.description || '',
      startTime,
      endTime,
      duration: Number(b.duration),
      passingPercentage,
      invitedEmails,
      createdBy: String(r.user._id)
    })
  );
});

route('post', '/admin/contests/:id/invite', async (r, b) => {
  const c = await contest(r);
  const emails = Array.isArray(b.emails)
    ? b.emails
    : typeof b.email === 'string'
    ? [b.email]
    : [];
  const normalized = [...new Set(emails.map((e) => String(e || '').trim().toLowerCase()).filter((e) => e.includes('@')))];
  if (!normalized.length) fail('Provide at least one valid candidate email');

  const merged = [...new Set([...(c.invitedEmails || []), ...normalized])];
  c.invitedEmails = merged;
  await c.save();
  return { invitedEmails: c.invitedEmails, count: normalized.length };
});

route('get', '/admin/problems', async () => (await Problem.find().select('-cases').sort({ createdAt: -1 })).map(view));

route('post', '/admin/problems', async (r, b) =>
  view(
    await Problem.create({
      title: required(b.title),
      description: required(b.description),
      constraints: b.constraints || '',
      inputFormat: b.inputFormat || '',
      outputFormat: b.outputFormat || '',
      sampleInput1: b.sampleInput1 || '',
      sampleOutput1: b.sampleOutput1 || '',
      difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(String(b.difficulty || '').toUpperCase())
        ? String(b.difficulty).toUpperCase()
        : 'EASY',
      createdBy: String(r.user._id)
    })
  )
);

route('get', '/admin/problems/:id/test-cases', async (r) => (await Problem.findById(r.params.id))?.cases.map(view) || []);

route('post', '/admin/problems/:id/test-cases/batch', async (r, b) => {
  if (
    !Array.isArray(b) ||
    !b.length ||
    b.length > 20 ||
    b.some(
      (t) =>
        typeof t?.input !== 'string' ||
        typeof t.expectedOutput !== 'string' ||
        Buffer.byteLength(t.input) > 16384
    )
  ) {
    fail('Provide 1–20 cases with input and expectedOutput strings');
  }
  if (await Contest.exists({ 'problems.problemId': r.params.id, status: 'PUBLISHED' })) {
    fail('Published test cases are locked');
  }
  const p = await Problem.findById(r.params.id);
  if (!p) fail('Unknown problem');
  p.cases = b.map(({ input, expectedOutput }) => ({ input, expectedOutput }));
  await p.save();
  return { count: b.length };
});

route('delete', '/admin/problems/:id', async (r) => {
  if (await Contest.exists({ 'problems.problemId': r.params.id })) fail('Problem is assigned to a contest');
  return Problem.deleteOne({ _id: r.params.id });
});

route('post', '/admin/contests/:id/problems', async (r, b) => {
  const problemId = required(b.problemId);
  const pts = Number(b.points);
  if (!(await Problem.exists({ _id: problemId })) || !(pts > 0 && Number.isSafeInteger(pts))) {
    fail('Check problem and points');
  }
  const result = await Contest.updateOne(
    { _id: r.params.id, status: 'DRAFT', 'problems.problemId': { $ne: problemId } },
    { $push: { problems: { problemId, displayOrder: Number(b.displayOrder) || 1, points: pts } } }
  );
  if (!result.modifiedCount) fail('Choose a draft contest and an unassigned problem');
  return { added: true };
});

route('post', '/admin/contests/:id/publish', async (r) => {
  const c = await contest(r);
  if (
    c.status !== 'DRAFT' ||
    !c.problems.length ||
    (await Problem.countDocuments({
      _id: { $in: c.problems.map((p) => p.problemId) },
      'cases.0': { $exists: true }
    })) !== c.problems.length
  ) {
    fail('Assign problems with test cases before publishing a draft');
  }
  c.status = 'PUBLISHED';
  return summary(await c.save());
});

route('post', '/admin/contests/:id/cancel', async (r) => Contest.updateOne({ _id: r.params.id }, { status: 'CANCELLED' }));

route('delete', '/admin/contests/:id', async (r) => {
  if (await Entry.exists({ contestId: r.params.id })) fail('Cancel contests with enrollments to preserve results');
  return Contest.deleteOne({ _id: r.params.id });
});

// Candidate Enrollment & Contest Participation
route('get', '/contests/:id/enrollment', async (r) => {
  const e = await entry(r);
  return e ? view(e) : null;
});

route('post', '/contests/:id/enroll', async (r) => {
  const c = await contest(r);
  assertContestAccessForStudent(c, r.user);
  if (!['LIVE', 'UPCOMING'].includes(state(c))) fail('Enrollment closed');
  return view(
    await Entry.findOneAndUpdate(
      { _id: key(r) },
      {
        $setOnInsert: {
          contestId: r.params.id,
          userId: String(r.user._id),
          username: r.user.fullName,
          email: r.user.email,
          status: 'ENROLLED'
        }
      },
      { new: true, upsert: true }
    )
  );
});

route('post', '/contests/:id/start', async (r) => {
  const c = await contest(r);
  assertContestAccessForStudent(c, r.user);
  if (state(c) !== 'LIVE') fail('Contest is not live');
  await Entry.updateOne(
    { _id: key(r), status: 'ENROLLED' },
    {
      $set: {
        status: 'STARTED',
        startedAt: new Date(),
        deadline: new Date(Math.min(+c.endTime, Date.now() + c.duration * 60000))
      }
    }
  );
  const e = await entry(r);
  if (e?.status !== 'STARTED') fail('No active enrollment');
  return view(e);
});

route('post', '/contests/:id/finish', async (r) => Entry.updateOne({ _id: key(r), status: 'STARTED' }, { status: 'COMPLETED' }));

route('get', '/contests/:id/problems', async (r) => {
  const c = await contest(r);
  assertContestAccessForStudent(c, r.user);
  if (!canManageAssessments(r) && (state(c) !== 'LIVE' || (await entry(r))?.status !== 'STARTED')) {
    fail('Start the contest first', 403);
  }
  return Promise.all(
    c.problems
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map(async (item) => ({
        ...view(await Problem.findById(item.problemId).select('-cases')),
        ...item.toObject()
      }))
  );
});

// Ad-hoc custom input Run Code for Assessment Workspace (does not grade against hidden cases)
router.post('/run', rateLimit({ windowMs: 60000, max: 25 }), async (r, s, next) => {
  try {
    const { sourceCode, languageId, stdin = '' } = r.body || {};
    if (!ALLOWED_ASSESSMENT_LANGUAGES.includes(Number(languageId)) || typeof sourceCode !== 'string' || !sourceCode.trim()) {
      return s.status(400).json({ message: 'Valid sourceCode and supported languageId (50, 54, 62, 63, 71) are required.' });
    }
    const result = await judge.executeCode({
      sourceCode,
      languageId: Number(languageId),
      stdin: String(stdin || ''),
      userId: String(r.user._id)
    });
    return s.json(result);
  } catch (err) {
    if (err.statusCode) return s.status(err.statusCode).json({ message: err.message });
    return next(err);
  }
});

// Graded Submissions (queued via BullMQ when Redis is active)
router.post('/submissions', rateLimit({ windowMs: 60000, max: 15 }));
route('post', '/submissions', async (r, b) => {
  r.params.id = required(b.contestId);
  const c = await contest(r);
  const e = await entry(r);
  if (state(c) !== 'LIVE' || e?.status !== 'STARTED') fail('Submission window closed', 403);
  const item = c.problems.find((x) => x.problemId === b.problemId);
  if (
    !item ||
    !ALLOWED_ASSESSMENT_LANGUAGES.includes(Number(b.languageId)) ||
    !required(b.sourceCode) ||
    Buffer.byteLength(b.sourceCode) > 65536
  ) {
    fail('Invalid submission');
  }
  const p = await Problem.findById(item.problemId);
  if (!p?.cases.length) fail('No test cases');

  const sub = await Submission.create({
    contestId: c._id,
    problemId: p._id,
    problemTitle: p.title,
    username: e.username,
    userId: e.userId,
    languageId: Number(b.languageId),
    sourceCode: b.sourceCode,
    status: 'QUEUED',
    passed: 0,
    total: p.cases.length,
    score: 0
  });

  await enqueueAssessmentGrading(sub._id);
  return { submissionId: sub._id, status: sub.status };
});

route('get', '/submissions/:id', async (r) => {
  const sub = await Submission.findOne({ _id: r.params.id, userId: String(r.user._id) });
  if (!sub) fail('Submission not found', 404);
  if (['QUEUED', 'JUDGING'].includes(sub.status) && Date.now() - sub.createdAt > 600000) {
    fail('Judging timed out', 504);
  }
  return view(sub);
});

route('get', '/contests/:id/submissions', async (r) => {
  await contest(r);
  const subs = await Submission.find({ contestId: r.params.id, userId: String(r.user._id) })
    .sort({ createdAt: -1 })
    .limit(50);
  return subs.map(view);
});

async function buildLeaderboardRows(contestId) {
  const rows = new Map(
    (await Entry.find({ contestId })).map((e) => [
      e.userId,
      {
        username: e.username,
        email: e.email || '',
        userId: e.userId,
        status: e.status,
        submissionCount: 0,
        score: 0,
        problemsSolved: 0
      }
    ])
  );
  const best = new Map();
  const solved = new Set();
  for (const s of await Submission.find({ contestId }).select('-sourceCode -testCaseResults').sort({ createdAt: 1 })) {
    const row = rows.get(s.userId);
    const k = s.userId + ':' + s.problemId;
    if (!row) continue;
    row.submissionCount++;
    row.lastSubmissionTime = s.createdAt;
    if (s.score > (best.get(k) || 0)) {
      row.score += s.score - (best.get(k) || 0);
      best.set(k, s.score);
    }
    if (s.status === 'ACCEPTED' && !solved.has(k)) {
      row.problemsSolved++;
      solved.add(k);
    }
  }
  return [...rows.values()]
    .sort((a, b) => b.score - a.score || b.problemsSolved - a.problemsSolved)
    .map((row, i) => ({ ...row, rank: i + 1 }));
}

route('get', '/contests/:id/leaderboard', async (r) => {
  await contest(r);
  return buildLeaderboardRows(r.params.id);
});

// Recruiter-Reviewed Candidate Evaluation, Shortlisting & Interview Scheduling
route('get', '/admin/contests/:id/candidates', async (r) => {
  const c = await contest(r);
  const maxScore = (c.problems || []).reduce((acc, p) => acc + (Number(p.points) || 0), 0) || 100;
  const passingPct = Number(c.passingPercentage ?? 50);
  const passingMarks = Math.ceil((maxScore * passingPct) / 100);
  const leaderboard = await buildLeaderboardRows(c._id);
  const shortlistMap = new Map((c.shortlistedCandidates || []).map((s) => [String(s.userId), s]));

  // Look up emails if missing on Entry
  const userDocs = await User.find({ _id: { $in: leaderboard.map((row) => row.userId) } })
    .select('email fullName')
    .lean();
  const userMap = new Map(userDocs.map((u) => [String(u._id), u]));

  return {
    contest: summary(c),
    maxScore,
    passingMarks,
    candidates: leaderboard.map((row) => {
      const shortlist = shortlistMap.get(String(row.userId)) || null;
      const u = userMap.get(String(row.userId));
      return {
        ...row,
        email: row.email || u?.email || '',
        maxScore,
        percentage: maxScore > 0 ? Math.round((row.score / maxScore) * 100) : 0,
        passed: row.score >= passingMarks,
        shortlisted: Boolean(shortlist),
        shortlistNote: shortlist?.note || '',
        interviewId: shortlist?.interviewId || null,
        interviewRoomCode: shortlist?.interviewRoomCode || null
      };
    })
  };
});

route('post', '/admin/contests/:id/shortlist', async (r, b) => {
  const c = await contest(r);
  const userId = required(b.userId);
  const shortlisted = b.shortlisted !== false;
  const entryDoc = await Entry.findOne({ contestId: c._id, userId }).lean();
  const userDoc = await User.findById(userId).select('fullName email').lean();
  if (!entryDoc && !userDoc) fail('Candidate not found', 404);

  if (!shortlisted) {
    c.shortlistedCandidates = (c.shortlistedCandidates || []).filter((s) => String(s.userId) !== String(userId));
    await c.save();
    return { shortlisted: false, userId };
  }

  const leaderboard = await buildLeaderboardRows(c._id);
  const row = leaderboard.find((x) => String(x.userId) === String(userId));
  const existingIdx = (c.shortlistedCandidates || []).findIndex((s) => String(s.userId) === String(userId));

  const record = {
    userId: String(userId),
    username: entryDoc?.username || userDoc?.fullName || 'Candidate',
    email: entryDoc?.email || userDoc?.email || '',
    score: row?.score || 0,
    note: String(b.note || '').slice(0, 500),
    shortlistedBy: String(r.user._id),
    shortlistedAt: new Date(),
    interviewId: existingIdx >= 0 ? c.shortlistedCandidates[existingIdx].interviewId : null,
    interviewRoomCode: existingIdx >= 0 ? c.shortlistedCandidates[existingIdx].interviewRoomCode : null
  };

  if (existingIdx >= 0) {
    c.shortlistedCandidates[existingIdx] = record;
  } else {
    c.shortlistedCandidates.push(record);
  }
  await c.save();
  return { shortlisted: true, candidate: record };
});

route('post', '/admin/contests/:id/schedule-interview', async (r, b) => {
  const c = await contest(r);
  const userId = required(b.userId);
  const candidateUser = await User.findById(userId).select('fullName email').lean();
  if (!candidateUser) fail('Candidate account not found', 404);

  const roomCode = `INT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const scheduledAt = b.scheduledAt ? new Date(b.scheduledAt) : new Date(Date.now() + 24 * 60 * 60 * 1000);
  const durationMinutes = Math.min(180, Math.max(15, Number(b.durationMinutes) || 60));
  const interviewType = ['CODING', 'TECHNICAL', 'HR', 'MIXED', 'SYSTEM_DESIGN', 'RESUME'].includes(
    String(b.interviewType || '').toUpperCase()
  )
    ? String(b.interviewType).toUpperCase()
    : 'TECHNICAL';

  const interview = await Interview.create({
    title: String(b.title || `Technical Interview — ${c.title}`).slice(0, 120),
    description: `Follow-up technical interview for candidate shortlisted from assessment "${c.title}".`,
    roomCode,
    createdBy: r.user._id,
    interviewType,
    invitedCandidateEmail: candidateUser.email,
    invitedCandidateId: candidateUser._id,
    scheduledAt,
    durationMinutes,
    status: 'SCHEDULED',
    participants: [
      {
        user: r.user._id,
        role: 'COMPANY',
        inviteStatus: 'JOINED',
        joinedAt: new Date()
      }
    ]
  });

  // Seed default coding question for the follow-up interview
  await Question.create({
    interview: interview._id,
    createdBy: r.user._id,
    source: 'CURATED',
    type: 'CODING',
    title: `Assessment Follow-up (${c.title})`,
    prompt: `Review your solution from ${c.title} and discuss time/space trade-offs, edge cases, and optimizations.`,
    topic: 'Algorithms & Complexity',
    difficulty: 'MEDIUM',
    order: 1
  });

  // Update shortlist record on the assessment
  const leaderboard = await buildLeaderboardRows(c._id);
  const row = leaderboard.find((x) => String(x.userId) === String(userId));
  const existingIdx = (c.shortlistedCandidates || []).findIndex((s) => String(s.userId) === String(userId));
  const entry = {
    userId: String(userId),
    username: candidateUser.fullName,
    email: candidateUser.email,
    score: row?.score || 0,
    note: String(b.note || 'Shortlisted for technical interview').slice(0, 500),
    shortlistedBy: String(r.user._id),
    shortlistedAt: new Date(),
    interviewId: String(interview._id),
    interviewRoomCode: interview.roomCode
  };

  if (existingIdx >= 0) {
    c.shortlistedCandidates[existingIdx] = entry;
  } else {
    c.shortlistedCandidates.push(entry);
  }
  await c.save();

  if (isEmailConfigured()) {
    sendInterviewInvitationEmail({
      to: candidateUser.email,
      interviewTitle: interview.title,
      roomCode: interview.roomCode,
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes,
      isReminder: false
    }).catch(() => {});
  }

  return { interview, shortlistEntry: entry };
});

module.exports = router;
