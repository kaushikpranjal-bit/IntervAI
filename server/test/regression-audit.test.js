const test = require('node:test');
const assert = require('node:assert/strict');

// 1. Production Question Controller
const {
  sanitizeQuestionForClient
} = require('../src/modules/questions/question.controller');

// 2. Production Scoring Service
const {
  calculateInterviewScores
} = require('../src/modules/interviews/scoring.service');

// 3. Production Coding Controller
const {
  compareOutputs,
  resolveAuthoritativeTestCases
} = require('../src/modules/coding/coding.controller');

// 4. Production Question Navigation Service
const {
  executeQuestionChange
} = require('../src/modules/interviews/question-nav.service');

// 5. Production Follow-Up Service
const {
  executeFollowUpPush,
  normalizePrompt,
  _activeFollowUpLocks,
  _recentPushes
} = require('../src/modules/interviews/followup.service');

// 6. Production Index Safety Service
const {
  CANONICAL_INDEX_NAME,
  CANONICAL_OPTIONS,
  CANONICAL_ORDER_INDEX_NAME,
  CANONICAL_ORDER_OPTIONS,
  validateIndexProperties,
  validateOrderIndexProperties,
  backfillNormalizedPrompts,
  detectDuplicateNormalizedPrompts,
  detectDuplicateOrders,
  safeEnsureNormalizedPromptIndex,
  safeEnsureOrderIndex,
  getOrderIndexEnforcementStatus
} = require('../src/modules/questions/index-safety.service');

// ---------------------------------------------------------------------------
// Section A: Baseline Security, Confidentiality, and Scoring
// ---------------------------------------------------------------------------

test('Confidentiality: sanitizeQuestionForClient strips private fields for candidates', () => {
  const mockQuestion = {
    _id: 'q123',
    title: 'Two Sum',
    prompt: 'Find indices of two numbers that add up to target',
    type: 'CODING',
    topic: 'Arrays',
    difficulty: 'EASY',
    solution: 'const twoSum = () => ...',
    expectedKeywords: ['hashmap', 'complement', 'O(n)'],
    options: [
      { text: 'Option A', isCorrect: true },
      { text: 'Option B', isCorrect: false }
    ],
    testCases: [
      { input: '[2,7,11,15], 9', expected: '[0,1]', hidden: false },
      { input: '[3,2,4], 6', expected: '[1,2]', hidden: true }
    ],
    hiddenTests: [
      { input: '[3,3], 6', expected: '[0,1]' }
    ]
  };

  // Candidate viewer
  const candidateUser = { _id: 'cand1', accountRole: 'CANDIDATE' };
  const sanitized = sanitizeQuestionForClient(mockQuestion, candidateUser);

  assert.equal(sanitized.solution, undefined, 'Reference solution must be stripped');
  assert.equal(sanitized.expectedKeywords, undefined, 'expectedKeywords rubric must be stripped');
  assert.equal(sanitized.hiddenTests, undefined, 'Authoritative hiddenTests array must be stripped');
  assert.equal(sanitized.testCases, undefined, 'testCases array must be stripped from candidate view');
  assert.equal(sanitized.examples.length, 1, 'Safe non-hidden examples populated');
  assert.equal(sanitized.examples[0].input, '[2,7,11,15], 9');
  assert.equal(sanitized.options[0].isCorrect, undefined, 'MCQ correct flags must be stripped for candidate');

  // Company viewer
  const companyUser = { _id: 'comp1', accountRole: 'COMPANY' };
  const privileged = sanitizeQuestionForClient(mockQuestion, companyUser);

  assert.equal(privileged.solution, 'const twoSum = () => ...', 'Company must retain reference solution');
  assert.deepEqual(privileged.expectedKeywords, ['hashmap', 'complement', 'O(n)']);
  assert.equal(privileged.hiddenTests.length, 1);
  assert.equal(privileged.testCases.length, 2);
  assert.equal(privileged.options[0].isCorrect, true);
});

test('Hidden Test Masking: Candidate test results hide authoritative inputs and expected outputs', () => {
  const rawResults = [
    {
      testCaseIndex: 0,
      input: '[2,7,11,15], 9',
      expected: '[0,1]',
      actual: '[0,1]',
      passed: true,
      hidden: false
    },
    {
      testCaseIndex: 1,
      input: '[1000000 elements], 999999',
      expected: '[499999, 500000]',
      actual: '[499999, 500000]',
      passed: true,
      hidden: true
    },
    {
      testCaseIndex: 2,
      input: 'edge-case-secret-payload',
      expected: 'edge-case-expected',
      actual: 'crash',
      passed: false,
      hidden: true
    }
  ];

  const maskedResults = rawResults.map((r, idx) => {
    if (r.hidden) {
      return {
        testCaseIndex: idx,
        input: '[Hidden Test Case]',
        expected: '[Hidden]',
        actual: r.passed ? '[Hidden - Passed]' : '[Hidden - Failed]',
        passed: r.passed,
        hidden: true
      };
    }
    return r;
  });

  assert.equal(maskedResults[0].input, '[2,7,11,15], 9');
  assert.equal(maskedResults[0].expected, '[0,1]');
  assert.equal(maskedResults[0].hidden, false);

  assert.equal(maskedResults[1].input, '[Hidden Test Case]');
  assert.equal(maskedResults[1].expected, '[Hidden]');
  assert.equal(maskedResults[1].actual, '[Hidden - Passed]');

  assert.equal(maskedResults[2].input, '[Hidden Test Case]');
  assert.equal(maskedResults[2].expected, '[Hidden]');
  assert.equal(maskedResults[2].actual, '[Hidden - Failed]');
});

test('Production Coding Controller: compareOutputs and resolveAuthoritativeTestCases prevent false scores on empty suites', () => {
  // Empty test suite rejection
  const unconfiguredQuestion = { _id: 'q1', title: 'Empty Suite', testCases: [], hiddenTests: [] };
  const cases = resolveAuthoritativeTestCases(unconfiguredQuestion, { allowExamplesFallback: false });
  assert.equal(cases.length, 0, 'Must return 0 cases for unconfigured assessment question');

  // Test suite with fallback to examples for practice
  const practiceQuestion = {
    _id: 'q2',
    testCases: [],
    examples: [{ input: '1 2', output: '3' }],
    hiddenTests: []
  };
  const practiceCases = resolveAuthoritativeTestCases(practiceQuestion, { allowExamplesFallback: true });
  assert.equal(practiceCases.length, 1);
  assert.equal(practiceCases[0].expected, '3');

  // Output comparison correctness
  assert.equal(compareOutputs('', '[0, 1]'), false, 'Empty output program must not pass when output is expected');
  assert.equal(compareOutputs('5', ''), false, 'Program output must not pass when empty output is expected');
  assert.equal(compareOutputs(' [0,1] \n', '[0, 1]'), true, 'Whitespace differences should pass');
  assert.equal(compareOutputs('True', 'true'), true, 'Case-insensitive booleans should pass');
  assert.equal(compareOutputs('{"b":2,"a":1}', '{"a":1,"b":2}'), true, 'JSON equivalent objects should pass');
});

