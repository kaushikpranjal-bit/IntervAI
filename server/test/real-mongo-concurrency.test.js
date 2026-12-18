const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Question = require('../src/modules/questions/question.model');
const Interview = require('../src/modules/interviews/interview.model');
const User = require('../src/modules/auth/auth.model');
const {
  executeFollowUpPush,
  normalizePrompt,
  _activeFollowUpLocks,
  _recentPushes
} = require('../src/modules/interviews/followup.service');
const {
  CANONICAL_INDEX_NAME,
  CANONICAL_KEY_PATTERN,
  CANONICAL_OPTIONS,
  CANONICAL_ORDER_INDEX_NAME,
  CANONICAL_ORDER_KEY_PATTERN,
  CANONICAL_ORDER_OPTIONS,
  areKeysExactMatch,
  validateIndexProperties,
  validateOrderIndexProperties,
  safeEnsureNormalizedPromptIndex,
  safeEnsureOrderIndex,
  getIndexEnforcementStatus,
  getOrderIndexEnforcementStatus
} = require('../src/modules/questions/index-safety.service');

const TEST_DB_URI = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_concurrency_test';

// Probe database connectivity before running real integration suite
let mongoConnected = false;
let connectionError = null;

async function checkDatabaseConnection() {
  try {
    const conn = await mongoose.connect(TEST_DB_URI, {
      serverSelectionTimeoutMS: 2000,
      connectTimeoutMS: 2000
    });
    mongoConnected = true;
    return conn;
  } catch (err) {
    mongoConnected = false;
    connectionError = err.message;
    return null;
  }
}

