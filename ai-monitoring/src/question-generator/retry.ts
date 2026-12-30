/**
 * Shared resilience layer for every LLM call:
 * - an overall time budget per call (AI_REQUEST_TIMEOUT_MS),
 * - exponential backoff for transient errors only (429 rate limit, 5xx, network, timeout),
 * - no retries for errors that will not heal on their own (invalid key, permission, model not found,
 *   exhausted quota),
 * - a circuit breaker: after such an error, calls fail fast for a cooldown period instead of
 *   repeatedly hitting a provider that is known to refuse them.
 */

export type ProviderFailureKind = "AUTH" | "QUOTA" | "MODEL" | "TRANSIENT" | "OTHER";

export class AiProviderUnavailableError extends Error {
  readonly kind: ProviderFailureKind;
  readonly retryAfterMs: number;

  constructor(kind: ProviderFailureKind, retryAfterMs: number) {
    super(`AI provider temporarily unavailable (${kind}); retry after ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = "AiProviderUnavailableError";
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

const DEFAULT_MAX_ATTEMPTS = clampInt(process.env.AI_MAX_RETRIES, 0, 5, 2) + 1;
const REQUEST_BUDGET_MS = clampInt(process.env.AI_REQUEST_TIMEOUT_MS, 1000, 120000, 25000);
const AUTH_COOLDOWN_MS = 5 * 60 * 1000;
const MODEL_COOLDOWN_MS = 10 * 60 * 1000;
const QUOTA_DEFAULT_COOLDOWN_MS = 60 * 1000;
const QUOTA_MAX_COOLDOWN_MS = 30 * 60 * 1000;

const breaker = {
  openUntil: 0,
  kind: null as ProviderFailureKind | null,
  lastFailureAt: null as string | null,
  consecutiveFatalFailures: 0,
};

function clampInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function getCircuitState() {
  const now = Date.now();
  const open = breaker.openUntil > now;
  return {
    state: open ? "OPEN" : "CLOSED",
    reason: open ? breaker.kind : null,
    retryAfterSeconds: open ? Math.ceil((breaker.openUntil - now) / 1000) : 0,
    lastFailureAt: breaker.lastFailureAt,
  };
}

/** Test helper. */
export function resetCircuit(): void {
  breaker.openUntil = 0;
  breaker.kind = null;
  breaker.lastFailureAt = null;
  breaker.consecutiveFatalFailures = 0;
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error ?? "").toLowerCase();
  const anyErr = error as any;
  const status = anyErr.status ?? anyErr.statusCode ?? anyErr.response?.status ?? "";
  return `${status} ${error.message}`.toLowerCase();
}

export function classifyProviderError(error: unknown): ProviderFailureKind {
  const message = errorText(error);

  if (
    message.includes("api key not valid") ||
    message.includes("api_key_invalid") ||
    message.includes("invalid api key") ||
    message.includes("permission_denied") ||
    message.includes("permission denied") ||
    message.includes("unauthenticated") ||
    message.includes("api key expired") ||
    /\b(401|403)\b/.test(message)
  ) {
    return "AUTH";
  }

  if (
    message.includes("quota exceeded") ||
    message.includes("daily quota") ||
    message.includes("exceeded your current quota") ||
    message.includes("billing")
  ) {
    return "QUOTA";
  }

  if (
    (message.includes("model") && (message.includes("not found") || message.includes("is not supported") || message.includes("deprecated"))) ||
    /\b404\b/.test(message)
  ) {
    return "MODEL";
  }

  if (
    message.includes("429") ||
    message.includes("resource_exhausted") ||
    message.includes("rate limit") ||
    /\b5\d\d\b/.test(message) ||
    message.includes("timeout") || (error instanceof Error && error.name === "AbortError") ||
    message.includes("timed out") ||
    message.includes("network") ||
    message.includes("fetch failed") ||
    message.includes("econnreset") ||
    message.includes("temporarily unavailable") ||
    message.includes("overloaded") ||
    message.includes("unavailable")
  ) {
    return "TRANSIENT";
  }

  return "OTHER";
}

/** Gemini quota errors usually say "Please retry in 37.2s"; honour it when present. */
function parseRetryDelayMs(error: unknown): number | null {
  const match = errorText(error).match(/retry in\s+([\d.]+)\s*s/);
  if (!match) return null;
  const ms = Math.ceil(Number(match[1]) * 1000);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function openCircuit(kind: ProviderFailureKind, error: unknown): void {
  breaker.consecutiveFatalFailures += 1;
  let cooldown = AUTH_COOLDOWN_MS;
  if (kind === "MODEL") cooldown = MODEL_COOLDOWN_MS;
  if (kind === "QUOTA") {
    const hinted = parseRetryDelayMs(error);
    const escalating = QUOTA_DEFAULT_COOLDOWN_MS * 2 ** Math.min(breaker.consecutiveFatalFailures - 1, 5);
    cooldown = Math.min(QUOTA_MAX_COOLDOWN_MS, hinted ?? escalating);
  }
  breaker.openUntil = Date.now() + cooldown;
  breaker.kind = kind;
  breaker.lastFailureAt = new Date().toISOString();
  console.error(
    JSON.stringify({
      level: "error",
      service: "ai-monitoring",
      event: "ai_provider_circuit_opened",
      reason: kind,
      cooldownSeconds: Math.ceil(cooldown / 1000),
    })
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`AI request timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = 1000,
  budgetMs = REQUEST_BUDGET_MS,
  attemptMs = budgetMs
): Promise<T> {
  const now = Date.now();
  if (breaker.openUntil > now && breaker.kind) {
    throw new AiProviderUnavailableError(breaker.kind, breaker.openUntil - now);
  }

  const deadline = now + budgetMs;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    try {
      const result = await withTimeout(operation(), Math.min(remaining, attemptMs));
      breaker.consecutiveFatalFailures = 0;
      return result;
    } catch (error: unknown) {
      lastError = error;
      const kind = classifyProviderError(error);

      if (kind === "AUTH" || kind === "QUOTA" || kind === "MODEL") {
        openCircuit(kind, error);
        break;
      }

      if (kind !== "TRANSIENT" || attempt === maxAttempts) {
        break;
      }

      const delay = baseDelayMs * 2 ** (attempt - 1);
      if (Date.now() + delay >= deadline) break;

      console.warn(
        `AI request failed (${kind}). Retrying in ${delay}ms... (attempt ${attempt}/${maxAttempts})`
      );

      await new Promise<void>((resolve) => {
        setTimeout(resolve, delay);
      });
    }
  }

  throw lastError;
}