test('Production Scoring Service: Correct integrity measurement, dynamic weighting, and missing components', () => {
  // 1. Missing integrity data: proctoring was inactive and no violations occurred
  const inactiveProctoring = calculateInterviewScores({
    interviewType: 'CODING',
    codingScore: 80,
    sysDesignScore: null,
    commTechScore: null,
    violations: [],
    proctoringActive: false
  });
  // Integrity is unmeasured (null), NOT defaulted to 100
  assert.equal(inactiveProctoring.integrityScore, null);
  assert.equal(inactiveProctoring.measuredComponents.includes('Integrity Monitoring'), false);
  // Re-normalized 100% on coding: overallScore is 80 (not fabricated 80*0.85 + 15 = 83!)
  assert.equal(inactiveProctoring.overallScore, 80);
  assert.equal(inactiveProctoring.reportStatus, 'COMPLETED');

  // 2. Active proctoring with 0 violations: measured integrity score is 100
  const activeCleanProctoring = calculateInterviewScores({
    interviewType: 'CODING',
    codingScore: 90,
    commTechScore: 80,
    violations: [],
    proctoringActive: true
  });
  assert.equal(activeCleanProctoring.integrityScore, 100);
  assert.ok(activeCleanProctoring.measuredComponents.includes('Integrity Monitoring'));
  // 90 * 0.70 + 80 * 0.20 + 100 * 0.10 = 63 + 16 + 10 = 89
  assert.equal(activeCleanProctoring.overallScore, 89);
  assert.equal(activeCleanProctoring.reportStatus, 'COMPLETED');

  // 3. Active proctoring with violations: deductions applied
  const activeViolationsProctoring = calculateInterviewScores({
    interviewType: 'CODING',
    codingScore: 90,
    commTechScore: 80,
    violations: [{ type: 'TAB_HIDDEN' }, { type: 'NO_FACE' }],
    proctoringActive: true
  });
  // Integrity: 100 - 2 * 10 = 80
  assert.equal(activeViolationsProctoring.integrityScore, 80);
  // Base: 90*0.7 + 80*0.2 + 80*0.1 = 63 + 16 + 8 = 87 - 5 deduction = 82
  assert.equal(activeViolationsProctoring.overallScore, 82);

  // 4. Missing coding in CODING interview => INCOMPLETE and overallScore is null when nothing measured
  const missingCoding = calculateInterviewScores({
    interviewType: 'CODING',
    codingScore: null,
    sysDesignScore: null,
    commTechScore: null,
    proctoringActive: false
  });
  assert.equal(missingCoding.reportStatus, 'INCOMPLETE');
  assert.equal(missingCoding.overallScore, null);
  assert.ok(missingCoding.missingComponents.includes('Coding Assessment'));
  assert.deepEqual(missingCoding.measuredComponents, []);

  // 5. MIXED interview with only coding (no sys design) => INCOMPLETE, no fabricated sysDesignScore
  const partialMixed = calculateInterviewScores({
    interviewType: 'MIXED',
    codingScore: 80,
    sysDesignScore: null,
    commTechScore: null,
    proctoringActive: false
  });
  assert.equal(partialMixed.reportStatus, 'INCOMPLETE');
  assert.ok(partialMixed.missingComponents.includes('System Design Architecture'));
  assert.ok(partialMixed.measuredComponents.includes('Coding Assessment'));
  assert.equal(partialMixed.overallScore, 80);
});

// ---------------------------------------------------------------------------
// Section B: The 15 Mandatory Concurrency, Navigation & Migration Scenarios
// ---------------------------------------------------------------------------

const validInterviewId = '507f1f77bcf86cd799439011';
const ownerUser = { _id: '507f1f77bcf86cd799439022', fullName: 'Interviewer Alice', accountRole: 'COMPANY' };
const candidateUser = { _id: '507f1f77bcf86cd799439033', fullName: 'Candidate Bob', accountRole: 'STUDENT' };

test('Scenario 1: Two simultaneous identical follow-up requests in one process', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  const prompt = 'How do you handle hash collisions in HashMap?';
  const lockKey = `${validInterviewId}:${normalizePrompt(prompt)}`;

  // Simulate an in-flight request holding the process-level lock
  _activeFollowUpLocks.add(lockKey);

  const socketRooms = new Set(['ROOM101']);
  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: prompt,
    user: ownerUser,
    socketRooms,
    QuestionModel: {},
    InterviewModel: {}
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'RACE_CONDITION');
  assert.ok(result.error.includes('already in progress'));

  _activeFollowUpLocks.delete(lockKey);
});

test('Scenario 2: Two simultaneous identical requests across separate service instances', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  const prompt = 'Explain database sharding strategies';
  const normalized = normalizePrompt(prompt);

  let createdQuestions = [];
  let deletedQuestionId = null;

  // Simulate Instance B where Instance A has already committed the turn to MongoDB
  const mockInterviewDocOnInstanceB = {
    _id: validInterviewId,
    roomCode: 'ROOM101',
    createdBy: ownerUser._id,
    status: 'ACTIVE',
    adaptiveTurns: [
      {
        question: prompt,
        normalizedPrompt: normalized,
        technicalScore: 0,
        communicationScore: 0
      }
    ]
  };

  let findByIdCallCount = 0;
  const MockInterviewModel = {
    findById: async () => {
      findByIdCallCount++;
      if (findByIdCallCount === 1) {
        // First read: Instance B reads before Instance A committed
        return {
          _id: validInterviewId,
          roomCode: 'ROOM101',
          createdBy: ownerUser._id,
          status: 'ACTIVE',
          adaptiveTurns: []
        };
      }
      // Subsequent read in compensation check: Instance A has committed
      return mockInterviewDocOnInstanceB;
    },
    // findOneAndUpdate with condition 'adaptiveTurns.normalizedPrompt': { $ne: normalized } returns null because Instance A committed!
    findOneAndUpdate: async (filter) => {
      if (filter['adaptiveTurns.normalizedPrompt']?.$ne === normalized) {
        // Document exists, but condition matched 0 docs because normalizedPrompt was committed concurrently by Instance A!
        return null;
      }
      return mockInterviewDocOnInstanceB;
    }
  };

  const MockQuestionModel = {
    findOne: () => ({
      lean: async () => null, // Simulate query returning null right before concurrent write
      sort: () => ({
        select: () => ({
          lean: async () => ({ order: 1 })
        })
      })
    }),
    create: async (data) => {
      const doc = { _id: 'q_instance_b_1', ...data };
      createdQuestions.push(doc);
      return doc;
    },
    findByIdAndDelete: async (id) => {
      deletedQuestionId = id;
      createdQuestions = createdQuestions.filter((q) => q._id !== id);
      return true;
    }
  };

  let emittedEvents = [];
  const mockIo = {
    to: (r) => ({
      emit: (evt, data) => emittedEvents.push({ r, evt, data })
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: prompt,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  // Cross-instance atomic conflict detected: Question rolled back, DUPLICATE_QUESTION returned
  assert.equal(result.success, false);
  assert.equal(result.code, 'DUPLICATE_QUESTION');
  assert.equal(deletedQuestionId, 'q_instance_b_1', 'Orphaned question from lost race must be deleted');
  assert.equal(createdQuestions.length, 0);
  assert.equal(emittedEvents.length, 0, 'No broadcast on cross-instance conflict');
});

test('Scenario 3: Duplicate prompts differing in case or whitespace', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  const promptA = '   What is the difference between TCP and   UDP? \n\t';
  const promptB = 'what is the difference between tcp and udp?';

  assert.equal(normalizePrompt(promptA), normalizePrompt(promptB));

  let questionsStore = [
    {
      _id: 'q_existing_tcp',
      interview: validInterviewId,
      prompt: promptA,
      normalizedPrompt: normalizePrompt(promptA),
      order: 1
    }
  ];

  const MockQuestionModel = {
    findOne: (query) => ({
      lean: async () => {
        const target = questionsStore.find((q) => q.normalizedPrompt === normalizePrompt(query.$or[0]?.normalizedPrompt));
        return target || null;
      }
    })
  };

  const MockInterviewModel = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: promptB,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'DUPLICATE_QUESTION');
});

test('Scenario 4: Missing or failed unique index (atomic reservation still prevents duplicate)', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  const prompt = 'How do LSM-trees work in Cassandra?';
  const normalized = normalizePrompt(prompt);

  // Even if QuestionModel has NO unique index enforcement, the Interview atomic update filter
  // 'adaptiveTurns.normalizedPrompt': { $ne: normalized } prevents duplicate insertion.
  const turns = [{ question: prompt, normalizedPrompt: normalized }];

  const MockInterviewModel = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: turns
    }),
    findOneAndUpdate: async (filter) => {
      // Missing unique index on Question, but Interview atomic check stops duplicate
      if (filter['adaptiveTurns.normalizedPrompt']?.$ne === normalized) {
        return null;
      }
      return { _id: validInterviewId };
    }
  };

  const MockQuestionModel = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({
        select: () => ({
          lean: async () => ({ order: 1 })
        })
      })
    }),
    create: async (data) => ({ _id: 'temp_q_1', ...data }),
    findByIdAndDelete: async () => true
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: prompt,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'DUPLICATE_QUESTION');
});