test('Real MongoDB Concurrency & Index Enforcement Suite', async (t) => {
  await checkDatabaseConnection();

  if (!mongoConnected) {
    console.warn('\n======================================================================');
    console.warn('[BLOCKED] Real MongoDB Concurrency & Index Verification');
    console.warn(`Reason: Unable to connect to MongoDB at ${TEST_DB_URI}`);
    console.warn(`Error Details: ${connectionError}`);
    console.warn('Environment limitation: Standard sandbox isolates network & local daemons.');
    console.warn('To run this test suite against a real MongoDB instance or replica set:');
    console.warn(`  MONGODB_URI="${TEST_DB_URI}" node --test test/real-mongo-concurrency.test.js`);
    console.warn('======================================================================\n');
    t.skip(`BLOCKED: Real MongoDB instance or replica set is unavailable (${connectionError})`);
    return;
  }

  // Set up disposable test collections
  const uniquePrefix = `test_${Date.now()}`;
  let testUser = null;
  let testInterview = null;

  t.beforeEach(async () => {
    _activeFollowUpLocks.clear();
    _recentPushes.clear();
  });

  t.before(async () => {
    // Create test user
    testUser = await User.create({
      fullName: 'Real Test Company',
      email: `${uniquePrefix}_company@test.com`,
      passwordHash: 'dummyhash123',
      accountRole: 'COMPANY'
    });

    // Create test interview
    testInterview = await Interview.create({
      title: 'Real Concurrency Test Session',
      roomCode: `RM_${Date.now().toString().slice(-6)}`,
      createdBy: testUser._id,
      interviewType: 'CODING',
      status: 'ACTIVE',
      currentQuestionIndex: 0,
      adaptiveTurns: []
    });

    // Ensure canonical unique indexes exist on the real database
    await safeEnsureNormalizedPromptIndex(Question);
    await safeEnsureOrderIndex(Question);
  });

  t.after(async () => {
    if (mongoConnected) {
      if (testInterview) {
        await Question.deleteMany({ interview: testInterview._id });
        await Interview.findByIdAndDelete(testInterview._id);
      }
      if (testUser) {
        await User.findByIdAndDelete(testUser._id);
      }
      await mongoose.disconnect();
    }
  });

  // Test 0: Verify index metadata after migration adheres to Functional Equivalence with Canonical Target policy
  await t.test('Real Test 0: Collection indexes enforce uniqueness on { interview, normalizedPrompt }', async () => {
    const indexes = await Question.collection.indexes();
    const matchingMeta = indexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_KEY_PATTERN));
    assert.ok(matchingMeta, 'An index with keys { interview: 1, normalizedPrompt: 1 } must exist in MongoDB metadata');
    assert.equal(matchingMeta.unique, true, 'Index must be marked unique');
    assert.equal(matchingMeta.key?.interview, 1);
    assert.equal(matchingMeta.key?.normalizedPrompt, 1);
    assert.equal(matchingMeta.partialFilterExpression?.interview?.$type, 'objectId');
    assert.equal(matchingMeta.partialFilterExpression?.normalizedPrompt?.$type, 'string');

    const status = getIndexEnforcementStatus();
    assert.equal(status.enforced, true, 'Index safety service must report enforced: true');
    assert.equal(status.indexName, matchingMeta.name);
    assert.equal(status.canonicalIndexName, CANONICAL_INDEX_NAME);

    // If fresh creation, must have canonical name; if legacy, must have isCanonicalName false
    if (status.reason === 'INDEX_CREATED_SUCCESSFULLY' || status.isCanonicalName) {
      assert.equal(matchingMeta.name, CANONICAL_INDEX_NAME, `Created index must match canonical name ${CANONICAL_INDEX_NAME}`);
      assert.equal(status.isCanonicalName, true);
    } else {
      assert.equal(status.reason, 'INDEX_ENFORCED_WITH_LEGACY_NAME');
      assert.equal(status.isCanonicalName, false);
    }
  });

  // Test 0B: Preservation of question-order uniqueness constraint and partial filter
  await t.test('Real Test 0B: Collection indexes enforce uniqueness and partialFilter on { interview: 1, order: 1 }', async () => {
    const indexes = await Question.collection.indexes();
    const matchingOrderMeta = indexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));
    assert.ok(matchingOrderMeta, 'An index with keys { interview: 1, order: 1 } must exist in MongoDB metadata');
    assert.equal(matchingOrderMeta.unique, true, 'Order index must be marked unique');
    assert.equal(matchingOrderMeta.key?.interview, 1);
    assert.equal(matchingOrderMeta.key?.order, 1);
    assert.equal(matchingOrderMeta.partialFilterExpression?.interview?.$type, 'objectId');

    const orderStatus = getOrderIndexEnforcementStatus();
    assert.equal(orderStatus.enforced, true, 'Order index safety must report enforced: true');

    // 1. Uniqueness enforcement for interview questions: inserting duplicate order in same interview throws E11000
    const testOrder = 8888;
    const qA = await Question.create({
      interview: testInterview._id,
      prompt: `Order Unique Test A ${Date.now()}`,
      normalizedPrompt: `order unique test a ${Date.now()}`,
      type: 'TEXT',
      title: 'Order Uniqueness Test A',
      order: testOrder
    });

    let duplicateOrderCaught = false;
    try {
      await Question.create({
        interview: testInterview._id,
        prompt: `Order Unique Test B ${Date.now()}`,
        normalizedPrompt: `order unique test b ${Date.now()}`,
        type: 'TEXT',
        title: 'Order Uniqueness Test B',
        order: testOrder // Duplicate order!
      });
    } catch (err) {
      if (err.code === 11000 || err.codeName === 'DuplicateKey') {
        duplicateOrderCaught = true;
      }
    }
    assert.equal(duplicateOrderCaught, true, 'Duplicate order within same interview must trigger E11000');

    // 2. Partial filter verification: repository questions (interview: null) with duplicate order do NOT collide
    const repoQA = await Question.create({
      interview: null,
      prompt: `Repo Question A ${Date.now()}`,
      normalizedPrompt: `repo question a ${Date.now()}`,
      type: 'CODING',
      title: 'Global Question A',
      order: testOrder,
      isRepositoryQuestion: true
    });

    const repoQB = await Question.create({
      interview: null,
      prompt: `Repo Question B ${Date.now()}`,
      normalizedPrompt: `repo question b ${Date.now()}`,
      type: 'CODING',
      title: 'Global Question B',
      order: testOrder, // Identical order on interview: null
      isRepositoryQuestion: true
    });

    assert.ok(repoQA._id);
    assert.ok(repoQB._id, 'Repository questions with interview: null must not trigger order collision due to partial filter');

    // Cleanup test questions
    await Question.deleteMany({ _id: { $in: [qA._id, repoQA._id, repoQB._id] } });
  });

  // Test 1 & 2 & 3: Two independent instances submitting identical prompt concurrently
  await t.test('Real Test 1-3: Concurrent identical submissions across two independent service instances persist exactly one Question and one Turn', async () => {
    const prompt = `Explain database index B-Tree vs LSM-Tree concurrency ${Date.now()}`;
    const socketRooms = new Set([testInterview.roomCode]);

    let broadcastsInst1 = [];
    let broadcastsInst2 = [];

    const mockIo1 = { to: () => ({ emit: (evt, data) => broadcastsInst1.push({ evt, data }) }) };
    const mockIo2 = { to: () => ({ emit: (evt, data) => broadcastsInst2.push({ evt, data }) }) };

    // Fire concurrently
    const [res1, res2] = await Promise.all([
      executeFollowUpPush({
        roomId: testInterview.roomCode,
        interviewId: testInterview._id.toString(),
        followUpQuestion: prompt,
        user: testUser,
        socketRooms,
        io: mockIo1
      }),
      executeFollowUpPush({
        roomId: testInterview.roomCode,
        interviewId: testInterview._id.toString(),
        followUpQuestion: prompt,
        user: testUser,
        socketRooms,
        io: mockIo2
      })
    ]);

    // Exactly one must succeed, exactly one must receive duplicate rejection
    const successCount = [res1, res2].filter((r) => r.success).length;
    const duplicateCount = [res1, res2].filter((r) => r.code === 'DUPLICATE_QUESTION' || r.code === 'RACE_CONDITION' || r.code === 'DUPLICATE_RAPID').length;

    assert.equal(successCount, 1, 'Exactly one concurrent push must succeed');
    assert.equal(duplicateCount, 1, 'Losing concurrent push must be rejected as duplicate');

    // Verify in real MongoDB collections
    const normalized = normalizePrompt(prompt);
    const persistedQuestions = await Question.find({ interview: testInterview._id, normalizedPrompt: normalized });
    assert.equal(persistedQuestions.length, 1, 'Real MongoDB must have exactly 1 Question document');

    const freshInterview = await Interview.findById(testInterview._id).lean();
    const turns = freshInterview.adaptiveTurns.filter((t) => t.normalizedPrompt === normalized);
    assert.equal(turns.length, 1, 'Real MongoDB must have exactly 1 adaptive turn');
  });

  // Test 4: Case and whitespace normalization on real database
  await t.test('Real Test 4: Duplicate prompts differing only in capitalization and whitespace are rejected', async () => {
    const rawPromptA = '   How does Garbage Collection WORK in V8? \n\t  ';
    const rawPromptB = 'how does garbage collection work in v8?';
    const socketRooms = new Set([testInterview.roomCode]);

    const resA = await executeFollowUpPush({
      roomId: testInterview.roomCode,
      interviewId: testInterview._id.toString(),
      followUpQuestion: rawPromptA,
      user: testUser,
      socketRooms
    });
    assert.equal(resA.success, true);

    _recentPushes.clear(); // Clear memory cache to test real DB query & index deduplication
    _activeFollowUpLocks.clear();

    const resB = await executeFollowUpPush({
      roomId: testInterview.roomCode,
      interviewId: testInterview._id.toString(),
      followUpQuestion: rawPromptB,
      user: testUser,
      socketRooms
    });
    assert.equal(resB.success, false);
    assert.equal(resB.code, 'DUPLICATE_QUESTION');
  });

  // Test 5 & 6: Different prompts submitted concurrently neither is lost and order collisions handled
  await t.test('Real Test 5-6: Different concurrent prompts are both persisted with distinct order numbers', async () => {
    const prompt1 = `Unique Question Alpha ${Date.now()}`;
    const prompt2 = `Unique Question Beta ${Date.now()}`;
    const socketRooms = new Set([testInterview.roomCode]);

    const [res1, res2] = await Promise.all([
      executeFollowUpPush({
        roomId: testInterview.roomCode,
        interviewId: testInterview._id.toString(),
        followUpQuestion: prompt1,
        user: testUser,
        socketRooms
      }),
      executeFollowUpPush({
        roomId: testInterview.roomCode,
        interviewId: testInterview._id.toString(),
        followUpQuestion: prompt2,
        user: testUser,
        socketRooms
      })
    ]);

    assert.equal(res1.success, true);
    assert.equal(res2.success, true);

    const doc1 = await Question.findOne({ interview: testInterview._id, normalizedPrompt: normalizePrompt(prompt1) });
    const doc2 = await Question.findOne({ interview: testInterview._id, normalizedPrompt: normalizePrompt(prompt2) });

    assert.ok(doc1);
    assert.ok(doc2);
    assert.notEqual(doc1.order, doc2.order, 'Orders must be distinct without collision');
  });

  // Test 7: MongoDB duplicate-key error recovery
  await t.test('Real Test 7: Direct duplicate insert at MongoDB level throws E11000 and is handled', async () => {
    const prompt = `Unique Key Test ${Date.now()}`;
    const normalized = normalizePrompt(prompt);

    await Question.create({
      interview: testInterview._id,
      prompt,
      normalizedPrompt: normalized,
      type: 'TEXT',
      title: 'Prompt 1',
      order: 999
    });

    // Second create with same interview + normalizedPrompt must trigger E11000 from real index
    let duplicateKeyCaught = false;
    try {
      await Question.create({
        interview: testInterview._id,
        prompt: prompt.toUpperCase(),
        normalizedPrompt: normalized,
        type: 'TEXT',
        title: 'Prompt 2',
        order: 1000
      });
    } catch (err) {
      if (err.code === 11000 || err.codeName === 'DuplicateKey') {
        duplicateKeyCaught = true;
      }
    }
    assert.equal(duplicateKeyCaught, true, 'Real MongoDB unique index must throw E11000');
  });

  // Test 8: Behavior when unique index is missing (atomic interview filter still prevents duplicate turn)
  await t.test('Real Test 8: Atomic reservation filter protects turns even without unique Question index', async () => {
    const prompt = `Unindexed Atomic Protection ${Date.now()}`;
    const normalized = normalizePrompt(prompt);

    // Add turn directly to interview
    await Interview.findByIdAndUpdate(testInterview._id, {
      $push: { adaptiveTurns: { question: prompt, normalizedPrompt: normalized } }
    });

    const res = await executeFollowUpPush({
      roomId: testInterview.roomCode,
      interviewId: testInterview._id.toString(),
      followUpQuestion: prompt,
      user: testUser,
      socketRooms: new Set([testInterview.roomCode])
    });

    assert.equal(res.success, false);
    assert.equal(res.code, 'DUPLICATE_QUESTION');
  });

  // Test 9: Index safety inspection, functional equivalence, and conflict preservation
  await t.test('Real Test 9: Index inspection verifies functional equivalence without dropping existing indexes', async () => {
    const status = getIndexEnforcementStatus();
    assert.ok(status.checked);
    assert.equal(status.enforced, true);

    // Verify validateIndexProperties against active collection index
    const indexes = await Question.collection.indexes();
    const activeIndex = indexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_KEY_PATTERN));
    assert.ok(activeIndex, 'Active index on keys { interview: 1, normalizedPrompt: 1 } must exist');
    const validation = validateIndexProperties(activeIndex);
    assert.equal(validation.valid, true, 'Active index must pass property validation');

    // Verify incompatible options rejection without dropping
    let dropCalled = false;
    const dummyCollection = {
      indexes: async () => [{
        name: 'incompatible_idx',
        key: { interview: 1, normalizedPrompt: 1 },
        unique: false
      }],
      dropIndex: async () => {
        dropCalled = true;
        throw new Error('Should never drop production index!');
      }
    };
    const conflictModel = {
      collection: dummyCollection,
      find: () => ({ select: () => ({ lean: async () => [] }) }),
      aggregate: async () => []
    };
    const conflictResult = await safeEnsureNormalizedPromptIndex(conflictModel);
    assert.equal(conflictResult.enforced, false);
    assert.equal(conflictResult.reason, 'EXISTING_INDEX_CONFLICT_OPTIONS');
    assert.equal(dropCalled, false, 'Must not drop conflicting production index');

    // Re-verify real model status remains enforced
    await safeEnsureNormalizedPromptIndex(Question);
  });

  // Test 10: Compensation rollback when interview update fails
  await t.test('Real Test 10: Rollback deletes created Question document if Interview update returns null', async () => {
    const fakeInterviewId = new mongoose.Types.ObjectId().toString();
    const prompt = `Rollback Test Question ${Date.now()}`;

    const res = await executeFollowUpPush({
      roomId: 'NONEXISTENT_ROOM',
      interviewId: fakeInterviewId,
      followUpQuestion: prompt,
      user: testUser,
      socketRooms: new Set(['NONEXISTENT_ROOM'])
    });

    assert.equal(res.success, false);
    const orphaned = await Question.findOne({ interview: fakeInterviewId });
    assert.equal(orphaned, null, 'No orphaned question document must remain');
  });

  // Test 11: No success event emitted if persistence fails
  await t.test('Real Test 11: No success event is emitted unless all persistence succeeds', async () => {
    let emitted = [];
    const mockIo = { to: () => ({ emit: (evt, data) => emitted.push({ evt, data }) }) };

    const res = await executeFollowUpPush({
      roomId: testInterview.roomCode,
      interviewId: new mongoose.Types.ObjectId().toString(), // invalid ID mismatch
      followUpQuestion: 'Will fail auth/room check',
      user: testUser,
      socketRooms: new Set([testInterview.roomCode]),
      io: mockIo
    });

    assert.equal(res.success, false);
    assert.equal(emitted.length, 0, 'Zero events emitted on failure');
  });

  // Test 12: Scenario A - Clean installation migration and repeat idempotency
  await t.test('Real Test 12: Scenario A (Clean install) - Migration ensures canonical indexes and repeat run is idempotent', async () => {
    const migrateQuestions = require('../src/config/migrate-questions');

    // Run 1: Ensures indexes
    await migrateQuestions(Question, Interview);
    const indexesAfterRun1 = await Question.collection.indexes();
    const promptIdx1 = indexesAfterRun1.find((idx) => areKeysExactMatch(idx.key, CANONICAL_KEY_PATTERN));
    const orderIdx1 = indexesAfterRun1.find((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));

    assert.ok(promptIdx1, 'Prompt index must exist after clean migration');
    assert.ok(orderIdx1, 'Order index must exist after clean migration');

    // Run 2: Repeat migration is safe, non-destructive, and idempotent
    await migrateQuestions(Question, Interview);
    const indexesAfterRun2 = await Question.collection.indexes();

    assert.equal(indexesAfterRun2.length, indexesAfterRun1.length, 'Index count must not change on repeated run');
    const statusPrompt = getIndexEnforcementStatus();
    const statusOrder = getOrderIndexEnforcementStatus();
    assert.equal(statusPrompt.enforced, true);
    assert.equal(statusOrder.enforced, true);
  });

  // Test 13: Scenario B - Legacy installation migration conflict safety and unrelated index preservation on a real MongoDB collection
  await t.test('Real Test 13: Scenario B (Legacy database) - Preserves unrelated indexes and safely stops on incompatible options on real collection', async () => {
    const migrateQuestions = require('../src/config/migrate-questions');
    const legacyCollName = 'legacy_questions_scenario_b_test';
    const legacyColl = mongoose.connection.db.collection(legacyCollName);

    // 0. Clean slate for disposable test collection
    await legacyColl.drop().catch(() => {});

    // 1. Setup real legacy indexes in MongoDB before migration:
    //    - Unrelated index: { companyId: 1, createdAt: -1 }
    //    - Legacy incompatible index: { interview: 1, order: 1 } (unique: true, but NO partialFilterExpression)
    await legacyColl.createIndex({ companyId: 1, createdAt: -1 }, { name: 'companyId_1_createdAt_-1' });
    await legacyColl.createIndex({ interview: 1, order: 1 }, { name: 'interview_1_order_1', unique: true });

    // 2. Verify before metadata directly from MongoDB
    const indexesBefore = await legacyColl.indexes();
    assert.equal(indexesBefore.length, 3, 'Must have _id_, companyId, and legacy order index');
    const legacyOrderBefore = indexesBefore.find((idx) => idx.name === 'interview_1_order_1');
    assert.ok(legacyOrderBefore, 'Legacy order index must exist before migration');
    assert.equal(legacyOrderBefore.unique, true);
    assert.equal(legacyOrderBefore.partialFilterExpression, undefined, 'Must lack partial filter expression');
    assert.ok(indexesBefore.find((idx) => idx.name === 'companyId_1_createdAt_-1'), 'Unrelated index must exist');

    // 3. Create a disposable Mongoose Model wrapper pointing to this real collection
    if (mongoose.models['LegacyQuestionScenarioB']) {
      delete mongoose.models['LegacyQuestionScenarioB'];
    }
    const LegacyQuestion = mongoose.model(
      'LegacyQuestionScenarioB',
      Question.schema,
      legacyCollName
    );

    // 4. Run migration against the legacy collection
    const migrationResult = await migrateQuestions(LegacyQuestion, Interview);

    // 5. Assert migration halted safely and reported blocked status
    assert.equal(migrationResult.success, false, 'Migration must report success: false when order index is blocked');
    assert.equal(migrationResult.enforced, false, 'Migration must report enforced: false');
    assert.equal(migrationResult.orderIndex.enforced, false);
    assert.equal(migrationResult.orderIndex.reason, 'EXISTING_ORDER_INDEX_CONFLICT_OPTIONS');
    assert.ok(migrationResult.orderIndex.details.maintenanceSteps.length > 0, 'Must produce actionable maintenance steps');
    assert.ok(migrationResult.orderIndex.details.rollbackPlan, 'Must provide rollback plan');

    // 6. Query actual MongoDB index metadata after migration attempt
    const indexesAfter = await legacyColl.indexes();

    // Verify unrelated index was NOT dropped
    const unrelatedAfter = indexesAfter.find((idx) => idx.name === 'companyId_1_createdAt_-1');
    assert.ok(unrelatedAfter, 'Unrelated companyId index must remain intact');

    // Verify incompatible legacy order index was NOT dropped or overwritten
    const legacyOrderAfter = indexesAfter.find((idx) => idx.name === 'interview_1_order_1');
    assert.ok(legacyOrderAfter, 'Incompatible legacy order index must remain intact in real MongoDB');
    assert.equal(legacyOrderAfter.unique, true);
    assert.equal(legacyOrderAfter.partialFilterExpression, undefined, 'Legacy index must still lack partialFilterExpression');

    // Verify no conflicting duplicate order index was created
    const orderKeyIndexes = indexesAfter.filter((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));
    assert.equal(orderKeyIndexes.length, 1, 'Exactly one index on { interview, order } must exist (legacy one)');

    // 7. Cleanup disposable collection
    await legacyColl.drop().catch(() => {});
    delete mongoose.models['LegacyQuestionScenarioB'];
  });

  // Test 14: Concurrent interview completion & single report idempotency
  await t.test('Real Test 14: Concurrent interview completions are atomic and produce exactly one InterviewReport', async () => {
    const {
      startInterviewAtomic,
      completeInterviewAtomic
    } = require('../src/modules/interviews/lifecycle.service');
    const InterviewReport = require('../src/modules/interviews/report.model');

    const concurrentInterview = await Interview.create({
      title: 'Concurrent Completion Session',
      roomCode: `CC_${Date.now().toString().slice(-6)}`,
      createdBy: testUser._id,
      interviewType: 'CODING',
      status: 'WAITING',
      currentQuestionIndex: 0,
      participants: [{ user: testUser._id, role: 'COMPANY' }],
      adaptiveTurns: []
    });

    const startRes = await startInterviewAtomic({
      interviewId: concurrentInterview._id,
      user: testUser
    });
    assert.equal(startRes.interview.status, 'ACTIVE');

    const [compA, compB] = await Promise.all([
      completeInterviewAtomic({
        interviewId: concurrentInterview._id,
        user: testUser,
        generateReport: true
      }),
      completeInterviewAtomic({
        interviewId: concurrentInterview._id,
        user: testUser,
        generateReport: true
      })
    ]);

    assert.equal(compA.interview.status, 'COMPLETED');
    assert.equal(compB.interview.status, 'COMPLETED');
    assert.ok(
      compA.alreadyCompleted || compB.alreadyCompleted,
      'One of two concurrent completeInterviewAtomic calls must observe alreadyCompleted: true'
    );

    const reports = await InterviewReport.find({ interviewId: concurrentInterview._id }).lean();
    assert.equal(reports.length, 1, 'Concurrent completion must produce exactly one InterviewReport');
    assert.equal(reports[0].reportStatus, 'INCOMPLETE');
    assert.equal(reports[0].overallScore, null);

    await InterviewReport.deleteMany({ interviewId: concurrentInterview._id });
    await Interview.deleteOne({ _id: concurrentInterview._id });
  });
});
