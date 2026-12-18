const mongoose = require('mongoose');

const deriveTitleFromPrompt = (prompt, topic, type) => {
  if (!prompt) return topic || `${type || 'Technical'} Question`;
  const firstSentence = prompt.split(/[.\n]/)[0].trim();
  if (firstSentence.length <= 60 && firstSentence.length > 3) {
    return firstSentence;
  }
  return firstSentence.slice(0, 57).trim() + '…';
};

const getQuestionModel = (QuestionModel) => {
  if (QuestionModel) return QuestionModel;
  try {
    return mongoose.model('Question');
  } catch (_) {
    return require('../modules/questions/question.model');
  }
};

const getInterviewModel = (InterviewModel) => {
  if (InterviewModel) return InterviewModel;
  try {
    return mongoose.model('Interview');
  } catch (_) {
    return require('../modules/interviews/interview.model');
  }
};

const migrateQuestions = async (QuestionModel, InterviewModel, options = {}) => {
  const { dryRun = false, approveIndexReplacement = false } = options || {};
  // Backfill questions that miss companyId or title
  const Question = getQuestionModel(QuestionModel);
  const Interview = getInterviewModel(InterviewModel);

  const {
    safeEnsureNormalizedPromptIndex,
    safeEnsureOrderIndex,
    inspectMigrationDryRun,
    replaceConflictingIndexWithApproval
  } = require('../modules/questions/index-safety.service');

  const unmigrated = await Question.find({
    $or: [
      { companyId: { $in: [null, undefined] } },
      { title: { $in: [null, undefined, ''] } },
      { isPublished: { $in: [null, undefined] } }
    ]
  }).lean();

  if (dryRun) {
    const dryReport = await inspectMigrationDryRun(Question);
    return {
      success: dryReport.readyForCanonicalIndexes,
      enforced: dryReport.promptIndex.valid && dryReport.orderIndex.valid,
      dryRun: true,
      unmigratedCount: unmigrated ? unmigrated.length : 0,
      report: dryReport
    };
  }

  if (unmigrated && unmigrated.length > 0) {
    console.log(`[Migration] Migrating ${unmigrated.length} legacy questions...`);
    for (const q of unmigrated) {
      const update = {};
      if (!q.title) {
        update.title = deriveTitleFromPrompt(q.prompt, q.topic, q.type);
      }
      if (q.isPublished === undefined || q.isPublished === null) {
        // Keep legacy interview questions private to start with, or published if wanted
        update.isPublished = false;
      }
      if (!q.companyId) {
        if (q.interview) {
          const intDoc = await Interview.findById(q.interview).select('createdBy').lean();
          update.companyId = intDoc?.createdBy || q.createdBy;
        } else {
          update.companyId = q.createdBy;
        }
      }
      if (q.isRepositoryQuestion === undefined) {
        update.isRepositoryQuestion = true;
      }

      await Question.updateOne({ _id: q._id }, { $set: update });
    }
    console.log(`[Migration] Completed migrating ${unmigrated.length} questions.`);
  }

  // Safely normalize confirmed Two Sum placeholder questions
  const placeholderQuestions = await Question.find({
    $or: [
      { prompt: /Coding and problem solving round/i },
      { title: /Coding and problem solving round/i }
    ]
  }).lean();

  if (placeholderQuestions && placeholderQuestions.length > 0) {
    for (const pq of placeholderQuestions) {
      const isTwoSum =
        Array.isArray(pq.testCases) &&
        pq.testCases.some((tc) =>
          (typeof tc.input === 'string' && tc.input.includes('nums') && tc.input.includes('target')) ||
          (typeof tc.expected === 'string' && tc.expected.includes('[0,1]')) ||
          (typeof tc.expectedOutput === 'string' && tc.expectedOutput.includes('[0,1]'))
        );

      if (isTwoSum) {
        console.log(`[Migration] Normalizing confirmed Two Sum question ${pq._id}...`);
        await Question.updateOne(
          { _id: pq._id },
          {
            $set: {
              title: 'Two Sum',
              topic: pq.topic && pq.topic !== 'Algorithms' ? pq.topic : 'Arrays & Hashing',
              prompt:
                'Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.\n\nYou may assume that each input would have exactly one solution, and you may not use the same element twice.\n\nYou can return the answer in any order.',
              examples: [
                {
                  input: 'nums = [2,7,11,15], target = 9',
                  output: '[0,1]',
                  explanation: 'Because nums[0] + nums[1] == 9, we return [0, 1].'
                }
              ]
            }
          }
        );
      }
    }
  }

  // Safely backfill and ensure canonical unique indexes (prompt and order) without destructive drops or crashing on legacy duplicates
  let promptReplacement = null;
  let orderReplacement = null;
  if (approveIndexReplacement === true) {
    promptReplacement = await replaceConflictingIndexWithApproval(Question, { indexType: 'prompt', approve: true });
    orderReplacement = await replaceConflictingIndexWithApproval(Question, { indexType: 'order', approve: true });
  }

  const promptIndexResult = await safeEnsureNormalizedPromptIndex(Question);
  const orderIndexResult = await safeEnsureOrderIndex(Question);

  // Call Question.createIndexes() only if both required uniqueness indexes are safely enforced,
  // ensuring other non-conflicting schema indexes exist without dropping unrelated production indexes.
  // Avoid Question.syncIndexes() which drops unrelated production indexes.
  if (promptIndexResult?.enforced && orderIndexResult?.enforced) {
    if (typeof Question.createIndexes === 'function') {
      await Question.createIndexes();
    }
  }

  const bothEnforced = Boolean(promptIndexResult?.enforced && orderIndexResult?.enforced);
  return {
    success: bothEnforced,
    enforced: bothEnforced,
    promptIndex: promptIndexResult,
    orderIndex: orderIndexResult,
    unmigratedCount: unmigrated ? unmigrated.length : 0,
    ...(promptReplacement || orderReplacement ? { replacements: { prompt: promptReplacement, order: orderReplacement } } : {})
  };
};

