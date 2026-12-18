import { withRetry } from "../question-generator/retry.js";
import { wrapUntrustedInput } from "../prompt-security.js";
import { testCaseGenerationChain } from "./prompt.js";
import {
  generatedTestCasesSchema,
  testCaseGenerationRequestSchema,
  MAX_TEST_CASE_TEXT,
  type GeneratedTestCase,
  type TestCaseGenerationRequest,
  type TestCaseProblem,
} from "./schema.js";

export interface TestCaseGenerationResult {
  testCases: GeneratedTestCase[];
  /** Cases the model returned that failed validation and were dropped. */
  rejectedCount: number;
  /** AI expected outputs are not executed against a reference solution. */
  verified: false;
}

export class TestCaseValidationError extends Error {}

function describeProblem(problem: TestCaseProblem): string {
  const parts = [
    `Title: ${problem.title}`,
    `Description:\n${problem.description}`,
    problem.inputFormat ? `Input format:\n${problem.inputFormat}` : "",
    problem.outputFormat ? `Output format:\n${problem.outputFormat}` : "",
    problem.constraints.length ? `Constraints:\n- ${problem.constraints.join("\n- ")}` : "",
    problem.examples.length
      ? `Examples:\n${problem.examples
          .map((ex, i) => `Example ${i + 1}\nInput:\n${ex.input}\nOutput:\n${ex.output}`)
          .join("\n\n")}`
      : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

const normalize = (value: string) => value.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();

/**
 * Drops anything unusable instead of passing it on: empty expected outputs, oversized cases,
 * duplicates, and repeats of the problem's own examples.
 */
export function sanitizeGeneratedTestCases(
  cases: GeneratedTestCase[],
  problem: TestCaseProblem,
  limit: number
): { testCases: GeneratedTestCase[]; rejectedCount: number } {
  const exampleKeys = new Set(problem.examples.map((ex) => `${normalize(ex.input)}\u0000${normalize(ex.output)}`));
  const seenInputs = new Set<string>();
  const accepted: GeneratedTestCase[] = [];
  let rejectedCount = 0;

  for (const tc of cases) {
    const input = normalize(String(tc.input ?? ""));
    const expectedOutput = normalize(String(tc.expectedOutput ?? ""));
    const usable =
      expectedOutput.length > 0 &&
      input.length <= MAX_TEST_CASE_TEXT &&
      expectedOutput.length <= MAX_TEST_CASE_TEXT &&
      !seenInputs.has(input) &&
      !exampleKeys.has(`${input}\u0000${expectedOutput}`);

    if (!usable || accepted.length >= limit) {
      rejectedCount += 1;
      continue;
    }
    seenInputs.add(input);
    accepted.push({
      input,
      expectedOutput,
      category: tc.category,
      ...(tc.explanation ? { explanation: String(tc.explanation).slice(0, 500) } : {}),
    });
  }

  return { testCases: accepted, rejectedCount };
}

export async function generateTestCases(rawRequest: TestCaseGenerationRequest): Promise<TestCaseGenerationResult> {
  const request = testCaseGenerationRequestSchema.parse(rawRequest);

  const response = await withRetry(() =>
    testCaseGenerationChain.invoke({
      problem: wrapUntrustedInput("problem", describeProblem(request.problem), 16000),
      count: String(request.count),
    })
  );

  const parsed = generatedTestCasesSchema.parse(response);
  const { testCases, rejectedCount } = sanitizeGeneratedTestCases(parsed.testCases, request.problem, request.count);

  if (testCases.length === 0) {
    throw new TestCaseValidationError("The AI response contained no usable test cases.");
  }

  return { testCases, rejectedCount, verified: false };
}
