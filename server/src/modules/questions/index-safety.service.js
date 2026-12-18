const { normalizePrompt } = require('../interviews/followup.service');
const { sanitizeErrorMessage } = require('../../shared/utils/sanitize-uri.utils');

const getCollectionName = (model) => {
  try {
    return model?.collection?.collectionName || model?.collection?.name || model?.modelName || 'questions';
  } catch (_) {
    return model?.modelName || 'questions';
  }
};

const CANONICAL_INDEX_NAME = 'interview_1_normalizedPrompt_1_unique';
const CANONICAL_KEY_PATTERN = { interview: 1, normalizedPrompt: 1 };
const CANONICAL_OPTIONS = {
  name: CANONICAL_INDEX_NAME,
  unique: true,
  partialFilterExpression: {
    interview: { $type: 'objectId' },
    normalizedPrompt: { $type: 'string' }
  },
  background: true
};

const CANONICAL_ORDER_INDEX_NAME = 'interview_1_order_1';
const CANONICAL_ORDER_KEY_PATTERN = { interview: 1, order: 1 };
const CANONICAL_ORDER_OPTIONS = {
  name: CANONICAL_ORDER_INDEX_NAME,
  unique: true,
  partialFilterExpression: {
    interview: { $type: 'objectId' }
  },
  background: true
};

/**
 * Index Safety Policy & Lifecycle Contract
 * 
 * 1. Target Canonical Indexes:
 *    A. Prompt Deduplication:
 *       - Name: 'interview_1_normalizedPrompt_1_unique'
 *       - Keys: { interview: 1, normalizedPrompt: 1 } (exact order)
 *       - Options: { unique: true, partialFilterExpression: { interview: { $type: 'objectId' }, normalizedPrompt: { $type: 'string' } }, background: true }
 *    B. Question Order Uniqueness:
 *       - Name: 'interview_1_order_1'
 *       - Keys: { interview: 1, order: 1 } (exact order)
 *       - Options: { unique: true, partialFilterExpression: { interview: { $type: 'objectId' } }, background: true }
 * 
 * 2. Index Lifecycle Conditions:
 *    - CREATED:
 *      An index is created ONLY when no index matching the canonical key pattern exists on the collection,
 *      and pre-creation duplicate checks find 0 duplicate groups. Immediately after creation, actual
 *      MongoDB collection metadata is re-read to verify all index properties before reporting enforced: true.
 *    - RETAINED:
 *      An existing index matching the canonical keys is retained as active and enforced if and only if
 *      all functional properties match (exact key pattern, unique === true, equivalent partialFilterExpression).
 *      If named canonically, reason is INDEX_ALREADY_EXISTS / ORDER_INDEX_ALREADY_EXISTS. If named differently,
 *      it is retained under INDEX_ENFORCED_WITH_LEGACY_NAME with isCanonicalName: false.
 *    - REPLACED / REMOVED:
 *      An index is NEVER dropped or altered automatically by migration scripts or runtime safety services.
 *      Automatic drops risk data loss, race conditions, and removal of active uniqueness guarantees.
 *      When an existing index has incompatible options (e.g. non-partial interview_1_order_1 or non-unique),
 *      the service reports enforced: false with an explicit conflict status (EXISTING_INDEX_CONFLICT_OPTIONS or
 *      EXISTING_ORDER_INDEX_CONFLICT_OPTIONS) and logs safe manual remediation steps.
 * 
 * 3. Mongoose Index Sync:
 *    Question.syncIndexes() is strictly prohibited in migration paths to prevent accidental index drops.
 */

let indexEnforcementState = {
  checked: false,
  enforced: false,
  reason: 'UNINITIALIZED',
  indexName: null,
  isCanonicalName: false,
  canonicalIndexName: CANONICAL_INDEX_NAME,
  duplicateGroupsCount: 0,
  details: null
};

let orderIndexEnforcementState = {
  checked: false,
  enforced: false,
  reason: 'UNINITIALIZED',
  indexName: null,
  duplicateGroupsCount: 0,
  details: null
};

function normalizeFilter(filter) {
  if (!filter || typeof filter !== 'object') return null;
  const normalized = {};
  for (const key of Object.keys(filter).sort()) {
    const val = filter[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      normalized[key] = normalizeFilter(val);
    } else {
      normalized[key] = val;
    }
  }
  return normalized;
}

