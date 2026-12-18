const { z } = require('zod');

const createQuestionSchema = z.object({
  title: z.string().trim().max(200).optional(),
  interview: z.string().optional().nullable(),
  interviewId: z.string().optional().nullable(),
  source: z.enum(['MANUAL', 'AI', 'AI_GENERATED', 'FALLBACK', 'CURATED']).optional(),
  sourceName: z.string().max(120).optional(),
  sourceUrl: z.string().max(500).optional(),
  licenseStatus: z.enum(['ATTRIBUTION_LINK', 'ORIGINAL', 'OPEN_SOURCE']).optional(),
  accessType: z.enum(['LINK_ONLY', 'JUDGE_READY']).optional(),
  isJudgeReady: z.boolean().optional(),
  reviewStatus: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED']).optional(),
  type: z.enum(['CODING', 'MCQ', 'TEXT', 'THEORY', 'SYSTEM_DESIGN']),
  prompt: z.string().trim().min(3, 'Question prompt must be at least 3 characters').max(15000),
  topic: z.string().trim().max(120).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  order: z.coerce.number().int().min(1).optional(),
  isPublished: z.boolean().optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  options: z.array(z.any()).max(10).optional(),
  correctOptionIndex: z.coerce.number().int().min(0).optional(),
  expectedKeywords: z.array(z.string().max(120)).max(50).optional(),
  constraints: z.array(z.string().max(500)).max(30).optional(),
  examples: z.array(z.any()).max(20).optional(),
  testCases: z.array(z.any()).max(100).optional(),
  starterCode: z.string().max(30000).optional(),
  driverCode: z.string().max(30000).optional(),
  referenceSolution: z.string().max(30000).optional(),
  solution: z.string().max(30000).optional(),
  hiddenTests: z.array(z.any()).max(100).optional(),
  initialCanvasState: z.any().optional(),
  timeLimitSeconds: z.coerce.number().int().min(30).max(10800).nullable().optional(),
  rubric: z.any().optional()
});

const generateAiQuestionsSchema = z.object({
  role: z.string().trim().min(1, 'role is required').max(150),
  skills: z.array(z.string().trim().min(1).max(80)).min(1, 'At least one skill is required').max(20),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
  type: z.enum(['CODING', 'MCQ', 'TEXT', 'THEORY', 'SYSTEM_DESIGN']).optional().default('CODING'),
  numberOfQuestions: z.coerce.number().int().min(1).max(10).optional().default(1),
  interviewId: z.string().optional().nullable(),
  save: z.boolean().optional().default(false),
  mode: z.string().optional()
});

const assignQuestionSchema = z.object({
  questionId: z.string().min(1, 'questionId is required'),
  interviewId: z.string().min(1, 'interviewId is required')
});

const reviewStatusSchema = z.object({
  reviewStatus: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED'])
});

const progressUpdateSchema = z.object({
  status: z.enum(['SOLVED', 'ATTEMPTED', 'UNSOLVED'])
});

const aiAssistSchema = z.object({
  type: z.enum(['EXPLAIN', 'HINT', 'APPROACH', 'COMPLEXITY', 'CODE_ERROR']),
  hintLevel: z.coerce.number().int().min(1).max(3).optional().default(1),
  currentCode: z.string().max(30000).optional(),
  errorMessage: z.string().max(5000).optional()
});

module.exports = {
  createQuestionSchema,
  generateAiQuestionsSchema,
  assignQuestionSchema,
  reviewStatusSchema,
  progressUpdateSchema,
  aiAssistSchema
};
