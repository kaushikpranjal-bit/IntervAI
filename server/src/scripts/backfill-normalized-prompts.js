#!/usr/bin/env node
/**
 * Standalone operational script to backfill normalizedPrompt on legacy questions,
 * detect existing duplicates, and safely ensure the unique partial index.
 *
 * Usage:
 *   node server/src/scripts/backfill-normalized-prompts.js
 */

const dotenv = require('dotenv');
dotenv.config();

const mongoose = require('mongoose');
const Question = require('../modules/questions/question.model');
const {
  CANONICAL_INDEX_NAME,
  safeEnsureNormalizedPromptIndex,
  getIndexEnforcementStatus
} = require('../modules/questions/index-safety.service');
const { sanitizeMongoUri, sanitizeErrorMessage } = require('../shared/utils/sanitize-uri.utils');

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai';
  console.log('[Script] Connecting to MongoDB at:', sanitizeMongoUri(uri));

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log('[Script] Connected to MongoDB.');

    console.log(`[Script] Ensuring canonical index '${CANONICAL_INDEX_NAME}' on { interview: 1, normalizedPrompt: 1 }...`);
    const result = await safeEnsureNormalizedPromptIndex(Question);

    const status = getIndexEnforcementStatus();
    if (status.enforced) {
      console.log(`[Script] Success: Normalized prompt unique index is verified active in database (index name: '${status.indexName || CANONICAL_INDEX_NAME}').`);
    } else {
      console.warn(`[Script] Notice: Database uniqueness is NOT enforced (reason: ${status.reason}). Software concurrency guards remain active.`);
      if (status.details && Array.isArray(status.details)) {
        console.warn('\n================ DUPLICATE GROUPS DETECTED ===============');
        console.warn(`Total duplicate groups: ${status.details.length}`);
        status.details.forEach((group, idx) => {
          console.warn(`\n[Group ${idx + 1}]`);
          console.warn(`  Interview ID:     ${group.interviewId}`);
          console.warn(`  Normalized Prompt: "${group.normalizedPrompt}"`);
          console.warn(`  Duplicate Count:  ${group.count}`);
          console.warn(`  Question IDs:     ${group.questionIds.join(', ')}`);
        });
        console.warn('\n================ RESOLUTION INSTRUCTIONS ================');
        console.warn('To resolve these duplicates without automatic data loss:');
        console.warn('1. Inspect each Question ID in your database to determine which record has active student answers.');
        console.warn('2. For unintended duplicate questions without answers, remove or re-assign them.');
        console.warn('3. Re-run this script: node server/src/scripts/backfill-normalized-prompts.js');
        console.warn('4. Once 0 duplicates remain, the canonical unique index will be automatically created.\n');
      }
    }

    await mongoose.disconnect();
    console.log('[Script] Disconnected from MongoDB.');
    process.exit(0);
  } catch (err) {
    console.error('[Script Error]', sanitizeErrorMessage(err));
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = main;
