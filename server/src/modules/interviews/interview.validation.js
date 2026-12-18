const { z } = require('zod');

const createInterviewSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(120),
  description: z.string().max(2000).optional().default(''),
  interviewType: z.enum(['CODING', 'TECHNICAL', 'HR', 'MIXED', 'SYSTEM_DESIGN', 'RESUME']).optional().default('TECHNICAL'),
  durationMinutes: z.coerce.number().int().min(15).max(180).optional().default(60),
  scheduledAt: z.string().datetime({ offset: true }).optional().or(z.string().optional()),
  invitedCandidateEmail: z.string().email().optional().nullable().or(z.literal('')),
  isTemplate: z.boolean().optional().default(false),
  templateName: z.string().max(120).optional(),
  scoringWeights: z.record(z.number().min(0).max(100)).optional().nullable(),
  instructions: z.string().max(4000).optional(),
  settings: z.record(z.any()).optional(),
  patternConfiguration: z.any().optional(),
  question: z.any().optional(),
  questions: z.array(z.any()).max(30).optional()
});

const joinInterviewSchema = z.object({
  roomCode: z.string().trim().min(3, 'Please provide a valid room code').max(32)
});

const inviteCandidateSchema = z.object({
  email: z.string().trim().email('Valid candidate email is required').transform((v) => v.toLowerCase())
});

const textSubmitSchema = z.object({
  question: z.string().min(1).max(10000).optional(),
  questionId: z.string().nullable().optional(),
  studentAnswer: z.string().max(20000).optional(),
  candidateAnswer: z.string().max(20000).optional(),
  expectedKeywords: z.array(z.string()).optional(),
  type: z.string().optional(),
  difficulty: z.string().optional()
});

const systemDesignStateSchema = z.object({
  questionId: z.string().nullable().optional(),
  questionPrompt: z.string().max(5000).optional(),
  canvasState: z.record(z.any()).optional(),
  nodes: z.array(z.any()).max(200).optional(),
  edges: z.array(z.any()).max(400).optional(),
  diagramNotes: z.string().max(10000).optional()
});

const updateNotesSchema = z.object({
  notes: z.string().max(10000)
});

const rescheduleInterviewSchema = z.object({
  scheduledAt: z.string().min(1, 'scheduledAt is required'),
  durationMinutes: z.coerce.number().int().min(15).max(180).optional(),
  reason: z.string().max(500).optional().default('')
});

const adjustReportScoreSchema = z.object({
  overallScore: z.coerce.number().min(0).max(100).optional(),
  interviewerFeedback: z.string().max(5000).optional(),
  reason: z.string().trim().min(3, 'Adjustment reason is required (min 3 chars)').max(500)
});

const candidateFeedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comments: z.string().max(2000).optional().default('')
});

module.exports = {
  createInterviewSchema,
  joinInterviewSchema,
  inviteCandidateSchema,
  textSubmitSchema,
  systemDesignStateSchema,
  updateNotesSchema,
  rescheduleInterviewSchema,
  adjustReportScoreSchema,
  candidateFeedbackSchema
};