function areFiltersEquivalent(f1, f2) {
  if (!f1 && !f2) return true;
  if (!f1 || !f2) return false;
  return JSON.stringify(normalizeFilter(f1)) === JSON.stringify(normalizeFilter(f2));
}

function areKeysExactMatch(actualKey, expectedKey) {
  const actualEntries = Object.entries(actualKey || {});
  const expectedEntries = Object.entries(expectedKey || {});
  if (actualEntries.length !== expectedEntries.length) return false;
  for (let i = 0; i < actualEntries.length; i++) {
    if (actualEntries[i][0] !== expectedEntries[i][0] || actualEntries[i][1] !== expectedEntries[i][1]) {
      return false;
    }
  }
  return true;
}

function validateIndexProperties(indexMeta) {
  if (!indexMeta) return { valid: false, reason: 'INDEX_MISSING' };
  if (!areKeysExactMatch(indexMeta.key, CANONICAL_KEY_PATTERN)) {
    return {
      valid: false,
      reason: 'KEY_PATTERN_MISMATCH',
      detail: { expected: CANONICAL_KEY_PATTERN, actual: indexMeta.key }
    };
  }
  if (!indexMeta.unique) {
    return {
      valid: false,
      reason: 'NOT_UNIQUE',
      detail: { expectedUnique: true, actualUnique: indexMeta.unique }
    };
  }
  if (!areFiltersEquivalent(indexMeta.partialFilterExpression, CANONICAL_OPTIONS.partialFilterExpression)) {
    return {
      valid: false,
      reason: 'PARTIAL_FILTER_MISMATCH',
      detail: {
        expected: CANONICAL_OPTIONS.partialFilterExpression,
        actual: indexMeta.partialFilterExpression
      }
    };
  }
  return { valid: true };
}

/**
 * Backfill normalizedPrompt on legacy questions missing the field.
 * Safe to rerun and preserves all existing questions without mutation of other fields.
 */
async function backfillNormalizedPrompts(QuestionModel) {
  const Question = QuestionModel || require('./question.model');

  const unmigrated = await Question.find({
    $or: [
      { normalizedPrompt: { $exists: false } },
      { normalizedPrompt: null },
      { normalizedPrompt: '' }
    ]
  }).select('_id prompt').lean();

  if (!unmigrated || unmigrated.length === 0) {
    return { backfilledCount: 0 };
  }

  const collName = getCollectionName(Question);
  console.log(`[Index Safety (${collName})] Backfilling normalizedPrompt for ${unmigrated.length} legacy question(s)...`);
  let count = 0;
  for (const q of unmigrated) {
    const normalized = normalizePrompt(q.prompt);
    await Question.updateOne(
      { _id: q._id },
      { $set: { normalizedPrompt: normalized } }
    );
    count += 1;
  }

  console.log(`[Index Safety (${collName})] Successfully backfilled ${count} legacy question(s).`);
  return { backfilledCount: count };
}

/**
 * Detect existing duplicate normalized prompts within the same interview.
 * Returns grouping of duplicate IDs without deleting or merging any records.
 */
async function detectDuplicateNormalizedPrompts(QuestionModel) {
  const Question = QuestionModel || require('./question.model');

  // Aggregation group on { interview, normalizedPrompt }
  const duplicates = await Question.aggregate([
    {
      $match: {
        interview: { $type: 'objectId' },
        normalizedPrompt: { $type: 'string', $ne: '' }
      }
    },
    {
      $group: {
        _id: { interview: '$interview', normalizedPrompt: '$normalizedPrompt' },
        count: { $sum: 1 },
        questionIds: { $push: '$_id' }
      }
    },
    {
      $match: { count: { $gt: 1 } }
    }
  ]);

  return duplicates || [];
}

/**
 * Safely verify, backfill, and ensure the canonical unique normalized-prompt index.
 * 
 * Rules:
 * 1. Backfills missing normalizedPrompt values using production normalizePrompt.
 * 2. If duplicate groups exist, logs full diagnostics and DEFERS unique index creation
 *    to guarantee ZERO data loss.
 * 3. Inspects existing indexes on the collection:
 *    - Validates exact keys ({ interview: 1, normalizedPrompt: 1 }), uniqueness, and partialFilterExpression.
 *    - If canonical index or equivalent unique index exists, confirms enforcement without re-creating.
 *    - If an incompatible index exists (wrong options or non-unique), logs warning with remediation and does not drop.
 * 4. Re-reads index metadata directly from MongoDB after creation to verify all properties before reporting enforced: true.
 */
