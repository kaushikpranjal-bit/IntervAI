import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import "dotenv/config";

const apiKey = process.env.GEMINI_API_KEY;

class MissingGeminiLlm {
  async invoke(_input: any, _options?: unknown): Promise<any> {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it to ai-monitoring/.env to enable AI features."
    );
  }

  withStructuredOutput(_schema: unknown): any {
    return {
      async invoke() {
        throw new Error(
          "GEMINI_API_KEY is not configured. Add it to ai-monitoring/.env to enable AI features."
        );
      },
    };
  }
}

export const llm = apiKey
  ? new ChatGoogleGenerativeAI({
      apiKey,
      model: process.env.GEMINI_MODEL || "gemini-3.8-flash",
      temperature: 0.2,
      // Retries, timeouts and the circuit breaker live in withRetry (question-generator/retry.ts);
      // LangChain's own retry loop (6 attempts by default) would multiply calls against a failing quota.
      maxRetries: 0,
    })
  : new MissingGeminiLlm();

export const geminiConfigured = Boolean(apiKey);