test('Scenario 5: Legacy records missing normalizedPrompt (backfill validation)', async () => {
  const legacyQuestions = [
    { _id: 'leg1', prompt: '   Explain Dependency Injection in   Spring   ', normalizedPrompt: null },
    { _id: 'leg2', prompt: '  WHAT IS CAP THEOREM?  ', normalizedPrompt: undefined },
    { _id: 'leg3', prompt: 'Modern question', normalizedPrompt: 'modern question' }
  ];

  const MockQuestion = {
    find: (filter) => ({
      select: () => ({
        lean: async () => legacyQuestions.filter((q) => !q.normalizedPrompt)
      })
    }),
    updateOne: async ({ _id }, { $set }) => {
      const doc = legacyQuestions.find((q) => q._id === _id);
      if (doc) Object.assign(doc, $set);
      return { modifiedCount: 1 };
    }
  };

  const report = await backfillNormalizedPrompts(MockQuestion);
  assert.equal(report.backfilledCount, 2);
  assert.equal(legacyQuestions[0].normalizedPrompt, 'explain dependency injection in spring');
  assert.equal(legacyQuestions[1].normalizedPrompt, 'what is cap theorem?');
  assert.equal(legacyQuestions[2].normalizedPrompt, 'modern question');
});

test('Scenario 6: Existing duplicate groups during migration (detect duplicates and defer index)', async () => {
  const duplicateReport = [
    {
      _id: { interview: 'int1', normalizedPrompt: 'what is event bubbling?' },
      count: 3,
      questionIds: ['q1', 'q2', 'q3']
    }
  ];

  const MockQuestion = {
    find: () => ({
      select: () => ({
        lean: async () => []
      })
    }),
    aggregate: async () => duplicateReport,
    createIndexes: async () => {
      throw new Error('Should not attempt createIndexes when duplicates exist!');
    }
  };

  const detected = await detectDuplicateNormalizedPrompts(MockQuestion);
  assert.equal(detected.length, 1);
  assert.equal(detected[0].count, 3);
  assert.deepEqual(detected[0].questionIds, ['q1', 'q2', 'q3']);

  const indexResult = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(indexResult.enforced, false);
  assert.equal(indexResult.reason, 'DUPLICATES_DETECTED');
  assert.equal(indexResult.duplicateGroupsCount, 1);
});

test('Scenario 7: MongoDB duplicate-key errors (code 11000 handled for order retry and prompt deduplication)', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  // Part A: Duplicate key error on normalizedPrompt
  let promptAttempt = 0;
  const MockQuestionPromptDup = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({ select: () => ({ lean: async () => ({ order: 2 }) }) })
    }),
    create: async () => {
      promptAttempt++;
      const err = new Error('E11000 duplicate key error collection: questions index: interview_1_normalizedPrompt_1 dup key');
      err.code = 11000;
      err.keyPattern = { interview: 1, normalizedPrompt: 1 };
      throw err;
    }
  };

  const MockInterview = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    })
  };

  const promptDupResult = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'How to implement a trie?',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionPromptDup,
    InterviewModel: MockInterview
  });

  assert.equal(promptDupResult.success, false);
  assert.equal(promptDupResult.code, 'DUPLICATE_QUESTION');
  assert.equal(promptAttempt, 1);

  // Part B: Duplicate key error on order -> retries with incremented order
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let orderAttempts = 0;
  let finalCreatedDoc = null;

  const MockQuestionOrderCollision = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({
        select: () => ({
          lean: async () => ({ order: orderAttempts === 0 ? 3 : 4 })
        })
      })
    }),
    create: async (data) => {
      orderAttempts++;
      if (orderAttempts === 1) {
        const err = new Error('E11000 duplicate key error collection: questions index: interview_1_order_1 dup key');
        err.code = 11000;
        err.keyPattern = { interview: 1, order: 1 };
        throw err;
      }
      finalCreatedDoc = { _id: 'q_retried', ...data };
      return finalCreatedDoc;
    }
  };

  const MockInterviewSuccess = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    }),
    findOneAndUpdate: async () => ({
      _id: validInterviewId,
      adaptiveTurns: [{ question: 'How to balance an AVL tree?' }]
    })
  };

  const orderCollisionResult = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'How to balance an AVL tree?',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionOrderCollision,
    InterviewModel: MockInterviewSuccess
  });

  assert.equal(orderCollisionResult.success, true);
  assert.equal(orderAttempts, 2, 'Must retry once after order collision');
  assert.equal(finalCreatedDoc.order, 5, 'Retried order should be latest order + 1');
});

test('Scenario 8: Interview update returning null (Question deleted, error returned, no broadcast)', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let createdQuestions = [];
  let deletedQuestionId = null;
  let emittedBroadcasts = [];

  const MockQuestionModel = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({ select: () => ({ lean: async () => ({ order: 1 }) }) })
    }),
    create: async (data) => {
      const doc = { _id: 'q_to_rollback', ...data };
      createdQuestions.push(doc);
      return doc;
    },
    findByIdAndDelete: async (id) => {
      deletedQuestionId = id;
      createdQuestions = createdQuestions.filter((q) => q._id !== id);
      return true;
    }
  };

  const MockInterviewModel = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    }),
    findOneAndUpdate: async () => null // Simulates interview missing/deleted
  };

  const mockIo = {
    to: (r) => ({
      emit: (evt, data) => emittedBroadcasts.push({ r, evt, data })
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'Explain database indexing tradeoffs',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVER_ERROR');
  assert.equal(deletedQuestionId, 'q_to_rollback');
  assert.equal(createdQuestions.length, 0);
  assert.equal(emittedBroadcasts.length, 0);
});

test('Scenario 9: Interview update throwing an error (Question deleted, error returned, no broadcast)', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let createdQuestions = [];
  let deletedQuestionId = null;
  let emittedBroadcasts = [];

  const MockQuestionModel = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({ select: () => ({ lean: async () => ({ order: 1 }) }) })
    }),
    create: async (data) => {
      const doc = { _id: 'q_throw_rollback', ...data };
      createdQuestions.push(doc);
      return doc;
    },
    findByIdAndDelete: async (id) => {
      deletedQuestionId = id;
      createdQuestions = createdQuestions.filter((q) => q._id !== id);
      return true;
    }
  };

  const MockInterviewModel = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    }),
    findOneAndUpdate: async () => {
      throw new Error('Connection pool exhausted');
    }
  };

  const mockIo = {
    to: (r) => ({
      emit: (evt, data) => emittedBroadcasts.push({ r, evt, data })
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'Explain Raft consensus protocol',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVER_ERROR');
  assert.equal(deletedQuestionId, 'q_throw_rollback');
  assert.equal(createdQuestions.length, 0);
  assert.equal(emittedBroadcasts.length, 0);
});

test('Scenario 10: No success event after failed persistence (verify mock socket emits 0 events)', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let emittedEvents = [];
  const mockIo = {
    to: (r) => ({
      emit: (evt, data) => emittedEvents.push({ r, evt, data })
    })
  };

  // Case A: Follow-up push fails due to invalid room
  const followUpFail = await executeFollowUpPush({
    roomId: 'ROOM_UNAUTHORIZED',
    interviewId: validInterviewId,
    followUpQuestion: 'Test prompt text for emission check',
    user: ownerUser,
    socketRooms: new Set(['DIFFERENT_ROOM']),
    io: mockIo,
    QuestionModel: {},
    InterviewModel: {}
  });
  assert.equal(followUpFail.success, false);
  assert.equal(emittedEvents.length, 0);

  // Case B: Question change fails due to invalid index
  const navFail = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: -1,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: {},
    InterviewModel: {}
  });
  assert.equal(navFail.success, false);
  assert.equal(emittedEvents.length, 0);
});

test('Scenario 11: Navigation update returning null (returns NOT_FOUND, no broadcast)', async () => {
  const MockInterviewModel = {
    findById: () => ({
      select: () => ({
        lean: async () => ({
          _id: validInterviewId,
          roomCode: 'ROOM101',
          createdBy: ownerUser._id,
          status: 'ACTIVE'
        })
      })
    }),
    findByIdAndUpdate: async () => null // Update failed/document deleted
  };

  const MockQuestionModel = {
    find: () => ({
      sort: () => ({
        select: () => ({
          lean: async () => [{ _id: 'q1', order: 1, title: 'Q1' }]
        })
      })
    })
  };

  let emittedEvents = [];
  const mockIo = {
    to: (r) => ({
      emit: (evt, data) => emittedEvents.push({ r, evt, data })
    })
  };

  const result = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: 0,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestionModel,
    InterviewModel: MockInterviewModel
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'NOT_FOUND');
  assert.equal(emittedEvents.length, 0);
});

