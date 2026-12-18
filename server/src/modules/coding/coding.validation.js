const { z } = require('zod');
const { MAX_SOURCE_CODE_BYTES, MAX_STDIN_BYTES } = require('../../integrations/judge0/judge0.service');

const sourceCodeSchema = z
  .string()
  .min(1, 'sourceCode is required')
  .refine((val) => Buffer.byteLength(val, 'utf8') <= MAX_SOURCE_CODE_BYTES, {
    message: `sourceCode cannot exceed ${MAX_SOURCE_CODE_BYTES} bytes`
  });

const stdinSchema = z
  .string()
  .optional()
  .default('')
  .refine((val) => Buffer.byteLength(val, 'utf8') <= MAX_STDIN_BYTES, {
    message: `stdin cannot exceed ${MAX_STDIN_BYTES} bytes`
  });

const runCodeSchema = z.object({
  sourceCode: sourceCodeSchema,
  languageId: z.coerce.number().int().positive('Valid languageId is required'),
  stdin: stdinSchema,
  questionId: z.string().max(64).nullable().optional()
});

const submitCodeSchema = z.object({
  interviewId: z.string().min(1, 'interviewId is required'),
  questionId: z.string().nullable().optional(),
  question: z.string().max(10000).optional(),
  sourceCode: sourceCodeSchema,
  languageId: z.coerce.number().int().positive('Valid languageId is required'),
  languageName: z.string().max(40).optional(),
  idempotencyKey: z.string().max(128).optional()
});

const runPracticeSchema = z.object({
  sourceCode: sourceCodeSchema,
  languageId: z.coerce.number().int().positive('Valid languageId is required'),
  stdin: stdinSchema,
  questionId: z.string().optional()
});

const submitPracticeSchema = z.object({
  questionId: z.string().min(1, 'questionId is required'),
  sourceCode: sourceCodeSchema,
  languageId: z.coerce.number().int().positive('Valid languageId is required'),
  languageName: z.string().max(40).optional(),
  idempotencyKey: z.string().max(128).optional()
});

module.exports = {
  runCodeSchema,
  submitCodeSchema,
  runPracticeSchema,
  submitPracticeSchema
};
