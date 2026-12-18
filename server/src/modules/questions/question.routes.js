const express = require('express');
const {
  createQuestion,
  updateQuestion,
  togglePublishQuestion,
  assignQuestionToInterview,
  getQuestionsByInterview,
  getQuestionById,
  deleteQuestion,
  getQuestionLibrary,
  getPracticeQuestions,
  generateQuestionsWithAI,
  bulkCreateQuestions,
  getCompaniesForPractice,
  updateReviewStatus,
  updateCandidateProgress,
  getAiAssist
} = require('./question.controller');

const authMiddleware = require('../../shared/middlewares/auth.middleware');
const authorizeRoles = require('../../shared/middlewares/role.middleware');
const { aiRateLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');
const {
  createQuestionSchema,
  generateAiQuestionsSchema,
  assignQuestionSchema,
  reviewStatusSchema,
  progressUpdateSchema,
  aiAssistSchema
} = require('./question.validation');

const router = express.Router();

router.use(authMiddleware);

router.post('/', authorizeRoles('COMPANY', 'ADMIN'), validateBody(createQuestionSchema), createQuestion);
router.put('/:id', authorizeRoles('COMPANY', 'ADMIN'), updateQuestion);
router.patch('/:id/publish', authorizeRoles('COMPANY', 'ADMIN'), togglePublishQuestion);
router.patch('/:id/review-status', authorizeRoles('COMPANY', 'ADMIN'), validateBody(reviewStatusSchema), updateReviewStatus);
router.post('/assign-to-interview', authorizeRoles('COMPANY', 'ADMIN'), validateBody(assignQuestionSchema), assignQuestionToInterview);
router.post('/generate-ai', authorizeRoles('COMPANY', 'ADMIN'), aiRateLimiter, dailyQuotaMiddleware('AI'), validateBody(generateAiQuestionsSchema), generateQuestionsWithAI);
router.post('/bulk', authorizeRoles('COMPANY', 'ADMIN'), bulkCreateQuestions);
router.get('/library', authorizeRoles('COMPANY', 'ADMIN'), getQuestionLibrary);
router.delete('/:id', authorizeRoles('COMPANY', 'ADMIN'), deleteQuestion);

router.get('/practice', getPracticeQuestions);
router.get('/companies', getCompaniesForPractice);
router.get('/interview/:interviewId', getQuestionsByInterview);
router.post('/:id/progress', validateBody(progressUpdateSchema), updateCandidateProgress);
router.post('/:id/ai-assist', aiRateLimiter, dailyQuotaMiddleware('AI'), validateBody(aiAssistSchema), getAiAssist);
router.get('/:id', getQuestionById);

module.exports = router;
