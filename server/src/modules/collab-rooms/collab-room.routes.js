const express = require('express');
const { z } = require('zod');
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const authorizeRoles = require('../../shared/middlewares/role.middleware');
const { createRateLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody, validateQuery, validateParams } = require('../../shared/validation/validate.middleware');
const controller = require('./collab-room.controller');
const {
  createCollabRoomSchema,
  listQuerySchema,
  problemIdParamSchema,
  aiProblemSchema,
  aiTestCasesSchema
} = require('./collab-room.validation');

const router = express.Router();

const roomCreationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  keyPrefix: 'collab-create',
  message: 'You are creating rooms too quickly. Please wait a minute.'
});

// Students can reach these, so they are much tighter than the general AI limiter.
const collabAiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.COLLAB_AI_RATE_LIMIT_PER_MIN) || 5,
  keyPrefix: 'collab-ai',
  message: 'Too many AI generation requests. Please wait a minute before trying again.'
});

const objectIdParam = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid room ID.') });

router.use(authMiddleware);

router.get('/', authorizeRoles('STUDENT', 'ADMIN'), controller.listRooms);
router.post('/', authorizeRoles('STUDENT'), roomCreationLimiter, validateBody(createCollabRoomSchema), controller.createRoom);
router.get('/problems', authorizeRoles('STUDENT', 'ADMIN'), validateQuery(listQuerySchema), controller.listProblems);
router.get('/problems/:problemId', authorizeRoles('STUDENT', 'ADMIN'), validateParams(problemIdParamSchema), controller.getProblem);
router.get('/:id/members', validateParams(objectIdParam), controller.getMembers);

// Validation runs before the quota so a malformed request does not use up the user's allowance.
router.post(
  '/ai/problem',
  authorizeRoles('STUDENT'),
  collabAiLimiter,
  validateBody(aiProblemSchema),
  dailyQuotaMiddleware('COLLAB_AI'),
  dailyQuotaMiddleware('AI'),
  controller.generateProblem
);
router.post(
  '/ai/test-cases',
  authorizeRoles('STUDENT'),
  collabAiLimiter,
  validateBody(aiTestCasesSchema),
  dailyQuotaMiddleware('COLLAB_AI'),
  dailyQuotaMiddleware('AI'),
  controller.generateTestCases
);

module.exports = router;
