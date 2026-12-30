const crypto = require('crypto');
const mongoose = require('mongoose');
const Submission = require('./submission.model');
const PracticeSubmission = require('./practice-submission.model');
const QuestionProgress = require('../questions/question-progress.model');
const Question = require('../questions/question.model');
const Interview = require('../interviews/interview.model');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const { executeCode, discoverSupportedLanguages } = require('../../integrations/judge0/judge0.service');
const { buildExecution, buildStdin, readOutput } = require('./test-harness');
const { isTerminalStatus } = require('../interviews/interview.status');
const { resolveCollabConfig, EVALUATION_MODES, SESSION_TYPES } = require('../collab-rooms/collab-room.config');
const {
  AppError,
  ValidationError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  RateLimitError,
  ServiceUnavailableError
} = require('../../shared/errors/AppError');

const computeSubmissionPayloadHash = ({ questionId = null, languageId, sourceCode }) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify([questionId ? String(questionId) : '', Number(languageId), String(sourceCode || '')]))
    .digest('hex');

const AI_MONITORING_URL = process.env.AI_MONITORING_URL || 'http://localhost:5050';

const compareOutputs = (actual, expected) => {
  const normActual = String(actual ?? '').trim();
  const normExpected = String(expected ?? '').trim();

  if (!normExpected) return normActual === '';
  if (normActual === normExpected) return true;
  if (normActual.replace(/\s+/g, '') === normExpected.replace(/\s+/g, '')) return true;

  // "0 1" and "[0,1]" are the same list written in two ways
  const asFlatList = (text) => (/^\[[^[\]{}]*\]$/.test(text) ? text.slice(1, -1).split(',').map((v) => v.trim()).join(' ') : null);
  const actualList = asFlatList(normActual);
  const expectedList = asFlatList(normExpected);
  if (actualList !== null && expectedList === null && actualList === normExpected.replace(/\s+/g, ' ')) return true;
  if (expectedList !== null && actualList === null && expectedList === normActual.replace(/\s+/g, ' ')) return true;
  if (normExpected === JSON.stringify(normActual)) return true;

  try {
    const parsedActual = JSON.parse(normActual);
    const parsedExpected = JSON.parse(normExpected);
    const deepEqual = (a, b) => {
      if (a === b) return true;
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        if (Array.isArray(a) !== Array.isArray(b)) return false;
        if (Array.isArray(a)) {
          if (a.length !== b.length) return false;
          return a.every((item, idx) => deepEqual(item, b[idx]));
        }
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
      }
      return false;
    };
    if (deepEqual(parsedActual, parsedExpected)) return true;
  } catch (_) {}

  if (normActual.toLowerCase() === normExpected.toLowerCase()) {
    if (['true', 'false', 'null', 'none'].includes(normExpected.toLowerCase())) {
      return true;
    }
  }

  return false;
};

const resolveAuthoritativeTestCases = (questionDoc, options = {}) => {
  const allowExamplesFallback = Boolean(options.allowExamplesFallback);
  let casesToRun = [];

  if (Array.isArray(questionDoc?.testCases) && questionDoc.testCases.length > 0) {
    casesToRun = casesToRun.concat(
      questionDoc.testCases.map((tc, idx) => ({
        id: tc.id || `case-${idx + 1}`,
        input: tc.input ?? '',
        expected: tc.expectedOutput ?? tc.expected ?? '',
        hidden: Boolean(tc.hidden || tc.isSecret)
      }))
    );
  } else if (allowExamplesFallback && Array.isArray(questionDoc?.examples) && questionDoc.examples.length > 0) {
    casesToRun = casesToRun.concat(
      questionDoc.examples.map((ex, idx) => ({
        id: `example-${idx + 1}`,
        input: ex.input ?? '',
        expected: ex.output ?? ex.expected ?? ex.expectedOutput ?? '',
        hidden: false
      }))
    );
  }

  if (Array.isArray(questionDoc?.hiddenTests) && questionDoc.hiddenTests.length > 0) {
    casesToRun = casesToRun.concat(
      questionDoc.hiddenTests.map((ht, idx) => ({
        id: ht.id || `hidden-${idx + 1}`,
        input: ht.input ?? '',
        expected: ht.expectedOutput ?? ht.expected ?? '',
        hidden: true
      }))
    );
  }

  return casesToRun;
};