async function safeEnsureNormalizedPromptIndex(QuestionModel) {
  const Question = QuestionModel || require('./question.model');
  const collName = getCollectionName(Question);

  try {
    // 0. Verify collection availability if present
    let collection = null;
    try {
      collection = Question.collection;
    } catch (connErr) {
      indexEnforcementState = {
        checked: false,
        enforced: false,
        reason: 'MONGODB_UNAVAILABLE',
        indexName: null,
        isCanonicalName: false,
        canonicalIndexName: CANONICAL_INDEX_NAME,
        duplicateGroupsCount: 0,
        error: sanitizeErrorMessage(connErr)
      };
      console.warn(`[Index Safety Warning (${collName})] MongoDB unavailable: ${sanitizeErrorMessage(connErr)}`);
      return indexEnforcementState;
    }

    // 1. Backfill legacy questions
    try {
      await backfillNormalizedPrompts(Question);
    } catch (backfillErr) {
      const isConnErr = backfillErr.name === 'MongooseServerSelectionError' ||
        backfillErr.name === 'MongoNetworkError' ||
        String(backfillErr.message || '').includes('buffering timed out');
      if (isConnErr) {
        indexEnforcementState = {
          checked: false,
          enforced: false,
          reason: 'MONGODB_UNAVAILABLE',
          indexName: null,
          isCanonicalName: false,
          canonicalIndexName: CANONICAL_INDEX_NAME,
          duplicateGroupsCount: 0,
          error: backfillErr.message
        };
        return indexEnforcementState;
      }
      throw backfillErr;
    }

    // 2. Detect existing duplicate normalized prompts
    const duplicates = await detectDuplicateNormalizedPrompts(Question);

    if (duplicates.length > 0) {
      indexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'DUPLICATES_DETECTED',
        indexName: null,
        isCanonicalName: false,
        canonicalIndexName: CANONICAL_INDEX_NAME,
        duplicateGroupsCount: duplicates.length,
        details: duplicates.map((d) => ({
          interviewId: d._id.interview,
          normalizedPrompt: d._id.normalizedPrompt,
          count: d.count,
          questionIds: d.questionIds
        }))
      };

      console.warn(`[Index Safety Warning (${collName})] Found ${duplicates.length} duplicate normalized-prompt group(s) in existing questions. Unique index creation deferred to prevent data loss. Software locks and queries remain active.`);
      return indexEnforcementState;
    }

    // 3. Inspect existing indexes on the collection before attempting creation
    let existingIndexes = [];
    if (typeof collection?.indexes === 'function') {
      try {
        existingIndexes = await collection.indexes();
      } catch (idxErr) {
        const isConnErr = idxErr.name === 'MongooseServerSelectionError' ||
          idxErr.name === 'MongoNetworkError' ||
          String(idxErr.message || '').includes('buffering timed out');
        if (isConnErr) {
          indexEnforcementState = {
            checked: false,
            enforced: false,
            reason: 'MONGODB_UNAVAILABLE',
            indexName: null,
            isCanonicalName: false,
            canonicalIndexName: CANONICAL_INDEX_NAME,
            duplicateGroupsCount: 0,
            error: sanitizeErrorMessage(idxErr)
          };
          return indexEnforcementState;
        }
        existingIndexes = [];
      }
    }

    const matchingIndex = existingIndexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_KEY_PATTERN));

    if (matchingIndex) {
      const validation = validateIndexProperties(matchingIndex);
      if (validation.valid) {
        const isCanonical = matchingIndex.name === CANONICAL_INDEX_NAME;
        indexEnforcementState = {
          checked: true,
          enforced: true,
          reason: isCanonical ? 'INDEX_ALREADY_EXISTS' : 'INDEX_ENFORCED_WITH_LEGACY_NAME',
          indexName: matchingIndex.name,
          isCanonicalName: isCanonical,
          canonicalIndexName: CANONICAL_INDEX_NAME,
          duplicateGroupsCount: 0,
          details: null
        };
        console.log(`[Index Safety (${collName})] Unique index on { interview, normalizedPrompt } verified active: '${matchingIndex.name}'.`);
        return indexEnforcementState;
      }

      // Existing index has incompatible options: do not drop automatically to protect existing data
      indexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'EXISTING_INDEX_CONFLICT_OPTIONS',
        indexName: matchingIndex.name,
        isCanonicalName: matchingIndex.name === CANONICAL_INDEX_NAME,
        canonicalIndexName: CANONICAL_INDEX_NAME,
        duplicateGroupsCount: 0,
        details: {
          existingIndex: matchingIndex,
          validationFailure: validation.reason,
          conflictDetail: validation.detail,
          coexistencePossible: false,
          coexistenceConstraint: 'MongoDB server constraint (code 85 / IndexKeySpecsConflict): Multiple indexes on the exact same key pattern { interview: 1, normalizedPrompt: 1 } cannot coexist on the same collection even if their options or partialFilterExpressions differ.',
          prerequisites: [
            'Create a verified database backup (e.g., mongodump or cluster snapshot).',
            'Schedule a brief maintenance window or verify zero concurrent follow-up question pushes are active.'
          ],
          validationQuery: "db.questions.aggregate([{ $match: { interview: { $type: 'objectId' }, normalizedPrompt: { $type: 'string', $ne: '' } } }, { $group: { _id: { interview: '$interview', normalizedPrompt: '$normalizedPrompt' }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }])",
          maintenanceSteps: [
            '1. Verify no duplicate prompts exist using the validation query above.',
            `2. Drop the conflicting legacy index: db.questions.dropIndex('${matchingIndex.name}')`,
            "3. Create the canonical unique partial index: db.questions.createIndex({ interview: 1, normalizedPrompt: 1 }, { name: 'interview_1_normalizedPrompt_1_unique', unique: true, partialFilterExpression: { interview: { $type: 'objectId' }, normalizedPrompt: { $type: 'string' } }, background: true })",
            "4. Verify index properties: db.questions.getIndexes().find(i => i.name === 'interview_1_normalizedPrompt_1_unique')"
          ],
          rollbackPlan: `If replacement index creation fails, restore the previous index configuration: db.questions.createIndex(${JSON.stringify(matchingIndex.key)}, ${JSON.stringify({ name: matchingIndex.name, ...matchingIndex })})`,
          remediation: `Index '${matchingIndex.name}' on { interview, normalizedPrompt } has incompatible options (${validation.reason}). Automatic dropping is disabled to prevent data loss. Safe remediation: verify query usage, execute the explicit 4-step maintenance procedure in details.maintenanceSteps, and re-run migration.`
        }
      };
      console.warn(`[Index Safety Warning (${collName})] Existing index '${matchingIndex.name}' on { interview, normalizedPrompt } has incompatible options (${validation.reason}). Creation deferred without dropping production index.`);
      return indexEnforcementState;
    }

    // 4. No conflicting index exists; create the canonical unique index safely
    try {
      if (typeof collection?.createIndex === 'function') {
        await collection.createIndex(CANONICAL_KEY_PATTERN, CANONICAL_OPTIONS);

        // Re-read and verify directly from MongoDB index metadata
        let verified = false;
        if (typeof collection.indexes === 'function') {
          const freshIndexes = await collection.indexes();
          const createdMeta = freshIndexes.find((idx) => idx.name === CANONICAL_INDEX_NAME);
          if (createdMeta) {
            const freshValidation = validateIndexProperties(createdMeta);
            verified = freshValidation.valid;
          }
        } else {
          verified = true;
        }

        if (verified) {
          indexEnforcementState = {
            checked: true,
            enforced: true,
            reason: 'INDEX_CREATED_SUCCESSFULLY',
            indexName: CANONICAL_INDEX_NAME,
            isCanonicalName: true,
            canonicalIndexName: CANONICAL_INDEX_NAME,
            duplicateGroupsCount: 0,
            details: null
          };
          console.log(`[Index Safety (${collName})] Canonical unique partial index '${CANONICAL_INDEX_NAME}' verified active.`);
          return indexEnforcementState;
        }
      }

      indexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'INDEX_VERIFICATION_FAILED',
        indexName: CANONICAL_INDEX_NAME,
        isCanonicalName: false,
        canonicalIndexName: CANONICAL_INDEX_NAME,
        duplicateGroupsCount: 0,
        details: null
      };
      return indexEnforcementState;
    } catch (idxErr) {
      indexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'INDEX_CREATION_FAILED',
        indexName: CANONICAL_INDEX_NAME,
        isCanonicalName: false,
        canonicalIndexName: CANONICAL_INDEX_NAME,
        duplicateGroupsCount: 0,
        error: sanitizeErrorMessage(idxErr)
      };

      console.warn(`[Index Safety Warning (${collName})] MongoDB index creation failed:`, sanitizeErrorMessage(idxErr));
      return indexEnforcementState;
    }
  } catch (err) {
    const isConnErr = err.name === 'MongooseServerSelectionError' ||
      err.name === 'MongoNetworkError' ||
      String(err.message || '').includes('buffering timed out');

    indexEnforcementState = {
      checked: false,
      enforced: false,
      reason: isConnErr ? 'MONGODB_UNAVAILABLE' : 'PROCESS_ERROR',
      indexName: null,
      isCanonicalName: false,
      canonicalIndexName: CANONICAL_INDEX_NAME,
      duplicateGroupsCount: 0,
      error: sanitizeErrorMessage(err)
    };
    console.warn(`[Index Safety Warning (${collName})] Index safety verification error:`, sanitizeErrorMessage(err));
    return indexEnforcementState;
  }
}

