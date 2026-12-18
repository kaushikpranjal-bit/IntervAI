/**
 * Production Scoring Service for IntervAI Interview Performance Reports
 * Calculates measured component scores, question-wise coding scores, proctoring evidence,
 * normalized overall scores, report status, and transparent breakdown metadata.
 */

const SEVERITY_PENALTY = {
  INFORMATIONAL: 0,
  REVIEW_REQUIRED: 0,
  LOW: 5,
  MEDIUM: 10,
  HIGH: 15,
  CRITICAL: 25
};

function toValidScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeTextKey(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isPendingOrFailedSummary(summary) {
  const s = String(summary || '').toLowerCase();
  return (
    s.includes('ai evaluation is running') ||
    s.includes('temporarily unavailable') ||
    s.includes('evaluation failed')
  );
}

function isInfrastructureSubmission(sub) {
  return Boolean(
    sub?.isInfrastructureError ||
    sub?.evaluationStatus === 'INFRASTRUCTURE_ERROR' ||
    sub?.status === 'INFRA_ERROR'
  );
}

function getSubmissionPassedCount(sub) {
  if (!Array.isArray(sub?.testResults)) return 0;
  return sub.testResults.filter((t) => Boolean(t?.passed)).length;
}

function computeQuestionWiseCoding({ submissions = [], assignedCodingQuestions = [] }) {
  const allSubs = Array.isArray(submissions) ? submissions : [];
  const infraExcluded = allSubs.filter((s) => isInfrastructureSubmission(s));
  const validSubs = allSubs.filter((s) => !isInfrastructureSubmission(s) && toValidScore(s?.score) !== null);

  if (validSubs.length === 0) {
    return {
      codingScore: null,
      hasCoding: false,
      selectedSubmissions: [],
      questionCodingBreakdown: (assignedCodingQuestions || []).map((q) => ({
        questionId: String(q._id),
        title: q.title || q.prompt?.slice(0, 60) || 'Coding Problem',
        topic: q.topic || 'Coding',
        score: null,
        attempts: 0,
        testsPassed: 0,
        testsTotal: 0,
        status: 'UNANSWERED',
        selectedSubmissionId: null
      })),
      excludedInfraCount: infraExcluded.length,
      unansweredCodingCount: Array.isArray(assignedCodingQuestions) ? assignedCodingQuestions.length : 0
    };
  }

  // Group valid attempts by questionId (or '__legacy__' when questionId was omitted)
  const grouped = new Map();
  for (const sub of validSubs) {
    const key = sub.questionId ? String(sub.questionId) : '__legacy__';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(sub);
  }

  const pickBest = (attempts) => {
    return [...attempts].sort((a, b) => {
      const scoreDiff = (toValidScore(b.score) ?? -1) - (toValidScore(a.score) ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      const passDiff = getSubmissionPassedCount(b) - getSubmissionPassedCount(a);
      if (passDiff !== 0) return passDiff;
      const timeB = new Date(b.submittedAt || b.createdAt || 0).getTime();
      const timeA = new Date(a.submittedAt || a.createdAt || 0).getTime();
      return timeB - timeA;
    })[0];
  };

  const bestByKey = new Map();
  const attemptsCountByKey = new Map();
  for (const [key, attempts] of grouped.entries()) {
    bestByKey.set(key, pickBest(attempts));
    attemptsCountByKey.set(key, attempts.length);
  }

  const assignedList = Array.isArray(assignedCodingQuestions) ? assignedCodingQuestions : [];
  const questionCodingBreakdown = [];
  const selectedSubmissions = [];
  const consumedKeys = new Set();

  // Map legacy unlinked submissions cleanly onto single-question coding interviews
  const canMapLegacyToSingleAssigned =
    assignedList.length === 1 &&
    bestByKey.size === 1 &&
    bestByKey.has('__legacy__');

  for (const q of assignedList) {
    const qId = String(q._id);
    const key = bestByKey.has(qId)
      ? qId
      : (canMapLegacyToSingleAssigned ? '__legacy__' : null);

    if (key && bestByKey.has(key)) {
      consumedKeys.add(key);
      const best = bestByKey.get(key);
      const tests = Array.isArray(best.testResults) ? best.testResults : [];
      const bestScore = toValidScore(best.score);
      selectedSubmissions.push(best);
      questionCodingBreakdown.push({
        questionId: qId,
        title: q.title || q.prompt?.slice(0, 60) || 'Coding Problem',
        topic: q.topic || 'Coding',
        score: bestScore,
        attempts: attemptsCountByKey.get(key) || 1,
        testsPassed: tests.filter((t) => t.passed).length,
        testsTotal: tests.length,
        status: best.status || (bestScore === 100 ? 'PASSED' : bestScore > 0 ? 'PARTIAL' : 'FAILED'),
        selectedSubmissionId: best._id ? String(best._id) : null
      });
    } else {
      questionCodingBreakdown.push({
        questionId: qId,
        title: q.title || q.prompt?.slice(0, 60) || 'Coding Problem',
        topic: q.topic || 'Coding',
        score: 0,
        attempts: 0,
        testsPassed: 0,
        testsTotal: 0,
        status: 'UNANSWERED',
        selectedSubmissionId: null
      });
    }
  }

  // Include any valid submission groups for extra/dynamic questions (or when assignedCodingQuestions wasn't passed)
  for (const [key, best] of bestByKey.entries()) {
    if (consumedKeys.has(key)) continue;
    const tests = Array.isArray(best.testResults) ? best.testResults : [];
    const bestScore = toValidScore(best.score);
    selectedSubmissions.push(best);
    questionCodingBreakdown.push({
      questionId: key === '__legacy__' ? null : key,
      title: best.languageName ? `Coding Problem (${best.languageName})` : 'Coding Problem',
      topic: 'Coding',
      score: bestScore,
      attempts: attemptsCountByKey.get(key) || 1,
      testsPassed: tests.filter((t) => t.passed).length,
      testsTotal: tests.length,
      status: best.status || (bestScore === 100 ? 'PASSED' : bestScore > 0 ? 'PARTIAL' : 'FAILED'),
      selectedSubmissionId: best._id ? String(best._id) : null
    });
  }

  const denominator = questionCodingBreakdown.length;
  const sum = questionCodingBreakdown.reduce((acc, item) => acc + (toValidScore(item.score) ?? 0), 0);
  const codingScore = denominator > 0 ? toValidScore(sum / denominator) : null;
  const unansweredCodingCount = questionCodingBreakdown.filter((item) => item.status === 'UNANSWERED').length;

  return {
    codingScore,
    hasCoding: codingScore !== null,
    selectedSubmissions,
    questionCodingBreakdown,
    excludedInfraCount: infraExcluded.length,
    unansweredCodingCount
  };
}

function computeAnswerAndAdaptiveScores({ answers = [], adaptiveTurns = [] }) {
  const allAnswers = Array.isArray(answers) ? answers : [];
  const allTurns = Array.isArray(adaptiveTurns) ? adaptiveTurns : [];

  const failedAnswers = allAnswers.filter((a) => a.evaluationStatus === 'FAILED');
  const pendingAnswers = allAnswers.filter((a) => a.evaluationStatus === 'PENDING');

  const scoredAnswers = allAnswers.filter(
    (a) => a.evaluationStatus === 'COMPLETED' && toValidScore(a.technicalScore) !== null
  );

  const answerTextCounts = new Map();
  for (const a of allAnswers) {
    const key = normalizeTextKey(a.answer);
    if (key) {
      answerTextCounts.set(key, (answerTextCounts.get(key) || 0) + 1);
    }
  }

  let failedTurnsCount = 0;
  let pendingTurnsCount = 0;
  const distinctScoredTurns = [];

  for (const t of allTurns) {
    if (!t || t.turnType === 'HINT' || t.evaluationStatus === 'NOT_APPLICABLE') continue;
    if (t.evaluationStatus === 'FAILED') {
      failedTurnsCount += 1;
      continue;
    }
    if (t.evaluationStatus === 'PENDING') {
      pendingTurnsCount += 1;
      continue;
    }

    const ansKey = normalizeTextKey(t.candidateAnswer);
    if (ansKey && (answerTextCounts.get(ansKey) || 0) > 0) {
      // Already tracked in Answer collection (avoid double counting textSubmit entries)
      answerTextCounts.set(ansKey, answerTextCounts.get(ansKey) - 1);
      continue;
    }

    if (t.evaluationStatus === undefined && isPendingOrFailedSummary(t.summary)) {
      continue;
    }

    // Zero is a valid technical score! Only null/undefined/NaN are unavailable.
    if (toValidScore(t.technicalScore) !== null) {
      distinctScoredTurns.push(t);
    }
  }

  const combinedEvaluations = [...scoredAnswers, ...distinctScoredTurns];

  const techValues = combinedEvaluations
    .map((item) => toValidScore(item.technicalScore))
    .filter((v) => v !== null);
  const commValues = combinedEvaluations
    .map((item) => toValidScore(item.communicationScore))
    .filter((v) => v !== null);

  const technicalScore = techValues.length > 0
    ? toValidScore(techValues.reduce((acc, v) => acc + v, 0) / techValues.length)
    : null;

  const communicationScore = commValues.length > 0
    ? toValidScore(commValues.reduce((acc, v) => acc + v, 0) / commValues.length)
    : null;

  return {
    technicalScore,
    communicationScore,
    scoredAnswersCount: scoredAnswers.length,
    adaptiveTurnsCount: distinctScoredTurns.length,
    failedEvaluationsCount: failedAnswers.length + failedTurnsCount,
    pendingEvaluationsCount: pendingAnswers.length + pendingTurnsCount
  };
}

function evaluateProctoringEvidence({ interview = {}, violations = [], proctoringActive = undefined, proctoringSession = null }) {
  const session = proctoringSession || interview?.proctoringSession || null;
  const violationCount = Array.isArray(violations) ? violations.length : 0;
  const monitoringStatus = session?.monitoringStatus || 'NOT_MEASURED';
  const cameraConnected = Boolean(session?.cameraConnected);
  const monitoringDuration = Number(session?.monitoringDuration || 0);
  const monitoringCoverage = typeof session?.monitoringCoverage === 'number' && Number.isFinite(session.monitoringCoverage)
    ? Math.max(0, Math.min(100, Math.round(session.monitoringCoverage)))
    : null;

  let hasProctoringEvidence = false;
  if (typeof proctoringActive === 'boolean') {
    hasProctoringEvidence = proctoringActive;
  } else {
    const hasSessionActivity =
      (['ACTIVE', 'COMPLETED'].includes(monitoringStatus) && (cameraConnected || monitoringDuration >= 5)) ||
      (monitoringStatus === 'DISCONNECTED' && monitoringDuration >= 5 && (monitoringCoverage === null || monitoringCoverage >= 20));
    hasProctoringEvidence =
      violationCount > 0 ||
      Boolean(interview?.proctoringActive) ||
      hasSessionActivity;
  }

  if (session && monitoringStatus === 'FAILED' && violationCount === 0 && typeof proctoringActive !== 'boolean') {
    hasProctoringEvidence = false;
  }

  let totalViolationPenalty = 0;
  if (Array.isArray(violations)) {
    for (const v of violations) {
      const sev = String(v?.severity || 'MEDIUM').toUpperCase();
      const penalty = Object.prototype.hasOwnProperty.call(SEVERITY_PENALTY, sev) ? SEVERITY_PENALTY[sev] : 10;
      totalViolationPenalty += penalty;
    }
  }

  const integrityScore = hasProctoringEvidence
    ? Math.max(0, Math.min(100, 100 - totalViolationPenalty))
    : null;

  return {
    integrityScore,
    hasProctoringEvidence,
    violationCount,
    totalViolationPenalty,
    monitoringSummary: {
      monitoringStatus: hasProctoringEvidence && monitoringStatus === 'NOT_MEASURED' ? 'COMPLETED' : monitoringStatus,
      monitoringStartedAt: session?.monitoringStartedAt || null,
      monitoringEndedAt: session?.monitoringEndedAt || null,
      lastHeartbeatAt: session?.lastHeartbeatAt || null,
      monitoringDuration,
      cameraConnected: cameraConnected || Boolean(proctoringActive === true),
      monitoringCoverage,
      interruptionCount: Number(session?.interruptionCount || 0)
    }
  };
}

function calculateComponentScores({
  submissions = [],
  assignedCodingQuestions = [],
  answers = [],
  adaptiveTurns = [],
  systemDesignDoc = null,
  violations = [],
  interview = {},
  proctoringActive = undefined,
  proctoringSession = null
}) {
  const codingResult = computeQuestionWiseCoding({ submissions, assignedCodingQuestions });
  const textResult = computeAnswerAndAdaptiveScores({ answers, adaptiveTurns });
  const proctoringResult = evaluateProctoringEvidence({
    interview,
    violations,
    proctoringActive,
    proctoringSession
  });

  const sysDesignScore = toValidScore(systemDesignDoc?.aiEvaluation?.overallScore);

  return {
    codingScore: codingResult.codingScore,
    hasCoding: codingResult.hasCoding,
    selectedSubmissions: codingResult.selectedSubmissions,
    questionCodingBreakdown: codingResult.questionCodingBreakdown,
    excludedInfraCount: codingResult.excludedInfraCount,
    unansweredCodingCount: codingResult.unansweredCodingCount,
    technicalScore: textResult.technicalScore,
    communicationScore: textResult.communicationScore,
    scoredAnswersCount: textResult.scoredAnswersCount,
    adaptiveTurnsCount: textResult.adaptiveTurnsCount,
    failedEvaluationsCount: textResult.failedEvaluationsCount,
    pendingEvaluationsCount: textResult.pendingEvaluationsCount,
    integrityScore: proctoringResult.integrityScore,
    violationCount: proctoringResult.violationCount,
    hasProctoringEvidence: proctoringResult.hasProctoringEvidence,
    totalViolationPenalty: proctoringResult.totalViolationPenalty,
    monitoringSummary: proctoringResult.monitoringSummary,
    sysDesignScore
  };
}

function computeWeightedScore(parts) {
  const valid = parts.filter((p) => toValidScore(p.score) !== null && Number(p.weight) > 0);
  const weightSum = valid.reduce((acc, p) => acc + Number(p.weight), 0);
  if (weightSum <= 0) return { score: null, normalizedWeights: {} };

  const weighted = valid.reduce((acc, p) => acc + p.score * Number(p.weight), 0) / weightSum;
  const normalizedWeights = {};
  for (const p of valid) {
    normalizedWeights[p.key] = Math.round((Number(p.weight) / weightSum) * 1000) / 10;
  }
  return { score: toValidScore(weighted), normalizedWeights };
}

function calculateInterviewScores({
  interview = {},
  submissions = [],
  assignedCodingQuestions = [],
  answers = [],
  adaptiveTurns = [],
  systemDesignDoc = null,
  violations = [],
  proctoringActive = undefined,
  proctoringSession = null,
  // Optional direct overrides
  interviewType: directType,
  codingScore: directCoding,
  technicalScore: directTech,
  communicationScore: directComm,
  commTechScore: directCommTech,
  integrityScore: directIntegrity,
  sysDesignScore: directSysDesign,
  violationCount: directViolations,
  highRisk = false
}) {
  const turns = adaptiveTurns.length > 0 ? adaptiveTurns : (interview.adaptiveTurns || []);
  const components = calculateComponentScores({
    submissions,
    assignedCodingQuestions,
    answers,
    adaptiveTurns: turns,
    systemDesignDoc,
    violations,
    interview,
    proctoringActive,
    proctoringSession
  });

  const codingScore = directCoding !== undefined ? toValidScore(directCoding) : components.codingScore;
  const technicalScore = directTech !== undefined
    ? toValidScore(directTech)
    : (directCommTech !== undefined ? toValidScore(directCommTech) : components.technicalScore);
  const communicationScore = directComm !== undefined
    ? toValidScore(directComm)
    : (directCommTech !== undefined ? toValidScore(directCommTech) : components.communicationScore);
  const integrityScore = directIntegrity !== undefined ? toValidScore(directIntegrity) : components.integrityScore;
  const sysDesignScore = directSysDesign !== undefined ? toValidScore(directSysDesign) : components.sysDesignScore;
  const violationCount = directViolations !== undefined ? Number(directViolations) || 0 : components.violationCount;
  const hasIntegrityData = integrityScore !== null;

  const interviewType = String(directType || interview.interviewType || 'CODING').toUpperCase();

  const measuredComponents = [];
  const missingComponents = [];

  if (codingScore !== null) {
    measuredComponents.push('Coding Assessment');
  } else if (interviewType === 'CODING' || interviewType === 'MIXED') {
    missingComponents.push('Coding Assessment');
  }

  if (technicalScore !== null || communicationScore !== null) {
    measuredComponents.push('Technical & Communication Evaluation');
  } else if (['TEXT', 'TECHNICAL', 'GENERAL', 'HR', 'RESUME'].includes(interviewType)) {
    missingComponents.push('Technical & Communication Evaluation');
  }

  if (sysDesignScore !== null) {
    measuredComponents.push('System Design Architecture');
  } else if (interviewType === 'SYSTEM_DESIGN' || interviewType === 'MIXED') {
    missingComponents.push('System Design Architecture');
  }

  const proctoringExpected = Boolean(
    interview?.settings?.enablePrimaryCamera ||
    interview?.settings?.enableCvProctoring ||
    interview?.settings?.enableCameraPrototype ||
    interview?.settings?.enableSecondaryCamera
  );
  if (hasIntegrityData) {
    measuredComponents.push('Integrity Monitoring');
  } else if (proctoringExpected) {
    missingComponents.push('Integrity Monitoring');
  }

  let commTechScore = null;
  if (technicalScore !== null && communicationScore !== null) {
    commTechScore = toValidScore((technicalScore + communicationScore) / 2);
  } else if (technicalScore !== null) {
    commTechScore = technicalScore;
  } else if (communicationScore !== null) {
    commTechScore = communicationScore;
  }

  const hasCoreAssessment = codingScore !== null || commTechScore !== null || sysDesignScore !== null;

  let reportStatus = 'COMPLETED';
  let overallScore = null;
  let weightsApplied = {};
  let formulaDescription = '';

  const customWeights = interview?.scoringWeights && typeof interview.scoringWeights === 'object'
    ? interview.scoringWeights
    : null;

  if (!hasCoreAssessment) {
    // Integrity alone NEVER produces an overall assessment score.
    reportStatus = 'INCOMPLETE';
    overallScore = null;
    formulaDescription = 'No core technical, coding, or system design assessment evidence was measured.';
  } else if (customWeights) {
    const weightedParts = [];
    if (codingScore !== null && Number(customWeights.coding) > 0) {
      weightedParts.push({ key: 'coding', score: codingScore, weight: Number(customWeights.coding) });
    }
    const techWeight = Number(customWeights.technical ?? customWeights.explanation ?? 0);
    if (commTechScore !== null && techWeight > 0) {
      weightedParts.push({ key: 'technicalAndCommunication', score: commTechScore, weight: techWeight });
    }
    const sdWeight = Number(customWeights.systemDesign ?? customWeights.design ?? 0);
    if (sysDesignScore !== null && sdWeight > 0) {
      weightedParts.push({ key: 'systemDesign', score: sysDesignScore, weight: sdWeight });
    }
    if (hasIntegrityData && Number(customWeights.integrity) > 0) {
      weightedParts.push({ key: 'integrity', score: integrityScore, weight: Number(customWeights.integrity) });
    }
    const { score, normalizedWeights } = computeWeightedScore(weightedParts);
    overallScore = score;
    weightsApplied = normalizedWeights;
    formulaDescription = 'Custom interview rubric weights normalized over measured components.';
    if (
      (interviewType === 'CODING' && codingScore === null) ||
      (interviewType === 'SYSTEM_DESIGN' && sysDesignScore === null) ||
      (interviewType === 'MIXED' && (codingScore === null || sysDesignScore === null))
    ) {
      reportStatus = 'INCOMPLETE';
    }
  } else if (interviewType === 'SYSTEM_DESIGN') {
    if (sysDesignScore === null) reportStatus = 'INCOMPLETE';
    const { score, normalizedWeights } = computeWeightedScore([
      { key: 'systemDesign', score: sysDesignScore, weight: 65 },
      { key: 'technicalAndCommunication', score: commTechScore, weight: 20 },
      { key: 'integrity', score: integrityScore, weight: 15 }
    ]);
    overallScore = score;
    weightsApplied = normalizedWeights;
    formulaDescription = 'SYSTEM_DESIGN policy: 65% System Design, 20% Technical & Communication, 15% Integrity.';
  } else if (interviewType === 'MIXED') {
    if (codingScore === null || sysDesignScore === null) {
      reportStatus = 'INCOMPLETE';
    }
    const parts = commTechScore !== null
      ? [
          { key: 'coding', score: codingScore, weight: 45 },
          { key: 'systemDesign', score: sysDesignScore, weight: 40 },
          { key: 'technicalAndCommunication', score: commTechScore, weight: 10 },
          { key: 'integrity', score: integrityScore, weight: 5 }
        ]
      : [
          { key: 'coding', score: codingScore, weight: 45 },
          { key: 'systemDesign', score: sysDesignScore, weight: 40 },
          { key: 'integrity', score: integrityScore, weight: 15 }
        ];
    const { score, normalizedWeights } = computeWeightedScore(parts);
    overallScore = score;
    weightsApplied = normalizedWeights;
    formulaDescription = commTechScore !== null
      ? 'MIXED policy: 45% Coding, 40% System Design, 10% Technical & Communication, 5% Integrity.'
      : 'MIXED policy: 45% Coding, 40% System Design, 15% Integrity.';
  } else if (interviewType === 'CODING') {
    if (codingScore === null) reportStatus = 'INCOMPLETE';
    const parts = commTechScore !== null
      ? [
          { key: 'coding', score: codingScore, weight: 70 },
          { key: 'technicalAndCommunication', score: commTechScore, weight: 20 },
          { key: 'integrity', score: integrityScore, weight: 10 }
        ]
      : [
          { key: 'coding', score: codingScore, weight: 85 },
          { key: 'integrity', score: integrityScore, weight: 15 }
        ];
    const { score, normalizedWeights } = computeWeightedScore(parts);
    overallScore = score;
    weightsApplied = normalizedWeights;
    formulaDescription = 'CODING policy: 70% Coding, 20% Technical & Communication, 10% Integrity.';
  } else {
    // TECHNICAL, TEXT, HR, RESUME, GENERAL
    if (commTechScore === null && codingScore === null) {
      reportStatus = 'INCOMPLETE';
    }
    const parts = (commTechScore !== null && codingScore !== null)
      ? [
          { key: 'coding', score: codingScore, weight: 50 },
          { key: 'technicalAndCommunication', score: commTechScore, weight: 35 },
          { key: 'integrity', score: integrityScore, weight: 15 }
        ]
      : [
          { key: 'coding', score: codingScore, weight: 85 },
          { key: 'technicalAndCommunication', score: commTechScore, weight: 85 },
          { key: 'integrity', score: integrityScore, weight: 15 }
        ];
    const { score, normalizedWeights } = computeWeightedScore(parts);
    overallScore = score;
    weightsApplied = normalizedWeights;
    formulaDescription = `${interviewType} policy: weighted over measured technical/coding/communication and integrity components.`;
  }

  let overallPenaltyApplied = 0;
  if (overallScore !== null && hasIntegrityData && violationCount > 0) {
    overallPenaltyApplied = highRisk || violationCount > 3 ? 15 : 5;
    overallScore = Math.max(0, Math.min(100, overallScore - overallPenaltyApplied));
  }

  if (measuredComponents.length === 0 || !hasCoreAssessment) {
    reportStatus = 'INCOMPLETE';
    overallScore = null;
  }

  const scoringBreakdown = {
    interviewType,
    reportStatus,
    formula: formulaDescription,
    weightsApplied,
    components: {
      codingScore,
      technicalScore,
      communicationScore,
      commTechScore,
      sysDesignScore,
      integrityScore
    },
    overallPenaltyApplied,
    violationCount,
    totalViolationPenalty: components.totalViolationPenalty,
    excludedInfraSubmissions: components.excludedInfraCount,
    unansweredCodingQuestions: components.unansweredCodingCount,
    failedEvaluationsCount: components.failedEvaluationsCount,
    pendingEvaluationsCount: components.pendingEvaluationsCount
  };

  return {
    ...components,
    codingScore,
    technicalScore,
    communicationScore,
    integrityScore,
    sysDesignScore,
    violationCount,
    commTechScore,
    overallScore,
    reportStatus,
    missingComponents,
    measuredComponents,
    interviewType,
    scoringBreakdown
  };
}

module.exports = {
  toValidScore,
  calculateComponentScores,
  calculateInterviewScores
};