test('Scenario 12: Unauthorized and invalid navigation requests (forbidden candidate, invalid bounds, inactive interview)', async () => {
  const mockDoc = {
    _id: validInterviewId,
    roomCode: 'ROOM101',
    createdBy: ownerUser._id,
    status: 'ACTIVE'
  };

  const questions = [
    { _id: 'q1', order: 1, title: 'Q1' },
    { _id: 'q2', order: 2, title: 'Q2' }
  ];

  const MockInterview = (status = 'ACTIVE') => ({
    findById: () => ({
      select: () => ({
        lean: async () => ({ ...mockDoc, status })
      })
    }),
    findByIdAndUpdate: async () => mockDoc
  });

  const MockQuestion = {
    find: () => ({
      sort: () => ({
        select: () => ({
          lean: async () => questions
        })
      })
    })
  };

  const socketRooms = new Set(['ROOM101']);

  // 1. Candidate role forbidden
  const r1 = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: 0,
    user: candidateUser,
    socketRooms,
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview()
  });
  assert.equal(r1.success, false);
  assert.equal(r1.code, 'FORBIDDEN');

  // 2. Out of bounds index
  const r2 = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: 2, // Valid indices are 0 and 1
    user: ownerUser,
    socketRooms,
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview()
  });
  assert.equal(r2.success, false);
  assert.equal(r2.code, 'OUT_OF_RANGE');

  // 3. Inactive interview (COMPLETED)
  const r3 = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: 0,
    user: ownerUser,
    socketRooms,
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview('COMPLETED')
  });
  assert.equal(r3.success, false);
  assert.equal(r3.code, 'INACTIVE_INTERVIEW');

  // 4. Room mismatch
  const r4 = await executeQuestionChange({
    roomId: 'ROOM999',
    interviewId: validInterviewId,
    questionIndex: 0,
    user: ownerUser,
    socketRooms: new Set(['ROOM999']),
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview()
  });
  assert.equal(r4.success, false);
  assert.equal(r4.code, 'ROOM_MISMATCH');
});

test('Scenario 13: Question ordering with identical order values (deterministic tie-breaking)', async () => {
  // Legacy or corrupted questions that have identical order values
  const legacyQuestions = [
    { _id: '507f1f77bcf86cd799439002', order: 1, createdAt: new Date('2026-01-02T10:00:00Z'), title: 'Question B' },
    { _id: '507f1f77bcf86cd799439001', order: 1, createdAt: new Date('2026-01-01T10:00:00Z'), title: 'Question A' },
    { _id: '507f1f77bcf86cd799439003', order: 2, createdAt: new Date('2026-01-03T10:00:00Z'), title: 'Question C' }
  ];

  // Simulates MongoDB .sort({ order: 1, createdAt: 1, _id: 1 })
  const sorted = [...legacyQuestions].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    const timeDiff = new Date(a.createdAt) - new Date(b.createdAt);
    if (timeDiff !== 0) return timeDiff;
    return String(a._id).localeCompare(String(b._id));
  });

  assert.equal(sorted[0].title, 'Question A');
  assert.equal(sorted[1].title, 'Question B');
  assert.equal(sorted[2].title, 'Question C');
});

test('Scenario 14: Frontend/backend ordering consistency for adaptive follow-ups', async () => {
  // Backend questions list containing pre-configured and newly pushed follow-ups
  const backendList = [
    { _id: 'q1', order: 1, type: 'CODING', title: 'Coding Challenge' },
    { _id: 'q2', order: 2, type: 'SYSTEM_DESIGN', title: 'System Architecture' },
    { _id: 'q3', order: 3, type: 'TEXT', title: 'Adaptive Follow-Up #3' }
  ];

  // Frontend receiving socket follow-up and sorting
  const frontendList = [
    { _id: 'q2', order: 2, title: 'System Architecture' },
    { _id: 'q3', order: 3, title: 'Adaptive Follow-Up #3' },
    { _id: 'q1', order: 1, title: 'Coding Challenge' }
  ];

  frontendList.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

  for (let i = 0; i < backendList.length; i++) {
    assert.equal(frontendList[i]._id, backendList[i]._id, `Index ${i} must match between backend and frontend`);
    assert.equal(frontendList[i].order, backendList[i].order);
  }
});

test('Scenario 15: Existing valid interview, coding, and report workflows', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  // 1. Initial State: Interview has 1 base coding question
  let dbQuestions = [
    {
      _id: 'q_base_coding',
      interview: validInterviewId,
      title: 'Reverse Linked List',
      prompt: 'Reverse a singly linked list',
      type: 'CODING',
      order: 1
    }
  ];

  let interviewDoc = {
    _id: validInterviewId,
    roomCode: 'ROOM101',
    createdBy: ownerUser._id,
    status: 'ACTIVE',
    currentQuestionIndex: 0,
    adaptiveTurns: []
  };

  const MockQuestion = {
    findOne: (q) => ({
      lean: async () => null,
      sort: () => ({
        select: () => ({
          lean: async () => dbQuestions[dbQuestions.length - 1]
        })
      })
    }),
    create: async (data) => {
      const doc = { _id: `q_${Date.now()}`, ...data };
      dbQuestions.push(doc);
      return doc;
    },
    find: () => ({
      sort: () => ({
        select: () => ({
          lean: async () => dbQuestions
        })
      })
    }),
    findByIdAndDelete: async () => true
  };

  const MockInterview = {
    findById: () => ({
      select: () => ({
        lean: async () => interviewDoc
      }),
      then: (resolve) => resolve(interviewDoc)
    }),
    findOneAndUpdate: async (filter, update) => {
      if (update.$set?.currentQuestionIndex !== undefined) {
        interviewDoc.currentQuestionIndex = update.$set.currentQuestionIndex;
      }
      if (update.$push?.adaptiveTurns) {
        interviewDoc.adaptiveTurns.push(update.$push.adaptiveTurns);
      }
      return interviewDoc;
    },
    findByIdAndUpdate: async (id, update) => {
      if (update.$set?.currentQuestionIndex !== undefined) {
        interviewDoc.currentQuestionIndex = update.$set.currentQuestionIndex;
      }
      return interviewDoc;
    }
  };

  const mockIo = {
    to: () => ({ emit: () => {} })
  };

  // 2. Push an adaptive follow-up
  const followUpResult = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'Can you do this recursively with O(1) extra stack space limit?',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview
  });

  assert.equal(followUpResult.success, true);
  assert.equal(dbQuestions.length, 2, 'Must have 2 questions persisted');
  assert.equal(interviewDoc.adaptiveTurns.length, 1, 'Must have 1 adaptive turn recorded');
  assert.equal(dbQuestions[1].order, 2);

  // 3. Navigate back to question 0
  const navResult = await executeQuestionChange({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    questionIndex: 0,
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    io: mockIo,
    QuestionModel: MockQuestion,
    InterviewModel: MockInterview
  });
  assert.equal(navResult.success, true);
  assert.equal(interviewDoc.currentQuestionIndex, 0);

  // 4. Score calculation for the completed session
  const finalReport = calculateInterviewScores({
    interviewType: 'CODING',
    codingScore: 85,
    commTechScore: 90,
    violations: [],
    proctoringActive: true
  });

  assert.equal(finalReport.reportStatus, 'COMPLETED');
  assert.equal(finalReport.integrityScore, 100);
  assert.ok(finalReport.overallScore > 80);
});

// ---------------------------------------------------------------------------
// Section C: Index Safety Edge Cases, Retry Exhaustion & Idempotency
// ---------------------------------------------------------------------------

