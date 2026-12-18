const { z } = require('zod');

const objectId = z.string().trim().regex(/^[a-f0-9]{24}$/i, 'Invalid problem reference.');
const trimmed = (max) => z.string().trim().max(max);

const MAX_TEST_CASES = 30;
const MAX_CASE_TEXT = 10000;

const exampleSchema = z.object({
  input: trimmed(2000).default(''),
  output: trimmed(2000).min(1, 'Every example needs an output.'),
  explanation: trimmed(1000).optional().default('')
});

const customProblemSchema = z.object({
  title: trimmed(120).min(3, 'Problem title must be at least 3 characters.'),
  description: trimmed(10000).min(10, 'Problem description must be at least 10 characters.'),
  inputFormat: trimmed(2000).optional().default(''),
  outputFormat: trimmed(2000).optional().default(''),
  constraints: z.array(trimmed(300).min(1)).max(20).optional().default([]),
  examples: z.array(exampleSchema).max(10).optional().default([]),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
  topic: trimmed(80).optional().default('')
});

const testCaseSchema = z.object({
  // Input may legitimately be empty (problems that read nothing); the expected output may not.
  input: z.string().max(MAX_CASE_TEXT, 'Test case input is too long (10,000 characters max).').default(''),
  expectedOutput: z
    .string()
    .max(MAX_CASE_TEXT, 'Expected output is too long (10,000 characters max).')
    .refine((v) => v.trim().length > 0, 'Every test case needs an expected output.'),
  hidden: z.boolean().optional().default(false),
  category: z.enum(['BASIC', 'EDGE', 'BOUNDARY', 'LARGE']).optional()
});

const problemSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('LIBRARY'), questionId: objectId }),
  z.object({ source: z.literal('PROBLEM_ID'), problemId: trimmed(64).min(1, 'Enter a problem ID.') }),
  z.object({ source: z.literal('CUSTOM'), custom: customProblemSchema }),
  // AI drafts come back to the user for review first; what is submitted here is the reviewed draft.
  z.object({ source: z.literal('AI'), custom: customProblemSchema }),
  z.object({
    source: z.literal('DISCUSSION'),
    topic: trimmed(200).min(3, 'Discussion topic must be at least 3 characters.'),
    notes: trimmed(4000).optional().default('')
  })
]);

const createCollabRoomSchema = z
  .object({
    sessionType: z.enum(['PEER_INTERVIEW', 'GROUP_CODING']),
    title: trimmed(120).optional(),
    durationMinutes: z.coerce.number().int().min(15).max(180).optional().default(60),
    visibility: z.enum(['PUBLIC', 'PRIVATE']).optional().default('PRIVATE'),
    creatorRole: z.enum(['INTERVIEWER', 'CANDIDATE']).optional().default('INTERVIEWER'),
    problem: problemSchema,
    testCases: z
      .object({
        mode: z.enum(['PROBLEM', 'AI', 'MANUAL', 'NONE']),
        cases: z.array(testCaseSchema).max(MAX_TEST_CASES, `At most ${MAX_TEST_CASES} test cases.`).optional().default([])
      })
      .optional()
      .default({ mode: 'NONE', cases: [] })
  })
  .superRefine((value, ctx) => {
    const { mode, cases } = value.testCases;
    if (value.title !== undefined && value.title.length > 0 && value.title.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['title'], message: 'Room title must be at least 3 characters.' });
    }
    if (value.problem.source === 'DISCUSSION' && mode !== 'NONE') {
      ctx.addIssue({ code: 'custom', path: ['testCases', 'mode'], message: 'Discussion rooms do not use test cases.' });
    }
    if ((mode === 'AI' || mode === 'MANUAL') && cases.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['testCases', 'cases'], message: 'Add at least one test case, or choose "No test cases".' });
    }
    if ((mode === 'PROBLEM' || mode === 'NONE') && cases.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['testCases', 'cases'], message: 'Test cases were sent for a mode that does not use them.' });
    }
    if (mode === 'PROBLEM' && !['LIBRARY', 'PROBLEM_ID'].includes(value.problem.source)) {
      ctx.addIssue({ code: 'custom', path: ['testCases', 'mode'], message: "Only library problems have their own test cases." });
    }
  });

const listQuerySchema = z.object({
  search: trimmed(80).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD', 'ALL']).optional(),
  page: z.coerce.number().int().min(1).max(500).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20)
});

const problemIdParamSchema = z.object({
  problemId: trimmed(64).min(1)
});

const aiProblemSchema = z.object({
  topic: trimmed(80).min(2, 'Enter a topic or data structure.'),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']),
  category: trimmed(80).optional().default(''),
  description: trimmed(1000).optional().default('')
});

const aiTestCasesSchema = z.object({
  problem: customProblemSchema,
  count: z.coerce.number().int().min(3).max(10).optional().default(6)
});

module.exports = {
  MAX_TEST_CASES,
  customProblemSchema,
  testCaseSchema,
  createCollabRoomSchema,
  listQuerySchema,
  problemIdParamSchema,
  aiProblemSchema,
  aiTestCasesSchema
};