const { sanitizeMongoUri, sanitizeErrorMessage } = require('../shared/utils/sanitize-uri.utils');

const runMigrationCLI = async () => {
  // Load environment variables using project conventions
  try {
    require('dotenv').config();
  } catch (_) {}

  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai';
  console.log(`[Migration CLI] Connecting to MongoDB: ${sanitizeMongoUri(uri)}`);

  let exitCode = 0;
  let connectionOpened = false;

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    connectionOpened = true;
    console.log('[Migration CLI] Connected to MongoDB.');

    // Ensure models are registered on active mongoose instance
    getQuestionModel();
    getInterviewModel();

    const result = await migrateQuestions();

    if (!result || !result.success || !result.enforced) {
      console.error('[Migration CLI Error] Migration incomplete: Required indexes were not enforced.');
      if (result?.promptIndex && !result.promptIndex.enforced) {
        console.error(` - Normalized prompt index not enforced: ${result.promptIndex.reason}`);
        if (result.promptIndex.details) {
          console.error('   Details:', JSON.stringify(result.promptIndex.details, null, 2));
        }
      }
      if (result?.orderIndex && !result.orderIndex.enforced) {
        console.error(` - Order index not enforced: ${result.orderIndex.reason}`);
        if (result.orderIndex.details) {
          console.error('   Details:', JSON.stringify(result.orderIndex.details, null, 2));
        }
      }
      exitCode = 1;
    } else {
      console.log('[Migration CLI] Migration completed successfully. All canonical indexes verified active.');
      exitCode = 0;
    }
  } catch (err) {
    console.error(`[Migration CLI Error] Migration failed with error: ${sanitizeErrorMessage(err)}`);
    exitCode = 1;
  } finally {
    if (connectionOpened || mongoose.connection.readyState !== 0) {
      try {
        await mongoose.disconnect();
        console.log('[Migration CLI] Disconnected from MongoDB cleanly.');
      } catch (discErr) {
        console.warn(`[Migration CLI Warning] Error disconnecting from MongoDB: ${discErr.message}`);
      }
    }
    process.exit(exitCode);
  }
};

if (require.main === module) {
  runMigrationCLI();
}

module.exports = migrateQuestions;
module.exports.migrateQuestions = migrateQuestions;
module.exports.runMigrationCLI = runMigrationCLI;

