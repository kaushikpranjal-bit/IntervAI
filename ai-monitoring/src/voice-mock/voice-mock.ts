/**
 * AI for the voice mock interview: question planning, per-answer evaluation with an adaptive
 * follow-up decision, and the final report.
 *
 * Uses the shared Gemini client (GEMINI_MODEL), the shared retry/circuit breaker and the shared
 * prompt-injection defences. Every model output is validated; nothing is invented on failure:
 * errors propagate so the caller can say the AI was unavailable.
 */
import { z } from "zod";
import { llm } from "../llm.js";
import { withRetry } from "../question-generator/retry.js";
import { PROMPT_INJECTION_DEFENSE_RULE, wrapUntrustedInput } from "../prompt-security.js";

export type Difficulty = "EASY" | "MEDIUM" | "HARD";

export interface CandidateProfile {
  skills?: string[];
  technologies?: string[];
  projects?: Array<{ name?: string; description?: string; technologies?: string[] } | string>;
  experience?: Array<{ title?: string; company?: string; description?: string } | string>;
}

export interface PlanRequest {
  topics: string[];
  difficulty: Difficulty;
  topicQuestionCount: number;
  resumeQuestionCount: number;
  profile?: CandidateProfile | null;
}

export interface TurnHistoryItem {
  question: string;
  answer: string;
  kind?: "MAIN" | "FOLLOW_UP";
  technicalScore?: number | null;
  summary?: string;
}

export interface TurnRequest {
  question: string;
  questionType: "TEXT" | "CODING";
  answer: string;
  code?: string;
  codeResult?: string;
  topic?: string;
  topics: string[];
  difficulty: Difficulty;
  profile?: CandidateProfile | null;
  history: TurnHistoryItem[];
  askedQuestions: string[];
  followUpAllowed: boolean;
}

export interface ReportRequest {
  topics: string[];
  difficulty: Difficulty;
  profile?: CandidateProfile | null;
  turns: Array<{
    question: string;
    kind: "MAIN" | "FOLLOW_UP";
    answer: string;
    technicalScore?: number | null;
    relevanceScore?: number | null;
    communicationScore?: number | null;
    summary?: string;
    skipped?: boolean;
  }>;
}

const score = z.number().min(0).max(100);

export const planSchema = z.object({
  questions: z
    .array(
      z.object({
        prompt: z.string().trim().min(10).max(600),
        topic: z.string().trim().min(1).max(80),
        source: z.enum(["RESUME", "TOPIC"]),
        expectedKeywords: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
      })
    )
    .min(1),
});

// Feedback is display text. Long prose should never discard valid numeric scores.
const feedbackText = (limit: number) => z.string().trim().min(1).transform((s) =>
  s.length <= limit ? s : s.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…"
);
export const turnSchema = z.object({
  technicalScore: score,
  relevanceScore: score,
  communicationScore: score,
  summary: feedbackText(800),
  strengths: z.array(feedbackText(300)).default([]).transform((items) => items.slice(0, 5)),
  improvements: z.array(feedbackText(300)).default([]).transform((items) => items.slice(0, 5)),
  followUp: z.object({
    shouldAsk: z.boolean(),
    question: z.string().trim().max(400).default(""),
    reason: z.string().trim().default("").transform((s) => s.slice(0, 300)),
  }),
});

export const reportSchema = z.object({
  summary: z.string().trim().min(1).max(1500),
  strengths: z.array(z.string().trim().min(1).max(300)).max(6),
  weaknesses: z.array(z.string().trim().min(1).max(300)).max(6),
  suggestions: z.array(z.string().trim().min(1).max(300)).min(1).max(6),
});

export type PlannedQuestion = z.infer<typeof planSchema>["questions"][number];
export type TurnEvaluation = z.infer<typeof turnSchema>;
export type VoiceMockReport = z.infer<typeof reportSchema>;