/** Runs one input through the shared harness; `answer` is what gets compared with the expected output. */
const executeWithHarness = async ({ execution, languageId, input, userId, mockPython, voiceRun }) => {
  const result = await executeCode({
    sourceCode: execution.sourceCode,
    languageId,
    stdin: buildStdin(execution, input),
    mockPython,
    voiceRun,
    userId
  });
  return { ...result, ...readOutput(execution, result.stdout) };
};

const prepareExecution = (payload) => {
  const execution = buildExecution(payload);
  if (execution.problem) throw new ValidationError(execution.problem);
  return execution;
};

const maskTestResultsForRole = (results = [], isStudentUser = true) => {
  return (results || []).map((tc) => {
    const obj = tc.toObject ? tc.toObject() : tc;
    if (isStudentUser && obj.hidden) {
      return {
        ...obj,
        error: '',
        input: '[Hidden Test Case]',
        expectedOutput: '[Hidden]',
        actualOutput: obj.passed ? '[Hidden - Passed]' : '[Hidden - Failed]'
      };
    }
    return obj;
  });
};

async function canUserAccessQuestion(user, question) {
  if (!question) return false;
  const userRole = user.accountRole || user.role || 'STUDENT';
  if (userRole === 'ADMIN') return true;
  if (question.isPublished) return true;
  if (question.accessType === 'LINK_ONLY' || question.accessType === 'JUDGE_READY') {
    if (question.isRepositoryQuestion && !question.companyId) return true;
  }

  const userId = String(user._id || user.id);
  const isOwner = String(question.companyId?._id || question.companyId || question.createdBy?._id || question.createdBy) === userId;
  if (isOwner) return true;

  if (question.interview) {
    const interview = await Interview.findById(question.interview).select('participants createdBy').lean();
    if (interview) {
      if (String(interview.createdBy) === userId) return true;
      if ((interview.participants || []).some((p) => String(p.user?._id || p.user) === userId)) return true;
    }
  }
  return false;
}

const MAX_RUN_CASES = 3;

/**
 * "Run Code": with custom input the code runs on that input; otherwise it runs on the question's visible test cases.
 */
async function executeAdHocCode({ user, sourceCode, languageId, stdin = '', questionId = null }) {
  let question = null;
  if (questionId && mongoose.Types.ObjectId.isValid(questionId)) {
    question = await Question.findById(questionId).lean();
    if (question && !(await canUserAccessQuestion(user, question))) {
      throw new ForbiddenError('You are not authorized to run code for this question.');
    }
  }

  // Rooms created without test cases never compare output against expected values, not even examples.
  let evaluationDisabled = false;
  if (question?.interview) {
    const room = await Interview.findById(question.interview)
      .select('title description isCodingRoom mockMode participants collabRoom')
      .lean();
    evaluationDisabled = resolveCollabConfig(room)?.evaluationMode === EVALUATION_MODES.NONE;
  }

  const execution = prepareExecution({ sourceCode, languageId, question });
  const cases = String(stdin || '').trim() || evaluationDisabled
    ? []
    : resolveAuthoritativeTestCases(question, { allowExamplesFallback: true }).filter((tc) => !tc.hidden).slice(0, MAX_RUN_CASES);

  if (cases.length === 0) {
    const result = await executeWithHarness({ execution, languageId, input: stdin, userId: user._id });
    const output = result.returned ? [result.printed, result.answer].filter(Boolean).join('\n') : result.printed;
    const needsInput = execution.wrapped && !result.returned && result.status?.id === 3;
    return { ...result, stdout: output, testResults: [], needsInput };
  }

  const testResults = [];
  let last = null;
  for (const tc of cases) {
    last = await executeWithHarness({ execution, languageId, input: tc.input, userId: user._id });
    testResults.push({
      testCaseId: tc.id,
      input: tc.input ?? '',
      expectedOutput: String(tc.expected ?? '').trim(),
      actualOutput: last.answer,
      printed: last.returned ? last.printed : '',
      passed: last.status?.id === 3 && compareOutputs(last.answer, tc.expected),
      hidden: false,
      executionTime: last.time,
      memory: last.memory,
      error: last.stderr || last.compileOutput || (last.status?.id !== 3 ? last.status?.description : '') || ''
    });
    if (last.status?.id === 6) break;
  }
  return { ...last, testResults, needsInput: false };
}

