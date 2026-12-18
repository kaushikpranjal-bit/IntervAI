const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');

const { createApp } = require('../src/app');
const { calculateInterviewScores, toValidScore } = require('../src/modules/interviews/scoring.service');
const { buildAndSaveReport } = require('../src/modules/interviews/report.service');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const Question = require('../src/modules/questions/question.model');
const Submission = require('../src/modules/coding/submission.model');
const Answer = require('../src/modules/interviews/answer.model');
const InterviewReport = require('../src/modules/interviews/report.model');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_scoring_test';

test('Scoring A: Integrity alone or camera config alone never produces overallScore', () => {
  const onlyConfig = calculateInterviewScores({
    interview: {
      interviewType: 'CODING',
      settings: { enableCameraPrototype: true, enableSecondaryCamera: true, enableCvProctoring: true },
      proctoringSession: { monitoringStatus: 'NOT_MEASURED', cameraConnected: false, monitoringDuration: 0 }
    },
    submissions: [],
    answers: [],
    violations: []
  });
  assert.equal(onlyConfig.integrityScore, null);
  assert.equal(onlyConfig.overallScore, null);
  assert.equal(onlyConfig.reportStatus, 'INCOMPLETE');
  assert.ok(onlyConfig.missingComponents.includes('Coding Assessment'));
  assert.ok(onlyConfig.missingComponents.includes('Integrity Monitoring'));

  const onlyActiveIntegrity = calculateInterviewScores({
    interview: {
      interviewType: 'CODING',
      proctoringSession: { monitoringStatus: 'ACTIVE', cameraConnected: true, monitoringDuration: 120 }
    },
    submissions: [],
    answers: [],
    violations: [],
    proctoringActive: true
  });
  assert.equal(onlyActiveIntegrity.integrityScore, 100);
  assert.equal(onlyActiveIntegrity.overallScore, null);
  assert.equal(onlyActiveIntegrity.reportStatus, 'INCOMPLETE');
});

test('Scoring B: Multiple code submissions select best valid per question and handle unanswered questions', () => {
  const q1 = new mongoose.Types.ObjectId();
  const q2 = new mongoose.Types.ObjectId();
  const q3 = new mongoose.Types.ObjectId();
  const assignedCodingQuestions = [
    { _id: q1, title: 'Q1', topic: 'Arrays' },
    { _id: q2, title: 'Q2', topic: 'Strings' },
    { _id: q3, title: 'Q3', topic: 'DP' }
  ];

  const multiAttempt = calculateInterviewScores({
    interview: { interviewType: 'CODING' },
    assignedCodingQuestions,
    submissions: [
      { _id: 's1', questionId: q1, score: 0, status: 'FAILED', testResults: [{ passed: false }, { passed: false }] },
      { _id: 's2', questionId: q1, score: 50, status: 'PARTIAL', testResults: [{ passed: true }, { passed: false }] },
      { _id: 's3', questionId: q1, score: 100, status: 'PASSED', testResults: [{ passed: true }, { passed: true }] },
      { _id: 's4', questionId: q2, score: 20, status: 'PARTIAL', testResults: [{ passed: false }] },
      { _id: 's5', questionId: q2, score: 80, status: 'PARTIAL', testResults: [{ passed: true }] },
      { _id: 's6', questionId: q3, score: 60, status: 'PARTIAL', testResults: [{ passed: true }] },
      // Infrastructure outage submission must be excluded!
      { _id: 's7', questionId: q3, score: 0, status: 'INFRA_ERROR', isInfrastructureError: true, evaluationStatus: 'INFRASTRUCTURE_ERROR' }
    ],
    proctoringActive: false
  });

  // (100 + 80 + 60) / 3 = 80
  assert.equal(multiAttempt.codingScore, 80);
  assert.equal(multiAttempt.overallScore, 80);
  assert.equal(multiAttempt.selectedSubmissions.length, 3);
  assert.equal(multiAttempt.excludedInfraCount, 1);
  assert.equal(multiAttempt.questionCodingBreakdown.find((q) => q.questionId === String(q1)).attempts, 3);

  // Selective answering: only Q1 solved (100), Q2 & Q3 unanswered => (100 + 0 + 0) / 3 = 33
  const selective = calculateInterviewScores({
    interview: { interviewType: 'CODING' },
    assignedCodingQuestions,
    submissions: [
      { _id: 's10', questionId: q1, score: 100, status: 'PASSED', testResults: [{ passed: true }] }
    ],
    proctoringActive: false
  });
  assert.equal(selective.codingScore, 33);
  assert.equal(selective.unansweredCodingCount, 2);

  // Only infrastructure errors => codingScore is null (INCOMPLETE)
  const infraOnly = calculateInterviewScores({
    interview: { interviewType: 'CODING' },
    assignedCodingQuestions,
    submissions: [
      { _id: 's11', questionId: q1, score: 0, status: 'INFRA_ERROR', isInfrastructureError: true, evaluationStatus: 'INFRASTRUCTURE_ERROR' }
    ],
    proctoringActive: false
  });
  assert.equal(infraOnly.codingScore, null);
  assert.equal(infraOnly.overallScore, null);
  assert.equal(infraOnly.reportStatus, 'INCOMPLETE');
});

