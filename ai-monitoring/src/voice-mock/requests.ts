/** Validation of the voice mock interview request bodies sent by the backend. */
import { z } from "zod";
import type { PlanRequest, ReportRequest, TurnRequest } from "./voice-mock.js";

const difficulty = z.enum(["EASY", "MEDIUM", "HARD"]);
const shortText = (max: number) => z.string().trim().max(max);
const nullableScore = z.number().min(0).max(100).nullable().optional();

const profileSchema = z
  .object({
    skills: z.array(shortText(80)).max(60).optional(),
    technologies: z.array(shortText(80)).max(60).optional(),
    projects: z.array(z.union([shortText(1000), z.record(z.string(), z.unknown())])).max(12).optional(),
    experience: z.array(z.union([shortText(1000), z.record(z.string(), z.unknown())])).max(10).optional(),
  })
  .nullable()
  .optional();

const topics = z.array(shortText(80).min(1)).min(1).max(12);

const planBody = z.object({
  topics,
  difficulty,
  topicQuestionCount: z.number().int().min(0).max(10),
  resumeQuestionCount: z.number().int().min(0).max(10),
  profile: profileSchema,
}).refine((b) => b.topicQuestionCount + b.resumeQuestionCount >= 1 && b.topicQuestionCount + b.resumeQuestionCount <= 10, {
  message: "between 1 and 10 questions are required",
});

const turnBody = z.object({
  question: shortText(2000).min(1),
  questionType: z.enum(["TEXT", "CODING"]),
  answer: shortText(12000),
  code: shortText(20000).optional(),
  codeResult: shortText(500).optional(),
  topic: shortText(80).optional(),
  topics,
  difficulty,
  profile: profileSchema,
  history: z
    .array(
      z.object({
        question: shortText(2000),
        answer: shortText(12000),
        kind: z.enum(["MAIN", "FOLLOW_UP"]).optional(),
        technicalScore: nullableScore,
        summary: shortText(1000).optional(),
      })
    )
    .max(30),
  askedQuestions: z.array(shortText(2000)).max(40),
  followUpAllowed: z.boolean(),
}).refine((b) => b.answer.length > 0 || Boolean(b.code), { message: "answer or code is required" });

const reportBody = z.object({
  topics,
  difficulty,
  profile: profileSchema,
  turns: z
    .array(
      z.object({
        question: shortText(2000),
        kind: z.enum(["MAIN", "FOLLOW_UP"]),
        answer: shortText(12000),
        technicalScore: nullableScore,
        relevanceScore: nullableScore,
        communicationScore: nullableScore,
        summary: shortText(1000).optional(),
        skipped: z.boolean().optional(),
      })
    )
    .min(1)
    .max(40),
});

type Parsed<K extends string, T> = { ok: true; kind: K; value: T } | { ok: false; message: string };

function parse<K extends string, T>(kind: K, schema: z.ZodType<unknown>, body: unknown): Parsed<K, T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    return { ok: false, message: `Invalid request: ${issue?.path.join(".") || "body"} ${issue?.message || ""}`.trim() };
  }
  return { ok: true, kind, value: result.data as T };
}

export const parseVoiceMockPlan = (body: unknown) => parse<"plan", PlanRequest>("plan", planBody, body);
export const parseVoiceMockTurn = (body: unknown) => parse<"turn", TurnRequest>("turn", turnBody, body);
export const parseVoiceMockReport = (body: unknown) => parse<"report", ReportRequest>("report", reportBody, body);
