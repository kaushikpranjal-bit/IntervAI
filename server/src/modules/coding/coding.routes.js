const express = require('express');
const router = express.Router();

const {
  runCode,
  submitCode,
  getSupportedLanguages,
  getSubmissionsByInterview,
  runPracticeCode,
  submitPracticeCode,
  getPracticeSubmissions
} = require('./coding.controller');

const authMiddleware = require('../../shared/middlewares/auth.middleware');
const { executionLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');
const {
  runCodeSchema,
  submitCodeSchema,
  runPracticeSchema,
  submitPracticeSchema
} = require('./coding.validation');

router.get('/languages', getSupportedLanguages);
router.post('/run', authMiddleware, executionLimiter, dailyQuotaMiddleware('CODING'), validateBody(runCodeSchema), runCode);
router.post('/submit', authMiddleware, executionLimiter, dailyQuotaMiddleware('CODING'), validateBody(submitCodeSchema), submitCode);
router.get('/submissions/:interviewId', authMiddleware, getSubmissionsByInterview);

// Practice Coding Endpoints — also strictly rate-limited
router.post('/practice/run', authMiddleware, executionLimiter, dailyQuotaMiddleware('CODING'), validateBody(runPracticeSchema), runPracticeCode);
router.post('/practice/submit', authMiddleware, executionLimiter, dailyQuotaMiddleware('CODING'), validateBody(submitPracticeSchema), submitPracticeCode);
router.get('/practice/submissions', authMiddleware, getPracticeSubmissions);
router.get('/practice/submissions/:questionId', authMiddleware, getPracticeSubmissions);

module.exports = router;