async function submitInterviewCode({
  user,
  interviewId,
  questionId,
  questionPromptFallback,
  sourceCode,
  languageId,
  languageName,
  idempotencyKey,
  io
}) {
  if (!mongoose.Types.ObjectId.isValid(interviewId)) {
    throw new ValidationError('Invalid interviewId format');
  }

  const studentId = user._id;
  const interview = await Interview.findOne({
    _id: interviewId,
    $or: [{ createdBy: studentId }, { 'participants.user': studentId }]
  }).select('_id participants createdBy status expectedEndsAt roomCode aiMockConfiguration adaptiveTurns title description isCodingRoom mockMode collabRoom p2pRoles').lean();

  if (!interview) {
    throw new ForbiddenError('You are not a participant in this interview.');
  }
  if (user.accountRole !== 'STUDENT') {
    throw new ForbiddenError('Only the interview candidate can submit a solution.');
  }

  const collabConfig = resolveCollabConfig(interview);
  if (collabConfig) {
    if (collabConfig.evaluationMode === EVALUATION_MODES.NONE) {
      throw new ConflictError(
        'This room has no test cases, so formal evaluation is turned off. Use Run to execute your code.',
        'EVALUATION_DISABLED'
      );
    }
    if (collabConfig.sessionType === SESSION_TYPES.PEER_INTERVIEW && collabConfig.candidateUserId !== String(studentId)) {
      throw new ForbiddenError('In a peer interview only the candidate submits solutions.', 'CANDIDATE_ONLY');
    }
  }

  if (isTerminalStatus(interview.status)) {
    throw new ConflictError('Submissions are closed for this interview.');
  }
  if (interview.expectedEndsAt && new Date(interview.expectedEndsAt).getTime() <= Date.now()) {
    throw new ConflictError('Interview time limit has expired; submissions are closed.');
  }

  // Idempotency check scoped cleanly to (studentId, interviewId, key + payloadHash)
  const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : undefined;
  const payloadHash = computeSubmissionPayloadHash({ questionId, languageId, sourceCode });
  if (cleanIdempotencyKey) {
    const existing = await Submission.findOne({
      interviewId,
      studentId,
      idempotencyKey: cleanIdempotencyKey
    }).lean();
    if (existing) {
      const legacyMismatch =
        !existing.idempotencyHash &&
        (existing.sourceCode !== sourceCode ||
          Number(existing.languageId) !== Number(languageId) ||
          String(existing.questionId || '') !== String(questionId || ''));
      if ((existing.idempotencyHash && existing.idempotencyHash !== payloadHash) || legacyMismatch) {
        throw new ConflictError('Idempotency-Key cannot be reused with a different submission payload.');
      }
      return {
        duplicate: true,
        submission: existing,
        safeTestResults: maskTestResultsForRole(existing.testResults, user.accountRole === 'STUDENT')
      };
    }
  }

  let questionDoc = null;
  if (questionId) {
    if (!mongoose.Types.ObjectId.isValid(questionId)) {
      throw new ValidationError('Invalid questionId format');
    }
    questionDoc = await Question.findOne({ _id: questionId, interview: interviewId })
      .select('testCases hiddenTests starterCode prompt')
      .lean();
    if (!questionDoc) {
      throw new ValidationError('Question does not belong to this interview.');
    }
  }

  const casesToRun = resolveAuthoritativeTestCases(questionDoc, { allowExamplesFallback: false });
  if (casesToRun.length === 0) {
    throw new ValidationError('Cannot evaluate code: no authoritative test cases are configured for this question.');
  }

  const execution = prepareExecution({ sourceCode, languageId, question: questionDoc });
  const authoritativeResults = [];
  let hasCompileError = false;
  let totalExecSec = 0;
  let providerFailureCount = 0;
  let lastProviderError = null;

  const isVoice = interview.mockMode === 'VOICE' || interview.aiMockConfiguration?.format === 'VOICE';
  const voiceRun = isVoice ? {} : null;
  let runner = 'Judge0';
  const mockPython = isVoice && Number(languageId) === 71 ? { active: false } : null;
  for (const tc of casesToRun) {
    try {
      const result = await executeWithHarness({ execution, languageId, input: tc.input, userId: studentId, mockPython, voiceRun });
      if (result.provider) runner = result.provider === 'python-wasi' ? 'Python WASI' : result.provider;
      const expected = String(tc.expected ?? '').trim();
      const actual = result.answer;
      const isCompileError = result.status?.id === 6; // warnings also fill compileOutput
      if (isCompileError) hasCompileError = true;

      totalExecSec += parseFloat(result.time || 0) || 0;
      const passed = result.status?.id === 3 && compareOutputs(actual, expected);
      const errorMsg = result.stderr || result.compileOutput || (result.status?.id && result.status?.id !== 3 ? result.status?.description : '') || '';

      authoritativeResults.push({
        testCaseId: tc.id,
        input: tc.input ?? '',
        expectedOutput: expected,
        actualOutput: actual,
        passed,
        hidden: Boolean(tc.hidden),
        executionTime: result.time,
        memory: result.memory,
        error: tc.hidden ? '' : errorMsg
      });
    } catch (e) {
      if (e.isProviderError || e.statusCode === 429 || e.statusCode === 502 || e.statusCode === 503 || e.statusCode === 504) {
        providerFailureCount += 1;
        lastProviderError = e;
        break; // Never score a partial run or repeatedly hit an unavailable judge.
      }
      authoritativeResults.push({
        testCaseId: tc.id,
        input: tc.input ?? '',
        expectedOutput: String(tc.expected ?? ''),
        actualOutput: '',
        passed: false,
        hidden: Boolean(tc.hidden),
        error: e.message
      });
    }
  }

  if (providerFailureCount > 0 && lastProviderError) {
    if (lastProviderError.statusCode === 429) {
      throw new RateLimitError(lastProviderError.message);
    }
    throw new ServiceUnavailableError(
      lastProviderError.message || 'Code execution service is temporarily unavailable.',
      lastProviderError.code || 'JUDGE0_UNAVAILABLE'
    );
  }

  // Server-authoritative scoring: 70% correctness + 20% quality + 10% efficiency (when AI/metrics available)
  const passedCount = authoritativeResults.filter((t) => t.passed).length;
  const correctnessScore = Math.round((passedCount / authoritativeResults.length) * 100);

  let generatedAiFeedback = {};
  let aiFeedbackStatus = 'UNAVAILABLE';
  try {
    const aiResponse = await fetch(`${AI_MONITORING_URL}/api/ai/coding-evaluation`, {
      method: 'POST',
      headers: getAiServiceHeaders(),
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        question: questionDoc?.prompt || questionPromptFallback || 'Evaluate the submitted coding solution based on its implementation and test results.',
        sourceCode,
        language: languageName || 'javascript',
        // Never send hidden inputs/expected outputs to external LLM if not needed; send masked summary for hidden cases
        testResults: maskTestResultsForRole(authoritativeResults, true)
      })
    });

    if (aiResponse.ok) {
      const aiResult = await aiResponse.json();
      if (aiResult.success && aiResult.data?.aiFeedback) {
        generatedAiFeedback = aiResult.data.aiFeedback;
        aiFeedbackStatus = 'COMPLETED';
      }
    }
  } catch (_) {}

  let score = correctnessScore;
  let status = 'FAILED';
  if (hasCompileError) {
    status = 'ERROR';
    score = 0;
  } else if (correctnessScore === 100) {
    status = 'PASSED';
  } else if (correctnessScore > 0) {
    status = 'PARTIAL';
  }

  const avgExecSec = authoritativeResults.length ? totalExecSec / authoritativeResults.length : 0;
  const efficiencyScore = runner !== 'Judge0' ? null : hasCompileError ? 0 : Math.max(0, Math.min(100, Math.round(100 - avgExecSec * 25)));

  let submission;
  try {
    submission = await Submission.create({
      interviewId,
      questionId: questionId || null,
      studentId,
      idempotencyKey: cleanIdempotencyKey,
      idempotencyHash: cleanIdempotencyKey ? payloadHash : undefined,
      sourceCode,
      languageId: Number(languageId),
      languageName: languageName || 'javascript',
      status,
      score,
      codingMetrics: {
        correctnessScore,
        codeQualityScore: generatedAiFeedback?.codeQualityScore ?? null,
        efficiencyScore
      },
      testResults: authoritativeResults,
      aiFeedback: generatedAiFeedback,
      aiFeedbackStatus
    });
  } catch (createErr) {
    if (createErr?.code === 11000 && cleanIdempotencyKey) {
      const winner = await Submission.findOne({ interviewId, studentId, idempotencyKey: cleanIdempotencyKey }).lean();
      if (winner) {
        if (winner.idempotencyHash && winner.idempotencyHash !== payloadHash) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different submission payload.');
        }
        return {
          duplicate: true,
          submission: winner,
          safeTestResults: maskTestResultsForRole(winner.testResults, user.accountRole === 'STUDENT')
        };
      }
    }
    throw createErr;
  }

  // Trigger contextual AI follow-up asynchronously for mock sessions
  setImmediate(async () => {
    try {
      const interviewDoc = await Interview.findById(interviewId).lean();
      if (!interviewDoc) return;
      const followUpSetting = interviewDoc.aiMockConfiguration?.followUpDepth || 'MODERATE';
      if (followUpSetting === 'DISABLED') return;

      const failedCases = authoritativeResults.filter((t) => !t.passed);
      let candidateCodeContext = `[Candidate Code in ${languageName || 'javascript'}]:\n${sourceCode.slice(0, 1500)}\n\n[Test Results: ${passedCount}/${authoritativeResults.length} Passed]`;
      if (failedCases.length > 0 && !failedCases[0].hidden) {
        candidateCodeContext += `\nFailed case: Input: ${failedCases[0].input || 'sample'}, Expected: ${failedCases[0].expectedOutput}, Got: ${failedCases[0].actualOutput || failedCases[0].error || 'error'}`;
      }

      const historyTurns = (interviewDoc.adaptiveTurns || []).slice(-4).map((t) => ({
        question: t.question,
        candidateAnswer: t.candidateAnswer,
        technicalScore: t.technicalScore,
        communicationScore: t.communicationScore,
        summary: t.summary
      }));

      const aiAssistantRes = await fetch(`${AI_MONITORING_URL}/api/ai/interview-assistant`, {
        method: 'POST',
        headers: getAiServiceHeaders(),
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          currentQuestion: questionDoc?.prompt || questionPromptFallback || 'Coding Problem',
          candidateAnswer: candidateCodeContext,
          expectedKeywords: ['algorithm', 'time complexity', 'edge case', 'optimization'],
          interviewType: 'CODING',
          difficulty: status === 'PASSED' ? 'HARD' : 'MEDIUM',
          previousTurns: historyTurns
        })
      });

      if (aiAssistantRes.ok) {
        const assistantData = await aiAssistantRes.json();
        const assistant = assistantData.data?.assistant;
        if (assistant?.action === 'FOLLOW_UP' && assistant?.message && io && interviewDoc.roomCode) {
          io.to(interviewDoc.roomCode).emit('question:followup:received', {
            question: assistant.message,
            difficulty: assistant.nextDifficulty || 'MEDIUM',
            pushedBy: 'AI Interviewer',
            reason: assistant.reason || 'Code submission analysis',
            timestamp: new Date().toISOString()
          });
        }
      }
    } catch (_) {}
  });

  return {
    duplicate: false,
    runner,
    submission,
    safeTestResults: maskTestResultsForRole(submission.testResults, user.accountRole === 'STUDENT')
  };
}

