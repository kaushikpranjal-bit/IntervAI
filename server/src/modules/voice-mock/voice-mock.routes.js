const express = require('express');
const { z } = require('zod');
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const authorizeRoles = require('../../shared/middlewares/role.middleware');
const { aiRateLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');
const service = require('./voice-mock.service');
const logger = require('../../shared/utilities/logger');
const { TOPICS, LANGUAGES, LIMITS } = require('./voice-mock.config');

const router = express.Router();

const createSchema = z.object({
  topics: z.array(z.string().trim().min(1).max(80)).min(1, 'Choose at least one topic.').max(LIMITS.maxTopics),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
  durationMinutes: z.coerce.number().int().min(LIMITS.minDuration).max(LIMITS.maxDuration).default(30),
  questionCount: z.coerce.number().int().min(LIMITS.minQuestions).max(LIMITS.maxQuestions).default(5),
  codingQuestions: z.coerce.number().int().min(0).max(LIMITS.maxCodingQuestions).default(0),
  language: z.enum(LANGUAGES).default('javascript'),
  useResume: z.boolean().default(false),
  resumeId: z.string().max(64).optional(),
  followUpDepth: z.enum(['NONE', 'MODERATE', 'DEEP']).default('MODERATE')
});

const answerSchema = z.object({
  turnId: z.string().min(1).max(64),
  answer: z.string().max(12000).default(''),
  code: z.string().max(20000).optional(),
  inputMode: z.enum(['VOICE', 'TEXT', 'MIXED']).default('TEXT')
});

const turnSchema = z.object({ turnId: z.string().min(1).max(64) });
const finishSchema = z.object({ reason: z.enum(['COMPLETED', 'ENDED_EARLY', 'TIME_UP']).default('ENDED_EARLY') });

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof service.VoiceMockError) {
      return sendError(res, err.statusCode, err.message, err.code ? [{ code: err.code }] : null);
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return sendError(res, err.statusCode, err.message);
    }
    logger.error('voice_mock_error', { path: req.path, message: err.message, stack: err.stack });
    return sendError(res, 500, 'Something went wrong with this interview. Please try again.');
  }
};

const sessionResponse = async (res, status, message, interview, extra = {}) =>
  sendSuccess(res, status, message, { session: await service.toClientSession(interview), ...extra });

router.use(authMiddleware);
router.use(authorizeRoles('STUDENT'));

router.get('/options', (req, res) => sendSuccess(res, 200, 'Voice interview options', { topics: TOPICS, languages: LANGUAGES, limits: LIMITS }));

router.post('/', aiRateLimiter, dailyQuotaMiddleware('AI'), validateBody(createSchema), handle(async (req, res) => {
  const interview = await service.createVoiceMock({ user: req.user, body: req.body });
  return sessionResponse(res, 201, 'Interview ready', interview);
}));

router.get('/:id', handle(async (req, res) => {
  const interview = await service.getSession({ user: req.user, id: req.params.id });
  return sessionResponse(res, 200, 'Interview session', interview);
}));

router.post('/:id/start', handle(async (req, res) => {
  const interview = await service.startVoiceMock({ user: req.user, id: req.params.id });
  return sessionResponse(res, 200, 'Interview started', interview);
}));

// Each answer is one AI call: per-minute limit here, daily quota counted inside the service so an
// answer is still saved when the quota is used up
router.post('/:id/answer', aiRateLimiter, validateBody(answerSchema), handle(async (req, res) => {
  const { interview, outcome } = await service.submitAnswer({ user: req.user, id: req.params.id, ...req.body });
  return sessionResponse(res, 200, outcome.message, interview, { outcome });
}));

router.post('/:id/skip', validateBody(turnSchema), handle(async (req, res) => {
  const { interview, outcome } = await service.skipTurn({ user: req.user, id: req.params.id, turnId: req.body.turnId });
  return sessionResponse(res, 200, 'Question skipped', interview, { outcome });
}));

router.post('/:id/finish', aiRateLimiter, validateBody(finishSchema), handle(async (req, res) => {
  const interview = await service.finishVoiceMock({ user: req.user, id: req.params.id, reason: req.body.reason, io: req.app.get('io') });
  return sessionResponse(res, 200, 'Interview finished', interview);
}));

module.exports = router;
