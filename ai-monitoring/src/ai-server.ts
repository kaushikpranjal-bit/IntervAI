import "dotenv/config";
import http from "node:http";
import { z } from "zod";
import { evaluateCodingSolution } from "./coding-evaluation/evaluator.js";
import type { CodingTestResult } from "./coding-evaluation/types.js";
import { generateAdaptiveInterviewStep } from "./interview-assistant/integration.js";
import type { AdaptiveInterviewRequest } from "./interview-assistant/integration.js";
import { geminiConfigured, llm } from "./llm.js";
import { generateQuestions } from "./question-generator/generator.js";
import { generateTestCases, TestCaseValidationError } from "./test-case-generator/generator.js";
import { testCaseGenerationRequestSchema } from "./test-case-generator/schema.js";
import type { QuestionGenerationRequest } from "./question-generator/types.js";

import { parseResumeTextWithAi } from "./resume-parser/parser.js";
import { evaluateSystemDesignArchitecture } from "./system-design-evaluation/evaluator.js";
import { getCircuitState, withRetry } from "./question-generator/retry.js";
import { PROMPT_INJECTION_DEFENSE_RULE, wrapUntrustedInput } from "./prompt-security.js";
import { buildVoiceMockReport, evaluateVoiceMockTurn, planVoiceMockQuestions } from "./voice-mock/voice-mock.js";
import { parseVoiceMockPlan, parseVoiceMockReport, parseVoiceMockTurn } from "./voice-mock/requests.js";

const PORT = Number(process.env.AI_MONITORING_PORT || 5050);
const AI_SERVICE_TOKEN = process.env.AI_SERVICE_TOKEN;
const MAX_REQUEST_BODY_BYTES = 512 * 1024;
let totalAiRequests = 0;
let totalAiFailures = 0;

interface CodingEvaluationBody {
  question?: string;
  sourceCode?: string;
  language?: string;
  testResults?: CodingTestResult[];
}

interface QuestionGenerationBody {
  role?: string;
  skills?: string[];
  difficulty?: "EASY" | "MEDIUM" | "HARD";
  type?: "TEXT" | "MCQ" | "CODING" | "SYSTEM_DESIGN";
  numberOfQuestions?: number;
  mode?: "DSA" | "CORE_CS" | "PROJECT" | "MIXED";
  focus?: string;
}

interface InterviewAssistantBody {
  currentQuestion?: string;
  candidateAnswer?: string;
  expectedKeywords?: string[];
  interviewType?: "TEXT" | "MCQ" | "CODING" | "SYSTEM_DESIGN";
  difficulty?: "EASY" | "MEDIUM" | "HARD";
  previousTurns?: AdaptiveInterviewRequest["previousTurns"];
}

const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5179')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

