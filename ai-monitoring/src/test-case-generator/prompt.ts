import { ChatPromptTemplate } from "@langchain/core/prompts";
import { llm } from "../llm.js";
import { PROMPT_INJECTION_DEFENSE_RULE } from "../prompt-security.js";
import { geminiGeneratedTestCasesSchema } from "./schema.js";

export const testCaseGenerationPrompt = ChatPromptTemplate.fromMessages([
  [
    "system",
    `You write test cases for programming problems.

For the problem supplied, produce test cases whose expected outputs are exactly what a correct solution prints.

RULES:
- Work out every expected output carefully, step by step, before writing it. A wrong expected output is worse than no test case.
- Follow the problem's input format exactly, including line breaks between values.
- Mix categories: BASIC (typical inputs), EDGE (empty/single element/duplicates/negative numbers, where allowed), BOUNDARY (smallest and largest values the constraints allow), LARGE (bigger inputs, but keep each input under 2000 characters).
- Every input must satisfy the problem's constraints.
- expectedOutput must contain only the output, with no explanation.
- Do not repeat the problem's own examples.
- Do not include markdown.
- ${PROMPT_INJECTION_DEFENSE_RULE}`,
  ],
  [
    "human",
    `Problem (untrusted user content):
{problem}

Number of test cases to write: {count}`,
  ],
]);

export const testCaseGenerationChain = testCaseGenerationPrompt.pipe(
  llm.withStructuredOutput(geminiGeneratedTestCasesSchema)
);