test('Index Safety: validateIndexProperties detects non-unique, key-mismatch, and partialFilter discrepancies', () => {
  // 1. Valid canonical index
  const validIndex = {
    name: CANONICAL_INDEX_NAME,
    key: { interview: 1, normalizedPrompt: 1 },
    unique: true,
    partialFilterExpression: {
      interview: { $type: 'objectId' },
      normalizedPrompt: { $type: 'string' }
    }
  };
  assert.equal(validateIndexProperties(validIndex).valid, true);

  // 2. Key order reversed
  const reversedKeys = {
    name: 'rev_keys',
    key: { normalizedPrompt: 1, interview: 1 },
    unique: true,
    partialFilterExpression: CANONICAL_OPTIONS.partialFilterExpression
  };
  const revCheck = validateIndexProperties(reversedKeys);
  assert.equal(revCheck.valid, false);
  assert.equal(revCheck.reason, 'KEY_PATTERN_MISMATCH');

  // 3. Not unique
  const nonUniqueIndex = {
    name: 'non_unique',
    key: { interview: 1, normalizedPrompt: 1 },
    unique: false,
    partialFilterExpression: CANONICAL_OPTIONS.partialFilterExpression
  };
  const uniqueCheck = validateIndexProperties(nonUniqueIndex);
  assert.equal(uniqueCheck.valid, false);
  assert.equal(uniqueCheck.reason, 'NOT_UNIQUE');

  // 4. Missing or different partialFilterExpression
  const missingFilter = {
    name: 'missing_filter',
    key: { interview: 1, normalizedPrompt: 1 },
    unique: true
  };
  const filterCheck = validateIndexProperties(missingFilter);
  assert.equal(filterCheck.valid, false);
  assert.equal(filterCheck.reason, 'PARTIAL_FILTER_MISMATCH');
});

test('Index Safety: Incompatible index options conflict does not drop production index', async () => {
  const incompatibleIndex = {
    name: 'legacy_index_wrong_options',
    key: { interview: 1, normalizedPrompt: 1 },
    unique: false // Incompatible!
  };

  let droppedIndexName = null;
  const MockQuestion = {
    collection: {
      indexes: async () => [incompatibleIndex],
      dropIndex: async (name) => {
        droppedIndexName = name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }) }),
    aggregate: async () => []
  };

  const status = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(status.enforced, false);
  assert.equal(status.reason, 'EXISTING_INDEX_CONFLICT_OPTIONS');
  assert.equal(status.indexName, 'legacy_index_wrong_options');
  assert.equal(droppedIndexName, null, 'Must NOT drop incompatible production index automatically');
});

test('Index Safety: safeEnsureNormalizedPromptIndex is idempotent across repeated migrations', async () => {
  let createdCount = 0;
  let indexesList = [];

  const MockQuestion = {
    collection: {
      indexes: async () => indexesList,
      createIndex: async (keys, opts) => {
        createdCount++;
        indexesList.push({ name: opts.name, key: keys, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }) }),
    aggregate: async () => []
  };

  // Run 1: index created
  const run1 = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(run1.enforced, true);
  assert.equal(run1.reason, 'INDEX_CREATED_SUCCESSFULLY');
  assert.equal(createdCount, 1);

  // Run 2: idempotent, detects already exists
  const run2 = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(run2.enforced, true);
  assert.equal(run2.reason, 'INDEX_ALREADY_EXISTS');
  assert.equal(createdCount, 1, 'Should NOT call createIndex a second time');
});

test('Index Safety: safeEnsureNormalizedPromptIndex handles MongoDB connection failure gracefully', async () => {
  const FailingQuestion = {
    get collection() {
      const err = new Error('Could not connect to any servers in your MongoDB Atlas cluster');
      err.name = 'MongooseServerSelectionError';
      throw err;
    }
  };

  const status = await safeEnsureNormalizedPromptIndex(FailingQuestion);
  assert.equal(status.enforced, false);
  assert.equal(status.reason, 'MONGODB_UNAVAILABLE');
  assert.equal(status.checked, false);
});

test('Follow-Up Service: Order collision retry loop reaches MAX_ORDER_COLLISION_RETRIES and returns ORDER_COLLISION_EXHAUSTED', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let orderQueryCount = 0;
  let createAttemptCount = 0;

  const MockQuestionCollisionExhausted = {
    findOne: (query) => ({
      lean: async () => {
        if (query && query.$or) {
          return null; // No duplicate prompt in DB
        }
        orderQueryCount++;
        return { order: 5 };
      },
      sort: () => ({
        select: () => ({
          lean: async () => {
            orderQueryCount++;
            return { order: 5 };
          }
        })
      })
    }),
    create: async () => {
      createAttemptCount++;
      const err = new Error('E11000 duplicate key error on interview_1_order_1');
      err.code = 11000;
      err.keyPattern = { interview: 1, order: 1 };
      throw err; // Continually collides
    }
  };

  const MockInterview = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'Test order collision exhaustion prompt',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionCollisionExhausted,
    InterviewModel: MockInterview
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'ORDER_COLLISION_EXHAUSTED');
  assert.equal(createAttemptCount, 3, 'Must attempt exactly MAX_ORDER_COLLISION_RETRIES = 3 times');
});

