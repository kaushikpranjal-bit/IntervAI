import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("../../llm.js", () => ({ llm: { invoke: invokeMock } }));

import { resetCircuit } from "../../question-generator/retry.js";
import {
  buildVoiceMockReport,
  evaluateVoiceMockTurn,
  isRepeat,
  planVoiceMockQuestions,
  similarity,
} from "../voice-mock.js";
import { parseVoiceMockPlan, parseVoiceMockReport, parseVoiceMockTurn } from "../requests.js";

const firstPrompt = (): string => String(invokeMock.mock.calls[0]?.[0] ?? "");
const reply = (obj: unknown) => ({ content: "```json\n" + JSON.stringify(obj) + "\n```" });

const baseTurn = {
  question: "How does a B+ tree index speed up range queries?",
  questionType: "TEXT" as const,
  answer: "Leaves are linked so after finding the start key we scan siblings in order.",
  topics: ["DBMS"],
  difficulty: "MEDIUM" as const,
  history: [],
  askedQuestions: ["How does a B+ tree index speed up range queries?"],
  followUpAllowed: true,
};

const turnReply = (followUp: { shouldAsk: boolean; question?: string; reason?: string }) =>
  reply({
    technicalScore: 71.6,
    relevanceScore: 90,
    communicationScore: 64,
    summary: "Correct core idea, no mention of fan-out.",
    strengths: ["Linked leaves"],
    improvements: ["Explain fan-out"],
    followUp: { question: "", reason: "", ...followUp },
  });

beforeEach(() => {
  invokeMock.mockReset();
  resetCircuit();
});

describe("voice mock: question plan", () => {
  it("sends topics, counts and resume to the model and removes duplicate questions", async () => {
    invokeMock.mockResolvedValue(
      reply({
        questions: [
          { prompt: "Explain how your Kafka pipeline handled consumer lag.", topic: "Kafka", source: "RESUME", expectedKeywords: ["lag"] },
          { prompt: "What is a deadlock and how can it be prevented?", topic: "Deadlocks", source: "TOPIC", expectedKeywords: [] },
          { prompt: "What is a deadlock, and how can it be prevented?", topic: "Deadlocks", source: "TOPIC", expectedKeywords: [] },
        ],
      })
    );
    const out = await planVoiceMockQuestions({
      topics: ["Operating Systems"],
      difficulty: "MEDIUM",
      topicQuestionCount: 2,
      resumeQuestionCount: 1,
      profile: { skills: ["Kafka"], projects: [{ name: "Order pipeline", technologies: ["Kafka"] }] },
    });
    const prompt = firstPrompt();
    expect(prompt).toContain("Write exactly 3 interview questions");
    expect(prompt).toContain("Order pipeline");
    expect(prompt).toContain("<UNTRUSTED_INPUT");
    expect(out.map((q) => q.source)).toEqual(["RESUME", "TOPIC"]);
  });

  it("propagates model failure instead of inventing questions", async () => {
    invokeMock.mockRejectedValue(new Error("model unavailable"));
    await expect(
      planVoiceMockQuestions({ topics: ["OS"], difficulty: "EASY", topicQuestionCount: 1, resumeQuestionCount: 0 })
    ).rejects.toThrow();
  });

  it("rejects output that does not match the schema", async () => {
    invokeMock.mockResolvedValue(reply({ questions: [{ prompt: "short", topic: "x", source: "OTHER" }] }));
    await expect(
      planVoiceMockQuestions({ topics: ["OS"], difficulty: "EASY", topicQuestionCount: 1, resumeQuestionCount: 0 })
    ).rejects.toThrow();
  });
});

describe("voice mock: answer evaluation and follow-up", () => {
  it("returns rounded scores and keeps a new, relevant follow-up", async () => {
    invokeMock.mockResolvedValue(turnReply({ shouldAsk: true, question: "Why does a high fan-out keep the tree shallow?", reason: "Gap" }));
    const out = await evaluateVoiceMockTurn(baseTurn);
    expect(out.technicalScore).toBe(72);
    expect(out.relevanceScore).toBe(90);
    expect(out.followUp.shouldAsk).toBe(true);
    expect(out.followUp.question).toContain("fan-out");
    const prompt = firstPrompt();
    expect(prompt).toContain("Leaves are linked");
    expect(prompt).toContain("A follow-up is allowed.");
  });

  it("drops a follow-up that repeats a question already asked", async () => {
    invokeMock.mockResolvedValue(turnReply({ shouldAsk: true, question: "How does a B+ tree index speed up range queries?" }));
    const out = await evaluateVoiceMockTurn(baseTurn);
    expect(out.followUp.shouldAsk).toBe(false);
    expect(out.followUp.question).toBe("");
  });

  it("drops a follow-up when follow-ups are not allowed, even if the model asks one", async () => {
    invokeMock.mockResolvedValue(turnReply({ shouldAsk: true, question: "What is the fan-out of a typical B+ tree page?" }));
    const out = await evaluateVoiceMockTurn({ ...baseTurn, followUpAllowed: false });
    expect(out.followUp.shouldAsk).toBe(false);
    expect(firstPrompt()).toContain("A follow-up is NOT allowed");
  });

  it("includes code and the measured test result for coding answers", async () => {
    invokeMock.mockResolvedValue(turnReply({ shouldAsk: false }));
    await evaluateVoiceMockTurn({ ...baseTurn, questionType: "CODING", code: "function twoSum(){}", codeResult: "2/3 tests passed" });
    const prompt = firstPrompt();
    expect(prompt).toContain("function twoSum(){}");
    expect(prompt).toContain("2/3 tests passed");
  });

  it("propagates model failure instead of inventing an evaluation", async () => {
    invokeMock.mockRejectedValue(new Error("model unavailable"));
    await expect(evaluateVoiceMockTurn(baseTurn)).rejects.toThrow();
  });
});

