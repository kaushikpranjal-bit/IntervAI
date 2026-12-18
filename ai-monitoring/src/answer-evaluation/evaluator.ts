import { answerEvaluationChain } from "./prompt.js";
import { answerEvaluationSchema } from "./schema.js";
import { withRetry } from "../question-generator/retry.js";
import { sanitizeUntrustedAiInput } from "../prompt-security.js";

import type {
  AnswerEvaluation,
  AnswerEvaluationRequest,
} from "./types.js";

export async function evaluateAnswer(
  request: AnswerEvaluationRequest
): Promise<AnswerEvaluation> {
  const response = await withRetry(() =>
    answerEvaluationChain.invoke({
      question: sanitizeUntrustedAiInput(request.question, 4000),
      candidateAnswer: sanitizeUntrustedAiInput(request.candidateAnswer, 8000),
      expectedKeywords: sanitizeUntrustedAiInput(request.expectedKeywords.join(", "), 2000),
      interviewType: request.interviewType,
    })
  );

  return answerEvaluationSchema.parse(response);
}