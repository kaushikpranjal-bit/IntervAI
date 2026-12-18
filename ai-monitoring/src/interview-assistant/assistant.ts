import { interviewAssistantChain } from "./prompt.js";
import { interviewAssistantSchema } from "./schema.js";
import type {
  InterviewAssistantRequest,
  InterviewAssistantResponse,
} from "./types.js";
import { withRetry } from "../question-generator/retry.js";
import { sanitizeUntrustedAiInput } from "../prompt-security.js";

export async function generateInterviewAssistantResponse(
  request: InterviewAssistantRequest
): Promise<InterviewAssistantResponse> {
  if (!request.currentQuestion.trim()) {
    throw new Error("Current question must not be empty");
  }

  if (!request.candidateAnswer.trim()) {
    throw new Error("Candidate answer must not be empty");
  }

  const result = await withRetry(() =>
    interviewAssistantChain.invoke({
      interviewType: request.interviewType,
      difficulty: request.difficulty,
      currentQuestion: sanitizeUntrustedAiInput(request.currentQuestion, 4000),
      candidateAnswer: sanitizeUntrustedAiInput(request.candidateAnswer, 8000),
      previousTurns: sanitizeUntrustedAiInput(JSON.stringify(request.previousTurns), 8000),
    })
  );

  return interviewAssistantSchema.parse(result);
}