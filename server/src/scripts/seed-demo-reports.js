/**
 * Development-only sample data for the Reports and Candidates pages.
 * Creates completed interviews for demo candidates and scores them with the
 * application's own report service. Safe to run more than once.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../modules/auth/auth.model');
const Question = require('../modules/questions/question.model');
const Interview = require('../modules/interviews/interview.model');
const Answer = require('../modules/interviews/answer.model');
const Submission = require('../modules/coding/submission.model');
const ViolationLog = require('../modules/monitoring/violation.model');
const InterviewReport = require('../modules/interviews/report.model');
const { buildAndSaveReport } = require('../modules/interviews/report.service');
const { sanitizeMongoUri } = require('../shared/utils/sanitize-uri.utils');

const CANDIDATES = {
  alex: { fullName: 'Alex Candidate', email: 'student.demo@intervai.local' },
  priya: { fullName: 'Priya Sharma', email: 'priya.demo@intervai.local' },
  rahul: { fullName: 'Rahul Verma', email: 'rahul.demo@intervai.local' },
  ananya: { fullName: 'Ananya Iyer', email: 'ananya.demo@intervai.local' },
  karan: { fullName: 'Karan Mehta', email: 'karan.demo@intervai.local' },
  sneha: { fullName: 'Sneha Reddy', email: 'sneha.demo@intervai.local' }
};

const CODING = {
  twoSum: {
    title: 'Two Sum',
    topic: 'Arrays & Hashing',
    prompt: 'Given an array of integers and a target, return the indices of the two numbers that add up to the target.',
    code: 'def two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n'
  },
  parentheses: {
    title: 'Valid Parentheses',
    topic: 'Stacks',
    prompt: 'Given a string of brackets, decide whether every bracket is closed in the correct order.',
    code: "def is_valid(s):\n    pairs = {')': '(', ']': '[', '}': '{'}\n    stack = []\n    for c in s:\n        if c in pairs:\n            if not stack or stack.pop() != pairs[c]:\n                return False\n        else:\n            stack.append(c)\n    return not stack\n"
  },
  substring: {
    title: 'Longest Substring Without Repeating Characters',
    topic: 'Sliding Window',
    prompt: 'Return the length of the longest substring that contains no repeated characters.',
    code: 'def longest(s):\n    last, start, best = {}, 0, 0\n    for i, c in enumerate(s):\n        if last.get(c, -1) >= start:\n            start = last[c] + 1\n        last[c] = i\n        best = max(best, i - start + 1)\n    return best\n'
  }
};

const THEORY = {
  index: {
    title: 'Database Indexing',
    topic: 'DBMS',
    prompt: 'How does a database index speed up queries, and what does it cost?',
    answer: 'An index keeps a sorted structure such as a B+ tree so lookups avoid a full table scan. It uses extra storage and slows down writes.'
  },
  process: {
    title: 'Process vs Thread',
    topic: 'Operating Systems',
    prompt: 'What is the difference between a process and a thread?',
    answer: 'A process has its own address space. Threads share the memory of their process, so they are lighter but need synchronisation.'
  },
  closure: {
    title: 'JavaScript Closures',
    topic: 'Web Development',
    prompt: 'What is a closure in JavaScript and where is it useful?',
    answer: 'A closure is a function that remembers variables from the scope where it was created. It is useful for callbacks and private state.'
  }
};

// coding: [problem, tests passed, total]; theory: [question, technical, communication, evaluation]
const INTERVIEWS = [
  { code: 'INT-DEMO01', who: 'alex', title: 'Frontend Developer Interview', daysAgo: 12, minutes: 48,
    coding: ['twoSum', 4, 5], theory: ['closure', 72, 78, 'Good grasp of scope; the example could be more specific.'],
    events: [['TAB_HIDDEN', 'LOW', 'CONFIRMED']], notes: 'Solid basics. Missed one edge case in the coding round.' },
  { code: 'INT-DEMO02', who: 'alex', title: 'Full Stack Developer Interview', daysAgo: 5, minutes: 55,
    coding: ['parentheses', 5, 5], theory: ['index', 81, 84, 'Explained the read and write trade-off clearly.'],
    events: [], notes: 'Clear improvement since the previous round.' },
  { code: 'INT-DEMO03', who: 'priya', title: 'Software Engineer Interview', daysAgo: 10, minutes: 52,
    coding: ['substring', 5, 5], theory: ['index', 92, 90, 'Accurate and well structured, including storage costs.'],
    events: [], notes: 'Excellent problem solving. Recommended for the next round.' },
  { code: 'INT-DEMO04', who: 'rahul', title: 'Backend Developer Interview', daysAgo: 8, minutes: 57,
    coding: ['twoSum', 3, 5], theory: ['process', 68, 64, 'Core idea is correct, but synchronisation was only touched on.'],
    events: [['FULLSCREEN_EXIT', 'LOW', 'CONFIRMED'], ['TAB_HIDDEN', 'MEDIUM', 'UNREVIEWED']],
    notes: 'Needs more practice with edge cases.' },
  { code: 'INT-DEMO05', who: 'ananya', title: 'Software Engineer Interview', daysAgo: 7, minutes: 46,
    coding: ['parentheses', 5, 5], theory: ['process', 85, 88, 'Clear comparison with a relevant example.'],
    events: [['LOOKING_AWAY', 'LOW', 'DISMISSED']], notes: 'Strong communicator with clean code.' },
  { code: 'INT-DEMO06', who: 'karan', title: 'Backend Developer Interview', daysAgo: 4, minutes: 60,
    coding: ['substring', 2, 5], theory: ['index', 52, 58, 'Knows what an index is, but not how it works internally.'],
    events: [['TAB_HIDDEN', 'MEDIUM', 'CONFIRMED'], ['PASTE', 'HIGH', 'CONFIRMED']],
    notes: 'Fundamentals need work before another attempt.' },
  { code: 'INT-DEMO07', who: 'sneha', title: 'Frontend Developer Interview', daysAgo: 2, minutes: 50,
    coding: ['twoSum', 5, 5], theory: ['closure', 78, 82, 'Good explanation with a practical callback example.'],
    events: [], notes: 'Good fit for the frontend team.' }
];

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

async function createInterview(item, owner, student) {
  const startedAt = new Date(Date.now() - item.daysAgo * DAY);
  const completedAt = new Date(startedAt.getTime() + item.minutes * MINUTE);
  const at = (minute) => new Date(startedAt.getTime() + minute * MINUTE);

  const interview = await Interview.create({
    title: item.title,
    description: 'Sample interview created by the development demo script.',
    roomCode: item.code,
    createdBy: owner._id,
    interviewType: 'TECHNICAL',
    invitedCandidateEmail: student.email,
    invitedCandidateId: student._id,
    scheduledAt: startedAt,
    durationMinutes: 60,
    status: 'COMPLETED',
    startedAt,
    completedAt,
    companyNotes: item.notes,
    participants: [
      { user: owner._id, role: 'COMPANY', inviteStatus: 'JOINED', joinedAt: startedAt },
      { user: student._id, role: 'STUDENT', inviteStatus: 'JOINED', joinedAt: startedAt }
    ],
    proctoringSession: {
      monitoringStatus: 'COMPLETED',
      monitoringStartedAt: startedAt,
      monitoringEndedAt: completedAt,
      lastHeartbeatAt: completedAt,
      monitoringDuration: item.minutes * 60,
      cameraConnected: true,
      monitoringCoverage: 96
    },
    createdAt: startedAt
  });

  const [codingKey, passed, total] = item.coding;
  const [theoryKey, technicalScore, communicationScore, summary] = item.theory;
  const coding = CODING[codingKey];
  const theory = THEORY[theoryKey];
  const base = { interview: interview._id, createdBy: owner._id, source: 'MANUAL', isRepositoryQuestion: false };
  const codingQuestion = await Question.create({
    ...base, type: 'CODING', title: coding.title, topic: coding.topic, prompt: coding.prompt, order: 1
  });
  const theoryQuestion = await Question.create({
    ...base, type: 'TEXT', title: theory.title, topic: theory.topic, prompt: theory.prompt, order: 2
  });

  await Submission.create({
    interviewId: interview._id,
    questionId: codingQuestion._id,
    studentId: student._id,
    sourceCode: coding.code,
    languageId: 71,
    languageName: 'python',
    status: passed === total ? 'PASSED' : 'PARTIAL',
    score: Math.round((passed / total) * 100),
    testResults: Array.from({ length: total }, (_, i) => ({ testCaseId: String(i + 1), passed: i < passed })),
    submittedAt: at(25)
  });
  await Answer.create({
    interview: interview._id,
    question: theoryQuestion._id,
    participant: student._id,
    answer: theory.answer,
    evaluationStatus: 'COMPLETED',
    technicalScore,
    communicationScore,
    summary,
    submittedAt: at(38)
  });
  if (item.events.length) {
    await ViolationLog.insertMany(item.events.map(([violationType, severity, reviewStatus], i) => ({
      interviewId: interview._id, studentId: student._id, violationType, severity, reviewStatus, timestamp: at(12 + i * 9)
    })));
  }
  return interview;
}

async function removePartial(interviewId) {
  await Promise.all([
    Question.deleteMany({ interview: interviewId }),
    Submission.deleteMany({ interviewId }),
    Answer.deleteMany({ interview: interviewId }),
    ViolationLog.deleteMany({ interviewId })
  ]);
  await Interview.deleteOne({ _id: interviewId });
}

async function seedDemoReports() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to create demo reports in production.');
  if (process.env.ALLOW_DEV_SEED !== 'true') throw new Error('Set ALLOW_DEV_SEED=true to create demo reports.');
  const uri = process.env.DEV_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai';
  if (!uri.includes('localhost') && !uri.includes('127.0.0.1') && !uri.includes('mongodb:')) {
    throw new Error('Demo reports can only be created in a local development database.');
  }

  console.log(`[Demo Reports] Connecting to ${sanitizeMongoUri(uri)}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const owner = await User.findOne({ email: 'company.demo@intervai.local' });
    if (!owner) throw new Error('Run "npm run seed:dev" first to create the demo accounts.');

    const students = {};
    for (const [key, person] of Object.entries(CANDIDATES)) {
      students[key] = await User.findOne({ email: person.email }) || await User.create({
        ...person,
        accountRole: 'STUDENT',
        passwordHash: process.env.DEV_SEED_PASSWORD || 'DemoPass!2026',
        isActive: true,
        isEmailVerified: true
      });
    }

    for (const item of INTERVIEWS) {
      const existing = await Interview.findOne({ roomCode: item.code });
      if (existing) {
        if (await InterviewReport.exists({ interviewId: existing._id })) {
          console.log(`[Demo Reports] ${item.code} already exists, skipped`);
          continue;
        }
        await removePartial(existing._id); // left over from an interrupted run
      }
      const interview = await createInterview(item, owner, students[item.who]);
      const report = await buildAndSaveReport(interview);
      await InterviewReport.updateOne({ _id: report._id }, { generatedAt: interview.completedAt });
      console.log(`[Demo Reports] ${item.code} ${CANDIDATES[item.who].fullName}: ${report.overallScore}/100 (${report.reportStatus})`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  seedDemoReports().then(() => process.exit(0)).catch((err) => {
    console.error('[Demo Reports Error]:', err.message);
    process.exit(1);
  });
}

module.exports = { seedDemoReports };