function applyCors(req: http.IncomingMessage, res: http.ServerResponse) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
) {
  const payload = JSON.stringify(body);

  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });

  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    const providerCircuit = getCircuitState();
    sendJson(res, 200, {
      success: true,
      service: "ai-monitoring",
      status: geminiConfigured && AI_SERVICE_TOKEN && providerCircuit.state === "CLOSED" ? "CONFIGURED" : "DEGRADED",
      processStatus: "OK",
      geminiConfigured,
      serviceAuthenticationConfigured: Boolean(AI_SERVICE_TOKEN),
      model: geminiConfigured ? process.env.GEMINI_MODEL || "gemini-3.8-flash" : null,
      providerCircuit,
      metrics: {
        totalAiRequests,
        totalAiFailures,
      },
    });
    return;
  }

  if (
    req.method !== "POST" ||
    ![
      "/api/ai/coding-evaluation",
      "/api/ai/interview-assistant",
      "/api/ai/generate-questions",
      "/api/ai/generate-test-cases",
      "/api/ai/final-report",
      "/api/ai/parse-resume",
      "/api/ai/system-design-evaluation",
      "/api/ai/question-assistant",
      "/api/ai/voice-mock/plan",
      "/api/ai/voice-mock/turn",
      "/api/ai/voice-mock/report",
    ].includes(req.url || "")
  ) {
    sendJson(res, 404, {
      success: false,
      message: "Route not found",
    });
    return;
  }

  if (!AI_SERVICE_TOKEN) {
    sendJson(res, 503, {
      success: false,
      message: "AI service authentication is not configured.",
    });
    return;
  }

  if (req.headers.authorization !== `Bearer ${AI_SERVICE_TOKEN}`) {
    sendJson(res, 401, {
      success: false,
      message: "AI service authentication failed.",
    });
    return;
  }

  try {
    totalAiRequests += 1;
    let rawBody = "";
    let bodyBytes = 0;

    for await (const chunk of req) {
      bodyBytes += Buffer.byteLength(chunk);
      if (bodyBytes > MAX_REQUEST_BODY_BYTES) {
        sendJson(res, 413, { success: false, message: "Payload too large" });
        return;
      }
      rawBody += chunk;
    }

    const body = JSON.parse(rawBody) as
      | CodingEvaluationBody
      | InterviewAssistantBody;

    if (req.url === "/api/ai/voice-mock/plan" || req.url === "/api/ai/voice-mock/turn" || req.url === "/api/ai/voice-mock/report") {
      const parsed =
        req.url === "/api/ai/voice-mock/plan"
          ? parseVoiceMockPlan(body)
          : req.url === "/api/ai/voice-mock/turn"
            ? parseVoiceMockTurn(body)
            : parseVoiceMockReport(body);
      if (!parsed.ok) {
        sendJson(res, 400, { success: false, message: parsed.message });
        return;
      }
      if (parsed.kind === "plan") {
        const questions = await planVoiceMockQuestions(parsed.value);
        sendJson(res, 200, { success: true, data: { questions } });
      } else if (parsed.kind === "turn") {
        const evaluation = await evaluateVoiceMockTurn(parsed.value);
        sendJson(res, 200, { success: true, data: { evaluation } });
      } else {
        const report = await buildVoiceMockReport(parsed.value);
        sendJson(res, 200, { success: true, data: { report } });
      }
      return;
    }

    if (req.url === "/api/ai/parse-resume") {
      const resumeBody = body as { text?: string };
      if (!resumeBody.text?.trim()) {
        sendJson(res, 400, { success: false, message: "text is required for resume parsing" });
        return;
      }
      const parsedData = await parseResumeTextWithAi(resumeBody.text);
      sendJson(res, 200, { success: true, data: { resume: parsedData } });
      return;
    }

    if (req.url === "/api/ai/system-design-evaluation") {
      const designBody = body as {
        questionPrompt?: string;
        nodes?: any[];
        edges?: any[];
        candidateNotes?: string;
      };
      if (!Array.isArray(designBody.nodes)) {
        sendJson(res, 400, { success: false, message: "nodes array is required" });
        return;
      }
      const evaluation = await evaluateSystemDesignArchitecture({
        questionPrompt: designBody.questionPrompt,
        nodes: designBody.nodes,
        edges: designBody.edges || [],
        candidateNotes: designBody.candidateNotes,
      });
      sendJson(res, 200, { success: true, data: { evaluation } });
      return;
    }

    if (req.url === "/api/ai/generate-questions") {
      const questionBody = body as QuestionGenerationBody;
      const allowedTypes = ["TEXT", "MCQ", "CODING", "SYSTEM_DESIGN"];
      const allowedDifficulty = ["EASY", "MEDIUM", "HARD"];
      const count = Math.min(Math.max(Number(questionBody.numberOfQuestions || 1), 1), 10);

      if (!questionBody.role?.trim() || !Array.isArray(questionBody.skills) || questionBody.skills.length === 0) {
        sendJson(res, 400, {
          success: false,
          message: "role and at least one skill are required",
        });
        return;
      }

      if (!allowedTypes.includes(questionBody.type || "") || !allowedDifficulty.includes(questionBody.difficulty || "")) {
        sendJson(res, 400, {
          success: false,
          message: "type and difficulty are invalid",
        });
        return;
      }

      const request: QuestionGenerationRequest = {
        role: questionBody.role.trim(),
        skills: questionBody.skills.map((skill) => String(skill).trim()).filter(Boolean),
        difficulty: questionBody.difficulty!,
        type: questionBody.type!,
        numberOfQuestions: count,
        ...(questionBody.mode ? { mode: questionBody.mode } : {}),
        ...(typeof questionBody.focus === "string" && questionBody.focus.trim()
          ? { focus: questionBody.focus.trim().slice(0, 1000) }
          : {}),
      };

      const generated = await generateQuestions(request);

      sendJson(res, 200, {
        success: true,
        data: generated,
      });
      return;
    }

    if (req.url === "/api/ai/generate-test-cases") {
      const parsedRequest = testCaseGenerationRequestSchema.safeParse(body);
      if (!parsedRequest.success) {
        sendJson(res, 400, {
          success: false,
          message: parsedRequest.error.issues[0]?.message || "Invalid test case generation request",
        });
        return;
      }
      try {
        const generated = await generateTestCases(parsedRequest.data);
        sendJson(res, 200, { success: true, data: generated });
      } catch (error) {
        if (error instanceof TestCaseValidationError) {
          totalAiFailures += 1;
          sendJson(res, 422, { success: false, code: "NO_USABLE_TEST_CASES", message: error.message });
          return;
        }
        throw error;
      }
      return;
    }

    if (req.url === "/api/ai/final-report") {
      const finalBody = body as any;
      const prompt = `You are an interview analytics assistant. Produce a concise, factual summary of an interview using only the supplied measurements. Do not make a hiring decision. Mention measured strengths, improvement areas, coding/test performance, communication, technical performance and integrity events. ${PROMPT_INJECTION_DEFENSE_RULE} Return JSON with one field: summary.\n${wrapUntrustedInput("report_metrics", JSON.stringify(finalBody), 12000)}`;
      const response: any = await withRetry(() => llm.invoke(prompt));
      const raw = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error("Failed to parse valid JSON from AI final report response");
      }
      const { summary } = z.object({ summary: z.string().trim().min(1) }).parse(JSON.parse(jsonMatch[0]));
      sendJson(res, 200, { success: true, data: { summary } });
      return;
    }

    if (req.url === "/api/ai/interview-assistant") {
      const assistantBody = body as InterviewAssistantBody;

      if (
        !assistantBody.currentQuestion?.trim() ||
        !assistantBody.candidateAnswer?.trim() ||
        !assistantBody.interviewType ||
        !assistantBody.difficulty ||
        !Array.isArray(assistantBody.expectedKeywords) ||
        !Array.isArray(assistantBody.previousTurns)
      ) {
        sendJson(res, 400, {
          success: false,
          message:
            "currentQuestion, candidateAnswer, expectedKeywords, interviewType, difficulty, and previousTurns are required",
        });
        return;
      }

      const result = await generateAdaptiveInterviewStep({
        currentQuestion: assistantBody.currentQuestion,
        candidateAnswer: assistantBody.candidateAnswer,
        expectedKeywords: assistantBody.expectedKeywords,
        interviewType: assistantBody.interviewType,
        difficulty: assistantBody.difficulty,
        previousTurns: assistantBody.previousTurns,
      });

      sendJson(res, 200, {
        success: true,
        data: result,
      });
      return;
    }

    if (req.url === "/api/ai/question-assistant") {
      const qBody = body as {
        action?: "EXPLAIN" | "HINT" | "APPROACH" | "COMPLEXITY" | "CODE_ERROR";
        hintLevel?: number;
        title?: string;
        topic?: string;
        difficulty?: string;
        prompt?: string;
        constraints?: string[];
        examples?: any[];
        sourceUrl?: string;
        sourceName?: string;
        isLinkOnly?: boolean;
        currentCode?: string;
        errorMessage?: string;
      };

      const action = qBody.action || "EXPLAIN";
      const title = wrapUntrustedInput("problem_title", qBody.title || "Technical Problem", 300);
      const topic = wrapUntrustedInput("problem_topic", qBody.topic || "Algorithms", 120);
      const difficulty = wrapUntrustedInput("difficulty", qBody.difficulty || "MEDIUM", 40);
      const prompt = qBody.prompt || "";
      const isLinkOnly = Boolean(qBody.isLinkOnly);

      const systemInstructions = `You are an expert algorithmic interview coach assisting a candidate practicing coding problems. Keep explanations clear, rigorous, and insightful without rambling. ${PROMPT_INJECTION_DEFENSE_RULE}\n`;
      let userPrompt = "";

      if (action === "EXPLAIN") {
        userPrompt = `Problem Title: ${title}\nTopic: ${topic}\nDifficulty: ${difficulty}\n`;
        if (isLinkOnly) {
          userPrompt += `Note: This is an external problem (${wrapUntrustedInput("source", qBody.sourceName || "Curated", 120)}). Provide a high-level conceptual explanation of the core problem pattern.\n`;
        } else if (prompt) {
          userPrompt += `Problem Statement:\n${wrapUntrustedInput("problem_statement", prompt, 4000)}\nConstraints:\n${wrapUntrustedInput("constraints", JSON.stringify(qBody.constraints || []), 1500)}\n`;
        }
        userPrompt += `Explain this problem in simple terms.
Return a valid JSON object matching:
{
  "title": "Short title",
  "explanation": "2-3 paragraphs plain-English breakdown of what the problem asks and what the output represents.",
  "keyConcepts": ["Concept 1", "Concept 2"],
  "edgeCasesToConsider": ["Edge case 1", "Edge case 2"]
}`;
      } else if (action === "HINT") {
        const level = Math.min(Math.max(Number(qBody.hintLevel || 1), 1), 3);
        userPrompt = `Problem: ${title} (${topic}, ${difficulty})\n`;
        if (prompt && !isLinkOnly) userPrompt += `Statement:\n${wrapUntrustedInput("problem_statement", prompt, 1500)}\n`;
        userPrompt += `The candidate requests Hint level ${level} (1 = subtle intuition/pattern, 2 = data structure selection & invariants, 3 = step-by-step pseudo-algorithm walkthrough without writing full code).
Return a valid JSON object matching:
{ "hintLevel": ${level}, "hint": "Explanation of the hint" }`;
      } else if (action === "APPROACH") {
        userPrompt = `Problem: ${title} (${topic}, ${difficulty})\n`;
        if (prompt && !isLinkOnly) userPrompt += `Statement:\n${wrapUntrustedInput("problem_statement", prompt, 1500)}\n`;
        userPrompt += `Describe 2 standard approaches (e.g. Brute Force vs Optimal Approach). Do NOT write full code, describe the logical steps and complexities.
Return a valid JSON object matching:
{
  "approaches": [
    { "name": "Brute Force Baseline", "description": "Description...", "timeComplexity": "O(N^2)", "spaceComplexity": "O(1)" },
    { "name": "Optimal Pattern", "description": "Description...", "timeComplexity": "O(N)", "spaceComplexity": "O(1)" }
  ]
}`;
      } else if (action === "COMPLEXITY") {
        userPrompt = `Problem: ${title} (${topic}, ${difficulty})\nAnalyze the optimal Time Complexity and Space Complexity target for this problem.
Return a valid JSON object matching:
{ "timeComplexity": "O(...)", "spaceComplexity": "O(...)", "rationale": "Reasoning..." }`;
      } else if (action === "CODE_ERROR") {
        userPrompt = `The candidate is solving ${title} (${topic}).
Their Code:
${wrapUntrustedInput("candidate_code", qBody.currentCode || "", 4000)}
Error / Execution Output:
${wrapUntrustedInput("execution_error", qBody.errorMessage || "", 1200)}
Analyze why this error happened and suggest how to fix it without giving away the entire solution.
Return a valid JSON object matching:
{ "analysis": "Cause of the error...", "suggestion": "Fix suggestion...", "possibleCause": "Brief title" }`;
      }

      let resultData: any = null;
      try {
        const response: any = await withRetry(() => llm.invoke([
          { role: "system", content: systemInstructions },
          { role: "user", content: userPrompt }
        ]));
        const text = typeof response.content === "string" ? response.content : JSON.stringify(response.content);
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          resultData = JSON.parse(jsonMatch[0]);
        } else {
          resultData = { message: text };
        }
      } catch (e: any) {
        console.warn("[AI Server] LLM call failed in question-assistant:", e?.message);
        sendJson(res, 503, {
          success: false,
          message: "AI assistant service is currently unavailable. Please try again later."
        });
        return;
      }

      sendJson(res, 200, { success: true, data: resultData });
      return;
    }

    const codingBody = body as CodingEvaluationBody;

    if (
      !codingBody.question?.trim() ||
      !codingBody.sourceCode?.trim() ||
      !codingBody.language?.trim() ||
      !Array.isArray(codingBody.testResults)
    ) {
      sendJson(res, 400, {
        success: false,
        message:
          "question, sourceCode, language, and testResults are required",
      });
      return;
    }

    const evaluation = await evaluateCodingSolution({
      question: codingBody.question,
      sourceCode: codingBody.sourceCode,
      language: codingBody.language,
      testResults: codingBody.testResults,
    });

    sendJson(res, 200, {
      success: true,
      data: {
        aiFeedback: evaluation,
      },
    });
  } catch (error) {
    totalAiFailures += 1;
    console.error("AI evaluation error:", error instanceof Error ? error.message : "Unknown error");

    sendJson(res, 503, {
      success: false,
      message: "AI request could not be completed. Please try again later.",
    });
  }
});

server.listen(PORT, () => {
  console.log(
    `AI monitoring server running at http://localhost:${PORT}`
  );
});