function getIndexEnforcementStatus() {
  return { ...indexEnforcementState };
}

function validateOrderIndexProperties(indexMeta) {
  if (!indexMeta) return { valid: false, reason: 'INDEX_MISSING' };
  if (!areKeysExactMatch(indexMeta.key, CANONICAL_ORDER_KEY_PATTERN)) {
    return {
      valid: false,
      reason: 'KEY_PATTERN_MISMATCH',
      detail: { expected: CANONICAL_ORDER_KEY_PATTERN, actual: indexMeta.key }
    };
  }
  if (!indexMeta.unique) {
    return {
      valid: false,
      reason: 'NOT_UNIQUE',
      detail: { expectedUnique: true, actualUnique: indexMeta.unique }
    };
  }
  if (!areFiltersEquivalent(indexMeta.partialFilterExpression, CANONICAL_ORDER_OPTIONS.partialFilterExpression)) {
    return {
      valid: false,
      reason: 'PARTIAL_FILTER_MISMATCH',
      detail: {
        expected: CANONICAL_ORDER_OPTIONS.partialFilterExpression,
        actual: indexMeta.partialFilterExpression
      }
    };
  }
  return { valid: true };
}

/**
 * Detect duplicate orders within the same interview.
 * Returns grouping of duplicate IDs without deleting or mutating records.
 */
