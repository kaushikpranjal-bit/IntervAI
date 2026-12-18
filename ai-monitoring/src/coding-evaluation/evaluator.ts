import { codingEvaluationChain } from "./prompt.js";
import { codingEvaluationSchema } from "./schema.js";
import { withRetry } from "../question-generator/retry.js";
import { sanitizeUntrustedAiInput } from "../prompt-security.js";
import type {
  CodingEvaluation,
  CodingEvaluationRequest,
} from "./types.js";

function normalizeNullableValue(
  value: string
): string | null {
  return value === "Unable to determine reliably"
    ? null
    : value;
}

export async function evaluateCodingSolution(
  request: CodingEvaluationRequest
): Promise<CodingEvaluation> {
  const response = (await withRetry(() =>
    codingEvaluationChain.invoke({
      question: sanitizeUntrustedAiInput(request.question, 6000),
      language: request.language,
      sourceCode: sanitizeUntrustedAiInput(request.sourceCode, 16000),
      testResults: sanitizeUntrustedAiInput(JSON.stringify(request.testResults, null, 2), 8000),
    })
  )) as Record<string, any>;

  const normalized = {
    ...response,
    timeComplexity: normalizeNullableValue(
      response.timeComplexity
    ),
    spaceComplexity: normalizeNullableValue(
      response.spaceComplexity
    ),
  };

  return codingEvaluationSchema.parse(normalized);
}