test('Scoring C: Zero-score AI evaluations are preserved; failed/pending/hints are excluded; no double counting', () => {
  const zeroEval = calculateInterviewScores({
    interview: {
      interviewType: 'TECHNICAL',
      adaptiveTurns: [
        // Matching textSubmit turn (should NOT double count with Answer below)
        { question: 'Q1', candidateAnswer: 'Wrong answer', turnType: 'ANSWER', evaluationStatus: 'COMPLETED', technicalScore: 0, communicationScore: 0 },
        // Hint turn (must NEVER count as 0!)
        { question: 'Hint', candidateAnswer: '[Candidate requested a hint]', turnType: 'HINT', evaluationStatus: 'NOT_APPLICABLE', technicalScore: null, communicationScore: null },
        // Separate adaptive turn evaluated at 100
        { question: 'Follow-up', candidateAnswer: 'Great answer', turnType: 'FOLLOW_UP', evaluationStatus: 'COMPLETED', technicalScore: 100, communicationScore: 80 },
        // Failed turn must be excluded
        { question: 'Q3', candidateAnswer: 'Another answer', turnType: 'ANSWER', evaluationStatus: 'FAILED', technicalScore: null, communicationScore: null }
      ]
    },
    answers: [
      { answer: 'Wrong answer', evaluationStatus: 'COMPLETED', technicalScore: 0, communicationScore: 0 },
      { answer: 'Pending answer', evaluationStatus: 'PENDING', technicalScore: null, communicationScore: null },
      { answer: 'Failed answer', evaluationStatus: 'FAILED', technicalScore: null, communicationScore: null }
    ],
    proctoringActive: false
  });

  // Valid evaluated turns: Answer(0, 0) + Follow-up(100, 80) => tech = 50, comm = 40
  assert.equal(zeroEval.technicalScore, 50);
  assert.equal(zeroEval.communicationScore, 40);
  assert.equal(zeroEval.failedEvaluationsCount, 2);
  assert.equal(zeroEval.pendingEvaluationsCount, 1);
  assert.equal(zeroEval.reportStatus, 'COMPLETED');

  // Single genuinely evaluated 0 answer => technicalScore === 0 (not null!)
  const pureZero = calculateInterviewScores({
    interview: { interviewType: 'TEXT' },
    answers: [{ answer: 'Blank guess', evaluationStatus: 'COMPLETED', technicalScore: 0, communicationScore: 0 }],
    proctoringActive: false
  });
  assert.equal(pureZero.technicalScore, 0);
  assert.equal(pureZero.communicationScore, 0);
  assert.equal(pureZero.overallScore, 0);
  assert.equal(pureZero.reportStatus, 'COMPLETED');
});