async function detectDuplicateOrders(QuestionModel) {
  const Question = QuestionModel || require('./question.model');

  const duplicates = await Question.aggregate([
    {
      $match: {
        interview: { $type: 'objectId' },
        order: { $type: 'number' }
      }
    },
    {
      $group: {
        _id: { interview: '$interview', order: '$order' },
        count: { $sum: 1 },
        questionIds: { $push: '$_id' }
      }
    },
    {
      $match: { count: { $gt: 1 } }
    }
  ]);

  return duplicates || [];
}

/**
 * Safely verify and ensure the canonical unique partial order index.
 * 
 * Rules:
 * 1. Checks existing indexes on { interview: 1, order: 1 }.
 * 2. If valid partial unique index exists, retains it without modification.
 * 3. If an incompatible index exists (e.g. lacks partial filter or non-unique):
 *    DOES NOT drop it automatically! Returns EXISTING_ORDER_INDEX_CONFLICT_OPTIONS
 *    and provides safe manual remediation instructions.
 * 4. Checks for existing duplicate order values across questions in each interview;
 *    if found, defers index creation to prevent data loss.
 * 5. Creates canonical order index on clean collections and re-reads metadata from
 *    MongoDB to verify properties before returning enforced: true.
 */
async function safeEnsureOrderIndex(QuestionModel) {
  const Question = QuestionModel || require('./question.model');
  const collName = getCollectionName(Question);

  try {
    let collection = null;
    try {
      collection = Question.collection;
    } catch (connErr) {
      orderIndexEnforcementState = {
        checked: false,
        enforced: false,
        reason: 'MONGODB_UNAVAILABLE',
        indexName: null,
        duplicateGroupsCount: 0,
        error: sanitizeErrorMessage(connErr)
      };
      return orderIndexEnforcementState;
    }

    let existingIndexes = [];
    if (typeof collection?.indexes === 'function') {
      try {
        existingIndexes = await collection.indexes();
      } catch (idxErr) {
        const isConnErr = idxErr.name === 'MongooseServerSelectionError' ||
          idxErr.name === 'MongoNetworkError' ||
          String(idxErr.message || '').includes('buffering timed out');
        if (isConnErr) {
          orderIndexEnforcementState = {
            checked: false,
            enforced: false,
            reason: 'MONGODB_UNAVAILABLE',
            indexName: null,
            duplicateGroupsCount: 0,
            error: sanitizeErrorMessage(idxErr)
          };
          return orderIndexEnforcementState;
        }
        existingIndexes = [];
      }
    }

    const matchingIndex = existingIndexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));

    if (matchingIndex) {
      const validation = validateOrderIndexProperties(matchingIndex);
      if (validation.valid) {
        orderIndexEnforcementState = {
          checked: true,
          enforced: true,
          reason: 'ORDER_INDEX_ALREADY_EXISTS',
          indexName: matchingIndex.name,
          duplicateGroupsCount: 0,
          details: null
        };
        console.log(`[Index Safety (${collName})] Unique partial index on { interview, order } verified active: '${matchingIndex.name}'.`);
        return orderIndexEnforcementState;
      }

      // Existing index has incompatible options (e.g. lacks partial filter or non-unique)
      orderIndexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'EXISTING_ORDER_INDEX_CONFLICT_OPTIONS',
        indexName: matchingIndex.name,
        duplicateGroupsCount: 0,
        details: {
          existingIndex: matchingIndex,
          validationFailure: validation.reason,
          conflictDetail: validation.detail,
          coexistencePossible: false,
          coexistenceConstraint: 'MongoDB server constraint (code 85 / IndexKeySpecsConflict): Multiple indexes on the exact same key pattern { interview: 1, order: 1 } cannot coexist on the same collection even if their options or partialFilterExpressions differ.',
          prerequisites: [
            'Create a verified database backup (e.g., mongodump or cluster snapshot).',
            'Schedule a brief maintenance window or place application in maintenance mode to prevent concurrent question insertions.'
          ],
          validationQuery: "db.questions.aggregate([{ $match: { interview: { $type: 'objectId' }, order: { $type: 'number' } } }, { $group: { _id: { interview: '$interview', order: '$order' }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }])",
          maintenanceSteps: [
            '1. Verify no duplicate orders exist across interview questions using the validation query above.',
            `2. Drop the conflicting legacy index: db.questions.dropIndex('${matchingIndex.name}')`,
            "3. Create the canonical unique partial index: db.questions.createIndex({ interview: 1, order: 1 }, { name: 'interview_1_order_1', unique: true, partialFilterExpression: { interview: { $type: 'objectId' } }, background: true })",
            "4. Verify index properties: db.questions.getIndexes().find(i => i.name === 'interview_1_order_1')"
          ],
          rollbackPlan: `If replacement index creation fails, restore the previous index configuration: db.questions.createIndex(${JSON.stringify(matchingIndex.key)}, ${JSON.stringify({ name: matchingIndex.name, ...matchingIndex })})`,
          remediation: `Index '${matchingIndex.name}' on { interview, order } has incompatible options (${validation.reason}). Automatic dropping is disabled to prevent loss of uniqueness guarantees. Follow the explicit 4-step maintenance procedure in details.maintenanceSteps.`
        }
      };
      console.warn(`[Index Safety Warning (${collName})] Existing index '${matchingIndex.name}' on { interview, order } has incompatible options (${validation.reason}). Creation deferred without dropping production index.`);
      return orderIndexEnforcementState;
    }

    // Detect duplicate orders before creating unique index
    const duplicates = await detectDuplicateOrders(Question);
    if (duplicates.length > 0) {
      orderIndexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'ORDER_DUPLICATES_DETECTED',
        indexName: null,
        duplicateGroupsCount: duplicates.length,
        details: duplicates.map((d) => ({
          interviewId: d._id.interview,
          order: d._id.order,
          count: d.count,
          questionIds: d.questionIds
        }))
      };
      console.warn(`[Index Safety Warning (${collName})] Found ${duplicates.length} duplicate order group(s) in existing questions. Unique index creation deferred to prevent data loss.`);
      return orderIndexEnforcementState;
    }

    // Create canonical order index
    try {
      if (typeof collection?.createIndex === 'function') {
        await collection.createIndex(CANONICAL_ORDER_KEY_PATTERN, CANONICAL_ORDER_OPTIONS);

        let verified = false;
        if (typeof collection.indexes === 'function') {
          const freshIndexes = await collection.indexes();
          const createdMeta = freshIndexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));
          if (createdMeta) {
            const freshValidation = validateOrderIndexProperties(createdMeta);
            verified = freshValidation.valid;
          }
        } else {
          verified = true;
        }

        if (verified) {
          orderIndexEnforcementState = {
            checked: true,
            enforced: true,
            reason: 'ORDER_INDEX_CREATED_SUCCESSFULLY',
            indexName: CANONICAL_ORDER_INDEX_NAME,
            duplicateGroupsCount: 0,
            details: null
          };
          console.log(`[Index Safety (${collName})] Canonical unique partial order index '${CANONICAL_ORDER_INDEX_NAME}' verified active.`);
          return orderIndexEnforcementState;
        }
      }

      orderIndexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'ORDER_INDEX_VERIFICATION_FAILED',
        indexName: CANONICAL_ORDER_INDEX_NAME,
        duplicateGroupsCount: 0,
        details: null
      };
      return orderIndexEnforcementState;
    } catch (idxErr) {
      orderIndexEnforcementState = {
        checked: true,
        enforced: false,
        reason: 'ORDER_INDEX_CREATION_FAILED',
        indexName: CANONICAL_ORDER_INDEX_NAME,
        duplicateGroupsCount: 0,
        error: sanitizeErrorMessage(idxErr)
      };
      console.warn(`[Index Safety Warning (${collName})] MongoDB order index creation failed:`, sanitizeErrorMessage(idxErr));
      return orderIndexEnforcementState;
    }
  } catch (err) {
    const isConnErr = err.name === 'MongooseServerSelectionError' ||
      err.name === 'MongoNetworkError' ||
      String(err.message || '').includes('buffering timed out');

    orderIndexEnforcementState = {
      checked: false,
      enforced: false,
      reason: isConnErr ? 'MONGODB_UNAVAILABLE' : 'PROCESS_ERROR',
      indexName: null,
      duplicateGroupsCount: 0,
      error: sanitizeErrorMessage(err)
    };
    console.warn(`[Index Safety Warning (${collName})] Order index safety error:`, sanitizeErrorMessage(err));
    return orderIndexEnforcementState;
  }
}