describe("voice mock: report", () => {
  it("builds the report from the transcript and validates it", async () => {
    invokeMock.mockResolvedValue(
      reply({ summary: "Solid DBMS basics.", strengths: ["Indexes"], weaknesses: ["Isolation levels"], suggestions: ["Practise explaining phantom reads"] })
    );
    const out = await buildVoiceMockReport({
      topics: ["DBMS"],
      difficulty: "MEDIUM",
      turns: [
        { question: "Q1", kind: "MAIN", answer: "A1", technicalScore: 70, relevanceScore: 80, communicationScore: 60 },
        { question: "Q2", kind: "FOLLOW_UP", answer: "", skipped: true },
      ],
    });
    expect(out.suggestions).toHaveLength(1);
    const prompt = firstPrompt();
    expect(prompt).toContain("(skipped)");
    expect(prompt).toContain("technical 70, relevance 80, communication 60");
  });

  it("rejects a report without suggestions", async () => {
    invokeMock.mockResolvedValue(reply({ summary: "x", strengths: [], weaknesses: [], suggestions: [] }));
    await expect(
      buildVoiceMockReport({ topics: ["DBMS"], difficulty: "EASY", turns: [{ question: "Q", kind: "MAIN", answer: "A" }] })
    ).rejects.toThrow();
  });
});

describe("voice mock: helpers and request validation", () => {
  it("detects repeated and rephrased questions", () => {
    expect(isRepeat("What is a deadlock?", ["what is a  DEADLOCK"])).toBe(true);
    expect(similarity("Explain TCP congestion control", "Explain TCP flow control")).toBeGreaterThan(0.3);
    expect(isRepeat("How does DNS resolution work?", ["What is a deadlock?"])).toBe(false);
  });

  it("validates request bodies", () => {
    expect(parseVoiceMockPlan({ topics: ["OS"], difficulty: "EASY", topicQuestionCount: 0, resumeQuestionCount: 0 }).ok).toBe(false);
    expect(parseVoiceMockPlan({ topics: ["OS"], difficulty: "EASY", topicQuestionCount: 11, resumeQuestionCount: 0 }).ok).toBe(false);
    expect(parseVoiceMockPlan({ topics: ["OS"], difficulty: "EASY", topicQuestionCount: 3, resumeQuestionCount: 1 }).ok).toBe(true);
    expect(parseVoiceMockTurn({ ...baseTurn, answer: "" }).ok).toBe(false);
    expect(parseVoiceMockTurn({ ...baseTurn, answer: "", code: "x" }).ok).toBe(true);
    expect(parseVoiceMockTurn({ ...baseTurn, difficulty: "IMPOSSIBLE" }).ok).toBe(false);
    expect(parseVoiceMockReport({ topics: ["OS"], difficulty: "EASY", turns: [] }).ok).toBe(false);
  });
});

describe("voice mock evaluation recovery", () => {
  it("keeps valid scores when an improvement exceeds the display limit", async () => {
    const valid = JSON.parse(turnReply({ shouldAsk: false }).content.split("\n")[1]!);
    invokeMock.mockResolvedValue(reply({ ...valid, improvements: ["x".repeat(340)] }));
    const result = await evaluateVoiceMockTurn(baseTurn);
    expect(result.technicalScore).toBe(72);
    expect(result.improvements[0]).toHaveLength(300);
    expect(result.improvements[0]?.endsWith("…")).toBe(true);
    invokeMock.mockResolvedValue(reply({ ...valid, technicalScore: 101 }));
    await expect(evaluateVoiceMockTurn(baseTurn)).rejects.toThrow();
  });

  it("retries a stalled turn once within the backend deadline", async () => {
    vi.useFakeTimers();
    try {
      invokeMock.mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValueOnce(turnReply({ shouldAsk: false }));
      const result = evaluateVoiceMockTurn(baseTurn);
      await vi.advanceTimersByTimeAsync(26001);
      expect((await result).technicalScore).toBe(72);
      expect(invokeMock).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});
