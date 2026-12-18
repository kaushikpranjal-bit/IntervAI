import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("../prompt.js", () => ({
  testCaseGenerationChain: { invoke: invokeMock },
}));

import { generateTestCases, sanitizeGeneratedTestCases, TestCaseValidationError } from "../generator.js";
import { resetCircuit } from "../../question-generator/retry.js";

const problem = {
  title: "Sum of two numbers",
  description: "Read two integers a and b and print their sum.",
  inputFormat: "One line with a and b separated by a space.",
  outputFormat: "A single integer.",
  constraints: ["-10^9 <= a, b <= 10^9"],
  examples: [{ input: "1 2", output: "3" }],
};

describe("test case generator", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetCircuit();
  });

  it("returns validated cases and marks them unverified", async () => {
    invokeMock.mockResolvedValue({
      testCases: [
        { input: "5 7", expectedOutput: "12", category: "BASIC" },
        { input: "-3 3", expectedOutput: "0", category: "EDGE" },
        { input: "1000000000 1000000000", expectedOutput: "2000000000", category: "BOUNDARY" },
      ],
    });

    const result = await generateTestCases({ problem, count: 3 });

    expect(result.verified).toBe(false);
    expect(result.rejectedCount).toBe(0);
    expect(result.testCases.map((tc) => tc.expectedOutput)).toEqual(["12", "0", "2000000000"]);
    const call = invokeMock.mock.calls[0]?.[0];
    expect(call?.count).toBe("3");
    // The user's problem text reaches the model only inside the untrusted-input wrapper
    expect(call?.problem).toContain("<UNTRUSTED_INPUT");
    expect(call?.problem).toContain("Sum of two numbers");
  });

  it("drops empty outputs, duplicates and copies of the problem's examples", () => {
    const { testCases, rejectedCount } = sanitizeGeneratedTestCases(
      [
        { input: "1 2", expectedOutput: "3", category: "BASIC" }, // the example itself
        { input: "4 4", expectedOutput: "   ", category: "BASIC" }, // empty output
        { input: "2 2", expectedOutput: "4", category: "BASIC" },
        { input: "2 2", expectedOutput: "4", category: "EDGE" }, // duplicate input
        { input: "9 1\r\n", expectedOutput: "10  \n", category: "BASIC" },
      ],
      { ...problem, inputFormat: "", outputFormat: "" },
      10
    );

    expect(rejectedCount).toBe(3);
    expect(testCases).toEqual([
      { input: "2 2", expectedOutput: "4", category: "BASIC" },
      { input: "9 1", expectedOutput: "10", category: "BASIC" },
    ]);
  });

  it("caps the number of returned cases at the requested count", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ input: `${i} 1`, expectedOutput: String(i + 1), category: "BASIC" as const }));
    const { testCases, rejectedCount } = sanitizeGeneratedTestCases(many, problem, 5);
    expect(testCases).toHaveLength(5);
    expect(rejectedCount).toBe(3);
  });

  it("fails instead of returning nothing when no case is usable", async () => {
    invokeMock.mockResolvedValue({
      testCases: [{ input: "1 1", expectedOutput: "", category: "BASIC" }],
    });

    await expect(generateTestCases({ problem, count: 3 })).rejects.toBeInstanceOf(TestCaseValidationError);
  });

  it("rejects malformed model output", async () => {
    invokeMock.mockResolvedValue({ cases: [] });
    await expect(generateTestCases({ problem, count: 3 })).rejects.toThrow();
  });

  it("does not call the model with an invalid problem", async () => {
    await expect(generateTestCases({ problem: { ...problem, title: "x" }, count: 3 })).rejects.toThrow();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
