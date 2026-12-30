/**
 * Calls to the AI service for the voice mock interview. Each call either returns validated data or
 * throws; callers decide how to tell the candidate. Nothing here invents a result.
 */
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');

const aiUrl = () => process.env.AI_MONITORING_URL || 'http://localhost:5050';
const TIMEOUT_MS = Number(process.env.VOICE_MOCK_AI_TIMEOUT_MS) || 35000;

async function postAi(path, body) {
  let res;
  try {
    res = await fetch(`${aiUrl()}${path}`, {
      method: 'POST',
      headers: getAiServiceHeaders(),
      signal: AbortSignal.timeout(path.endsWith("/turn") ? Math.max(TIMEOUT_MS, 58000) : TIMEOUT_MS),
      body: JSON.stringify(body)
    });
  } catch (err) {
    throw new Error(`AI service unreachable: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
  }
  let json = null;
  try {
    json = await res.json();
  } catch (_) {
    // handled below
  }
  if (!res.ok || !json?.success) {
    throw new Error(json?.message || `AI service responded with ${res.status}`);
  }
  return json.data;
}

async function planQuestions({ topics, difficulty, topicQuestionCount, resumeQuestionCount, profile }) {
  const data = await postAi('/api/ai/voice-mock/plan', { topics, difficulty, topicQuestionCount, resumeQuestionCount, profile });
  if (!Array.isArray(data?.questions) || data.questions.length === 0) throw new Error('AI returned no questions');
  return data.questions;
}

/** Coding problems come from the existing question generator, which also produces examples and test cases. */
async function generateCodingQuestions({ topics, difficulty, count }) {
  const data = await postAi('/api/ai/generate-questions', {
    role: 'Software Engineer (coding round)',
    skills: topics,
    type: 'CODING',
    difficulty,
    numberOfQuestions: count,
    mode: 'DSA'
  });
  const questions = (data?.questions || []).filter((q) => q && q.type === 'CODING' && q.prompt);
  if (questions.length < count) throw new Error('AI returned too few coding questions');
  return questions.slice(0, count);
}

async function evaluateTurn(payload) {
  const data = await postAi('/api/ai/voice-mock/turn', payload);
  const e = data?.evaluation;
  const isScore = (n) => typeof n === 'number' && Number.isFinite(n);
  if (!e || !isScore(e.technicalScore) || !isScore(e.relevanceScore) || !isScore(e.communicationScore)) {
    throw new Error('AI evaluation was incomplete');
  }
  return e;
}

async function buildReport(payload) {
  const data = await postAi('/api/ai/voice-mock/report', payload);
  if (!data?.report?.summary) throw new Error('AI report was incomplete');
  return data.report;
}

module.exports = { planQuestions, generateCodingQuestions, evaluateTurn, buildReport };