test('Scoring D & E: Proctoring failure/disconnected vs active, weights, clamping, NaN safety', () => {
  const failedCam = calculateInterviewScores({
    interview: {
      interviewType: 'CODING',
      settings: { enablePrimaryCamera: true, enableCvProctoring: true },
      proctoringSession: { monitoringStatus: 'FAILED', cameraConnected: false, monitoringDuration: 0, failureReason: 'NotAllowedError' }
    },
    codingScore: 90,
    commTechScore: 80
  });
  assert.equal(failedCam.integrityScore, null);
  assert.ok(failedCam.missingComponents.includes('Integrity Monitoring'));
  // Normalized over coding (70) and commTech (20): (90*70 + 80*20)/90 = 87.77 -> 88
  assert.equal(failedCam.overallScore, 88);

  const validSessionWithViolations = calculateInterviewScores({
    interview: {
      interviewType: 'SYSTEM_DESIGN',
      proctoringSession: { monitoringStatus: 'COMPLETED', cameraConnected: true, monitoringDuration: 1800, monitoringCoverage: 95 }
    },
    sysDesignScore: 80,
    commTechScore: 70,
    violations: [{ severity: 'LOW' }, { severity: 'HIGH' }]
  });
  // Integrity: 100 - 5 - 15 = 80
  assert.equal(validSessionWithViolations.integrityScore, 80);
  // Base: 80*0.65 + 70*0.20 + 80*0.15 = 52 + 14 + 12 = 78; minus 5 overall penalty = 73
  assert.equal(validSessionWithViolations.overallScore, 73);

  // MIXED 45 / 40 / 15
  const mixed = calculateInterviewScores({
    interviewType: 'MIXED',
    codingScore: 80,
    sysDesignScore: 90,
    integrityScore: 100,
    proctoringActive: true
  });
  // 80*0.45 + 90*0.40 + 100*0.15 = 36 + 36 + 15 = 87
  assert.equal(mixed.overallScore, 87);

  // Clamping and NaN rejection
  assert.equal(toValidScore(NaN), null);
  assert.equal(toValidScore(Infinity), null);
  assert.equal(toValidScore(150), 100);
  assert.equal(toValidScore(-20), 0);
  assert.equal(toValidScore(0), 0);
});

