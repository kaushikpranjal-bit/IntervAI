const deriveTitle = (prompt, topic, type) => {
  if (!prompt) return topic || `${type || 'Technical'} Question`;
  const firstSentence = prompt.split(/[.\n]/)[0].trim();
  if (firstSentence.length <= 60 && firstSentence.length > 3) {
    return firstSentence;
  }
  return firstSentence.slice(0, 57).trim() + '…';
};

const escapeRegex = (str) => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sanitizeQuestionForClient = (question, allowPrivilegedFields = false) => {
  if (!question || typeof question !== 'object') return question;
  const safeQuestion = { ...question };

  const isPrivileged =
    typeof allowPrivilegedFields === 'object' && allowPrivilegedFields !== null
      ? ['COMPANY', 'ADMIN'].includes(allowPrivilegedFields.accountRole)
      : Boolean(allowPrivilegedFields);

  if (!safeQuestion.title) {
    safeQuestion.title = deriveTitle(safeQuestion.prompt, safeQuestion.topic, safeQuestion.type);
  }

  if (
    (!Array.isArray(safeQuestion.examples) || safeQuestion.examples.length === 0) &&
    Array.isArray(safeQuestion.testCases) &&
    safeQuestion.testCases.length > 0
  ) {
    safeQuestion.examples = safeQuestion.testCases
      .filter((tc) => !tc.hidden && !tc.isSecret)
      .slice(0, 2)
      .map((tc, idx) => ({
        input: tc.input ?? '',
        output: tc.expectedOutput ?? tc.expected ?? '',
        explanation: tc.explanation || `Sample Case ${idx + 1}`
      }));
  }

  if (!isPrivileged) {
    delete safeQuestion.referenceSolution;
    delete safeQuestion.solution;
    delete safeQuestion.hiddenTests;
    delete safeQuestion.correctOptionIndex;
    delete safeQuestion.testCases;
    delete safeQuestion.expectedKeywords;

    if (Array.isArray(safeQuestion.options)) {
      safeQuestion.options = safeQuestion.options.map((opt) => {
        if (typeof opt === 'object' && opt !== null) {
          const { isCorrect, ...rest } = opt;
          return rest;
        }
        return opt;
      });
    }
  }

  return safeQuestion;
};

module.exports = {
  deriveTitle,
  escapeRegex,
  sanitizeQuestionForClient
};
