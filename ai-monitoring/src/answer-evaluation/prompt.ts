import { ChatPromptTemplate } from "@langchain/core/prompts";
import { llm } from "../llm.js";
import { answerEvaluationSchema } from "./schema.js";
import { PROMPT_INJECTION_DEFENSE_RULE } from "../prompt-security.js";

export const answerEvaluationPrompt =
  ChatPromptTemplate.fromMessages([
    [
      "system",
      `You are an expert technical interviewer evaluating a candidate's answer.

Evaluate only the information provided.
${PROMPT_INJECTION_DEFENSE_RULE}

TECHNICAL EVALUATION:
- Score technical correctness from 0 to 100.
- Consider correctness, completeness, reasoning, and understanding.
- For CODING answers, consider algorithm, correctness, complexity, and edge cases.
- For TEXT answers, consider conceptual accuracy and completeness.
- For MCQ answers, determine whether the selected answer is correct.

COMMUNICATION EVALUATION:
- Score communication from 0 to 100.
- Consider clarity, structure, conciseness, and explanation of reasoning.
- Do not heavily penalize minor grammar or spelling mistakes.
- Keep communication score independent from technical score.

STRENGTHS:
- Give specific things the candidate did well.
- Avoid generic statements such as "good answer".

IMPROVEMENTS:
- Give specific and actionable improvements.
- Do not invent mistakes that are not present.

RECOMMENDATION:
Choose one:
- STRONG_HIRE
- HIRE
- MAYBE
- NO_HIRE
- null

Use null only when there is insufficient information.

Return only the structured evaluation.`,
    ],
    [
      "human",
      `QUESTION:
<UNTRUSTED_INPUT label="question">
{question}
</UNTRUSTED_INPUT>

CANDIDATE ANSWER:
<UNTRUSTED_INPUT label="candidate_answer">
{candidateAnswer}
</UNTRUSTED_INPUT>

EXPECTED KEYWORDS / CONCEPTS:
<UNTRUSTED_INPUT label="expected_keywords">
{expectedKeywords}
</UNTRUSTED_INPUT>

INTERVIEW TYPE:
{interviewType}`,
    ],
  ]);


export const answerEvaluationChain =
  answerEvaluationPrompt.pipe(
    llm.withStructuredOutput(answerEvaluationSchema)
  );