test('Scoring F: End-to-end report testcase totals, analytics completed average (90, 80, null => 85), and manual score adjustment', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2500 });
  } catch (err) {
    t.skip(`BLOCKED: Test MongoDB unavailable (${err.message})`);
    return;
  }

  const app = createApp();
  const suffix = Date.now();
  const createdUserIds = [];
  const createdInterviewIds = [];

  try {
    const company = await User.create({
      fullName: 'Scoring Co',
      email: `scoring_co_${suffix}@test.com`,
      passwordHash: 'CompPass!123',
      accountRole: 'COMPANY',
      isActive: true,
      isEmailVerified: true
    });
    const student = await User.create({
      fullName: 'Scoring Student',
      email: `scoring_st_${suffix}@test.com`,
      passwordHash: 'StudPass!123',
      accountRole: 'STUDENT',
      isActive: true,
      isEmailVerified: true
    });
    createdUserIds.push(company._id, student._id);

    const loginRes = await request(app).post('/api/auth/login').send({
      email: company.email,
      password: 'CompPass!123'
    });
    const companyToken = loginRes.body.data.token;

    // Create completed interview with 2 attempts on Q1 (best has 2/2 tests passed, failed had 0/2)
    const iv1 = await Interview.create({
      title: `Scoring Test ${suffix}`,
      roomCode: `SCR-${suffix.toString().slice(-5)}`,
      createdBy: company._id,
      interviewType: 'CODING',
      status: 'COMPLETED',
      startedAt: new Date(Date.now() - 600000),
      completedAt: new Date(),
      participants: [
        { user: company._id, role: 'COMPANY', inviteStatus: 'JOINED' },
        { user: student._id, role: 'STUDENT', inviteStatus: 'JOINED' }
      ]
    });
    createdInterviewIds.push(iv1._id);

    const q1 = await Question.create({
      interview: iv1._id,
      createdBy: company._id,
      type: 'CODING',
      prompt: 'Solve Sum',
      order: 1
    });

    await Submission.create([
      {
        interviewId: iv1._id,
        questionId: q1._id,
        studentId: student._id,
        sourceCode: 'bad',
        languageId: 63,
        status: 'FAILED',
        score: 0,
        testResults: [{ passed: false }, { passed: false }]
      },
      {
        interviewId: iv1._id,
        questionId: q1._id,
        studentId: student._id,
        sourceCode: 'good',
        languageId: 63,
        status: 'PASSED',
        score: 100,
        testResults: [{ passed: true }, { passed: true }]
      }
    ]);

    const rep1 = await buildAndSaveReport(iv1);
    assert.equal(rep1.codingScore, 100);
    // Must reflect selected best submission (2/2), NOT sum across both attempts (2/4)!
    assert.equal(rep1.testsPassed, 2);
    assert.equal(rep1.testsTotal, 2);
    assert.equal(rep1.submissions, 2);

    // Create 2 more interviews so reports have scores: 90, 80, null -> averageCompletedInterviewScore = 85
    const iv2 = await Interview.create({
      title: `Scoring Test 2 ${suffix}`,
      roomCode: `SCR2-${suffix.toString().slice(-4)}`,
      createdBy: company._id,
      interviewType: 'CODING',
      status: 'COMPLETED',
      participants: [{ user: company._id, role: 'COMPANY' }, { user: student._id, role: 'STUDENT' }]
    });
    const iv3 = await Interview.create({
      title: `Scoring Test 3 ${suffix}`,
      roomCode: `SCR3-${suffix.toString().slice(-4)}`,
      createdBy: company._id,
      interviewType: 'CODING',
      status: 'COMPLETED',
      participants: [{ user: company._id, role: 'COMPANY' }, { user: student._id, role: 'STUDENT' }]
    });
    const iv4 = await Interview.create({
      title: `Scoring Cancelled ${suffix}`,
      roomCode: `SCR4-${suffix.toString().slice(-4)}`,
      createdBy: company._id,
      interviewType: 'CODING',
      status: 'CANCELLED',
      participants: [{ user: company._id, role: 'COMPANY' }]
    });
    createdInterviewIds.push(iv2._id, iv3._id, iv4._id);

    await InterviewReport.findOneAndUpdate({ interviewId: iv1._id }, { $set: { overallScore: 90, reportStatus: 'COMPLETED' } });
    await InterviewReport.create([
      { interviewId: iv2._id, studentId: student._id, overallScore: 80, reportStatus: 'COMPLETED' },
      { interviewId: iv3._id, studentId: student._id, overallScore: null, reportStatus: 'INCOMPLETE' }
    ]);
    await Answer.create({
      interview: iv1._id,
      participant: student._id,
      answer: 'test',
      evaluationStatus: 'FAILED'
    });

    const analyticsRes = await request(app)
      .get('/api/interviews/analytics')
      .set('Authorization', `Bearer ${companyToken}`);
    assert.equal(analyticsRes.status, 200);
    const a = analyticsRes.body.data.analytics;
    assert.equal(a.averageCompletedInterviewScore, 85);
    assert.equal(a.completedInterviews, 3);
    assert.equal(a.incompleteInterviews, 1);
    assert.equal(a.cancelledInterviews, 1);
    assert.equal(a.failedEvaluations, 1);

    // Manual score adjustment preserves original and appends audit history
    const adjRes = await request(app)
      .patch(`/api/interviews/${iv1._id}/report/adjust`)
      .set('Authorization', `Bearer ${companyToken}`)
      .send({ overallScore: 95, interviewerFeedback: 'Great follow-up discussion.', reason: 'Awarded bonus for optimization' });
    assert.equal(adjRes.status, 200);
    const adjustedReport = adjRes.body.data.report;
    assert.equal(adjustedReport.overallScore, 95);
    assert.equal(adjustedReport.manualScoreAdjustment.originalOverallScore, 90);
    assert.equal(adjustedReport.manualScoreAdjustment.adjustedOverallScore, 95);
    assert.equal(adjustedReport.manualAdjustmentHistory.length, 2);
  } finally {
    await Promise.all([
      User.deleteMany({ _id: { $in: createdUserIds } }),
      Interview.deleteMany({ _id: { $in: createdInterviewIds } }),
      Question.deleteMany({ interview: { $in: createdInterviewIds } }),
      Submission.deleteMany({ interviewId: { $in: createdInterviewIds } }),
      Answer.deleteMany({ interview: { $in: createdInterviewIds } }),
      InterviewReport.deleteMany({ interviewId: { $in: createdInterviewIds } })
    ]).catch(() => {});
    await mongoose.disconnect().catch(() => {});
  }
});
