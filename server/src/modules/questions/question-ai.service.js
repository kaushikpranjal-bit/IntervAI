const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const { questionCacheService } = require('./question-cache.service');

const AI_MONITORING_URL = process.env.AI_MONITORING_URL || 'http://localhost:5050';

/**
 * Generate fallback response when AI service is unavailable or offline
 */
const getConceptualFallback = (type, question, options = {}) => {
  const title = question.title || 'Technical Problem';
  const topic = question.topic || 'Data Structures & Algorithms';
  const difficulty = question.difficulty || 'MEDIUM';
  const isLinkOnly = question.accessType === 'LINK_ONLY' || !question.prompt || question.prompt.length < 20;

  const headerNotice = isLinkOnly
    ? `*Note: This is an external curated problem (${question.sourceName || 'Curated'}). Please refer to the source link [${question.sourceUrl || 'Official Link'}] for the authoritative problem statement.*\n\n`
    : '';

  switch (type) {
    case 'EXPLAIN':
      return {
        title: `Conceptual Overview: ${title}`,
        explanation: `${headerNotice}This problem is categorized under **${topic}** with **${difficulty}** difficulty. 
To solve it effectively:
1. Identify the core input format and constraints (array bounds, range of integers, null/empty cases).
2. Clarify what state needs to be maintained across each iteration or recursive call.
3. Consider potential edge cases: empty input, single element, negative numbers, or duplicate elements.`,
        keyConcepts: [topic, 'Boundary Condition Checking', 'Time & Space Efficiency'],
        edgeCasesToConsider: ['Empty or null input', 'Single element array/list', 'Extreme values / Integer overflow']
      };

    case 'HINT': {
      const level = Number(options.hintLevel || 1);
      if (level === 1) {
        return {
          hintLevel: 1,
          hint: `${headerNotice}**Intuition Hint:** Think about which fundamental pattern fits **${topic}**. If you need to search or count quickly, consider whether sorting the input or using an auxiliary hash map reduces the complexity.`
        };
      } else if (level === 2) {
        return {
          hintLevel: 2,
          hint: `${headerNotice}**Data Structure & Invariant Hint:** Try maintaining an invariant while traversing. For ${topic}, think about whether a two-pointer approach, monotonic stack/queue, or sliding window frequency map can avoid repeated work.`
        };
      }
      return {
        hintLevel: 3,
        hint: `${headerNotice}**Algorithmic Walkthrough Hint:** 
1. Preprocess or initialize your auxiliary data structure.
2. Iterate through the elements while updating the tracking state.
3. When your target condition is met, record or update the optimal answer.
4. Return the result adhering strictly to expected boundary formats.`
      };
    }

    case 'APPROACH':
      return {
        approaches: [
          {
            name: 'Brute Force Baseline',
            description: `A direct nested traversal checking all possible combinations. Often yields O(N²) or O(2^N) time complexity. Useful for small inputs to verify logic.`,
            timeComplexity: 'O(N²) or higher',
            spaceComplexity: 'O(1) auxiliary'
          },
          {
            name: `Optimal ${topic} Pattern`,
            description: `${headerNotice}Leverage the mathematical or structural properties of ${topic} to achieve single-pass or logarithmic processing.`,
            timeComplexity: difficulty === 'EASY' ? 'O(N)' : difficulty === 'MEDIUM' ? 'O(N log N) or O(N)' : 'O(N log N) or O(N)',
            spaceComplexity: 'O(1) to O(N)'
          }
        ]
      };

    case 'COMPLEXITY':
      return {
        timeComplexity: difficulty === 'EASY' ? 'O(N)' : difficulty === 'HARD' ? 'O(N log N) or O(N)' : 'O(N) or O(N log N)',
        spaceComplexity: 'O(1) auxiliary (or O(N) if frequency map / recursion stack is required)',
        rationale: `For standard interview problems in **${topic}**, optimal solutions generally target linear O(N) or log-linear O(N log N) time complexity to pass within the 1-2 second execution limit.`
      };

    case 'CODE_ERROR':
      return {
        analysis: 'Compilation or runtime issues usually stem from array indexing out of bounds, unhandled null/undefined objects, or missing return types.',
        suggestion: 'Check array boundaries (i < len vs i <= len), verify integer overflow handling, and ensure all branches return a valid value.',
        possibleCause: options.errorMessage || 'Execution returned non-zero exit code or timeout'
      };

    default:
      return {
        message: 'Assistance generated based on problem category metadata.',
        topic,
        difficulty
      };
  }
};

/**
 * Request on-demand AI assistance for a question
 */
const getQuestionAiAssistance = async ({ question, type, hintLevel = 1, currentCode = '', errorMessage = '' }) => {
  if (!question) {
    throw new Error('Question data is required for AI assistance');
  }

  // 1. Check bounded cache
  const cacheKey = questionCacheService.generateKey(
    question._id,
    type,
    type === 'HINT' ? hintLevel : type === 'CODE_ERROR' ? errorMessage.slice(0, 40) : ''
  );

  const cached = questionCacheService.get(cacheKey);
  if (cached) {
    return { ...cached, isCached: true };
  }

  const isLinkOnly = question.accessType === 'LINK_ONLY' || !question.prompt || question.prompt.length < 20;

  // 2. Attempt remote Gemini request via AI monitoring service
  let aiResult = null;
  try {
    const payload = {
      action: type,
      hintLevel: Number(hintLevel) || 1,
      title: question.title || '',
      topic: question.topic || '',
      difficulty: question.difficulty || 'MEDIUM',
      prompt: isLinkOnly ? '' : question.prompt,
      constraints: Array.isArray(question.constraints) ? question.constraints : [],
      examples: Array.isArray(question.examples) ? question.examples.slice(0, 2) : [],
      sourceUrl: question.sourceUrl || '',
      sourceName: question.sourceName || '',
      isLinkOnly,
      currentCode: currentCode ? String(currentCode).slice(0, 2000) : '',
      errorMessage: errorMessage ? String(errorMessage).slice(0, 1000) : ''
    };

    const response = await fetch(`${AI_MONITORING_URL}/api/ai/question-assistant`, {
      method: 'POST',
      headers: getAiServiceHeaders(),
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify(payload)
    });

    if (response.ok) {
      const data = await response.json();
      if (data?.success && data?.data) {
        aiResult = data.data;
      }
    }
  } catch (err) {
    console.warn(`[Question AI] Remote AI service request failed (${err.message}). Using resilient fallback.`);
  }

  // 3. Fallback to resilient structured conceptual guidance if remote AI is offline
  if (!aiResult) {
    aiResult = getConceptualFallback(type, question, { hintLevel, errorMessage });
  }

  // 4. Cache response in bounded LRU cache (TTL: 1 hour)
  questionCacheService.set(cacheKey, aiResult, 60 * 60 * 1000);

  return { ...aiResult, isCached: false };
};

module.exports = {
  getQuestionAiAssistance,
  getConceptualFallback
};