async function runPractice({ user, sourceCode, languageId, stdin, questionId }) {
  let question = null;
  if (questionId) {
    if (!mongoose.Types.ObjectId.isValid(questionId)) {
      throw new ValidationError('Invalid question ID format');
    }
    question = await Question.findById(questionId).lean();
    if (!question) throw new NotFoundError('Question not found');
    const allowed = await canUserAccessQuestion(user, question);
    if (!allowed) throw new ForbiddenError('You are not authorized to practice this question.');
  }

  const execution = prepareExecution({ sourceCode, languageId, question });
  const result = await executeWithHarness({ execution, languageId, input: stdin, userId: user._id });
  return { ...result, stdout: result.returned ? [result.printed, result.answer].filter(Boolean).join('\n') : result.stdout };
}

async function submitPractice({ user, questionId, sourceCode, languageId, languageName, idempotencyKey }) {
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    throw new ValidationError('Invalid question ID format');
  }

  const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : undefined;
  const payloadHash = computeSubmissionPayloadHash({ questionId, languageId, sourceCode });
  if (cleanIdempotencyKey) {
    const existing = await PracticeSubmission.findOne({
      studentId: user._id,
      questionId,
      idempotencyKey: cleanIdempotencyKey
    }).lean();
    if (existing) {
      if (existing.idempotencyHash && existing.idempotencyHash !== payloadHash) {
        throw new ConflictError('Idempotency-Key cannot be reused with a different practice submission payload.');
      }
      return {
        duplicate: true,
        submission: existing,
        score: existing.score,
        status: existing.status,
        testResults: existing.testResults || [],
        passedCount: (existing.testResults || []).filter((t) => t.passed).length,
        totalCount: (existing.testResults || []).length
      };
    }
  }

  const question = await Question.findById(questionId).lean();
  if (!question) throw new NotFoundError('Question not found');

  const allowed = await canUserAccessQuestion(user, question);
  if (!allowed) throw new ForbiddenError('You are not authorized to submit practice for this question.');

  const testCasesToRun = resolveAuthoritativeTestCases(question, { allowExamplesFallback: true });
  if (testCasesToRun.length === 0) {
    throw new ValidationError('Cannot evaluate code: no authoritative test cases or examples are configured for this question.');
  }

  const testResults = [];
  let totalTime = 0;
  let maxMemory = 0;
  let hasCompileError = false;
  let providerFailureCount = 0;
  let lastProviderError = null;

  const execution = prepareExecution({ sourceCode, languageId, question });

  for (const tc of testCasesToRun) {
    try {
      const result = await executeWithHarness({ execution, languageId, input: tc.input, userId: user._id });
      totalTime += parseFloat(result.time || 0) || 0;
      maxMemory = Math.max(maxMemory, result.memory || 0);

      const expected = String(tc.expected || '').trim();
      const actual = result.answer;
      if (result.status?.id === 6) hasCompileError = true;
      const passed = result.status?.id === 3 && compareOutputs(actual, expected);
      const errorMsg = result.stderr || result.compileOutput || (result.status?.id && result.status?.id !== 3 ? result.status?.description : '') || '';

      testResults.push({
        testCaseId: tc.id,
        input: tc.hidden ? '[Hidden Test Case]' : tc.input,
        expectedOutput: tc.hidden ? '[Hidden]' : expected,
        actualOutput: tc.hidden ? (passed ? '[Hidden - Passed]' : '[Hidden - Failed]') : actual,
        passed,
        hidden: Boolean(tc.hidden),
        executionTime: result.time,
        memory: result.memory,
        error: tc.hidden ? '' : errorMsg
      });
    } catch (e) {
      if (e.isProviderError || e.statusCode === 429 || e.statusCode === 502 || e.statusCode === 503 || e.statusCode === 504) {
        providerFailureCount += 1;
        lastProviderError = e;
      }
      testResults.push({
        testCaseId: tc.id,
        input: tc.hidden ? '[Hidden Test Case]' : tc.input,
        expectedOutput: tc.hidden ? '[Hidden]' : tc.expected,
        actualOutput: '',
        passed: false,
        hidden: Boolean(tc.hidden),
        error: e.message
      });
    }
  }

  if (providerFailureCount > 0 && lastProviderError) {
    if (lastProviderError.statusCode === 429) {
      throw new RateLimitError(lastProviderError.message);
    }
    throw new ServiceUnavailableError(
      lastProviderError.message || 'Code execution service is temporarily unavailable.',
      lastProviderError.code || 'JUDGE0_UNAVAILABLE'
    );
  }

  const passedCount = testResults.filter((t) => t.passed).length;
  let score = testResults.length > 0 ? Math.round((passedCount / testResults.length) * 100) : 0;
  let status = 'FAILED';
  if (hasCompileError && passedCount === 0) {
    status = 'ERROR';
    score = 0;
  } else if (score === 100) {
    status = 'PASSED';
  } else if (score > 0) {
    status = 'PARTIAL';
  }

  let submission;
  try {
    submission = await PracticeSubmission.create({
      studentId: user._id,
      questionId: question._id,
      idempotencyKey: cleanIdempotencyKey,
      idempotencyHash: cleanIdempotencyKey ? payloadHash : undefined,
      sourceCode,
      languageId: Number(languageId),
      languageName: languageName || 'javascript',
      status,
      score,
      testResults,
      executionTime: totalTime.toFixed(3),
      memory: maxMemory
    });
  } catch (createErr) {
    if (createErr?.code === 11000 && cleanIdempotencyKey) {
      const winner = await PracticeSubmission.findOne({
        studentId: user._id,
        questionId,
        idempotencyKey: cleanIdempotencyKey
      }).lean();
      if (winner) {
        if (winner.idempotencyHash && winner.idempotencyHash !== payloadHash) {
          throw new ConflictError('Idempotency-Key cannot be reused with a different practice submission payload.');
        }
        return {
          duplicate: true,
          submission: winner,
          score: winner.score,
          status: winner.status,
          testResults: winner.testResults || [],
          passedCount: (winner.testResults || []).filter((t) => t.passed).length,
          totalCount: (winner.testResults || []).length
        };
      }
    }
    throw createErr;
  }

  try {
    const existingProgress = await QuestionProgress.findOne({ userId: user._id, questionId: question._id }).lean();
    const newStatus = existingProgress?.status === 'SOLVED' || status === 'PASSED' ? 'SOLVED' : 'ATTEMPTED';

    await QuestionProgress.findOneAndUpdate(
      { userId: user._id, questionId: question._id },
      {
        $set: { status: newStatus, lastSubmittedAt: new Date(), lastLanguage: languageName || 'javascript' },
        $max: { bestScore: score, bestMemory: maxMemory },
        $inc: { submissionsCount: 1 }
      },
      { upsert: true, new: true }
    );
  } catch (_) {}

  return {
    submission,
    score,
    status,
    testResults,
    passedCount,
    totalCount: testResults.length
  };
}

module.exports = {
  compareOutputs,
  resolveAuthoritativeTestCases,
  maskTestResultsForRole,
  discoverSupportedLanguages,
  executeAdHocCode,
  submitInterviewCode,
  runPractice,
  submitPractice
};
