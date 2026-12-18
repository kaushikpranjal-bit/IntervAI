import { llm } from "../llm.js";
import { z } from "zod";
import { withRetry } from "../question-generator/retry.js";
import { PROMPT_INJECTION_DEFENSE_RULE, wrapUntrustedInput } from "../prompt-security.js";

const systemDesignEvalSchema = z.object({
  overallScore: z.number().min(0).max(100),
  completenessScore: z.number().min(0).max(100),
  scalabilityScore: z.number().min(0).max(100),
  componentSelectionScore: z.number().min(0).max(100),
  securityScore: z.number().min(0).max(100).optional(),
  reliabilityScore: z.number().min(0).max(100).optional(),
  summary: z.string().min(1),
  strengths: z.array(z.string().min(1)),
  bottlenecks: z.array(z.string().min(1)),
  suggestions: z.array(z.string().min(1)),
});

export interface SystemDesignNode {
  id: string;
  type: string;
  label: string;
  x?: number;
  y?: number;
  notes?: string;
}

export interface SystemDesignEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface SystemDesignEvalRequest {
  questionPrompt?: string | undefined;
  nodes: SystemDesignNode[];
  edges: SystemDesignEdge[];
  candidateNotes?: string | undefined;
}

export interface SystemDesignEvalResult {
  overallScore: number;
  completenessScore: number;
  scalabilityScore: number;
  componentSelectionScore: number;
  securityScore?: number | undefined;
  reliabilityScore?: number | undefined;
  summary: string;
  strengths: string[];
  bottlenecks: string[];
  suggestions: string[];
}

export async function evaluateSystemDesignArchitecture(
  request: SystemDesignEvalRequest
): Promise<SystemDesignEvalResult> {
  const nodeMap = new Map<string, string>();
  request.nodes.forEach((n) => nodeMap.set(n.id, n.label || n.type));

  const formattedNodes = request.nodes
    .map((n) => `- [${n.label || n.id}] (Type: ${n.type}${n.notes ? `, Note: ${n.notes}` : ""})`)
    .join("\n");

  const formattedEdges = request.edges
    .map((e) => `- ${nodeMap.get(e.from) || e.from} ──> ${nodeMap.get(e.to) || e.to}${e.label ? ` (${e.label})` : ""}`)
    .join("\n");

  const prompt = `You are a Principal Software Architect evaluating a candidate's System Design architecture diagram.
${PROMPT_INJECTION_DEFENSE_RULE}

GROUNDING REQUIREMENT:
- Refer ONLY to components, connections, and explanations actually present in the candidate submission below.
- Do NOT claim architectural properties (e.g., caching, sharding, queues, replication, failover) unless they are explicitly demonstrated by the submitted nodes, connections, or notes.

QUESTION / PROBLEM STATEMENT:
${request.questionPrompt || "Design a scalable distributed system."}

CANDIDATE'S ARCHITECTURE NODES (${request.nodes.length} total):
${wrapUntrustedInput("nodes", formattedNodes || "No components added", 8000)}

CANDIDATE'S ARCHITECTURE CONNECTIONS (${request.edges.length} total):
${wrapUntrustedInput("edges", formattedEdges || "No connections drawn", 8000)}

CANDIDATE'S EXPLANATION & DESIGN NOTES:
${wrapUntrustedInput("notes", request.candidateNotes || "No notes provided", 8000)}

Evaluate the architecture diagram and notes across functional requirements, scalability, reliability/availability, security, data modeling, component selection, bottlenecks, and trade-offs.

Return ONLY a valid JSON object with no markdown formatting matching this exact structure:
{
  "overallScore": 85,
  "completenessScore": 80,
  "scalabilityScore": 90,
  "componentSelectionScore": 85,
  "securityScore": 75,
  "reliabilityScore": 80,
  "summary": "Concise factual summary referring directly to the submitted components and notes.",
  "strengths": ["Strength referencing actual submitted component"],
  "bottlenecks": ["Bottleneck or single point of failure observed in submitted diagram"],
  "suggestions": ["Actionable design improvement suggestion 1"]
}`;

  const response = (await withRetry(() => llm.invoke(prompt))) as any;
  const rawContent = typeof response.content === "string" ? response.content : JSON.stringify(response.content);
  const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Failed to parse valid JSON from system design evaluation response");
  }
  const parsed = systemDesignEvalSchema.parse(JSON.parse(jsonMatch[0]));

  return parsed;
}
