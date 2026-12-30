const mongoose = require('mongoose');
const Submission = require('./submission.model');
const PracticeSubmission = require('./practice-submission.model');
const Interview = require('../interviews/interview.model');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');
const codingService = require('./coding.service');

const runCode = async (req, res, next) => {
  try {
    const { sourceCode, languageId, stdin, questionId } = req.body;
    const result = await codingService.executeAdHocCode({
      sourceCode,
      languageId,
      stdin,
      questionId,
      user: req.user
    });
    return sendSuccess(res, 200, 'Code executed successfully', result);
  } catch (error) {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 600) {
      return sendError(res, error.statusCode, error.message);
    }
    return sendError(res, 503, `Execution server unavailable: ${error.message}`);
  }
};

const submitCode = async (req, res, next) => {
  try {
    const idempotencyKey = req.headers?.['idempotency-key'] || req.body?.idempotencyKey;
    const { submission, safeTestResults, duplicate, runner } = await codingService.submitInterviewCode({
      user: req.user,
      interviewId: req.body.interviewId,
      questionId: req.body.questionId,
      questionPromptFallback: req.body.question,
      sourceCode: req.body.sourceCode,
      languageId: req.body.languageId,
      languageName: req.body.languageName,
      idempotencyKey,
      io: req.app.get('io')
    });

    return sendSuccess(
      res,
      duplicate ? 200 : 201,
      duplicate ? 'Duplicate submission detected; returning existing evaluation' : 'Code submission saved successfully',
      {
        submissionId: submission._id,
        runner,
        interviewId: submission.interviewId,
        questionId: submission.questionId,
        studentId: submission.studentId,
        sourceCode: submission.sourceCode,
        languageId: submission.languageId,
        status: submission.status,
        score: submission.score,
        codingMetrics: submission.codingMetrics,
        testResults: safeTestResults,
        aiFeedback: submission.aiFeedback,
        aiFeedbackStatus: submission.aiFeedbackStatus,
        submittedAt: submission.submittedAt
      }
    );
  } catch (error) {
    return next(error);
  }
};

const getSupportedLanguages = async (req, res) => {
  const languages = await codingService.discoverSupportedLanguages();
  return sendSuccess(res, 200, 'Supported languages retrieved', { languages });
};

const getSubmissionsByInterview = async (req, res) => {
  try {
    const { interviewId } = req.params;
    if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Valid interviewId is required');
    }

    const interview = await Interview.findOne({
      _id: interviewId,
      $or: [{ createdBy: req.user._id }, { 'participants.user': req.user._id }]
    }).select('_id').lean();
    if (!interview && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'You are not a participant in this interview.');
    }

    const isStudentUser = req.user.accountRole === 'STUDENT';
    const rawSubmissions = await Submission.find(
      isStudentUser ? { interviewId, studentId: req.user._id } : { interviewId }
    )
      .sort({ submittedAt: -1 })
      .lean();

    const submissions = rawSubmissions.map((sub) => ({
      ...sub,
      testResults: codingService.maskTestResultsForRole(sub.testResults, isStudentUser)
    }));

    return sendSuccess(res, 200, 'Submission history fetched successfully', {
      submissions,
      count: submissions.length
    });
  } catch (error) {
    return sendError(res, 500, `Failed to fetch submission history: ${error.message}`);
  }
};

const runPracticeCode = async (req, res, next) => {
  try {
    const result = await codingService.runPractice({
      user: req.user,
      sourceCode: req.body.sourceCode,
      languageId: req.body.languageId,
      stdin: req.body.stdin,
      questionId: req.body.questionId
    });
    return sendSuccess(res, 200, 'Practice code executed successfully', result);
  } catch (error) {
    if (error.statusCode) return next(error);
    return sendError(res, 500, `Practice execution error: ${error.message}`);
  }
};

const submitPracticeCode = async (req, res, next) => {
  try {
    const idempotencyKey = req.headers?.['idempotency-key'] || req.body?.idempotencyKey;
    const result = await codingService.submitPractice({
      user: req.user,
      questionId: req.body.questionId,
      sourceCode: req.body.sourceCode,
      languageId: req.body.languageId,
      languageName: req.body.languageName,
      idempotencyKey
    });
    return sendSuccess(
      res,
      result.duplicate ? 200 : 200,
      result.duplicate ? 'Duplicate practice submission detected; returning existing evaluation' : 'Practice submission evaluated successfully',
      result
    );
  } catch (error) {
    if (error.statusCode) return next(error);
    return sendError(res, 500, `Practice submission failed: ${error.message}`);
  }
};

const getPracticeSubmissions = async (req, res) => {
  try {
    const { questionId } = req.params;
    const query = { studentId: req.user._id };

    if (questionId) {
      if (!mongoose.Types.ObjectId.isValid(questionId)) {
        return sendError(res, 400, 'Invalid question ID format');
      }
      query.questionId = questionId;
    }

    const submissions = await PracticeSubmission.find(query)
      .populate('questionId', 'title topic difficulty type')
      .sort({ createdAt: -1 })
      .limit(questionId ? 10 : 25)
      .lean();

    return sendSuccess(res, 200, 'Practice history fetched successfully', {
      submissions,
      count: submissions.length
    });
  } catch (error) {
    return sendError(res, 500, `Failed to fetch practice history: ${error.message}`);
  }
};

module.exports = {
  runCode,
  submitCode,
  getSupportedLanguages,
  getSubmissionsByInterview,
  runPracticeCode,
  submitPracticeCode,
  getPracticeSubmissions,
  compareOutputs: codingService.compareOutputs,
  resolveAuthoritativeTestCases: codingService.resolveAuthoritativeTestCases
};
