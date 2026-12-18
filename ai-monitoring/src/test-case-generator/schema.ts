import { z } from "zod";
import { toGeminiNode } from "../question-generator/gemini-schema.js";

export const TEST_CASE_CATEGORIES = ["BASIC", "EDGE", "BOUNDARY", "LARGE"] as const;
export const MAX_TEST_CASE_TEXT = 10000;

export const testCaseProblemSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(10000),
  inputFormat: z.string().trim().max(2000).optional().default(""),
  outputFormat: z.string().trim().max(2000).optional().default(""),
  constraints: z.array(z.string().trim().max(300)).max(20).optional().default([]),
  examples: z
    .array(z.object({ input: z.string().max(2000), output: z.string().max(2000) }))
    .max(10)
    .optional()
    .default([]),
});

export const testCaseGenerationRequestSchema = z.object({
  problem: testCaseProblemSchema,
  count: z.number().int().min(3).max(10).optional().default(6),
});

/** What the model must return. Post-validation (generator.ts) is stricter than this. */
export const generatedTestCasesSchema = z.object({
  testCases: z
    .array(
      z.object({
        input: z.string(),
        expectedOutput: z.string(),
        category: z.enum(TEST_CASE_CATEGORIES),
        explanation: z.string().optional(),
      })
    )
    .min(1)
    .max(15),
});

export const geminiGeneratedTestCasesSchema = toGeminiNode(
  z.toJSONSchema(generatedTestCasesSchema)
) as Record<string, unknown>;

export type TestCaseProblem = z.infer<typeof testCaseProblemSchema>;
export type TestCaseGenerationRequest = z.input<typeof testCaseGenerationRequestSchema>;
export type GeneratedTestCase = z.infer<typeof generatedTestCasesSchema>["testCases"][number];