function getOrderIndexEnforcementStatus() {
  return { ...orderIndexEnforcementState };
}

async function safeListCollectionIndexes(collection) {
  if (typeof collection?.indexes !== 'function') return [];
  try {
    return await collection.indexes();
  } catch (err) {
    if (err?.code === 26 || err?.codeName === 'NamespaceNotFound' || String(err?.message || '').includes('ns does not exist')) {
      return [];
    }
    throw err;
  }
}

/**
 * Inspect existing indexes, duplicate records, and compatibility without modifying the database.
 */
async function inspectMigrationDryRun(QuestionModel) {
  const Question = QuestionModel || require('./question.model');
  const collection = Question.collection;
  const existingIndexes = await safeListCollectionIndexes(collection);

  const promptIdx = existingIndexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_KEY_PATTERN));
  const orderIdx = existingIndexes.find((idx) => areKeysExactMatch(idx.key, CANONICAL_ORDER_KEY_PATTERN));
  const promptValidation = validateIndexProperties(promptIdx);
  const orderValidation = validateOrderIndexProperties(orderIdx);

  const [duplicatePrompts, duplicateOrders, missingNormalizedCount] = await Promise.all([
    detectDuplicateNormalizedPrompts(Question),
    detectDuplicateOrders(Question),
    Question.countDocuments({
      $or: [
        { normalizedPrompt: { $exists: false } },
        { normalizedPrompt: null },
        { normalizedPrompt: '' }
      ]
    })
  ]);

  return {
    dryRun: true,
    collection: getCollectionName(Question),
    existingIndexesCount: existingIndexes.length,
    promptIndex: {
      present: Boolean(promptIdx),
      name: promptIdx?.name || null,
      valid: promptValidation.valid,
      reason: promptValidation.valid ? 'COMPATIBLE' : promptValidation.reason,
      detail: promptValidation.detail || null
    },
    orderIndex: {
      present: Boolean(orderIdx),
      name: orderIdx?.name || null,
      valid: orderValidation.valid,
      reason: orderValidation.valid ? 'COMPATIBLE' : orderValidation.reason,
      detail: orderValidation.detail || null
    },
    duplicatePromptsCount: duplicatePrompts.length,
    duplicateOrdersCount: duplicateOrders.length,
    missingNormalizedPromptCount: missingNormalizedCount,
    requiresExplicitIndexReplacement: Boolean(
      (promptIdx && !promptValidation.valid) || (orderIdx && !orderValidation.valid)
    ),
    readyForCanonicalIndexes:
      duplicatePrompts.length === 0 &&
      duplicateOrders.length === 0 &&
      promptValidation.valid &&
      orderValidation.valid
  };
}

