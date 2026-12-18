import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiProviderUnavailableError, classifyProviderError, getCircuitState, resetCircuit, withRetry } from "../retry.js";

describe("Retry Utility", () => {
  beforeEach(() => resetCircuit());

  it("returns the result when the operation succeeds", async () => {
    const operation = vi.fn().mockResolvedValue("success");

    const result = await withRetry(operation, 3, 1);

    expect(result).toBe("success");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("retries when a retryable error occurs", async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("503 Service Unavailable")
      )
      .mockResolvedValueOnce("success");

    const result = await withRetry(operation, 3, 1);

    expect(result).toBe("success");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("retries multiple times for retryable errors", async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("429 Too Many Requests")
      )
      .mockRejectedValueOnce(
        new Error("503 Service Unavailable")
      )
      .mockResolvedValueOnce("success");

    const result = await withRetry(operation, 3, 1);

    expect(result).toBe("success");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("throws immediately for a non-retryable error", async () => {
    const operation = vi
      .fn()
      .mockRejectedValue(new Error("Invalid request"));

    await expect(
      withRetry(operation, 3, 1)
    ).rejects.toThrow("Invalid request");

    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("throws the final error after maximum retryable attempts", async () => {
    const operation = vi
      .fn()
      .mockRejectedValue(
        new Error("503 Service Unavailable")
      );

    await expect(
      withRetry(operation, 3, 1)
    ).rejects.toThrow("503 Service Unavailable");

    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("does not retry an invalid API key and fails fast while the circuit is open", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("[400 Bad Request] API key not valid. Please pass a valid API key."));

    await expect(withRetry(operation, 3, 1)).rejects.toThrow("API key not valid");
    expect(operation).toHaveBeenCalledTimes(1);
    expect(getCircuitState().state).toBe("OPEN");
    expect(getCircuitState().reason).toBe("AUTH");

    await expect(withRetry(operation, 3, 1)).rejects.toBeInstanceOf(AiProviderUnavailableError);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("does not retry an exhausted quota and honours the provider's retry hint", async () => {
    const operation = vi.fn().mockRejectedValue(
      new Error("[429 Too Many Requests] You exceeded your current quota. Please retry in 42.5s.")
    );

    await expect(withRetry(operation, 3, 1)).rejects.toThrow("exceeded your current quota");
    expect(operation).toHaveBeenCalledTimes(1);
    const state = getCircuitState();
    expect(state.reason).toBe("QUOTA");
    expect(state.retryAfterSeconds).toBeGreaterThan(40);
    expect(state.retryAfterSeconds).toBeLessThanOrEqual(43);
  });

  it("classifies provider errors", () => {
    expect(classifyProviderError(new Error("PERMISSION_DENIED"))).toBe("AUTH");
    expect(classifyProviderError(new Error("models/gemini-x is not found for API version v1beta"))).toBe("MODEL");
    expect(classifyProviderError(new Error("429 Too Many Requests"))).toBe("TRANSIENT");
    expect(classifyProviderError(new Error("fetch failed"))).toBe("TRANSIENT");
    expect(classifyProviderError(new Error("Invalid request"))).toBe("OTHER");
  });

  it("gives up once the per-call time budget is spent", async () => {
    const operation = vi.fn(() => new Promise<string>(() => {}));
    vi.useFakeTimers();
    try {
      const pending = withRetry(operation, 1, 1);
      const assertion = expect(pending).rejects.toThrow(/timeout/);
      await vi.advanceTimersByTimeAsync(30000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
