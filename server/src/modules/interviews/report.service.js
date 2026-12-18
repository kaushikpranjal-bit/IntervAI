const InterviewReport = require('./report.model');
const Submission = require('../coding/submission.model');
const ViolationLog = require('../monitoring/violation.model');
const Answer = require('./answer.model');
const Question = require('../questions/question.model');
const SystemDesign = require('./systemDesign.model');
const { calculateInterviewScores, toValidScore } = require('./scoring.service');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');

const AI_SERVICE_URL = process.env.AI_MONITORING_URL || 'http://localhost:5050';

async function buildAndSaveReport(interview) {
  if (interview?.workspaceFlushPending) {
    const err = new Error(
      'Workspace persistence flush is still pending; deferring report generation to prevent incomplete data.'
    );
    err.code = 'WORKSPACE_FLUSH_PENDING';
    err.statusCode = 409;
    throw err;
  }

  const student = (interview.participants || []).find((p) => p.role === 'STUDENT');
  const studentId = student?.user || null;
  // Only candidates' code counts; anything the interviewer ran or submitted must not affect the score
  const candidateIds = (interview.participants || [])
    .filter((p) => p.role === 'STUDENT' && p.user)
    .map((p) => p.user._id || p.user);

  const [submissions, allViolations, answers, assignedQuestions, systemDesignDoc, existingReport] = await Promise.all([
    Submission.find({
      interviewId: interview._id,
      ...(candidateIds.length ? { studentId: { $in: candidateIds } } : {})
    }).lean(),
    ViolationLog.find({ interviewId: interview._id }).sort({ timestamp: 1 }).lean(),
    Answer.find({ interview: interview._id }).populate('question', 'title prompt topic type').lean(),
    Question.find({ interview: interview._id }).select('_id title prompt topic type difficulty order').sort({ order: 1 }).lean(),
    SystemDesign.findOne({ interviewId: interview._id }).lean(),
    InterviewReport.findOne({ interviewId: interview._id }).lean()
  ]);

  const assignedCodingQuestions = assignedQuestions.filter((q) => q.type === 'CODING');

  // Dismissed monitoring events are excluded from automated integrity deductions
  const activeViolations = allViolations.filter((v) => v.reviewStatus !== 'DISMISSED');

  const scoring = calculateInterviewScores({
    interview,
    submissions,
    assignedCodingQuestions,
    answers,
    systemDesignDoc,
    violations: activeViolations
  });

  const {
    codingScore,
    technicalScore,
    communicationScore,
    integrityScore,
    sysDesignScore,
    overallScore,
    reportStatus,
    missingComponents,
    measuredComponents,
    selectedSubmissions,
    questionCodingBreakdown,
    scoringBreakdown,
    monitoringSummary,
    failedEvaluationsCount,
    pendingEvaluationsCount
  } = scoring;

  // Report test case totals consistently from the selected best valid submission per question
  const selectedTests = (selectedSubmissions || []).flatMap((s) => s.testResults || []);
  const testsPassed = selectedTests.filter((t) => Boolean(t.passed)).length;
  const testsTotal = selectedTests.length;

  const scoredAnswers = answers.filter(
    (a) => a.evaluationStatus === 'COMPLETED' && toValidScore(a.technicalScore) !== null
  );
  const failedAnswers = answers.filter((a) => a.evaluationStatus === 'FAILED');

  // Topic breakdown based on question-wise selected coding scores & evaluated answers
  const topicMap = {};
  for (const item of questionCodingBreakdown || []) {
    if (toValidScore(item.score) === null) continue;
    const key = item.topic || item.title || 'Coding';
    topicMap[key] = topicMap[key] || [];
    topicMap[key].push(item.score);
  }
  for (const a of scoredAnswers) {
    const key = a.question?.topic || 'Technical Theory';
    topicMap[key] = topicMap[key] || [];
    topicMap[key].push(a.technicalScore);
  }
  const topicBreakdown = Object.entries(topicMap).map(([topic, scores]) => ({
    topic,
    score: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
  }));

  const strengths = [];
  const improvements = [];
  if (codingScore !== null && codingScore >= 75) {
    strengths.push('Strong coding execution and test-case performance.');
  } else if (codingScore !== null && codingScore < 75) {
    improvements.push('Improve coding correctness and edge-case coverage.');
  }

  if (technicalScore !== null && technicalScore >= 75) {
    strengths.push('Good technical reasoning across evaluated questions.');
  } else if (technicalScore !== null && technicalScore < 75) {
    improvements.push('Strengthen technical explanations and fundamentals.');
  }

  if (communicationScore !== null && communicationScore >= 75) {
    strengths.push('Clear technical communication was observed in evaluated answers.');
  } else if (communicationScore !== null && communicationScore < 75) {
    improvements.push('Practice concise, structured explanations while answering.');
  }

  if (sysDesignScore !== null && sysDesignScore >= 75) {
    strengths.push('Solid distributed systems architecture and component trade-off reasoning.');
  } else if (sysDesignScore !== null && sysDesignScore < 75) {
    improvements.push('Deepen system design scalability, fault tolerance, and bottleneck analysis.');
  }

  if (integrityScore !== null) {
    if (activeViolations.length === 0) {
      strengths.push('No confirmed integrity events were recorded during active session monitoring.');
    } else {
      improvements.push(`Review ${activeViolations.length} recorded integrity event(s).`);
    }
  }

  if (failedEvaluationsCount > 0) {
    improvements.push(`${failedEvaluationsCount} AI answer evaluation(s) failed and were excluded from averages.`);
  }

  let aiSummary = reportStatus === 'INCOMPLETE'
    ? `[Incomplete Assessment] Missing or unmeasured components: ${missingComponents.join(', ') || 'Core assessment evidence unavailable'}. Overall measured score: ${overallScore !== null ? `${overallScore}/100` : 'Not Evaluated'}.`
    : `Interview completed with an overall measured score of ${overallScore}/100. ${strengths[0] || ''} ${improvements[0] || ''}`.trim();
  let aiSummaryStatus = 'UNAVAILABLE';

  if (measuredComponents.length > 0 && (codingScore !== null || technicalScore !== null || sysDesignScore !== null)) {
    try {
      const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/final-report`, {
        method: 'POST',
        headers: getAiServiceHeaders(),
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          title: interview.title,
          reportStatus,
          missingComponents,
          technicalScore,
          codingScore,
          communicationScore,
          sysDesignScore,
          integrityScore,
          overallScore,
          violations: activeViolations.length,
          adaptiveTurns: (interview.adaptiveTurns || []).filter((t) => t.turnType !== 'HINT'),
          answers: scoredAnswers.map((a) => ({ summary: a.summary, technicalScore: a.technicalScore })),
          submissions: (selectedSubmissions || []).map((s) => ({ score: s.score, status: s.status, aiFeedback: s.aiFeedback }))
        })
      });
      const aiResult = await aiResponse.json();
      if (aiResponse.ok && aiResult.success && typeof aiResult.data?.summary === 'string' && aiResult.data.summary.trim()) {
        aiSummary = aiResult.data.summary.trim();
        aiSummaryStatus = 'COMPLETED';
      }
    } catch (_) {}
  }

  if (systemDesignDoc?.aiEvaluation?.summary) {
    aiSummary += ` System Design Evaluation: ${systemDesignDoc.aiEvaluation.summary}`;
  }

  const recommendedTopics = [];
  if (reportStatus === 'INCOMPLETE' && overallScore === null) {
    recommendedTopics.push('Complete all assigned assessment sections to unlock personalized topic recommendations.');
  } else {
    if (codingScore !== null && codingScore < 70) {
      recommendedTopics.push('Data Structures & Algorithmic Problem Solving (Edge cases & complexity optimization)');
    }
    if (technicalScore !== null && technicalScore < 70) {
      recommendedTopics.push('Computer Science Core Fundamentals (OS, DBMS concurrency, Networks)');
    }
    if (communicationScore !== null && communicationScore < 70) {
      recommendedTopics.push('Verbal problem explanation, structured trade-off reasoning & Big-O articulation');
    }
    if (sysDesignScore !== null && sysDesignScore < 70) {
      recommendedTopics.push('System Design Scalability, Caching, Load Balancing & Fault Tolerance');
    }
    if (!recommendedTopics.length && reportStatus === 'COMPLETED') {
      recommendedTopics.push('Advanced Distributed Systems, Concurrency & High-Scale System Architectures');
    }
  }

  const questionEvaluations = [];
  const questionBreakdown = [];

  for (const qItem of questionCodingBreakdown || []) {
    questionBreakdown.push({
      questionId: qItem.questionId,
      questionTitle: qItem.title,
      type: 'CODING',
      score: qItem.score,
      attempts: qItem.attempts,
      testsPassed: qItem.testsPassed,
      testsTotal: qItem.testsTotal,
      status: qItem.status
    });
    if (qItem.score !== null) {
      questionEvaluations.push({
        questionTitle: qItem.title,
        type: 'CODING',
        score: qItem.score,
        summary: qItem.status === 'UNANSWERED'
          ? 'Assigned coding question was not attempted (counted as 0).'
          : `Best of ${qItem.attempts} attempt(s): ${qItem.testsPassed}/${qItem.testsTotal} test cases passed (${qItem.status}).`,
        followUpsCount: qItem.attempts
      });
    }
  }

  for (const a of scoredAnswers) {
    const title = a.question?.title || (a.question?.prompt ? a.question.prompt.slice(0, 60) : 'Technical Question');
    questionBreakdown.push({
      questionId: a.question?._id ? String(a.question._id) : null,
      questionTitle: title,
      type: a.question?.type || 'TEXT',
      score: a.technicalScore,
      communicationScore: a.communicationScore,
      attempts: 1,
      status: 'EVALUATED'
    });
    questionEvaluations.push({
      questionTitle: title,
      type: a.question?.type || 'TEXT',
      score: a.technicalScore,
      summary: a.summary || '',
      followUpsCount: 1
    });
  }

  for (const fa of failedAnswers) {
    questionBreakdown.push({
      questionId: fa.question?._id ? String(fa.question._id) : null,
      questionTitle: fa.question?.title || 'Technical Question',
      type: fa.question?.type || 'TEXT',
      score: null,
      attempts: 1,
      status: 'EVALUATION_FAILED'
    });
  }

  if (systemDesignDoc) {
    questionBreakdown.push({
      questionId: systemDesignDoc.questionId ? String(systemDesignDoc.questionId) : null,
      questionTitle: 'System Design Architecture',
      type: 'SYSTEM_DESIGN',
      score: sysDesignScore,
      attempts: systemDesignDoc.isSubmitted ? 1 : 0,
      status: systemDesignDoc.aiEvaluationStatus || 'NOT_SUBMITTED'
    });
  }

  let evaluationState = 'COMPLETED';
  if (reportStatus === 'INCOMPLETE' && aiSummaryStatus === 'UNAVAILABLE') {
    evaluationState = measuredComponents.length > 0 ? 'PARTIALLY_EVALUATED' : 'AI_UNAVAILABLE';
  } else if (reportStatus === 'INCOMPLETE' || failedEvaluationsCount > 0 || pendingEvaluationsCount > 0) {
    evaluationState = 'PARTIALLY_EVALUATED';
  } else if (aiSummaryStatus === 'UNAVAILABLE') {
    evaluationState = 'AI_UNAVAILABLE';
  }

  const durationSeconds =
    interview.startedAt && (interview.completedAt || interview.expiredAt)
      ? Math.max(0, Math.round((new Date(interview.completedAt || interview.expiredAt).getTime() - new Date(interview.startedAt).getTime()) / 1000))
      : null;

  const validAnswerCount = scoredAnswers.length + (scoring.adaptiveTurnsCount || 0);

  return InterviewReport.findOneAndUpdate(
    { interviewId: interview._id },
    {
      interviewId: interview._id,
      studentId,
      version: (existingReport?.version || 0) + 1,
      evaluationState,
      technicalScore,
      codingScore,
      communicationScore,
      integrityScore,
      overallScore,
      reportStatus,
      missingComponents,
      measuredComponents,
      scoringPolicyUsed: interview.scoringWeights || { interviewType: interview.interviewType },
      scoringBreakdown,
      questionBreakdown,
      monitoringSummary,
      failedEvaluationsCount,
      pendingEvaluationsCount,
      durationSeconds,
      questionsAnswered: Math.max(validAnswerCount, (selectedSubmissions || []).length),
      submissions: submissions.length,
      testsPassed,
      testsTotal,
      violations: activeViolations.length,
      interviewerNotes: interview.companyNotes || '',
      interviewerFeedback: existingReport?.interviewerFeedback || interview.companyNotes || '',
      candidateFeedback: interview.candidateFeedback?.rating || interview.candidateFeedback?.comments
        ? interview.candidateFeedback
        : (existingReport?.candidateFeedback || { rating: null, comments: '', submittedAt: null }),
      monitoringEvents: allViolations.slice(0, 100).map((v) => ({
        violationType: v.violationType,
        severity: v.severity,
        reviewStatus: v.reviewStatus || 'UNREVIEWED',
        timestamp: v.timestamp || v.createdAt
      })),
      strengths,
      improvements,
      recommendedTopics,
      questionEvaluations,
      aiSummary,
      aiSummaryStatus,
      topicBreakdown,
      resumeSkills: interview.studentResume?.skills || [],
      systemDesignScore: sysDesignScore,
      generatedAt: new Date()
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
}

module.exports = {
  buildAndSaveReport
};