/**
 * Explicitly replace a conflicting legacy index ONLY when approved by the operator
 * and after verifying zero duplicate records would violate the canonical unique index.
 */
async function replaceConflictingIndexWithApproval(QuestionModel, { indexType = 'order', approve = false } = {}) {
  if (approve !== true) {
    throw new Error('Explicit approval (approve: true / --approve-index-replacement) is required before replacing an existing index.');
  }
  const Question = QuestionModel || require('./question.model');
  const collection = Question.collection;
  const keyPattern = indexType === 'prompt' ? CANONICAL_KEY_PATTERN : CANONICAL_ORDER_KEY_PATTERN;
  const canonicalOptions = indexType === 'prompt' ? CANONICAL_OPTIONS : CANONICAL_ORDER_OPTIONS;
  const validator = indexType === 'prompt' ? validateIndexProperties : validateOrderIndexProperties;
  const duplicateChecker = indexType === 'prompt' ? detectDuplicateNormalizedPrompts : detectDuplicateOrders;

  const existingIndexes = await safeListCollectionIndexes(collection);
  const matchingIndex = existingIndexes.find((idx) => areKeysExactMatch(idx.key, keyPattern));
  if (!matchingIndex) {
    return { replaced: false, reason: 'NO_EXISTING_INDEX' };
  }

  const validation = validator(matchingIndex);
  if (validation.valid) {
    return { replaced: false, reason: 'ALREADY_COMPATIBLE', indexName: matchingIndex.name };
  }

  const duplicates = await duplicateChecker(Question);
  if (duplicates.length > 0) {
    throw new Error(
      `Cannot replace ${indexType} index while ${duplicates.length} duplicate record group(s) exist. Resolve duplicates first.`
    );
  }

  await collection.dropIndex(matchingIndex.name);
  try {
    await collection.createIndex(keyPattern, canonicalOptions);
    const freshIndexes = await collection.indexes();
    const created = freshIndexes.find((idx) => areKeysExactMatch(idx.key, keyPattern));
    const freshCheck = validator(created);
    if (!freshCheck.valid) {
      throw new Error(`Post-replacement verification failed: ${freshCheck.reason}`);
    }
    return {
      replaced: true,
      droppedIndexName: matchingIndex.name,
      createdIndexName: created.name,
      verified: true
    };
  } catch (err) {
    // Attempt best-effort rollback of previous index options
    try {
      const rollbackOpts = { name: matchingIndex.name };
      if (matchingIndex.unique) rollbackOpts.unique = true;
      if (matchingIndex.partialFilterExpression) rollbackOpts.partialFilterExpression = matchingIndex.partialFilterExpression;
      await collection.createIndex(matchingIndex.key, rollbackOpts);
    } catch (_) {}
    throw err;
  }
}

module.exports = {
  CANONICAL_INDEX_NAME,
  CANONICAL_KEY_PATTERN,
  CANONICAL_OPTIONS,
  CANONICAL_ORDER_INDEX_NAME,
  CANONICAL_ORDER_KEY_PATTERN,
  CANONICAL_ORDER_OPTIONS,
  normalizeFilter,
  areFiltersEquivalent,
  areKeysExactMatch,
  validateIndexProperties,
  validateOrderIndexProperties,
  backfillNormalizedPrompts,
  detectDuplicateNormalizedPrompts,
  detectDuplicateOrders,
  safeEnsureNormalizedPromptIndex,
  safeEnsureOrderIndex,
  getIndexEnforcementStatus,
  getOrderIndexEnforcementStatus,
  inspectMigrationDryRun,
  replaceConflictingIndexWithApproval
};
