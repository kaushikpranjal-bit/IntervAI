require('dotenv').config();
const mongoose = require('mongoose');
const migrateQuestions = require('../config/migrate-questions');
const Question = require('../modules/questions/question.model');
const Interview = require('../modules/interviews/interview.model');
const User = require('../modules/auth/auth.model');
const Submission = require('../modules/coding/submission.model');
const PracticeSubmission = require('../modules/coding/practice-submission.model');
const ViolationLog = require('../modules/monitoring/violation.model');
const InterviewReport = require('../modules/interviews/report.model');
const SystemDesign = require('../modules/interviews/systemDesign.model');
const RefreshToken = require('../modules/auth/refresh-token.model');
const DualCamSession = require('../modules/monitoring/dual-cam-session.model');
const { sanitizeMongoUri } = require('../shared/utils/sanitize-uri.utils');

async function runDatabaseMigration(cliArgs = process.argv.slice(2)) {
  const dryRun = cliArgs.includes('--dry-run') || process.env.MIGRATION_DRY_RUN === 'true';
  const approveIndexReplacement =
    cliArgs.includes('--approve-index-replacement') ||
    process.env.ALLOW_DESTRUCTIVE_INDEX_REPLACEMENT === 'true';

  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai';
  console.log(`[Migration] Connecting to ${sanitizeMongoUri(uri)} (dryRun=${dryRun}, approveIndexReplacement=${approveIndexReplacement})`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });

  try {
    if (!dryRun) {
      // 1. Normalize legacy roles & statuses idempotently (never deletes existing data)
      await User.updateMany({ accountRole: 'CANDIDATE' }, { $set: { accountRole: 'STUDENT' } });
      await User.updateMany({ accountRole: 'INTERVIEWER' }, { $set: { accountRole: 'COMPANY' } });
      await User.updateMany({ tokenVersion: { $exists: false } }, { $set: { tokenVersion: 0, isEmailVerified: true } });

      await Interview.updateMany({ 'participants.role': 'CANDIDATE' }, { $set: { 'participants.$[p].role': 'STUDENT' } }, { arrayFilters: [{ 'p.role': 'CANDIDATE' }] });
      await Interview.updateMany({ 'participants.role': 'INTERVIEWER' }, { $set: { 'participants.$[p].role': 'COMPANY' } }, { arrayFilters: [{ 'p.role': 'INTERVIEWER' }] });
      for (const [legacy, canonical] of Object.entries({ DRAFT: 'CREATED', LIVE: 'ACTIVE', IN_PROGRESS: 'ACTIVE' })) {
        await Interview.updateMany({ status: legacy }, { $set: { status: canonical } });
      }
    }

    // 2. Ensure Question safe unique & query indexes (or report dry-run diagnostics)
    const questionMigration = await migrateQuestions(Question, Interview, {
      dryRun,
      approveIndexReplacement
    });

    if (!dryRun) {
      // 3. Ensure collection indexes on remaining models without dropping existing production indexes
      await Promise.all([
        User.createIndexes(),
        Interview.createIndexes(),
        Submission.createIndexes(),
        PracticeSubmission.createIndexes(),
        ViolationLog.createIndexes(),
        InterviewReport.createIndexes(),
        SystemDesign.createIndexes(),
        RefreshToken.createIndexes(),
        DualCamSession.createIndexes()
      ]);
    }

    console.log('[Migration] Report:', JSON.stringify(questionMigration, null, 2));
    return questionMigration;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runDatabaseMigration()
    .then((res) => {
      if (res && res.success === false) {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Migration Failed]:', err.message);
      process.exit(1);
    });
}

module.exports = { runDatabaseMigration };