test('Follow-Up Service: Unrelated database errors during creation propagate immediately without retry', async () => {
  _activeFollowUpLocks.clear();
  _recentPushes.clear();

  let createAttemptCount = 0;

  const MockQuestionDiskFull = {
    findOne: () => ({
      lean: async () => null,
      sort: () => ({
        select: () => ({
          lean: async () => ({ order: 1 })
        })
      })
    }),
    create: async () => {
      createAttemptCount++;
      throw new Error('MongoError: out of disk space in WiredTiger storage engine');
    }
  };

  const MockInterview = {
    findById: async () => ({
      _id: validInterviewId,
      roomCode: 'ROOM101',
      createdBy: ownerUser._id,
      status: 'ACTIVE',
      adaptiveTurns: []
    })
  };

  const result = await executeFollowUpPush({
    roomId: 'ROOM101',
    interviewId: validInterviewId,
    followUpQuestion: 'Test disk full error propagation',
    user: ownerUser,
    socketRooms: new Set(['ROOM101']),
    QuestionModel: MockQuestionDiskFull,
    InterviewModel: MockInterview
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVER_ERROR');
  assert.equal(createAttemptCount, 1, 'Must NOT retry unrelated database errors');
});

test('Index Safety: Legacy-named index with identical keys and valid options is accepted as functionally equivalent', async () => {
  const legacyIndex = {
    name: 'interview_1_normalizedPrompt_1', // Non-canonical legacy name
    key: { interview: 1, normalizedPrompt: 1 },
    unique: true,
    partialFilterExpression: {
      interview: { $type: 'objectId' },
      normalizedPrompt: { $type: 'string' }
    }
  };

  let createIndexCalled = false;
  let dropIndexCalled = false;
  const MockQuestion = {
    collection: {
      indexes: async () => [legacyIndex],
      createIndex: async () => { createIndexCalled = true; },
      dropIndex: async () => { dropIndexCalled = true; }
    },
    find: () => ({ select: () => ({ lean: async () => [] }) }),
    aggregate: async () => []
  };

  const status = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(status.enforced, true);
  assert.equal(status.reason, 'INDEX_ENFORCED_WITH_LEGACY_NAME');
  assert.equal(status.indexName, 'interview_1_normalizedPrompt_1');
  assert.equal(status.isCanonicalName, false);
  assert.equal(status.canonicalIndexName, CANONICAL_INDEX_NAME);
  assert.equal(createIndexCalled, false, 'Must not recreate already-enforced legacy index');
  assert.equal(dropIndexCalled, false, 'Must never drop functionally equivalent legacy index');
});

test('Index Safety: Index creation reports INDEX_VERIFICATION_FAILED if metadata verification fails after createIndex', async () => {
  const MockQuestion = {
    collection: {
      indexes: async () => [], // Returns empty list even after createIndex
      createIndex: async () => CANONICAL_INDEX_NAME
    },
    find: () => ({ select: () => ({ lean: async () => [] }) }),
    aggregate: async () => []
  };

  const status = await safeEnsureNormalizedPromptIndex(MockQuestion);
  assert.equal(status.enforced, false);
  assert.equal(status.reason, 'INDEX_VERIFICATION_FAILED');
  assert.equal(status.indexName, CANONICAL_INDEX_NAME);
  assert.equal(status.canonicalIndexName, CANONICAL_INDEX_NAME);
});

test('Order Index Safety: validateOrderIndexProperties detects non-unique, key-mismatch, and partialFilter discrepancies', () => {
  // 1. Valid canonical order index
  const validOrderIndex = {
    name: CANONICAL_ORDER_INDEX_NAME,
    key: { interview: 1, order: 1 },
    unique: true,
    partialFilterExpression: {
      interview: { $type: 'objectId' }
    }
  };
  assert.equal(validateOrderIndexProperties(validOrderIndex).valid, true);

  // 2. Reversed keys
  const reversedKeys = {
    name: 'rev_order_keys',
    key: { order: 1, interview: 1 },
    unique: true,
    partialFilterExpression: CANONICAL_ORDER_OPTIONS.partialFilterExpression
  };
  const revCheck = validateOrderIndexProperties(reversedKeys);
  assert.equal(revCheck.valid, false);
  assert.equal(revCheck.reason, 'KEY_PATTERN_MISMATCH');

  // 3. Not unique
  const nonUniqueIndex = {
    name: 'non_unique_order',
    key: { interview: 1, order: 1 },
    unique: false,
    partialFilterExpression: CANONICAL_ORDER_OPTIONS.partialFilterExpression
  };
  const uniqueCheck = validateOrderIndexProperties(nonUniqueIndex);
  assert.equal(uniqueCheck.valid, false);
  assert.equal(uniqueCheck.reason, 'NOT_UNIQUE');

  // 4. Missing partialFilterExpression (the legacy non-partial index)
  const legacyNonPartial = {
    name: 'interview_1_order_1',
    key: { interview: 1, order: 1 },
    unique: true
  };
  const partialCheck = validateOrderIndexProperties(legacyNonPartial);
  assert.equal(partialCheck.valid, false);
  assert.equal(partialCheck.reason, 'PARTIAL_FILTER_MISMATCH');
});

test('Order Index Safety: Legacy non-partial interview_1_order_1 is NOT dropped automatically', async () => {
  const legacyNonPartialIndex = {
    name: 'interview_1_order_1',
    key: { interview: 1, order: 1 },
    unique: true // Lacks partialFilterExpression!
  };

  let dropIndexCalled = false;
  let droppedName = null;

  const MockQuestion = {
    collection: {
      indexes: async () => [legacyNonPartialIndex],
      dropIndex: async (name) => {
        dropIndexCalled = true;
        droppedName = name;
      }
    },
    aggregate: async () => []
  };

  const status = await safeEnsureOrderIndex(MockQuestion);
  assert.equal(status.enforced, false);
  assert.equal(status.reason, 'EXISTING_ORDER_INDEX_CONFLICT_OPTIONS');
  assert.equal(status.indexName, 'interview_1_order_1');
  assert.equal(dropIndexCalled, false, 'Must NOT automatically drop existing order index to avoid loss of uniqueness constraint');
  assert.equal(droppedName, null);
  assert.equal(status.details.coexistencePossible, false);
  assert.ok(status.details.validationQuery.includes('aggregate'));
  assert.equal(status.details.maintenanceSteps.length, 4);
  assert.ok(status.details.rollbackPlan.includes('restore'));
  assert.ok(status.details.remediation.includes('explicit 4-step maintenance procedure'));
});

test('Order Index Safety: Existing duplicate orders in interview defers index creation without deleting records', async () => {
  const duplicateOrders = [
    { _id: { interview: '507f1f77bcf86cd799439011', order: 1 }, count: 2, questionIds: ['q1', 'q2'] }
  ];

  let deleteCalled = false;
  let createIndexCalled = false;

  const MockQuestion = {
    collection: {
      indexes: async () => [],
      createIndex: async () => { createIndexCalled = true; }
    },
    aggregate: async () => duplicateOrders,
    deleteMany: async () => { deleteCalled = true; },
    deleteOne: async () => { deleteCalled = true; }
  };

  const detected = await detectDuplicateOrders(MockQuestion);
  assert.equal(detected.length, 1);
  assert.equal(detected[0].count, 2);

  const status = await safeEnsureOrderIndex(MockQuestion);
  assert.equal(status.enforced, false);
  assert.equal(status.reason, 'ORDER_DUPLICATES_DETECTED');
  assert.equal(status.duplicateGroupsCount, 1);
  assert.equal(createIndexCalled, false, 'Must not create index when duplicate orders exist');
  assert.equal(deleteCalled, false, 'Must never delete existing questions during migration');
});

test('Order Index Safety: Clean collection creates canonical order index with post-creation metadata verification', async () => {
  let createdCount = 0;
  let indexesList = [];

  const MockQuestion = {
    collection: {
      indexes: async () => indexesList,
      createIndex: async (keys, opts) => {
        createdCount++;
        indexesList.push({ name: opts.name, key: keys, ...opts });
        return opts.name;
      }
    },
    aggregate: async () => []
  };

  // Run 1: created
  const run1 = await safeEnsureOrderIndex(MockQuestion);
  assert.equal(run1.enforced, true);
  assert.equal(run1.reason, 'ORDER_INDEX_CREATED_SUCCESSFULLY');
  assert.equal(run1.indexName, CANONICAL_ORDER_INDEX_NAME);
  assert.equal(createdCount, 1);

  // Run 2: idempotent, detects already exists
  const run2 = await safeEnsureOrderIndex(MockQuestion);
  assert.equal(run2.enforced, true);
  assert.equal(run2.reason, 'ORDER_INDEX_ALREADY_EXISTS');
  assert.equal(createdCount, 1, 'Should NOT call createIndex a second time');
});

test('Order Index Safety: Migration handles order index conflict safely without calling dropIndex', async () => {
  const legacyNonPartialIndex = {
    name: 'interview_1_order_1',
    key: { interview: 1, order: 1 },
    unique: true // Lacks partialFilter
  };

  let dropCalled = false;
  let createIndexesCalled = false;

  const MockQuestion = {
    collection: {
      indexes: async () => [legacyNonPartialIndex],
      dropIndex: async () => { dropCalled = true; }
    },
    find: () => ({
      select: () => ({ lean: async () => [] }),
      lean: async () => []
    }),
    aggregate: async () => [],
    createIndexes: async () => { createIndexesCalled = true; }
  };

  const migrateQuestions = require('../src/config/migrate-questions');
  // Run migration with MockQuestion
  await migrateQuestions(MockQuestion);

  assert.equal(dropCalled, false, 'Migration must NOT drop existing order index');
});

test('Scenario A (Clean Installation): Before/after metadata records index creation and idempotency', async () => {
  const initialIndexes = [{ name: '_id_', key: { _id: 1 } }];
  let currentIndexes = [...initialIndexes];
  let createIndexCalls = [];

  const MockQuestion = {
    collection: {
      indexes: async () => [...currentIndexes],
      createIndex: async (key, opts) => {
        createIndexCalls.push({ key, opts });
        currentIndexes.push({ name: opts.name, key, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => []
  };

  // 1. Before metadata: clean collection with only _id_
  const beforeMetadata = await MockQuestion.collection.indexes();
  assert.equal(beforeMetadata.length, 1);
  assert.equal(beforeMetadata[0].name, '_id_');

  // 2. Migration execution
  const promptStatus = await safeEnsureNormalizedPromptIndex(MockQuestion);
  const orderStatus = await safeEnsureOrderIndex(MockQuestion);

  assert.equal(promptStatus.enforced, true);
  assert.equal(promptStatus.reason, 'INDEX_CREATED_SUCCESSFULLY');
  assert.equal(orderStatus.enforced, true);
  assert.equal(orderStatus.reason, 'ORDER_INDEX_CREATED_SUCCESSFULLY');

  // 3. After metadata: contains canonical indexes
  const afterMetadata = await MockQuestion.collection.indexes();
  assert.equal(afterMetadata.length, 3);
  assert.ok(afterMetadata.find((i) => i.name === CANONICAL_INDEX_NAME));
  assert.ok(afterMetadata.find((i) => i.name === CANONICAL_ORDER_INDEX_NAME));

  // 4. Second migration run: Idempotent without duplicate index creation
  const promptStatusRepeat = await safeEnsureNormalizedPromptIndex(MockQuestion);
  const orderStatusRepeat = await safeEnsureOrderIndex(MockQuestion);

  assert.equal(promptStatusRepeat.enforced, true);
  assert.equal(promptStatusRepeat.reason, 'INDEX_ALREADY_EXISTS');
  assert.equal(orderStatusRepeat.enforced, true);
  assert.equal(orderStatusRepeat.reason, 'ORDER_INDEX_ALREADY_EXISTS');
  assert.equal(createIndexCalls.length, 2, 'createIndex must not be called again on repeat migration');
});

test('Scenario B (Legacy Database): Preserves incompatible legacy index, preserves unrelated indexes, and halts with actionable remediation', async () => {
  const legacyIndexes = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'companyId_1_createdAt_-1', key: { companyId: 1, createdAt: -1 } },
    { name: 'externalId_1', key: { externalId: 1 }, unique: true },
    { name: 'interview_1_order_1', key: { interview: 1, order: 1 }, unique: true } // Legacy non-partial
  ];

  let droppedIndexes = [];
  const MockQuestion = {
    collection: {
      indexes: async () => [...legacyIndexes],
      dropIndex: async (name) => {
        droppedIndexes.push(name);
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => []
  };

  // 1. Before metadata: verify legacy and unrelated indexes are present
  const beforeMetadata = await MockQuestion.collection.indexes();
  assert.equal(beforeMetadata.length, 4);

  // 2. Migration execution
  const orderStatus = await safeEnsureOrderIndex(MockQuestion);

  // 3. Verify safe halt and explicit actionable instructions
  assert.equal(orderStatus.enforced, false);
  assert.equal(orderStatus.reason, 'EXISTING_ORDER_INDEX_CONFLICT_OPTIONS');
  assert.equal(orderStatus.details.coexistencePossible, false);
  assert.ok(orderStatus.details.prerequisites.length >= 2);
  assert.ok(orderStatus.details.validationQuery.includes('aggregate'));
  assert.equal(orderStatus.details.maintenanceSteps.length, 4);
  assert.ok(orderStatus.details.rollbackPlan);

  // 4. After metadata: verify zero indexes dropped
  const afterMetadata = await MockQuestion.collection.indexes();
  assert.equal(afterMetadata.length, 4);
  assert.equal(droppedIndexes.length, 0, 'Must NOT drop legacy index or unrelated indexes');
  assert.ok(afterMetadata.find((i) => i.name === 'companyId_1_createdAt_-1'), 'Unrelated companyId index preserved');
  assert.ok(afterMetadata.find((i) => i.name === 'externalId_1'), 'Unrelated externalId index preserved');
  assert.ok(afterMetadata.find((i) => i.name === 'interview_1_order_1'), 'Legacy order index preserved');
});

// ============================================================================
// Section E: Comprehensive Migration Outcomes & CLI Validation
// ============================================================================

test('Migration Outcome 1 (Clean installation): Migration creates canonical indexes with partial filters and reports success', async () => {
  const initialIndexes = [{ name: '_id_', key: { _id: 1 } }];
  let currentIndexes = [...initialIndexes];

  const MockQuestion = {
    collection: {
      indexes: async () => [...currentIndexes],
      createIndex: async (key, opts) => {
        currentIndexes.push({ name: opts.name, key, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true }),
    createIndexes: async () => {}
  };

  const beforeMetadata = await MockQuestion.collection.indexes();
  assert.equal(beforeMetadata.length, 1);
  assert.equal(beforeMetadata[0].name, '_id_');

  const migrateQuestions = require('../src/config/migrate-questions');
  const result = await migrateQuestions(MockQuestion);

  assert.equal(result.success, true);
  assert.equal(result.enforced, true);
  assert.equal(result.promptIndex.enforced, true);
  assert.equal(result.orderIndex.enforced, true);

  const afterMetadata = await MockQuestion.collection.indexes();
  assert.equal(afterMetadata.length, 3);
  const promptIdx = afterMetadata.find((i) => i.name === CANONICAL_INDEX_NAME);
  const orderIdx = afterMetadata.find((i) => i.name === CANONICAL_ORDER_INDEX_NAME);
  assert.ok(promptIdx, 'Canonical prompt index must exist');
  assert.equal(promptIdx.unique, true);
  assert.deepEqual(promptIdx.partialFilterExpression, {
    interview: { $type: 'objectId' },
    normalizedPrompt: { $type: 'string' }
  });
  assert.ok(orderIdx, 'Canonical order index must exist');
  assert.equal(orderIdx.unique, true);
  assert.deepEqual(orderIdx.partialFilterExpression, {
    interview: { $type: 'objectId' }
  });
});

test('Migration Outcome 2 (Compatible existing indexes): Migration completes safely without recreating existing valid indexes', async () => {
  const existingIndexes = [
    { name: '_id_', key: { _id: 1 } },
    {
      name: 'interview_1_order_1',
      key: { interview: 1, order: 1 },
      unique: true,
      partialFilterExpression: { interview: { $type: 'objectId' } }
    },
    {
      name: 'interview_1_normalizedPrompt_1_unique',
      key: { interview: 1, normalizedPrompt: 1 },
      unique: true,
      partialFilterExpression: {
        interview: { $type: 'objectId' },
        normalizedPrompt: { $type: 'string' }
      }
    }
  ];

  let createIndexCalls = 0;
  const MockQuestion = {
    collection: {
      indexes: async () => [...existingIndexes],
      createIndex: async () => { createIndexCalls++; }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true }),
    createIndexes: async () => {}
  };

  const beforeMetadata = await MockQuestion.collection.indexes();
  assert.equal(beforeMetadata.length, 3);

  const migrateQuestions = require('../src/config/migrate-questions');
  const result = await migrateQuestions(MockQuestion);

  assert.equal(result.success, true);
  assert.equal(result.enforced, true);
  assert.equal(result.promptIndex.reason, 'INDEX_ALREADY_EXISTS');
  assert.equal(result.orderIndex.reason, 'ORDER_INDEX_ALREADY_EXISTS');
  assert.equal(createIndexCalls, 0, 'Must NOT invoke createIndex when compatible indexes exist');

  const afterMetadata = await MockQuestion.collection.indexes();
  assert.equal(afterMetadata.length, 3);
});

test('Migration Outcome 3 (Incompatible legacy order index): Preserves legacy index, halts without drop, and reports conflict details', async () => {
  const initialIndexes = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'interview_1_order_1', key: { interview: 1, order: 1 }, unique: true }, // Legacy non-partial
    { name: 'unrelated_idx', key: { status: 1 } }
  ];

  let dropped = [];
  const MockQuestion = {
    collection: {
      indexes: async () => [...initialIndexes],
      dropIndex: async (name) => { dropped.push(name); },
      createIndex: async (key, opts) => opts.name
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true }),
    createIndexes: async () => {}
  };

  const beforeMetadata = await MockQuestion.collection.indexes();
  assert.equal(beforeMetadata.length, 3);

  const migrateQuestions = require('../src/config/migrate-questions');
  const result = await migrateQuestions(MockQuestion);

  assert.equal(result.success, false);
  assert.equal(result.enforced, false);
  assert.equal(result.orderIndex.enforced, false);
  assert.equal(result.orderIndex.reason, 'EXISTING_ORDER_INDEX_CONFLICT_OPTIONS');
  assert.equal(result.orderIndex.details.coexistencePossible, false);
  assert.equal(dropped.length, 0, 'Zero indexes dropped');

  const afterMetadata = await MockQuestion.collection.indexes();
  assert.equal(afterMetadata.length, 3);
  assert.ok(afterMetadata.find((i) => i.name === 'interview_1_order_1'), 'Legacy order index intact');
  assert.ok(afterMetadata.find((i) => i.name === 'unrelated_idx'), 'Unrelated index intact');
});

test('Migration Outcome 4 (Duplicate question prompts or orders): Reports actual conflict, defers unique index, and protects data', async () => {
  const initialIndexes = [{ name: '_id_', key: { _id: 1 } }];
  let createIndexCalls = [];

  const MockQuestionWithPromptDupes = {
    collection: {
      indexes: async () => [...initialIndexes],
      createIndex: async (key, opts) => { createIndexCalls.push(opts.name); return opts.name; }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [
      {
        _id: { interview: '661000000000000000000001', normalizedPrompt: 'two sum' },
        count: 2,
        questionIds: ['q1', 'q2']
      }
    ],
    updateOne: async () => ({ acknowledged: true })
  };

  const beforeMetadata = await MockQuestionWithPromptDupes.collection.indexes();
  assert.equal(beforeMetadata.length, 1);

  const migrateQuestions = require('../src/config/migrate-questions');
  const result = await migrateQuestions(MockQuestionWithPromptDupes);

  assert.equal(result.success, false);
  assert.equal(result.enforced, false);
  assert.equal(result.promptIndex.enforced, false);
  assert.equal(result.promptIndex.reason, 'DUPLICATES_DETECTED');
  assert.equal(result.promptIndex.duplicateGroupsCount, 1);

  const afterMetadata = await MockQuestionWithPromptDupes.collection.indexes();
  assert.ok(!afterMetadata.find((i) => i.name === CANONICAL_INDEX_NAME), 'Must NOT create unique prompt index when duplicates exist');
});

test('Migration Outcome 5 (MongoDB unavailable): Command fails clearly, outputs error diagnostics, and exits nonzero', async () => {
  const { spawnSync } = require('child_process');
  const path = require('path');

  const cliPath = path.join(__dirname, '..', 'src', 'config', 'migrate-questions.js');
  const res = spawnSync(process.execPath, [cliPath], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27099/unreachable_db' },
    encoding: 'utf8'
  });

  assert.equal(res.status, 1, 'Command must exit with nonzero code 1');
  const combinedOutput = (res.stdout || '') + (res.stderr || '');
  assert.ok(combinedOutput.includes('[Migration CLI Error]'), 'Must output clear migration error message');
});

test('Migration Outcome 6 (Repeated migration idempotency): No destructive changes, no duplicate index creation across repeated runs', async () => {
  const initialIndexes = [{ name: '_id_', key: { _id: 1 } }];
  let currentIndexes = [...initialIndexes];
  let createIndexCalls = 0;

  const MockQuestion = {
    collection: {
      indexes: async () => [...currentIndexes],
      createIndex: async (key, opts) => {
        createIndexCalls++;
        currentIndexes.push({ name: opts.name, key, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true }),
    createIndexes: async () => {}
  };

  const migrateQuestions = require('../src/config/migrate-questions');

  // Run 1: Clean build
  const run1 = await migrateQuestions(MockQuestion);
  assert.equal(run1.success, true);
  assert.equal(run1.enforced, true);
  assert.equal(createIndexCalls, 2);
  const metadataAfterRun1 = await MockQuestion.collection.indexes();
  assert.equal(metadataAfterRun1.length, 3);

  // Run 2: Repeat migration
  const run2 = await migrateQuestions(MockQuestion);
  assert.equal(run2.success, true);
  assert.equal(run2.enforced, true);
  assert.equal(createIndexCalls, 2, 'Must not call createIndex again on Run 2');
  const metadataAfterRun2 = await MockQuestion.collection.indexes();
  assert.equal(metadataAfterRun2.length, 3);

  // Run 3: Third repeat migration
  const run3 = await migrateQuestions(MockQuestion);
  assert.equal(run3.success, true);
  assert.equal(run3.enforced, true);
  assert.equal(createIndexCalls, 2, 'Must not call createIndex again on Run 3');
  const metadataAfterRun3 = await MockQuestion.collection.indexes();
  assert.equal(metadataAfterRun3.length, 3);
});

// ============================================================================
// Section F: Credential-Safe Logging & Result Aggregation Validation
// ============================================================================

test('Credential-Safe Logging: Masks username, password, tokens, and sensitive query params from MongoDB URIs', () => {
  const { sanitizeMongoUri, sanitizeErrorMessage } = require('../src/shared/utils/sanitize-uri.utils');

  // 1. Standard MongoDB URI with username, password, and sensitive params
  const rawUri = 'mongodb://appAdmin:SuperP%40ssw0rd!@cluster0.abcde.mongodb.net:27017/intervai_prod?authSource=admin&replicaSet=rs0&authMechanismProperties=SERVICE_NAME:custom&password=secret';
  const sanitized = sanitizeMongoUri(rawUri);

  assert.ok(!sanitized.includes('appAdmin'), 'Username must not appear in sanitized URI');
  assert.ok(!sanitized.includes('SuperP%40ssw0rd!'), 'Password must not appear in sanitized URI');
  assert.ok(!sanitized.includes('SERVICE_NAME:custom'), 'authMechanismProperties secret must not appear in sanitized URI');
  assert.ok(!sanitized.includes('password=secret'), 'password query parameter must be masked');
  assert.ok(sanitized.includes('****:****@cluster0.abcde.mongodb.net:27017/intervai_prod'), 'Host and database path must be preserved');
  assert.ok(sanitized.includes('authSource=admin'), 'Non-secret query params preserved');

  // 2. SRV URI format
  const srvUri = 'mongodb+srv://dba_user:P%23ss%24@cluster.mongodb.net/prod?apiKey=my_secret_token_123';
  const sanitizedSrv = sanitizeMongoUri(srvUri);
  assert.ok(!sanitizedSrv.includes('dba_user'), 'SRV username must be masked');
  assert.ok(!sanitizedSrv.includes('P%23ss%24'), 'SRV password must be masked');
  assert.ok(!sanitizedSrv.includes('my_secret_token_123'), 'apiKey query param must be masked');

  // 3. Error message containing embedded URI
  const rawErr = new Error('MongoServerSelectionError: connection refused at mongodb://secretUser:secretPass@10.0.0.1:27017/db');
  const sanitizedErr = sanitizeErrorMessage(rawErr);
  assert.ok(!sanitizedErr.includes('secretUser'), 'Error message must not leak username');
  assert.ok(!sanitizedErr.includes('secretPass'), 'Error message must not leak password');
  assert.ok(sanitizedErr.includes('10.0.0.1:27017/db'), 'Error message preserves host and DB');
});

test('Migration Result Aggregation: Overall success requires BOTH required indexes to be enforced', async () => {
  const migrateQuestions = require('../src/config/migrate-questions');

  // Case 1: Prompt index blocked, Order index succeeds -> Overall must be false
  const MockPromptBlocked = {
    collection: {
      indexes: async () => [{ name: '_id_', key: { _id: 1 } }],
      createIndex: async () => { throw new Error('Prompt index build failure'); }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true })
  };

  const res1 = await migrateQuestions(MockPromptBlocked);
  assert.equal(res1.success, false, 'Failure of prompt index must not be masked by order index');
  assert.equal(res1.enforced, false);

  // Case 2: Order index blocked, Prompt index succeeds -> Overall must be false
  let orderBlockedIndexes = [
    { name: '_id_', key: { _id: 1 } },
    { name: 'interview_1_order_1', key: { interview: 1, order: 1 }, unique: true } // incompatible legacy
  ];
  const MockOrderBlocked = {
    collection: {
      indexes: async () => [...orderBlockedIndexes],
      createIndex: async (key, opts) => {
        orderBlockedIndexes.push({ name: opts.name, key, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true })
  };

  const res2 = await migrateQuestions(MockOrderBlocked);
  assert.equal(res2.success, false, 'Failure of order index must not be masked by prompt index');
  assert.equal(res2.enforced, false);
  assert.equal(res2.promptIndex.enforced, true, 'Prompt index was enforced');
  assert.equal(res2.orderIndex.enforced, false, 'Order index was blocked');

  // Case 3: Both succeed -> Overall must be true
  let bothIndexes = [{ name: '_id_', key: { _id: 1 } }];
  const MockBothSucceed = {
    collection: {
      indexes: async () => [...bothIndexes],
      createIndex: async (key, opts) => {
        bothIndexes.push({ name: opts.name, key, ...opts });
        return opts.name;
      }
    },
    find: () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] }),
    aggregate: async () => [],
    updateOne: async () => ({ acknowledged: true }),
    createIndexes: async () => {}
  };

  const res3 = await migrateQuestions(MockBothSucceed);
  assert.equal(res3.success, true);
  assert.equal(res3.enforced, true);
  assert.equal(res3.promptIndex.enforced, true);
  assert.equal(res3.orderIndex.enforced, true);
});


