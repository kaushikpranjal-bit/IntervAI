const express = require('express');
const { z } = require('zod');
const router = express.Router();

const { interviewAssistant } = require('./ai.controller');
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const { aiRateLimiter, dailyQuotaMiddleware } = require('../../shared/middlewares/rateLimit.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');

const interviewAssistantSchema = z.object({
  currentQuestion: z.string().trim().min(1, 'currentQuestion is required').max(10000),
  candidateAnswer: z.string().trim().min(1, 'candidateAnswer is required').max(20000),
  expectedKeywords: z.array(z.string().max(120)).max(50).optional().default([]),
  interviewType: z.enum(['TEXT', 'MCQ', 'CODING', 'SYSTEM_DESIGN', 'TECHNICAL', 'THEORY', 'HR', 'MIXED']).optional().default('TEXT'),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
  previousTurns: z.array(z.any()).max(30).optional().default([])
});

router.post(
  '/interview-assistant',
  authMiddleware,
  aiRateLimiter,
  dailyQuotaMiddleware('AI'),
  validateBody(interviewAssistantSchema),
  interviewAssistant
);

module.exports = router;