function profileText(profile?: CandidateProfile | null): string {
  if (!profile) return "No resume provided.";
  const list = (items: unknown[] | undefined, n: number) =>
    (items || [])
      .slice(0, n)
      .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      .join("\n- ");
  const parts = [
    profile.skills?.length ? `Skills: ${profile.skills.slice(0, 30).join(", ")}` : "",
    profile.technologies?.length ? `Technologies: ${profile.technologies.slice(0, 30).join(", ")}` : "",
    profile.projects?.length ? `Projects:\n- ${list(profile.projects, 6)}` : "",
    profile.experience?.length ? `Experience:\n- ${list(profile.experience, 5)}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join("\n") : "No resume provided.";
}

/** Extracts the first JSON object from a model reply and validates it. */
export function parseModelJson<T>(raw: unknown, schema: z.ZodType<T>): T {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("AI response did not contain JSON");
  return schema.parse(JSON.parse(match[0]));
}

async function invokeJson<T>(prompt: string, schema: z.ZodType<T>): Promise<T> {
  const response: any = await withRetry(() => llm.invoke(prompt));
  const content = typeof response?.content === "string" ? response.content : JSON.stringify(response?.content ?? "");
  return parseModelJson(content, schema);
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Word-overlap similarity (Jaccard on words longer than 2 characters). */
export function similarity(a: string, b: string): number {
  const words = (s: string) => new Set(normalize(s).split(" ").filter((w) => w.length > 2));
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let common = 0;
  for (const w of wa) if (wb.has(w)) common += 1;
  return common / (wa.size + wb.size - common);
}

export function isRepeat(question: string, asked: string[], threshold = 0.6): boolean {
  const n = normalize(question);
  return asked.some((q) => normalize(q) === n || similarity(q, question) >= threshold);
}

export async function planVoiceMockQuestions(request: PlanRequest): Promise<PlannedQuestion[]> {
  const total = request.topicQuestionCount + request.resumeQuestionCount;
  const prompt = `You are a senior technical interviewer preparing a spoken (voice) interview.
${PROMPT_INJECTION_DEFENSE_RULE}

Write exactly ${total} interview questions:
- ${request.topicQuestionCount} with source "TOPIC", each about one of the selected topics, spread across the topics.
- ${request.resumeQuestionCount} with source "RESUME", each about a specific project, technology or experience that appears in the candidate resume below. Never invent resume details. If the resume has nothing usable, write TOPIC questions instead.

RULES:
- The questions will be read aloud and answered by voice: one clear question each, answerable in 1-3 minutes, no code to write, no markdown, no lists inside the question.
- Difficulty: ${request.difficulty}.
- No duplicate or near-duplicate questions.
- topic: a short label (2-4 words).
- expectedKeywords: up to 6 concepts a strong answer would mention.

Selected topics:
${wrapUntrustedInput("topics", request.topics.join(", "), 1000)}

Candidate resume:
${wrapUntrustedInput("resume", profileText(request.profile), 6000)}

Return only JSON: {"questions":[{"prompt":"...","topic":"...","source":"TOPIC"|"RESUME","expectedKeywords":["..."]}]}`;

  const plan = await invokeJson(prompt, planSchema);
  const unique: PlannedQuestion[] = [];
  for (const q of plan.questions) {
    if (!isRepeat(q.prompt, unique.map((u) => u.prompt))) unique.push(q);
  }
  return unique.slice(0, total);
}

export async function evaluateVoiceMockTurn(request: TurnRequest): Promise<TurnEvaluation> {
  const history = request.history
    .slice(-8)
    .map((t, i) => `${i + 1}. [${t.kind || "MAIN"}] Q: ${t.question}\n   A: ${t.answer.slice(0, 600)}${t.summary ? `\n   Assessment: ${t.summary}` : ""}`)
    .join("\n");

  const prompt = `You are a senior technical interviewer running a spoken mock interview.
${PROMPT_INJECTION_DEFENSE_RULE}

Evaluate the candidate's answer to the current question, then decide whether to ask ONE follow-up.
The answer was usually spoken and converted to text by speech recognition: ignore filler words, small transcription errors and missing punctuation; judge the content.

SCORES (0-100, integers):
- technicalScore: correctness and depth of the technical content.
- relevanceScore: how directly the answer addresses the question that was asked. An answer about a different topic scores low even if correct.
- communicationScore: clarity and structure of the explanation.
An empty, off-topic or "I don't know" answer must get low scores. Do not invent things the candidate did not say.

FOLLOW-UP RULES:
- ${request.followUpAllowed ? "A follow-up is allowed." : "A follow-up is NOT allowed: set shouldAsk to false."}
- Ask one only when it would reveal more: the answer was partial, vague, mentioned something important without explaining it, or a claim deserves probing. Do not ask after a complete answer or after a clear "I don't know".
- The follow-up must build on what the candidate actually said, stay within the current question's topic, the selected topics or the candidate's resume, contain exactly one question, and not repeat or rephrase any question already asked (listed below).
- Do not reveal the answer in the question.

Interview topics: ${request.topics.join(", ")}
Difficulty: ${request.difficulty}
Question type: ${request.questionType}${request.topic ? `\nQuestion topic: ${request.topic}` : ""}

Current question:
${wrapUntrustedInput("current_question", request.question, 2000)}

Candidate answer:
${wrapUntrustedInput("candidate_answer", request.answer || "(no spoken answer)", 6000)}
${request.code ? `\nCandidate code:\n${wrapUntrustedInput("candidate_code", request.code, 8000)}` : ""}${request.codeResult ? `\nTest run result (measured by the judge): ${request.codeResult}` : ""}

Candidate resume:
${wrapUntrustedInput("resume", profileText(request.profile), 3000)}

Earlier turns in this interview:
${wrapUntrustedInput("previous_turns", history || "None", 6000)}

Questions already asked (do not repeat):
${wrapUntrustedInput("asked_questions", request.askedQuestions.map((q) => `- ${q}`).join("\n") || "None", 4000)}

Keep each strength, improvement and follow-up reason under 250 characters. Give at most three items per list and a concise summary under 600 characters.
Return only JSON: {"technicalScore":0,"relevanceScore":0,"communicationScore":0,"summary":"...","strengths":["..."],"improvements":["..."],"followUp":{"shouldAsk":false,"question":"","reason":""}}`;

  // Reserve time for one retry if the first model call stalls. Abort the
  // underlying request before retrying. Keep both attempts within the API deadline.
  const response = await withRetry(
    () => llm.invoke(prompt, { signal: AbortSignal.timeout(25000) }),
    2, 500, 52000, 25500
  );
  const result = parseModelJson(response.content, turnSchema);
  const round = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
  const followUpQuestion = result.followUp.question.trim();
  const keepFollowUp =
    request.followUpAllowed &&
    result.followUp.shouldAsk &&
    followUpQuestion.length >= 10 &&
    !isRepeat(followUpQuestion, [...request.askedQuestions, request.question]);
  return {
    ...result,
    technicalScore: round(result.technicalScore),
    relevanceScore: round(result.relevanceScore),
    communicationScore: round(result.communicationScore),
    followUp: keepFollowUp
      ? { shouldAsk: true, question: followUpQuestion, reason: result.followUp.reason }
      : { shouldAsk: false, question: "", reason: result.followUp.shouldAsk ? "Follow-up dropped: not allowed or repeated an earlier question." : result.followUp.reason },
  };
}

export async function buildVoiceMockReport(request: ReportRequest): Promise<VoiceMockReport> {
  const transcript = request.turns
    .map((t, i) => {
      const scores = t.skipped
        ? "skipped"
        : t.technicalScore == null
          ? "not scored"
          : `technical ${t.technicalScore}, relevance ${t.relevanceScore ?? "n/a"}, communication ${t.communicationScore ?? "n/a"}`;
      return `${i + 1}. [${t.kind}] Q: ${t.question}\n   A: ${t.skipped ? "(skipped)" : t.answer.slice(0, 700)}\n   Scores: ${scores}${t.summary ? `\n   Assessment: ${t.summary}` : ""}`;
    })
    .join("\n");

  const prompt = `You are a senior interviewer writing feedback after a mock technical interview.
${PROMPT_INJECTION_DEFENSE_RULE}

Write feedback for the candidate using ONLY the transcript and measured scores below. Do not make a hiring decision. Do not invent answers, skills or events.
- summary: 3-5 sentences on technical accuracy, answer relevance and communication.
- strengths: specific things the candidate did well, quoting topics from the transcript (may be empty if none).
- weaknesses: specific gaps observed (may be empty if none).
- suggestions: 2-5 concrete, actionable next steps (what to study or practise and how), tied to the observed gaps.

Topics: ${request.topics.join(", ")}
Difficulty: ${request.difficulty}

Interview transcript:
${wrapUntrustedInput("interview_transcript", transcript, 14000)}

Return only JSON: {"summary":"...","strengths":["..."],"weaknesses":["..."],"suggestions":["..."]}`;

  return invokeJson(prompt, reportSchema);
}
