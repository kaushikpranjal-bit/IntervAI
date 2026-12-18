const express = require('express');
const router = express.Router();
const {
  createInterview,
  getInterviews,
  getInterviewById,
  getInterviewByRoomCode,
  joinInterviewByCode,
  startInterview,
  admitCandidate,
  inviteCandidate,
  remindCandidate,
  getTemplates,
  getIceServers,
  getChatHistory,
  completeInterview,
  getDashboardSummary,
  getStudents,
  getAnalytics,
  recordAdaptiveTurn,
  updateNotes,
  saveResumeProfile,
  getReport,
  generateReport,
  uploadResumeFile,
  getResumeProfile,
  downloadInterviewResume,
  attachProfileResume,
  generateResumeQuestions,
  swapP2PRoles,
  removeRoomParticipant,
  saveSystemDesignState,
  getSystemDesignState,
  submitSystemDesign,
  getSystemDesignEvaluation,
  createMockInterview,
  createP2PInterview,
  textSubmit,
  getAnswers,
  getAnswerById,
  cancelInterview,
  generateHint,
  updateCurrentQuestion,
  rescheduleInterview,
  adjustReportScore,
  submitCandidateFeedback,
  retryFailedEvaluations
} = require('./interview.controller');
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const authorizeRoles = require('../../shared/middlewares/role.middleware');
const { aiRateLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');
const {
  createInterviewSchema,
  joinInterviewSchema,
  inviteCandidateSchema,
  textSubmitSchema,
  systemDesignStateSchema,
  updateNotesSchema,
  rescheduleInterviewSchema,
  adjustReportScoreSchema,
  candidateFeedbackSchema
} = require('./interview.validation');

const multer = require('multer');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

router.use(authMiddleware);

router.get('/ice-servers', getIceServers);
router.post('/', authorizeRoles('COMPANY', 'ADMIN'), validateBody(createInterviewSchema), createInterview);
router.get('/templates', authorizeRoles('COMPANY', 'ADMIN'), getTemplates);
router.get('/dashboard-summary', authorizeRoles('COMPANY', 'ADMIN'), getDashboardSummary);
router.get('/students', authorizeRoles('COMPANY', 'ADMIN'), getStudents);
router.get('/analytics', authorizeRoles('COMPANY', 'ADMIN'), getAnalytics);
router.get('/', getInterviews);
router.get('/room/:roomCode', getInterviewByRoomCode);
router.post('/join', validateBody(joinInterviewSchema), joinInterviewByCode);
router.post('/mock', aiRateLimiter, dailyQuotaMiddleware('AI'), createMockInterview);
router.post('/p2p', createP2PInterview);
router.post('/:id/report/generate', generateReport);
router.patch('/:id/report/adjust', authorizeRoles('COMPANY', 'ADMIN'), validateBody(adjustReportScoreSchema), adjustReportScore);
router.get('/:id/report', getReport);
router.post('/:id/evaluations/retry', authorizeRoles('COMPANY', 'ADMIN'), aiRateLimiter, retryFailedEvaluations);
router.post('/:id/feedback', validateBody(candidateFeedbackSchema), submitCandidateFeedback);
router.patch('/:id/reschedule', authorizeRoles('COMPANY', 'ADMIN'), validateBody(rescheduleInterviewSchema), rescheduleInterview);
router.get('/:id/chat', getChatHistory);
router.post('/:id/invite', authorizeRoles('COMPANY', 'ADMIN'), validateBody(inviteCandidateSchema), inviteCandidate);
router.post('/:id/remind', authorizeRoles('COMPANY', 'ADMIN'), remindCandidate);
router.post('/:id/admit', authorizeRoles('COMPANY', 'ADMIN'), admitCandidate);
router.post('/:id/adaptive-turn', recordAdaptiveTurn);
router.post('/:id/text-submit', validateBody(textSubmitSchema), textSubmit);
router.get('/:id/answers', getAnswers);
router.get('/:id/answers/:answerId', getAnswerById);
router.put('/:id/notes', authorizeRoles('COMPANY', 'ADMIN'), validateBody(updateNotesSchema), updateNotes);
router.put('/:id/resume', saveResumeProfile);

// Resume upload & AI Generation routes
router.post('/:id/resume/upload', upload.single('resume'), uploadResumeFile);
router.post('/:id/resume/attach-profile', attachProfileResume);
router.get('/:id/resume', getResumeProfile);
router.get('/:id/resume/download', downloadInterviewResume);
router.post('/:id/resume/generate-questions', authorizeRoles('COMPANY', 'ADMIN'), aiRateLimiter, dailyQuotaMiddleware('AI'), generateResumeQuestions);

// P2P & Group Room controls
router.post('/:id/p2p/swap-roles', swapP2PRoles);
router.post('/:id/room/kick', removeRoomParticipant);

// System Design routes
router.post('/:id/system-design/state', validateBody(systemDesignStateSchema), saveSystemDesignState);
router.get('/:id/system-design/state', getSystemDesignState);
router.post('/:id/system-design/submit', aiRateLimiter, dailyQuotaMiddleware('AI'), validateBody(systemDesignStateSchema), submitSystemDesign);
router.get('/:id/system-design/evaluation', getSystemDesignEvaluation);

router.post('/:id/hint', aiRateLimiter, dailyQuotaMiddleware('AI'), generateHint);
router.post('/:id/progress', updateCurrentQuestion);

router.post('/:id/start', startInterview);
router.post('/:id/complete', completeInterview);
router.post('/:id/cancel', cancelInterview);
router.get('/:id', getInterviewById);

module.exports = router;
