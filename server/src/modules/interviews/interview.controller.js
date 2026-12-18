const Interview = require('./interview.model');
const mongoose = require('mongoose');
const { extractResumeDetails, buildResumeQuestions } = require('./resume-fallback.service');
const Question = require('../questions/question.model');
const User = require('../auth/auth.model');
const ViolationLog = require('../monitoring/violation.model');
const Submission = require('../coding/submission.model');
const InterviewReport = require('./report.model');
const Answer = require('./answer.model');
const SystemDesign = require('./systemDesign.model');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');
const {
  normalizeStatus,
  isActiveStatus,
  isTerminalStatus,
  canJoinInterview,
  canEnterLiveRoom,
  assertTransition
} = require('./interview.status');
const { buildAndSaveReport } = require('./report.service');
const Resume = require('./resume.model');
const {
  extractTextFromResumeBuffer,
  parseResumeWithAiService,
  saveBufferToGridFS,
  getResumeGridFSStream
} = require('./resume.service');
const {
  startInterviewAtomic,
  completeInterviewAtomic,
  cancelInterviewAtomic,
  revokeInterviewDualCamSessions
} = require('./lifecycle.service');
const { buildIceServersForUser } = require('./ice.service');
const {
  enqueueWorkspaceFlush,
  enqueueReportGeneration,
  scheduleInterviewExpiration
} = require('../../workers/interview.worker');
const roomState = require('../collaboration/room-state.service');
const ChatMessage = require('../collaboration/chat-message.model');
const { recordAuditLog } = require('../admin/audit-log.model');
const crypto = require('crypto');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const {
  isEmailConfigured,
  sendInterviewInvitationEmail,
  sendInterviewCancellationEmail,
  sendInterviewRescheduleEmail
} = require('../../integrations/email/email.service');
const { store } = require('../../integrations/redis/redis.client');

const AI_SERVICE_URL = process.env.AI_MONITORING_URL || 'http://localhost:5050';

const MOCK_MODE_CONFIG = {
  DSA: {
    role: 'Software Engineer (DSA round)',
    skills: ['DSA', 'Algorithms', 'Data Structures', 'Arrays', 'Strings', 'Trees', 'Graphs', 'Dynamic Programming'],
    type: 'CODING',
    interviewType: 'CODING'
  },
  CORE_CS: {
    role: 'Computer Science fundamentals company',
    skills: ['DBMS', 'Operating Systems', 'Computer Networks', 'OOP', 'Computer Architecture', 'Deadlocks', 'Indexing', 'TCP/IP'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  DBMS: {
    role: 'Database Management Systems Interviewer',
    skills: ['DBMS', 'Normalization', 'ACID Transactions', 'B+ Trees', 'Indexing', 'Concurrency Control', 'SQL Joins'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  OS: {
    role: 'Operating Systems Interviewer',
    skills: ['Processes & Threads', 'CPU Scheduling', 'Deadlocks', 'Virtual Memory', 'Paging', 'Mutex & Semaphores'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  CN: {
    role: 'Computer Networks Interviewer',
    skills: ['TCP/IP', 'HTTP/HTTPS', 'TLS Handshake', 'DNS', 'OSI Model', 'Congestion Control', 'Routing'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  OOP: {
    role: 'Object-Oriented Programming & Design Interviewer',
    skills: ['Encapsulation', 'Inheritance', 'Polymorphism', 'Abstraction', 'SOLID Principles', 'Design Patterns'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  WEB_DEV: {
    role: 'Full-Stack Web Development Interviewer',
    skills: ['React', 'JavaScript Event Loop', 'REST APIs', 'Authentication & JWT', 'CORS', 'Caching', 'WebSockets'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  RESUME: {
    role: 'Resume & Project Deep-Dive Interviewer',
    skills: ['Shipped Projects', 'Architecture Decisions', 'Tech Stack Trade-offs', 'Debugging', 'Performance'],
    type: 'TEXT',
    interviewType: 'RESUME'
  },
  PROJECT: {
    role: 'Software Engineer discussing shipped projects',
    skills: ['System design of personal projects', 'APIs', 'databases', 'frontend', 'backend'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  SYSTEM_DESIGN: {
    role: 'Systems Architect (System Design round)',
    skills: ['Distributed Systems', 'Microservices', 'Load Balancing', 'Caching', 'Database Sharding', 'Message Queues'],
    type: 'SYSTEM_DESIGN',
    interviewType: 'SYSTEM_DESIGN'
  },
  SQL: {
    role: 'Database Engineer (SQL & Query Optimization)',
    skills: ['SQL', 'PostgreSQL', 'Indexing', 'Query Optimization', 'Schema Design', 'Joins', 'ACID Transactions'],
    type: 'TEXT',
    interviewType: 'TECHNICAL'
  },
  HR: {
    role: 'Behavioral & Leadership round',
    skills: ['Communication', 'Teamwork', 'Leadership', 'Conflict Resolution', 'Problem Solving', 'Adaptability'],
    type: 'TEXT',
    interviewType: 'HR'
  },
  MIXED: {
    role: 'Software Engineer mixed technical round',
    skills: ['DSA', 'DBMS', 'Operating Systems', 'Computer Networks', 'OOP', 'Project implementation'],
    type: 'TEXT',
    interviewType: 'MIXED'
  }
};

const fallbackQuestionsForMode = (mode) => {
  if (mode === 'DSA') {
    return [{
      type: 'CODING',
      prompt: 'Given an array of integers, return indices of the two numbers that add up to a target. Assume exactly one solution exists.',
      topic: 'Arrays / Hashing',
      difficulty: 'MEDIUM',
      expectedKeywords: ['hash map', 'two sum', 'O(n)'],
      constraints: ['2 <= nums.length <= 10^4'],
      examples: [{ input: 'nums = [2,7,11,15], target = 9', output: '[0,1]' }],
      testCases: [{ input: '2 7 11 15\n9', expectedOutput: '0 1' }]
    }];
  }
  if (mode === 'CORE_CS') {
    return [
      { type: 'TEXT', prompt: 'Explain how a B+ tree index differs from a hash index in a DBMS and when you would choose each.', topic: 'DBMS', difficulty: 'MEDIUM', expectedKeywords: ['B+ tree', 'range query', 'hash index'] },
      { type: 'TEXT', prompt: 'What is a deadlock? Describe the four Coffman conditions and one prevention strategy.', topic: 'Operating Systems', difficulty: 'MEDIUM', expectedKeywords: ['deadlock', 'mutual exclusion', 'hold and wait'] },
      { type: 'TEXT', prompt: 'Walk through TCP three-way handshake and what happens if the ACK is lost.', topic: 'Computer Networks', difficulty: 'MEDIUM', expectedKeywords: ['SYN', 'SYN-ACK', 'ACK'] }
    ];
  }
  if (mode === 'DBMS') {
    return [
      { type: 'TEXT', prompt: 'Explain the ACID properties of database transactions and how MVCC prevents dirty reads.', topic: 'DBMS', difficulty: 'MEDIUM', expectedKeywords: ['atomicity', 'consistency', 'isolation', 'durability', 'mvcc'] },
      { type: 'TEXT', prompt: 'Compare 3NF and BCNF normalization with an example where BCNF is violated.', topic: 'DBMS', difficulty: 'MEDIUM', expectedKeywords: ['functional dependency', 'superkey', '3NF', 'BCNF'] }
    ];
  }
  if (mode === 'OS') {
    return [
      { type: 'TEXT', prompt: 'Contrast virtual memory paging vs segmentation and explain what happens during a page fault.', topic: 'Operating Systems', difficulty: 'MEDIUM', expectedKeywords: ['page table', 'TLB', 'page fault', 'disk swap'] },
      { type: 'TEXT', prompt: 'Explain the difference between a mutex and a counting semaphore, and when priority inversion occurs.', topic: 'Operating Systems', difficulty: 'MEDIUM', expectedKeywords: ['mutex', 'semaphore', 'ownership', 'priority inheritance'] }
    ];
  }
  if (mode === 'CN') {
    return [
      { type: 'TEXT', prompt: 'Describe what happens step-by-step from typing a URL in a browser to rendering the HTTPS page (DNS, TCP, TLS, HTTP).', topic: 'Computer Networks', difficulty: 'MEDIUM', expectedKeywords: ['DNS', 'TCP', 'TLS handshake', 'HTTP'] },
      { type: 'TEXT', prompt: 'How does TCP congestion control (slow start, AIMD) differ from flow control?', topic: 'Computer Networks', difficulty: 'MEDIUM', expectedKeywords: ['cwnd', 'rwnd', 'slow start', 'AIMD'] }
    ];
  }
  if (mode === 'OOP') {
    return [
      { type: 'TEXT', prompt: 'Explain the SOLID principles with concrete examples of Liskov Substitution and Dependency Inversion.', topic: 'OOP', difficulty: 'MEDIUM', expectedKeywords: ['single responsibility', 'open-closed', 'liskov', 'dependency inversion'] },
      { type: 'TEXT', prompt: 'Compare composition vs inheritance and explain when the Strategy pattern is preferable to subclassing.', topic: 'OOP', difficulty: 'MEDIUM', expectedKeywords: ['composition', 'inheritance', 'strategy pattern', 'coupling'] }
    ];
  }
  if (mode === 'WEB_DEV') {
    return [
      { type: 'TEXT', prompt: 'Explain the JavaScript event loop, microtask queue vs macrotask queue, and how async/await schedules execution.', topic: 'Web Development', difficulty: 'MEDIUM', expectedKeywords: ['call stack', 'microtask', 'promise', 'event loop'] },
      { type: 'TEXT', prompt: 'How do you secure JWT authentication with HttpOnly refresh cookies, token rotation, and CSRF protection?', topic: 'Web Development', difficulty: 'MEDIUM', expectedKeywords: ['HttpOnly', 'CSRF', 'rotation', 'XSS'] }
    ];
  }
  if (mode === 'RESUME') {
    return [
      { type: 'TEXT', prompt: 'Walk through the most technically challenging project on your resume: its architecture, data flow, and trade-offs.', topic: 'Resume Review', difficulty: 'MEDIUM', expectedKeywords: ['architecture', 'trade-off', 'bottleneck'] },
      { type: 'TEXT', prompt: 'Describe a production bug or performance issue you diagnosed in your project and how you verified the fix.', topic: 'Resume Review', difficulty: 'MEDIUM', expectedKeywords: ['profiling', 'root cause', 'metrics'] }
    ];
  }
  if (mode === 'PROJECT') {
    return [{
      type: 'TEXT',
      prompt: 'Describe a project you built: architecture, the hardest bug you fixed, and one scaling improvement you would make next.',
      topic: 'Projects',
      difficulty: 'MEDIUM',
      expectedKeywords: ['architecture', 'trade-off', 'bottleneck']
    }];
  }
  if (mode === 'SYSTEM_DESIGN') {
    return [{
      type: 'SYSTEM_DESIGN',
      prompt: 'Design a distributed rate limiter that handles 100,000 requests per second across multiple data centers. Discuss algorithms, storage, and latency tradeoffs.',
      topic: 'System Design',
      difficulty: 'MEDIUM',
      expectedKeywords: ['token bucket', 'leaky bucket', 'redis', 'sliding window', 'concurrency']
    }];
  }
  if (mode === 'SQL') {
    return [
      { type: 'TEXT', prompt: 'Write an SQL query to find the second highest salary from an Employee table without using the LIMIT clause.', topic: 'SQL', difficulty: 'MEDIUM', expectedKeywords: ['max', 'subquery', 'dense_rank'] },
      { type: 'TEXT', prompt: 'Explain the difference between clustered and non-clustered indexes. How do B-tree depths affect read vs write operations?', topic: 'Databases', difficulty: 'MEDIUM', expectedKeywords: ['leaf node', 'b-tree', 'lookup'] }
    ];
  }
  if (mode === 'HR') {
    return [
      { type: 'TEXT', prompt: 'Describe a situation where you had a strong technical disagreement with a teammate. How did you resolve it and what was the outcome?', topic: 'Behavioral', difficulty: 'EASY', expectedKeywords: ['communication', 'collaboration', 'empathy', 'compromise'] },
      { type: 'TEXT', prompt: 'Tell me about a time when a critical bug occurred in production. How did you triage, communicate, and fix it?', topic: 'Behavioral', difficulty: 'MEDIUM', expectedKeywords: ['root cause', 'post-mortem', 'incident management'] }
    ];
  }
  return [
    { type: 'CODING', prompt: 'Reverse a linked list iteratively and explain the pointer updates.', topic: 'DSA', difficulty: 'EASY', expectedKeywords: ['prev', 'curr', 'next'] },
    { type: 'TEXT', prompt: 'Compare processes and threads. When would you use multithreading vs multiprocessing?', topic: 'Operating Systems', difficulty: 'MEDIUM', expectedKeywords: ['shared memory', 'context switch'] },
    { type: 'TEXT', prompt: 'Pick one project and explain how you persisted data and handled failures.', topic: 'Projects', difficulty: 'MEDIUM', expectedKeywords: ['database', 'idempotency'] }
  ];
};

const persistGeneratedQuestions = async ({ interviewId, userId, questions, source = 'AI' }) => {
  const existing = await Question.find({ interview: interviewId }).select('order normalizedPrompt prompt').lean();
  const seenPrompts = new Set(
    existing.map((q) => String(q.normalizedPrompt || q.prompt || '').trim().replace(/\s+/g, ' ').toLowerCase())
  );
  let nextOrder = existing.reduce((max, q) => Math.max(max, Number(q.order) || 0), 0) + 1;
  const docs = [];
  for (const q of questions || []) {
    const rawPrompt = String(q?.prompt || q?.question || '').trim();
    if (!rawPrompt) continue;
    const norm = rawPrompt.replace(/\s+/g, ' ').toLowerCase();
    if (seenPrompts.has(norm)) continue;
    seenPrompts.add(norm);
    docs.push({
      interview: interviewId,
      createdBy: userId,
      source,
      type: q.type || 'TEXT',
      prompt: rawPrompt,
      normalizedPrompt: norm,
      topic: q.topic || 'General',
      difficulty: q.difficulty || 'MEDIUM',
      order: nextOrder++,
      expectedKeywords: q.expectedKeywords || [],
      constraints: q.constraints || [],
      examples: q.examples || [],
      testCases: q.testCases || [],
      starterCode: q.starterCode || q.driverCode || '',
      driverCode: q.driverCode || q.starterCode || '',
      referenceSolution: q.referenceSolution || q.solution || '',
      solution: q.solution || q.referenceSolution || '',
      hiddenTests: q.hiddenTests || [],
      options: q.options,
      correctOptionIndex: q.correctOptionIndex
    });
  }
  if (!docs.length) return [];
  return Question.insertMany(docs);
};

const generateQuestionsFromAi = async ({ mode, numberOfQuestions, skills, role, type }) => {
  const config = MOCK_MODE_CONFIG[mode] || MOCK_MODE_CONFIG.MIXED;
  try {
    const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/generate-questions`, {
      method: 'POST',
      headers: getAiServiceHeaders(),
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        role: role || config.role,
        skills: (skills && skills.length ? skills : config.skills),
        type: type || config.type,
        difficulty: 'MEDIUM',
        numberOfQuestions: numberOfQuestions || 3,
        mode
      })
    });
    const aiResult = await aiResponse.json();
    if (aiResponse.ok && aiResult.success && Array.isArray(aiResult.data?.questions) && aiResult.data.questions.length > 0) {
      return { questions: aiResult.data.questions, fallbackUsed: false };
    }
  } catch (err) {
    console.warn('[Interview Controller] AI service question fetch failed, activating resilient fallback:', err.message);
  }

  // Fallback questions ensuring mock interview creation never fails
  const count = numberOfQuestions || 3;
  const isCoding = (type || config.type) === 'CODING';
  const isMcq = (type || config.type) === 'MCQ';

  const MOCK_FALLBACKS = [
    {
      title: 'Two Sum Problem',
      prompt: 'Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target in O(n) time complexity.',
      topic: 'Arrays & Hashing',
      difficulty: 'EASY',
      type: 'CODING',
      constraints: ['2 <= nums.length <= 10^4', 'Exactly one solution exists.'],
      examples: [{ input: 'nums = [2,7,11,15], target = 9', output: '[0,1]' }],
      testCases: [{ input: '[2,7,11,15]\n9', expectedOutput: '[0,1]' }, { input: '[3,2,4]\n6', expectedOutput: '[1,2]' }, { input: '[3,3]\n6', expectedOutput: '[0,1]' }],
      starterCode: 'function twoSum(nums, target) {\n  // Write your solution here\n}'
    },
    {
      title: 'Valid Parentheses Matching',
      prompt: 'Given a string s containing characters "(", ")", "{", "}", "[" and "]", determine if the input string has properly nested and matching parentheses.',
      topic: 'Stacks & Strings',
      difficulty: 'EASY',
      type: 'CODING',
      constraints: ['1 <= s.length <= 10^4'],
      examples: [{ input: 's = "()[]{}"', output: 'true' }],
      testCases: [{ input: '"()"', expectedOutput: 'true' }, { input: '"()[]{}"', expectedOutput: 'true' }, { input: '"(]"', expectedOutput: 'false' }],
      starterCode: 'function isValid(s) {\n  // Write your solution here\n}'
    },
    {
      title: 'Maximum Subarray Sum',
      prompt: 'Given an integer array nums, find the contiguous subarray with the largest sum, and return its sum in O(n) runtime.',
      topic: 'Dynamic Programming',
      difficulty: 'MEDIUM',
      type: 'CODING',
      constraints: ['1 <= nums.length <= 10^5'],
      examples: [{ input: 'nums = [-2,1,-3,4,-1,2,1,-5,4]', output: '6' }],
      testCases: [{ input: '[-2,1,-3,4,-1,2,1,-5,4]', expectedOutput: '6' }, { input: '[1]', expectedOutput: '1' }, { input: '[5,4,-1,7,8]', expectedOutput: '23' }],
      starterCode: 'function maxSubArray(nums) {\n  // Write your solution here\n}'
    },
    {
      title: 'ACID Guarantees in Databases',
      prompt: 'In database management systems, what does the Isolation property of ACID transactions ensure?',
      topic: 'Database Systems',
      difficulty: 'MEDIUM',
      type: 'MCQ',
      options: [
        'Transactions execute concurrently without exposing uncommitted intermediate states.',
        'Data records are immediately indexed upon insertion.',
        'Every transaction executes idempotently across all tables.',
        'Foreign key constraints are verified before execution.'
      ],
      correctOptionIndex: 0
    },
    {
      title: 'Event Loop & Concurrency Model',
      prompt: 'Explain how the Node.js event loop handles execution between the microtask queue (Promises) and the timer phase (setTimeout).',
      topic: 'Node.js Internals',
      difficulty: 'MEDIUM',
      type: 'TEXT',
      expectedKeywords: ['event loop', 'microtask', 'macrotask', 'Promise', 'call stack']
    }
  ];

  let filtered = MOCK_FALLBACKS.filter((q) => (isCoding ? q.type === 'CODING' : isMcq ? q.type === 'MCQ' : q.type === 'TEXT'));
  if (!filtered.length) filtered = MOCK_FALLBACKS;

  const result = [];
  for (let i = 0; i < count; i++) {
    const base = filtered[i % filtered.length];
    result.push({
      ...base,
      title: i >= filtered.length ? `${base.title} (Part ${i + 1})` : base.title
    });
  }

  return { questions: result, fallbackUsed: true };
};

/**
 * Helper to generate random 6-character room code (e.g. INT-8X9Y)
 */
const generateRoomCode = () => {
  return 'INT-' + crypto.randomBytes(3).toString('hex').toUpperCase();
};

/**
 * @desc    Create a new Interview Room (Company only)
 * @route   POST /api/interviews
 * @access  Private (Company)
 */
const getMcqError = (q) => {
  if (q?.type !== 'MCQ') return null;
  const label = q.title || q.prompt || 'MCQ question';
  const options = Array.isArray(q.options) ? q.options : [];
  if (options.length < 2 || options.some((o) => typeof o !== 'string' || !o.trim())) {
    return `"${label}" needs at least 2 answer options.`;
  }
  if (!Number.isInteger(q.correctOptionIndex) || q.correctOptionIndex < 0 || q.correctOptionIndex >= options.length) {
    return `Select the correct option for "${label}".`;
  }
  return null;
};

const createInterview = async (req, res) => {
  try {
    const {
      title,
      description,
      interviewType,
      durationMinutes,
      scheduledAt,
      invitedCandidateEmail,
      isTemplate,
      templateName,
      scoringWeights,
      instructions,
      settings,
      question,
      questions,
      patternConfiguration
    } = req.body;

    if (!title) {
      return sendError(res, 400, 'Interview title is required');
    }
    const mcqError = (Array.isArray(questions) ? questions : [question]).map(getMcqError).find(Boolean);
    if (mcqError) return sendError(res, 400, mcqError);

    const validatedDuration = Math.min(Math.max(Number(durationMinutes) || 60, 15), 180);
    const roomCode = generateRoomCode();
    const parsedSchedule = scheduledAt ? new Date(scheduledAt) : new Date();
    const isFutureScheduled = parsedSchedule.getTime() > Date.now() + 60 * 1000;

    let invitedCandidateId = null;
    const cleanInviteEmail = invitedCandidateEmail ? String(invitedCandidateEmail).trim().toLowerCase() : null;
    if (cleanInviteEmail) {
      const existingCandidate = await User.findOne({ email: cleanInviteEmail, accountRole: 'STUDENT' }).select('_id').lean();
      if (existingCandidate) invitedCandidateId = existingCandidate._id;
    }

    const participants = [
      {
        user: req.user._id,
        role: 'COMPANY',
        inviteStatus: 'JOINED'
      }
    ];
    if (invitedCandidateId) {
      participants.push({
        user: invitedCandidateId,
        role: 'STUDENT',
        inviteStatus: 'INVITED'
      });
    }

    const interview = await Interview.create({
      title,
      description,
      roomCode,
      createdBy: req.user._id,
      interviewType: interviewType || 'TECHNICAL',
      durationMinutes: validatedDuration,
      scheduledAt: parsedSchedule,
      invitedCandidateEmail: cleanInviteEmail,
      invitedCandidateId,
      isTemplate: Boolean(isTemplate),
      templateName: templateName || '',
      scoringWeights: scoringWeights || null,
      instructions: instructions || '',
      patternConfiguration: patternConfiguration || null,
      status: isFutureScheduled ? 'SCHEDULED' : 'CREATED',
      participants,
      settings: {
        ...(settings || {}),
        enableSecondaryCamera: settings?.enableSecondaryCamera ?? true
      }
    });

    let createdQuestions = [];
    try {
      if (Array.isArray(questions) && questions.length > 0) {
        const seenPrompts = new Set();
        let orderIndex = 1;
        const questionDocs = [];
        for (const q of questions) {
          const promptText = String(q.prompt || q.title || '').trim();
          if (!promptText) continue;
          const normalized = promptText.toLowerCase().replace(/\s+/g, ' ');
          if (seenPrompts.has(normalized)) continue;
          seenPrompts.add(normalized);
          questionDocs.push({
            interview: interview._id,
            createdBy: req.user._id,
            source: q.source || 'MANUAL',
            type: q.type || (interviewType === 'CODING' ? 'CODING' : 'TEXT'),
            prompt: promptText,
            title: q.title || '',
            topic: q.topic || 'General',
            difficulty: q.difficulty || 'MEDIUM',
            order: orderIndex++,
            expectedKeywords: q.expectedKeywords || [],
            constraints: q.constraints || [],
            examples: q.examples || [],
            testCases: q.testCases || [],
            starterCode: q.starterCode || q.driverCode || '',
            driverCode: q.driverCode || q.starterCode || '',
            referenceSolution: q.referenceSolution || q.solution || '',
            solution: q.solution || q.referenceSolution || '',
            hiddenTests: q.hiddenTests || [],
            options: q.options,
            correctOptionIndex: q.correctOptionIndex
          });
        }
        if (questionDocs.length > 0) {
          createdQuestions = await Question.insertMany(questionDocs);
        }
      } else if (question?.prompt?.trim()) {
        const createdQuestion = await Question.create({
          interview: interview._id,
          createdBy: req.user._id,
          source: question.source || 'MANUAL',
          type: question.type || (interviewType === 'CODING' ? 'CODING' : 'TEXT'),
          prompt: question.prompt.trim(),
          topic: question.topic || 'Algorithms',
          difficulty: question.difficulty || 'MEDIUM',
          order: 1,
          expectedKeywords: question.expectedKeywords || [],
          constraints: question.constraints || [],
          examples: question.examples || [],
          testCases: question.testCases || [],
          starterCode: question.starterCode || question.driverCode || '',
          driverCode: question.driverCode || question.starterCode || '',
          referenceSolution: question.referenceSolution || question.solution || '',
          solution: question.solution || question.referenceSolution || '',
          hiddenTests: question.hiddenTests || [],
          options: question.options,
          correctOptionIndex: question.correctOptionIndex
        });
        createdQuestions = [createdQuestion];
      }
    } catch (questionErr) {
      await Interview.deleteOne({ _id: interview._id }).catch(() => {});
      throw questionErr;
    }

    let inviteDelivery = null;
    if (cleanInviteEmail) {
      inviteDelivery = await sendInterviewInvitationEmail({
        to: cleanInviteEmail,
        interviewTitle: interview.title,
        roomCode: interview.roomCode,
        scheduledAt: interview.scheduledAt,
        durationMinutes: interview.durationMinutes,
        isReminder: false
      });
    }

    return sendSuccess(res, 201, 'Interview room created successfully', {
      interview,
      questions: createdQuestions,
      question: createdQuestions[0] || null,
      ...(inviteDelivery ? { inviteEmailDelivery: inviteDelivery } : {})
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * @desc    Create an AI Mock Interview (Student)
 * @route   POST /api/interviews/mock
 * @access  Private (Any authenticated user)
 */
const createMockInterview = async (req, res) => {
  try {
    const requestedMode = String(req.body.mode || req.body.track || 'MIXED').toUpperCase();
    const mode = MOCK_MODE_CONFIG[requestedMode] ? requestedMode : 'MIXED';
    const config = MOCK_MODE_CONFIG[mode];

    // Read customized parameters or apply defaults
    const durationMinutes = Math.min(Math.max(Number(req.body.durationMinutes) || 60, 15), 180);
    const counts = {
      mcq: req.body.counts?.mcq !== undefined ? Number(req.body.counts.mcq) : 8,
      theory: req.body.counts?.theory !== undefined ? Number(req.body.counts.theory) : 3,
      coding: req.body.counts?.coding !== undefined ? Number(req.body.counts.coding) : 2,
    };
    const topics = Array.isArray(req.body.topics) && req.body.topics.length ? req.body.topics : config.skills;
    const language = String(req.body.language || 'javascript');
    const followUpDepth = ['DISABLED', 'MODERATE', 'DEEP'].includes(req.body.followUpDepth) ? req.body.followUpDepth : 'MODERATE';
    const hintsEnabled = req.body.hintsEnabled !== undefined ? Boolean(req.body.hintsEnabled) : true;
    const includeResumeQuestions = req.body.includeResumeQuestions !== undefined ? Boolean(req.body.includeResumeQuestions) : true;
    const isAdaptive = req.body.isAdaptive !== undefined ? Boolean(req.body.isAdaptive) : true;
    const difficultySetting = req.body.difficulty || 'ADAPTIVE';

    const roomCode = generateRoomCode();
    const title = `AI Mock: ${mode} (${durationMinutes}m) - ` + new Date().toLocaleDateString();

    const startedAt = new Date();
    const expectedEndsAt = new Date(startedAt.getTime() + durationMinutes * 60 * 1000);

    const interview = await Interview.create({
      title,
      description: `AI Technical Interview session in ${mode} track. Adaptive follow-ups: ${followUpDepth}.`,
      roomCode,
      createdBy: req.user._id,
      interviewType: counts.coding > 0 ? 'CODING' : config.interviewType,
      mockMode: mode,
      durationMinutes,
      aiMockConfiguration: {
        mode,
        topics,
        durationMinutes,
        counts,
        difficulty: difficultySetting,
        language,
        followUpDepth,
        hintsEnabled,
        includeResumeQuestions,
        isAdaptive
      },
      currentQuestionIndex: 0,
      participants: [
        {
          user: req.user._id,
          role: 'STUDENT',
          inviteStatus: 'JOINED',
          joinedAt: startedAt
        }
      ],
      status: 'ACTIVE',
      startedAt,
      expectedEndsAt
    });

    let questions = [];
    let generationError = null;
    let fallbackUsed = false;

    // Check if custom questions were directly provided in payload
    if (Array.isArray(req.body.questions) && req.body.questions.length > 0) {
      questions = req.body.questions;
    } else {
      try {
        const resumeSkills = Array.isArray(req.body.skills) ? req.body.skills : topics;
        const totalToRequest = Math.min(Math.max((counts.mcq > 0 ? 1 : 0) + (counts.theory > 0 ? 1 : 0) + counts.coding, 2), 6);
        
        const aiGen = await generateQuestionsFromAi({
          mode,
          numberOfQuestions: totalToRequest,
          skills: resumeSkills,
          role: req.body.role || config.role,
          type: counts.coding > 0 ? 'CODING' : config.type
        });
        questions = aiGen.questions || [];
        fallbackUsed = Boolean(aiGen.fallbackUsed);
      } catch (err) {
        generationError = err.message;
        fallbackUsed = true;
        console.error('[Mock Interview] AI generation failed:', err.message);
        questions = fallbackQuestionsForMode(mode);
      }
    }

    // Ensure we have questions formatted
    if (!questions || !questions.length) {
      fallbackUsed = true;
      questions = fallbackQuestionsForMode(mode);
    }

    const saved = await persistGeneratedQuestions({
      interviewId: interview._id,
      userId: req.user._id,
      questions,
      source: fallbackUsed || generationError ? 'FALLBACK' : 'AI'
    });

    interview.aiGenerationStatus = fallbackUsed || generationError ? 'FALLBACK' : 'COMPLETED';
    interview.aiGenerationMessage = fallbackUsed || generationError
      ? 'AI question generation was unavailable; curated fallback questions were used.'
      : '';
    await interview.save();

    return sendSuccess(res, 201, fallbackUsed || generationError
      ? 'Mock interview created with fallback questions because AI generation failed.'
      : 'Mock interview created successfully', {
      interview,
      questions: saved,
      mockMode: mode,
      aiMockConfiguration: interview.aiMockConfiguration,
      aiGenerationFailed: Boolean(fallbackUsed || generationError)
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const createP2PInterview = async (req, res) => {
  try {
    const {
      topic,
      durationMinutes,
      questions,
      patternConfiguration,
      title: customTitle,
      description: customDesc,
      visibility
    } = req.body;
    const roomCode = generateRoomCode();
    const title = customTitle || `P2P Mock: ${topic || 'Practice'} - ` + new Date().toLocaleDateString();
    const normalizedVisibility = String(visibility || 'PRIVATE').toUpperCase() === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE';
    
    const startedAt = new Date();
    const durationMins = Math.min(Math.max(Number(durationMinutes) || 45, 15), 180);
    const expectedEndsAt = new Date(startedAt.getTime() + durationMins * 60 * 1000);

    const interview = await Interview.create({
      title,
      description: customDesc || `Peer-to-peer collaborative practice on ${topic || 'Algorithms'}.`,
      roomCode,
      createdBy: req.user._id,
      interviewType: topic === 'system' ? 'SYSTEM_DESIGN' : 'CODING',
      isCodingRoom: true,
      visibility: normalizedVisibility,
      p2pRoles: {
        interviewerUserId: req.user._id,
        candidateUserId: null
      },
      durationMinutes: durationMins,
      patternConfiguration: patternConfiguration || null,
      participants: [
        {
          user: req.user._id,
          role: 'STUDENT',
          inviteStatus: 'JOINED',
          joinedAt: startedAt
        }
      ],
      status: 'ACTIVE',
      startedAt,
      expectedEndsAt
    });

    let createdQuestions = [];
    if (Array.isArray(questions) && questions.length > 0) {
      let orderIndex = 1;
      const questionDocs = questions.map((q) => ({
        interview: interview._id,
        createdBy: req.user._id,
        source: q.source || 'MANUAL',
        type: q.type || 'CODING',
        prompt: (q.prompt || q.title || 'Practice Challenge').trim(),
        title: q.title || `Problem ${orderIndex}`,
        topic: q.topic || topic || 'General',
        difficulty: q.difficulty || 'MEDIUM',
        order: orderIndex++,
        expectedKeywords: q.expectedKeywords || [],
        constraints: q.constraints || [],
        examples: q.examples || [],
        testCases: q.testCases || [],
        starterCode: q.starterCode || '',
        driverCode: q.driverCode || '',
        referenceSolution: q.referenceSolution || '',
        solution: q.solution || '',
        hiddenTests: q.hiddenTests || [],
        options: q.options,
        correctOptionIndex: q.correctOptionIndex
      }));
      createdQuestions = await Question.insertMany(questionDocs);
    } else {
      // Default curated problem fallback
      const defaultProblem = topic === 'system'
        ? {
            type: 'SYSTEM_DESIGN',
            title: 'System Design Architecture Challenge',
            prompt: 'Design a high-throughput URL shortening service (like Bitly) supporting 100M active daily URLs, low-latency redirects, and real-time click telemetry.',
            topic: 'System Design',
            difficulty: 'MEDIUM'
          }
        : {
            type: 'CODING',
            title: 'Collaborative Coding Challenge',
            prompt: 'Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.\n\nAssume exactly one solution exists.',
            topic: topic || 'DSA',
            difficulty: 'MEDIUM',
            examples: [{ input: 'nums = [2,7,11,15], target = 9', output: '[0,1]' }],
            testCases: [{ input: '2 7 11 15\n9', expectedOutput: '0 1' }]
          };

      const initialQuestion = await Question.create({
        interview: interview._id,
        createdBy: req.user._id,
        source: 'CURATED',
        type: defaultProblem.type,
        title: defaultProblem.title,
        prompt: defaultProblem.prompt,
        topic: defaultProblem.topic,
        difficulty: defaultProblem.difficulty,
        order: 1,
        examples: defaultProblem.examples || [],
        testCases: defaultProblem.testCases || []
      });
      createdQuestions = [initialQuestion];
    }

    return sendSuccess(res, 201, 'P2P practice room created successfully', {
      interview,
      questions: createdQuestions,
      question: createdQuestions[0] || null
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * @desc    Get all interviews for the logged-in user
 * @route   GET /api/interviews
 * @access  Private
 */
const getInterviews = async (req, res) => {
  try {
    const { search, status, type, page, limit, includePublicRooms } = req.query || {};
    const orClauses = [
      { createdBy: req.user._id },
      { 'participants.user': req.user._id },
      { invitedCandidateId: req.user._id },
      ...(req.user.email ? [{ invitedCandidateEmail: String(req.user.email).toLowerCase() }] : [])
    ];
    if (includePublicRooms === 'true') {
      orClauses.push({
        isCodingRoom: true,
        visibility: 'PUBLIC',
        status: { $in: ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE'] }
      });
    }
    const baseFilter = {
      $or: orClauses
    };

    if (status && status !== 'ALL') {
      baseFilter.status = String(status).toUpperCase();
    }
    if (type && type !== 'ALL') {
      baseFilter.interviewType = String(type).toUpperCase();
    }
    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      baseFilter.$and = [{ $or: [{ title: regex }, { roomCode: regex }, { invitedCandidateEmail: regex }] }];
    }

    const totalCount = await Interview.countDocuments(baseFilter);
    let query = Interview.find(baseFilter)
      .populate('createdBy', 'fullName email avatarUrl')
      .populate('participants.user', 'fullName email avatarUrl accountRole')
      .sort({ createdAt: -1 });

    const pageNum = page ? Math.max(1, Number(page) || 1) : 1;
    const limitNum = limit ? Math.min(Math.max(1, Number(limit) || 20), 100) : null;
    if (limitNum) {
      query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const interviews = await query.lean();

    const reports = await InterviewReport.find({ interviewId: { $in: interviews.map((x) => x._id) } })
      .select('interviewId overallScore')
      .lean();
    const scoreByInterview = new Map(reports.map((r) => [String(r.interviewId), r.overallScore]));

    const sanitizedInterviews = interviews.map((item) => {
      const isOwner = String(item.createdBy?._id || item.createdBy) === String(req.user._id);
      const isParticipant = (item.participants || []).some((p) => String(p.user?._id || p.user) === String(req.user._id));
      const isAdmin = req.user.accountRole === 'ADMIN';
      const copy = { ...item };
      // Same access rule as the report itself
      if (isOwner || isParticipant || isAdmin) {
        copy.overallScore = scoreByInterview.get(String(item._id)) ?? null;
      }
      if (!isOwner && !isAdmin) delete copy.companyNotes;
      return copy;
    });

    return sendSuccess(res, 200, 'Interviews retrieved successfully', {
      count: sanitizedInterviews.length,
      total: totalCount,
      ...(limitNum ? { pagination: { total: totalCount, page: pageNum, limit: limitNum, totalPages: Math.ceil(totalCount / limitNum) || 1 } } : {}),
      interviews: sanitizedInterviews
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * @desc    Get Interview details by ID
 * @route   GET /api/interviews/:id
 * @access  Private
 */
const getInterviewById = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id)
      .populate('createdBy', 'fullName email avatarUrl accountRole')
      .populate('participants.user', 'fullName email avatarUrl accountRole');

    if (!interview) {
      return sendError(res, 404, 'Interview room not found');
    }

    const isOwner = String(interview.createdBy?._id || interview.createdBy) === String(req.user._id);
    const isParticipant = (interview.participants || []).some((p) => String(p.user?._id || p.user) === String(req.user._id));
    if (!isOwner && !isParticipant && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'You are not authorized to view this interview.');
    }

    const interviewObj = interview.toObject ? interview.toObject() : { ...interview };
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      delete interviewObj.companyNotes;
    }

    return sendSuccess(res, 200, 'Interview details retrieved', { interview: interviewObj });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * @desc    Preview Interview via Room Code without joining
 * @route   GET /api/interviews/room/:roomCode
 * @access  Private
 */
const getInterviewByRoomCode = async (req, res) => {
  try {
    const roomCode = String(req.params.roomCode || '').trim().toUpperCase();
    if (!roomCode) return sendError(res, 400, 'Room code is required');

    const interview = await Interview.findOne({ roomCode })
      .select('title description roomCode interviewType isCodingRoom durationMinutes settings status createdBy participants startedAt')
      .populate('createdBy', 'fullName email accountRole')
      .lean();

    if (!interview) {
      return sendError(res, 404, 'No interview room found with this code');
    }

    const isOwner = req.user && (
      String(interview.createdBy?._id || interview.createdBy) === String(req.user._id) ||
      req.user.accountRole === 'ADMIN'
    );
    if (!isOwner) {
      delete interview.participants;
    }

    return sendSuccess(res, 200, 'Interview preview loaded', { interview });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * @desc    Join Interview via Room Code
 * @route   POST /api/interviews/join
 * @access  Private
 */
const joinInterviewByCode = async (req, res) => {
  try {
    const { roomCode } = req.body;

    if (!roomCode) {
      return sendError(res, 400, 'Please provide a valid room code');
    }

    const interview = await Interview.findOne({ roomCode: roomCode.toUpperCase() })
      .populate('createdBy', 'fullName email avatarUrl accountRole');

    if (!interview) {
      return sendError(res, 404, 'No active interview room found with this code');
    }

    // Check if the student is already in participants
    const alreadyParticipant = interview.participants.find(
      (p) => p.user.toString() === req.user._id.toString()
    );
    const isOwner = String(interview.createdBy?._id || interview.createdBy) === String(req.user._id);

    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, `Interview is ${normalizeStatus(interview.status).toLowerCase()} and can no longer be joined.`);
    }

    if (!canJoinInterview(interview.status)) {
      return sendError(res, 409, `Interview is ${interview.status.toLowerCase()}.`);
    }

    const isCompanyInterview = Boolean(
      interview.createdBy?.accountRole === 'COMPANY' ||
      (interview.participants || []).some((p) => p.role === 'COMPANY')
    );

    const isCodingRoom = Boolean(
      !isCompanyInterview && (
        interview.isCodingRoom ||
        interview.title?.startsWith('P2P') ||
        interview.description?.includes('Peer-to-peer') ||
        /coding\s*room|collaboration\s*room/i.test(interview.title || '')
      )
    );

    // Company interviews are strictly 1-on-1: exactly 1 interviewer and 1 candidate
      if (isCompanyInterview && !isOwner && !alreadyParticipant) {
        if (req.user.accountRole === 'COMPANY') {
          return sendError(res, 403, 'This company interview is a 1-on-1 session between the interviewer and candidate.');
        }
        if (
          interview.invitedCandidateEmail &&
          String(interview.invitedCandidateEmail).toLowerCase() !== String(req.user.email || '').toLowerCase()
        ) {
          return sendError(res, 403, 'This interview is restricted to the invited candidate.');
        }
        const existingStudent = (interview.participants || []).find((p) => p.role === 'STUDENT');
        if (existingStudent) {
          return sendError(res, 403, 'This company interview is a private 1-on-1 session and already has an assigned candidate.');
        }
      } else if (!isCodingRoom && !isOwner && !alreadyParticipant) {
      const existingStudent = (interview.participants || []).find((p) => p.role === 'STUDENT');
      if (existingStudent) {
        return sendError(res, 403, 'This interview is a private 1-on-1 session and already has an assigned candidate.');
      }
    }

    if (alreadyParticipant && alreadyParticipant.inviteStatus === 'INVITED') {
      alreadyParticipant.inviteStatus = 'JOINED';
      alreadyParticipant.joinedAt = new Date();
    } else if (!alreadyParticipant) {
      const participantRole = isOwner ? 'COMPANY' : 'STUDENT';
      interview.participants.push({
        user: req.user._id,
        role: participantRole,
        inviteStatus: 'JOINED',
        joinedAt: new Date()
      });
    }

    if (req.user.accountRole === 'STUDENT' && ['CREATED', 'SCHEDULED'].includes(normalizeStatus(interview.status))) {
      assertTransition(interview.status, 'WAITING');
      interview.status = 'WAITING';
    }

    await interview.save();

    return sendSuccess(res, 200, 'Successfully joined interview room', {
      interview,
      canEnterRoom: canEnterLiveRoom(interview.status)
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};


/**
 * Start a scheduled interview. Only the company who created it can start it.
 * POST /api/interviews/:id/start
 */
const startInterview = async (req, res) => {
  try {
    const { interview, alreadyActive } = await startInterviewAtomic({
      interviewId: req.params.id,
      user: req.user,
      io: req.app.get('io'),
      scheduleExpiration: scheduleInterviewExpiration
    });
    return sendSuccess(res, 200, alreadyActive ? 'Interview is already live' : 'Interview started', { interview });
  } catch (error) {
    return sendError(res, error.statusCode || 500, error.message);
  }
};

/**
 * Admit waiting candidate and activate the live session (Company/Admin)
 * POST /api/interviews/:id/admit
 */
const admitCandidate = async (req, res) => {
  try {
    const { interview } = await startInterviewAtomic({
      interviewId: req.params.id,
      user: req.user,
      io: req.app.get('io'),
      scheduleExpiration: scheduleInterviewExpiration
    });
    await Interview.updateOne(
      { _id: interview._id, 'participants.role': 'STUDENT' },
      { $set: { 'participants.$[p].inviteStatus': 'ADMITTED' } },
      { arrayFilters: [{ 'p.role': 'STUDENT' }] }
    );
    const io = req.app.get('io');
    if (io && interview.roomCode) {
      io.to(interview.roomCode).emit('candidate:admitted', { interviewId: interview._id });
    }
    return sendSuccess(res, 200, 'Candidate admitted and interview is now live', { interview });
  } catch (error) {
    return sendError(res, error.statusCode || 500, error.message);
  }
};

/**
 * Invite a candidate by email to an existing interview
 * POST /api/interviews/:id/invite
 */
const inviteCandidate = async (req, res) => {
  try {
    const interview = await Interview.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!interview) return sendError(res, 404, 'Interview not found or unauthorized');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Cannot invite candidates to a concluded interview.');
    }

    const email = String(req.body.email).trim().toLowerCase();
    const candidate = await User.findOne({ email, accountRole: 'STUDENT' }).select('_id fullName email').lean();

    interview.invitedCandidateEmail = email;
    if (candidate) {
      interview.invitedCandidateId = candidate._id;
      const already = interview.participants.some((p) => String(p.user) === String(candidate._id));
      if (!already) {
        interview.participants.push({
          user: candidate._id,
          role: 'STUDENT',
          inviteStatus: 'INVITED'
        });
      }
    }
    await interview.save();

    const emailDelivery = await sendInterviewInvitationEmail({
      to: email,
      interviewTitle: interview.title,
      roomCode: interview.roomCode,
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes,
      isReminder: false
    });

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'INTERVIEW_CANDIDATE_INVITED',
      targetType: 'INTERVIEW',
      targetId: String(interview._id),
      status: 'SUCCESS',
      metadata: { email, emailDelivered: emailDelivery.delivered }
    });

    return sendSuccess(res, 200, 'Candidate invitation recorded', {
      interview,
      candidateFound: Boolean(candidate),
      emailDelivery
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Send an interview reminder email to the invited candidate (Company/Admin)
 * POST /api/interviews/:id/remind
 */
const remindCandidate = async (req, res) => {
  try {
    const interview = await Interview.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!interview) return sendError(res, 404, 'Interview not found or unauthorized');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Cannot send reminders for a concluded interview.');
    }
    const email = interview.invitedCandidateEmail;
    if (!email) {
      return sendError(res, 400, 'No candidate email is associated with this interview.');
    }
    if (!isEmailConfigured()) {
      return sendError(res, 503, 'Email delivery (SMTP) is not configured on this server.');
    }

    const cooldownKey = `interview:remind_cd:${interview._id}`;
    const canSend = await store.setIfNotExists(cooldownKey, '1', 300).catch(() => true);
    if (!canSend) {
      return sendError(res, 429, 'A reminder was already sent recently. Please wait 5 minutes.');
    }

    const emailDelivery = await sendInterviewInvitationEmail({
      to: email,
      interviewTitle: interview.title,
      roomCode: interview.roomCode,
      scheduledAt: interview.scheduledAt,
      durationMinutes: interview.durationMinutes,
      isReminder: true
    });
    if (!emailDelivery.delivered) {
      return sendError(res, 502, 'Failed to deliver interview reminder email.');
    }

    return sendSuccess(res, 200, 'Interview reminder email sent', { emailDelivery });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getTemplates = async (req, res) => {
  try {
    const templates = await Interview.find({ createdBy: req.user._id, isTemplate: true })
      .sort({ updatedAt: -1 })
      .lean();
    return sendSuccess(res, 200, 'Interview templates retrieved', { templates });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getIceServers = async (req, res) => {
  const result = buildIceServersForUser(req.user?._id);
  return sendSuccess(res, 200, 'ICE servers retrieved', result);
};

const getChatHistory = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id).select('createdBy participants').lean();
    if (!interview) return sendError(res, 404, 'Interview not found');
    const allowed =
      String(interview.createdBy) === String(req.user._id) ||
      (interview.participants || []).some((p) => String(p.user) === String(req.user._id)) ||
      req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'Unauthorized');

    const messages = await ChatMessage.find({ interviewId: interview._id })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();
    return sendSuccess(res, 200, 'Chat history retrieved', { messages });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const completeInterview = async (req, res) => {
  try {
    const { interview, report, flushStatus, alreadyCompleted } = await completeInterviewAtomic({
      interviewId: req.params.id,
      user: req.user,
      io: req.app.get('io'),
      activeDualCams: req.app.get('activeDualCams'),
      enqueueWorkspaceFlush,
      enqueueReport: enqueueReportGeneration
    });
    return sendSuccess(res, 200, alreadyCompleted ? 'Interview already completed' : 'Interview completed', {
      interview,
      report,
      flushStatus
    });
  } catch (error) {
    return sendError(res, error.statusCode || 500, error.message);
  }
};

const cancelInterview = async (req, res) => {
  try {
    const { interview, flushStatus, alreadyCancelled } = await cancelInterviewAtomic({
      interviewId: req.params.id,
      user: req.user,
      io: req.app.get('io'),
      activeDualCams: req.app.get('activeDualCams'),
      enqueueWorkspaceFlush
    });
    let cancelEmailDelivery = null;
    if (!alreadyCancelled && interview?.invitedCandidateEmail) {
      cancelEmailDelivery = await sendInterviewCancellationEmail({
        to: interview.invitedCandidateEmail,
        interviewTitle: interview.title,
        roomCode: interview.roomCode,
        reason: req.body?.reason || ''
      }).catch(() => null);
    }
    return sendSuccess(res, 200, alreadyCancelled ? 'Interview already cancelled' : 'Interview cancelled', {
      interview,
      flushStatus,
      ...(cancelEmailDelivery ? { cancelEmailDelivery } : {})
    });
  } catch (error) {
    return sendError(res, error.statusCode || 500, error.message);
  }
};

const rescheduleInterview = async (req, res) => {
  try {
    const { scheduledAt, durationMinutes, reason } = req.body;
    const nextDate = new Date(scheduledAt);
    if (Number.isNaN(nextDate.getTime())) {
      return sendError(res, 400, 'Invalid scheduledAt date');
    }

    const query = req.user.accountRole === 'ADMIN'
      ? { _id: req.params.id }
      : { _id: req.params.id, createdBy: req.user._id };
    const interview = await Interview.findOne(query);
    if (!interview) return sendError(res, 404, 'Interview not found or unauthorized');

    if (isTerminalStatus(interview.status) || isActiveStatus(interview.status)) {
      return sendError(res, 409, 'Only upcoming or waiting interviews can be rescheduled.');
    }

    const previousScheduledAt = interview.scheduledAt;
    interview.scheduledAt = nextDate;
    if (durationMinutes !== undefined) {
      interview.durationMinutes = Math.min(Math.max(Number(durationMinutes) || 60, 15), 180);
    }
    if (nextDate.getTime() > Date.now() + 60 * 1000 && normalizeStatus(interview.status) === 'CREATED') {
      interview.status = 'SCHEDULED';
    }
    interview.rescheduleHistory.push({
      previousScheduledAt,
      newScheduledAt: nextDate,
      reason: String(reason || '').slice(0, 500),
      rescheduledBy: req.user._id,
      rescheduledAt: new Date()
    });
    await interview.save();

    let emailDelivery = null;
    if (interview.invitedCandidateEmail) {
      emailDelivery = await sendInterviewRescheduleEmail({
        to: interview.invitedCandidateEmail,
        interviewTitle: interview.title,
        roomCode: interview.roomCode,
        scheduledAt: interview.scheduledAt,
        durationMinutes: interview.durationMinutes,
        reason
      }).catch(() => null);
    }

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'INTERVIEW_RESCHEDULED',
      targetType: 'INTERVIEW',
      targetId: String(interview._id),
      status: 'SUCCESS',
      metadata: { previousScheduledAt, newScheduledAt: nextDate, reason }
    }).catch(() => {});

    return sendSuccess(res, 200, 'Interview rescheduled successfully', {
      interview,
      ...(emailDelivery ? { emailDelivery } : {})
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Dashboard summary for the authenticated user. All values are derived from MongoDB;
 * no demo/fallback counts are returned.
 */
const getDashboardSummary = async (req, res) => {
  try {
    const interviews = await Interview.find({
      $or: [{ createdBy: req.user._id }, { 'participants.user': req.user._id }]
    }).select('_id status participants createdBy').lean();

    const owned = interviews.filter((x) => String(x.createdBy) === String(req.user._id));
    const studentIds = new Set();
    owned.forEach((interview) => {
      (interview.participants || []).forEach((participant) => {
        if (participant.role === 'STUDENT') studentIds.add(String(participant.user));
      });
    });

    const violations = owned.length
      ? await ViolationLog.find({ interviewId: { $in: owned.map((x) => x._id) } }).select('interviewId studentId').lean()
      : [];

    const activeAlerts = violations.length;
    const completed = owned.filter((x) => x.status === 'COMPLETED').length;
    const live = owned.filter((x) => isActiveStatus(x.status)).length;
    const total = owned.length;
    const scheduled = owned.filter((x) => ['CREATED', 'WAITING', 'SCHEDULED', 'DRAFT'].includes(normalizeStatus(x.status)) || x.status === 'SCHEDULED' || x.status === 'DRAFT' || x.status === 'CREATED' || x.status === 'WAITING').length;

    return sendSuccess(res, 200, 'Dashboard summary retrieved', {
      summary: {
        totalInterviews: total,
        completedInterviews: completed,
        ongoingInterviews: live,
        scheduledInterviews: scheduled,
        totalStudents: studentIds.size,
        totalViolations: activeAlerts
      }
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getStudents = async (req, res) => {
  try {
    const interviews = await Interview.find({ createdBy: req.user._id })
      .select('_id title status participants createdAt completedAt')
      .lean();
    const reports = await InterviewReport.find({ interviewId: { $in: interviews.map((x) => x._id) } })
      .select('interviewId overallScore codingScore technicalScore communicationScore integrityScore')
      .lean();
    const reportByInterview = new Map(reports.map((r) => [String(r.interviewId), r]));
    const ids = new Set();
    interviews.forEach((interview) => {
      (interview.participants || []).forEach((participant) => {
        if (participant.role === 'STUDENT') ids.add(String(participant.user));
      });
    });
    const users = ids.size ? await User.find({ _id: { $in: [...ids] }, accountRole: 'STUDENT' })
      .select('fullName email avatarUrl isActive')
      .lean() : [];
    const interviewTime = (x) => new Date(x.completedAt || x.createdAt).getTime();
    const rows = users.map((user) => {
      const attended = interviews
        .filter((x) => (x.participants || []).some((p) => p.role === 'STUDENT' && String(p.user) === String(user._id)))
        .sort((a, b) => interviewTime(b) - interviewTime(a));
      const latestEvaluated = attended.find((x) => reportByInterview.has(String(x._id))) || null;
      const report = latestEvaluated ? reportByInterview.get(String(latestEvaluated._id)) : null;
      return {
        ...user,
        interviewCount: attended.length,
        latestStatus: report ? 'EVALUATED' : attended[0]?.status,
        latestInterviewId: latestEvaluated?._id || null,
        latestInterviewTitle: (latestEvaluated || attended[0])?.title || '',
        latestScore: report?.overallScore ?? null,
        codingScore: report?.codingScore ?? null,
        technicalScore: report?.technicalScore ?? null,
        communicationScore: report?.communicationScore ?? null,
        integrityScore: report?.integrityScore ?? null
      };
    });
    return sendSuccess(res, 200, 'Students retrieved', { count: rows.length, students: rows });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getAnalytics = async (req, res) => {
  try {
    const interviews = await Interview.find({ createdBy: req.user._id }).select('_id title status participants').lean();
    const interviewIds = interviews.map((x) => x._id);
    if (!interviewIds.length) {
      return sendSuccess(res, 200, 'Analytics retrieved', {
        analytics: {
          totalInterviews: 0,
          completed: 0,
          completedInterviews: 0,
          incompleteInterviews: 0,
          cancelledInterviews: 0,
          expiredInterviews: 0,
          pendingEvaluations: 0,
          failedEvaluations: 0,
          students: 0,
          violations: 0,
          submissions: 0,
          averageScore: null,
          averageOverallScore: null,
          averageCompletedInterviewScore: null,
          reportsGenerated: 0,
          recentOutcomes: []
        }
      });
    }
    const [submissions, violations, reports, answers] = await Promise.all([
      Submission.find({ interviewId: { $in: interviewIds } }).populate('studentId', 'fullName email').sort({ submittedAt: -1 }).lean(),
      ViolationLog.find({ interviewId: { $in: interviewIds } }).populate('studentId', 'fullName email').sort({ timestamp: -1 }).lean(),
      InterviewReport.find({ interviewId: { $in: interviewIds } }).lean(),
      Answer.find({ interview: { $in: interviewIds } }).select('evaluationStatus').lean()
    ]);

    const validSubmissions = submissions.filter(
      (s) => !s.isInfrastructureError && s.evaluationStatus !== 'INFRASTRUCTURE_ERROR' && s.status !== 'INFRA_ERROR'
    );
    const scores = validSubmissions
      .map((x) => x.score)
      .filter((x) => typeof x === 'number' && Number.isFinite(x));

    const completedReports = reports.filter(
      (r) => r.reportStatus === 'COMPLETED' && typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)
    );
    const incompleteReports = reports.filter((r) => r.reportStatus === 'INCOMPLETE');
    const averageCompletedInterviewScore = completedReports.length
      ? Math.round(completedReports.reduce((a, r) => a + r.overallScore, 0) / completedReports.length)
      : null;

    const pendingEvaluations = answers.filter((a) => a.evaluationStatus === 'PENDING').length;
    const failedEvaluations = answers.filter((a) => a.evaluationStatus === 'FAILED').length;

    const studentIds = new Set();
    interviews.forEach((i) => (i.participants || []).forEach((p) => { if (p.role === 'STUDENT') studentIds.add(String(p.user)); }));
    const byStudent = new Map();
    validSubmissions.forEach((s) => {
      const key = String(s.studentId?._id || s.studentId);
      const prev = byStudent.get(key) || { student: s.studentId?.fullName || 'Unknown student', email: s.studentId?.email || '', submissions: 0, scoreTotal: 0, violations: 0 };
      if (typeof s.score === 'number' && Number.isFinite(s.score)) {
        prev.submissions += 1;
        prev.scoreTotal += s.score;
      }
      byStudent.set(key, prev);
    });
    violations.filter((v) => v.reviewStatus !== 'DISMISSED').forEach((v) => {
      const key = String(v.studentId?._id || v.studentId);
      const prev = byStudent.get(key) || { student: v.studentId?.fullName || 'Unknown student', email: v.studentId?.email || '', submissions: 0, scoreTotal: 0, violations: 0 };
      prev.violations += 1; byStudent.set(key, prev);
    });
    const recentOutcomes = [...byStudent.values()].map((x) => ({ ...x, averageScore: x.submissions ? Math.round(x.scoreTotal / x.submissions) : null }));
    const completedCount = interviews.filter((x) => x.status === 'COMPLETED').length;
    const cancelledCount = interviews.filter((x) => x.status === 'CANCELLED').length;
    const expiredCount = interviews.filter((x) => x.status === 'EXPIRED').length;

    return sendSuccess(res, 200, 'Analytics retrieved', {
      analytics: {
        totalInterviews: interviews.length,
        completed: completedCount,
        completedInterviews: completedCount,
        incompleteInterviews: incompleteReports.length,
        cancelledInterviews: cancelledCount,
        expiredInterviews: expiredCount,
        pendingEvaluations,
        failedEvaluations,
        students: studentIds.size,
        violations: violations.length,
        submissions: validSubmissions.length,
        averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
        averageOverallScore: averageCompletedInterviewScore,
        averageCompletedInterviewScore,
        reportsGenerated: reports.length,
        recentOutcomes
      }
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};



const recordAdaptiveTurn = async (req, res) => {
  try {
    const { question, studentAnswer, candidateAnswer, technicalScore, communicationScore, summary } = req.body;
    const answerText = String(candidateAnswer || studentAnswer || '');
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has ended and no longer accepts adaptive turn updates.');
    }
    const owner = String(interview.createdBy) === String(req.user._id);
    if (req.user.accountRole !== 'COMPANY' || !owner) {
      return sendError(res, 403, 'Only the owning interviewer can save adaptive assistant results');
    }
    interview.adaptiveTurns.push({ question, candidateAnswer: answerText, technicalScore, communicationScore, summary });
    await interview.save();
    return sendSuccess(res, 201, 'Adaptive interview turn saved', { turn: interview.adaptiveTurns[interview.adaptiveTurns.length - 1] });
  } catch (error) { return sendError(res, 500, error.message); }
};

const textSubmit = async (req, res) => {
  try {
    const { question, questionId, studentAnswer, candidateAnswer, expectedKeywords, type, difficulty } = req.body;
    let answerText = String(studentAnswer || candidateAnswer || '').trim();
    if (!answerText) return sendError(res, 400, 'Answer text is required');

    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Submissions are closed for this interview.');
    }
    const isStudentParticipant = interview.participants.some(
      (p) => String(p.user) === String(req.user._id) && p.role === 'STUDENT'
    );
    if (req.user.accountRole !== 'STUDENT' || !isStudentParticipant) {
      return sendError(res, 403, 'Only the interview candidate can submit an answer');
    }

    const questionDoc = questionId && mongoose.Types.ObjectId.isValid(questionId)
      ? await Question.findOne({ _id: questionId, interview: interview._id }).lean()
      : null;
    const io = req.app.get('io');
    const notifyAnswerSaved = (answerId) =>
      io?.to(String(interview._id)).emit('answer:submitted', { interviewId: interview._id, answerId });

    // Multiple choice answers have one correct option, so they are marked directly without AI
    if (questionDoc?.type === 'MCQ' && Number.isInteger(questionDoc.correctOptionIndex)) {
      const selectedIndex = Number(answerText);
      if (!Number.isInteger(selectedIndex) || !questionDoc.options?.[selectedIndex]) {
        return sendError(res, 400, 'Select one of the available options.');
      }
      const isCorrect = selectedIndex === questionDoc.correctOptionIndex;
      // Changing the choice replaces the earlier answer instead of being averaged with it
      const mcqAnswer = await Answer.findOneAndUpdate(
        { interview: interview._id, question: questionDoc._id, participant: req.user._id },
        {
          answer: questionDoc.options[selectedIndex],
          evaluationStatus: 'COMPLETED',
          technicalScore: isCorrect ? 100 : 0,
          communicationScore: null,
          summary: isCorrect ? 'Correct option selected.' : 'Incorrect option selected.',
          submittedAt: new Date()
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      notifyAnswerSaved(mcqAnswer._id);
      // In a company interview the candidate should not learn whether the choice was right
      const evaluation = interview.mockMode
        ? { technicalScore: mcqAnswer.technicalScore, communicationScore: null, summary: mcqAnswer.summary, evaluationStatus: 'COMPLETED' }
        : { technicalScore: null, communicationScore: null, summary: 'Your answer has been saved.', evaluationStatus: 'SAVED' };
      return sendSuccess(res, 201, 'Answer saved.', {
        answerId: mcqAnswer._id,
        answerSaved: true,
        evaluationStatus: evaluation.evaluationStatus,
        evaluation
      });
    }
    if (questionDoc?.type === 'MCQ' && questionDoc.options?.[Number(answerText)]) {
      answerText = String(questionDoc.options[Number(answerText)]);
    }

    const answerDoc = await Answer.create({
      interview: interview._id,
      question: questionId || null,
      participant: req.user._id,
      answer: answerText,
      evaluationStatus: 'PENDING',
      technicalScore: null,
      communicationScore: null,
      summary: 'Answer saved. AI evaluation is running.'
    });

    interview.adaptiveTurns.push({
      question,
      candidateAnswer: answerText,
      turnType: 'ANSWER',
      evaluationStatus: 'PENDING',
      technicalScore: null,
      communicationScore: null,
      summary: 'Answer saved. AI evaluation is running.'
    });
    await interview.save();
    const turnIndex = interview.adaptiveTurns.length - 1;
    notifyAnswerSaved(answerDoc._id);

    sendSuccess(res, 201, 'Answer saved. AI evaluation is running.', {
      answerId: answerDoc._id,
      answerSaved: true,
      evaluationStatus: 'PENDING',
      evaluation: {
        technicalScore: null,
        communicationScore: null,
        summary: 'Answer saved. AI evaluation is running.',
        evaluationStatus: 'PENDING'
      }
    });

    // The answer is safe even when AI marking fails, so the candidate is told that instead of an error
    const notMarkedSummary = interview.mockMode
      ? 'Your answer has been saved. It could not be marked automatically.'
      : 'Your answer has been saved and the interviewer can read it.';
    const notifyEvaluated = (assistant = null) =>
      io?.to(String(interview._id)).emit('answer:evaluated', {
        answerId: answerDoc._id,
        interviewId: interview._id,
        evaluationStatus: answerDoc.evaluationStatus,
        evaluation: {
          technicalScore: answerDoc.technicalScore,
          communicationScore: answerDoc.communicationScore,
          summary: answerDoc.summary,
          evaluationStatus: answerDoc.evaluationStatus
        },
        assistant
      });

    setImmediate(async () => {
      try {
        const historyTurns = (interview.adaptiveTurns || [])
          .slice(0, -1)
          .filter((t) => t.turnType !== 'HINT' && t.evaluationStatus === 'COMPLETED')
          .map((t) => ({
            question: t.question,
            candidateAnswer: t.candidateAnswer,
            technicalScore: t.technicalScore,
            communicationScore: t.communicationScore,
            summary: t.summary
          }));

        const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/interview-assistant`, {
          method: 'POST',
          headers: getAiServiceHeaders(),
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            currentQuestion: question,
            candidateAnswer: answerText,
            expectedKeywords: expectedKeywords || [],
            interviewType: type || 'TEXT',
            difficulty: difficulty || 'MEDIUM',
            previousTurns: historyTurns
          })
        });
        const aiResult = await aiResponse.json();
        const evaluation = aiResult.data?.evaluation;
        const assistant = aiResult.data?.assistant;

        if (aiResponse.ok && evaluation && typeof evaluation.technicalScore === 'number' && Number.isFinite(evaluation.technicalScore)) {
          answerDoc.evaluationStatus = 'COMPLETED';
          answerDoc.technicalScore = Math.max(0, Math.min(100, Math.round(evaluation.technicalScore)));
          answerDoc.communicationScore = typeof evaluation.communicationScore === 'number' && Number.isFinite(evaluation.communicationScore)
            ? Math.max(0, Math.min(100, Math.round(evaluation.communicationScore)))
            : null;
          answerDoc.summary = evaluation.summary || 'Evaluated';
          await answerDoc.save();
          interview.adaptiveTurns[turnIndex].evaluationStatus = 'COMPLETED';
          interview.adaptiveTurns[turnIndex].technicalScore = answerDoc.technicalScore;
          interview.adaptiveTurns[turnIndex].communicationScore = answerDoc.communicationScore;
          interview.adaptiveTurns[turnIndex].summary = answerDoc.summary;
          await interview.save();
        } else {
          answerDoc.evaluationStatus = 'FAILED';
          answerDoc.technicalScore = null;
          answerDoc.communicationScore = null;
          answerDoc.summary = notMarkedSummary;
          await answerDoc.save();
          interview.adaptiveTurns[turnIndex].evaluationStatus = 'FAILED';
          interview.adaptiveTurns[turnIndex].technicalScore = null;
          interview.adaptiveTurns[turnIndex].communicationScore = null;
          interview.adaptiveTurns[turnIndex].evaluationError = aiResult.message || 'AI evaluation is temporarily unavailable.';
          interview.adaptiveTurns[turnIndex].summary = answerDoc.summary;
          await interview.save();
        }

        if (io) {
          notifyEvaluated(assistant || null);

          // Check if adaptive follow-up should be broadcast directly
          const followUpSetting = interview.aiMockConfiguration?.followUpDepth || 'MODERATE';
          if (followUpSetting !== 'DISABLED' && assistant?.action === 'FOLLOW_UP' && assistant?.message) {
            io.to(interview.roomCode).emit('question:followup:received', {
              question: assistant.message,
              difficulty: assistant.nextDifficulty || difficulty || 'MEDIUM',
              pushedBy: 'AI Interviewer',
              reason: assistant.reason || '',
              timestamp: new Date().toISOString()
            });
          }
        }
      } catch (err) {
        console.error('[Answer Evaluation] failed:', err.message);
        answerDoc.evaluationStatus = 'FAILED';
        answerDoc.technicalScore = null;
        answerDoc.communicationScore = null;
        answerDoc.summary = notMarkedSummary;
        await answerDoc.save().catch(() => {});
        if (interview.adaptiveTurns[turnIndex]) {
          interview.adaptiveTurns[turnIndex].evaluationStatus = 'FAILED';
          interview.adaptiveTurns[turnIndex].technicalScore = null;
          interview.adaptiveTurns[turnIndex].communicationScore = null;
          interview.adaptiveTurns[turnIndex].evaluationError = err.message;
          interview.adaptiveTurns[turnIndex].summary = answerDoc.summary;
          await interview.save().catch(() => {});
        }
        notifyEvaluated();
      }
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getAnswers = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id).select('createdBy participants').lean();
    if (!interview) return sendError(res, 404, 'Interview not found');
    const allowed = String(interview.createdBy) === String(req.user._id)
      || (interview.participants || []).some((p) => String(p.user) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'You are not allowed to view these answers');
    const filter = { interview: req.params.id };
    if (req.user.accountRole === 'STUDENT') filter.participant = req.user._id;
    const answers = await Answer.find(filter)
      .populate('question', 'title prompt type order')
      .sort({ submittedAt: 1 })
      .lean();
    return sendSuccess(res, 200, 'Answers retrieved', { answers });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getAnswerById = async (req, res) => {
  try {
    const answer = await Answer.findOne({ _id: req.params.answerId, interview: req.params.id }).lean();
    if (!answer) return sendError(res, 404, 'Answer not found');
    const interview = await Interview.findById(req.params.id).select('createdBy').lean();
    const allowed = String(answer.participant) === String(req.user._id)
      || (req.user.accountRole === 'COMPANY' && String(interview?.createdBy) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'You are not allowed to view this answer');
    return sendSuccess(res, 200, 'Answer retrieved', { answer });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const updateNotes = async (req, res) => {
  try {
    const interview = await Interview.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!interview) return sendError(res, 404, 'Interview not found');
    interview.companyNotes = String(req.body.notes || '').slice(0, 10000);
    await interview.save();
    return sendSuccess(res, 200, 'Company notes saved', { notes: interview.companyNotes });
  } catch (error) { return sendError(res, 500, error.message); }
};

const saveResumeProfile = async (req, res) => {
  try {
    const interview = await Interview.findOne({ _id: req.params.id, $or: [{ createdBy: req.user._id }, { 'participants.user': req.user._id }] });
    if (!interview) return sendError(res, 404, 'Interview not found');
    const text = String(req.body.text || '').slice(0, 30000);
    const skills = Array.isArray(req.body.skills) ? req.body.skills.slice(0, 50) : [];
    const projects = Array.isArray(req.body.projects) ? req.body.projects.slice(0, 30) : [];
    interview.studentResume = { fileName: req.body.fileName || 'resume.txt', text, skills, projects, uploadedAt: new Date() };
    await interview.save();
    return sendSuccess(res, 200, 'Resume profile saved', { resume: interview.studentResume });
  } catch (error) { return sendError(res, 500, error.message); }
};

const getReport = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id)
      .select('createdBy participants title interviewType status durationMinutes scheduledAt startedAt completedAt expiredAt companyNotes studentResume adaptiveTurns proctoringSession candidateFeedback')
      .populate('createdBy', 'fullName email accountRole')
      .populate('participants.user', 'fullName email accountRole')
      .lean();
    if (!interview) return sendError(res, 404, 'Interview not found');
    const ownerId = String(interview.createdBy?._id || interview.createdBy);
    const allowed = ownerId === String(req.user._id)
      || (interview.participants || []).some((p) => String(p.user?._id || p.user) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'You are not allowed to view this report');
    const report = await InterviewReport.findOne({ interviewId: req.params.id }).lean();
    if (ownerId !== String(req.user._id) && req.user.accountRole !== 'ADMIN') {
      delete interview.companyNotes;
    }
    return sendSuccess(res, 200, 'Interview report retrieved', { report, interview });
  } catch (error) { return sendError(res, 500, error.message); }
};

const generateReport = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (normalizeStatus(interview.status) === 'CANCELLED') {
      return sendError(res, 409, 'Cancelled interviews cannot generate assessment reports.');
    }
    if (interview.workspaceFlushPending) {
      return sendError(
        res,
        409,
        'Workspace flush is still pending recovery; deferring report generation until durable persistence completes.'
      );
    }
    const isOwner = String(interview.createdBy) === String(req.user._id);
    const isParticipant = (interview.participants || []).some((p) => String(p.user) === String(req.user._id));
    const isAdmin = req.user.accountRole === 'ADMIN';
    if (!isOwner && !isParticipant && !isAdmin) {
      return sendError(res, 403, 'Only the interview participants or an admin can generate this report');
    }

    const existingReport = await InterviewReport.findOne({ interviewId: interview._id }).lean();
    const wantsRegenerate = Boolean(req.body?.regenerate);
    if (existingReport && !wantsRegenerate) {
      return sendSuccess(res, 200, 'Existing interview report retrieved', { report: existingReport });
    }
    if (existingReport && wantsRegenerate && !isOwner && !isAdmin) {
      return sendError(res, 403, 'Only the owning interviewer or admin can regenerate a finalized report.');
    }

    const report = await buildAndSaveReport(interview);
    return sendSuccess(res, 200, 'Interview report generated', { report });
  } catch (error) {
    console.error('[Interview Report]', error);
    return sendError(res, error.statusCode || 500, error.message);
  }
};

const adjustReportScore = async (req, res) => {
  try {
    const { overallScore, interviewerFeedback, reason } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');

    const isOwner = String(interview.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Only the owning interviewer or an admin can adjust report scores.');
    }

    const report = await InterviewReport.findOne({ interviewId: interview._id });
    if (!report) return sendError(res, 404, 'Interview report not found. Generate the report first.');

    const now = new Date();
    const actorName = req.user.fullName || req.user.email || 'Reviewer';

    if (overallScore !== undefined) {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(overallScore))));
      const originalScore = report.manualScoreAdjustment?.originalOverallScore ?? report.overallScore;
      const previousScore = report.overallScore;

      report.manualScoreAdjustment = {
        originalOverallScore: originalScore,
        adjustedOverallScore: clamped,
        reason,
        adjustedBy: req.user._id,
        adjustedByName: actorName,
        adjustedAt: now
      };
      report.manualAdjustmentHistory.push({
        field: 'overallScore',
        originalScore: previousScore,
        updatedScore: clamped,
        reason,
        adjustedBy: req.user._id,
        adjustedByName: actorName,
        adjustedAt: now
      });
      report.overallScore = clamped;
    }

    if (interviewerFeedback !== undefined) {
      const prevFeedback = report.interviewerFeedback || '';
      report.interviewerFeedback = String(interviewerFeedback).slice(0, 5000);
      report.manualAdjustmentHistory.push({
        field: 'interviewerFeedback',
        originalScore: null,
        updatedScore: null,
        reason: `${reason} (feedback updated from ${prevFeedback.length} chars)`,
        adjustedBy: req.user._id,
        adjustedByName: actorName,
        adjustedAt: now
      });
    }

    await report.save();

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'REPORT_MANUALLY_ADJUSTED',
      targetType: 'REPORT',
      targetId: String(report._id),
      status: 'SUCCESS',
      metadata: { interviewId: String(interview._id), overallScore: report.overallScore, reason }
    }).catch(() => {});

    return sendSuccess(res, 200, 'Report adjustment saved with audit history', { report });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const submitCandidateFeedback = async (req, res) => {
  try {
    const { rating, comments } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');

    const isStudent = (interview.participants || []).some(
      (p) => String(p.user) === String(req.user._id) && p.role === 'STUDENT'
    ) || String(interview.createdBy) === String(req.user._id);

    if (!isStudent) {
      return sendError(res, 403, 'Only the participating candidate can submit interview feedback.');
    }

    const feedback = {
      rating: Number(rating),
      comments: String(comments || '').slice(0, 2000),
      submittedAt: new Date()
    };
    interview.candidateFeedback = feedback;
    await interview.save();

    await InterviewReport.updateOne(
      { interviewId: interview._id },
      { $set: { candidateFeedback: feedback } }
    ).catch(() => {});

    return sendSuccess(res, 200, 'Candidate feedback recorded', { candidateFeedback: feedback });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const retryFailedEvaluations = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');

    const isOwner = String(interview.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Only the owning interviewer or admin can retry evaluations.');
    }

    const failedAnswers = await Answer.find({
      interview: interview._id,
      evaluationStatus: 'FAILED'
    }).populate('question', 'prompt expectedKeywords type difficulty');

    let retried = 0;
    let succeeded = 0;
    for (const ans of failedAnswers) {
      retried += 1;
      try {
        const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/interview-assistant`, {
          method: 'POST',
          headers: getAiServiceHeaders(),
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            currentQuestion: ans.question?.prompt || 'Technical question',
            candidateAnswer: ans.answer,
            expectedKeywords: ans.question?.expectedKeywords || [],
            interviewType: ans.question?.type || 'TEXT',
            difficulty: ans.question?.difficulty || 'MEDIUM',
            previousTurns: []
          })
        });
        const aiResult = await aiResponse.json();
        const evaluation = aiResult.data?.evaluation;
        if (aiResponse.ok && evaluation && typeof evaluation.technicalScore === 'number' && Number.isFinite(evaluation.technicalScore)) {
          ans.evaluationStatus = 'COMPLETED';
          ans.technicalScore = Math.max(0, Math.min(100, Math.round(evaluation.technicalScore)));
          ans.communicationScore = typeof evaluation.communicationScore === 'number' && Number.isFinite(evaluation.communicationScore)
            ? Math.max(0, Math.min(100, Math.round(evaluation.communicationScore)))
            : null;
          ans.summary = evaluation.summary || 'Evaluated';
          await ans.save();
          succeeded += 1;
        }
      } catch (_) {}
    }

    let report = null;
    if (succeeded > 0 || await InterviewReport.exists({ interviewId: interview._id })) {
      if (!interview.workspaceFlushPending && normalizeStatus(interview.status) !== 'CANCELLED') {
        report = await buildAndSaveReport(interview).catch(() => null);
      }
    }

    return sendSuccess(res, 200, `Retried ${retried} failed evaluation(s); ${succeeded} succeeded.`, {
      retried,
      succeeded,
      report
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Upload binary PDF or DOCX resume, validate signature, extract text with timeout,
 * minimize PII before AI parsing (with consent check), and persist structured resume.
 * POST /api/interviews/:id/resume/upload
 */
const findAuthorizedResumeInterview = async (interviewId, user) => {
  if (user.accountRole === 'ADMIN') {
    return Interview.findById(interviewId);
  }
  const userEmail = String(user.email || '').toLowerCase();
  return Interview.findOne({
    _id: interviewId,
    $or: [
      { createdBy: user._id },
      { 'participants.user': user._id },
      { invitedCandidateId: user._id },
      ...(userEmail ? [{ invitedCandidateEmail: userEmail }] : [])
    ]
  });
};

const emitResumeUpdatedToRoom = (req, interview) => {
  try {
    const io = req.app?.get?.('io');
    if (!io || !interview) return;
    const payload = {
      interviewId: String(interview._id),
      roomCode: interview.roomCode,
      resume: interview.studentResume
    };
    io.to(String(interview._id)).emit('resume:updated', payload);
    if (interview.roomCode) {
      io.to(String(interview.roomCode).toUpperCase()).emit('resume:updated', payload);
    }
  } catch (_) {}
};

const uploadResumeFile = async (req, res) => {
  try {
    const interview = await findAuthorizedResumeInterview(req.params.id, req.user);

    if (!interview) return sendError(res, 404, 'Interview not found');
    if (!req.file) return sendError(res, 400, 'No resume file uploaded');

    const originalName = req.file.originalname || 'resume';
    const mimeType = req.file.mimetype || 'application/pdf';
    const { ext, extractedText } = await extractTextFromResumeBuffer(req.file.buffer, originalName, mimeType);

    const consentDenied = req.body?.consent === 'false' || req.body?.consent === false;
    interview.resumeConsentGranted = !consentDenied;

    let parsedResume = {
      name: req.user.fullName || 'Student',
      email: req.user.email || '',
      skills: [],
      technologies: [],
      projects: [],
      education: [],
      experience: []
    };
    let aiParsingStatus = 'FAILED';
    let aiParsingMessage = consentDenied
      ? 'Resume was saved locally; external AI parsing was skipped because AI consent was not granted.'
      : 'Resume saved. Skills and projects were read from the text without AI.';

    if (!consentDenied) {
      try {
        const aiParsed = await parseResumeWithAiService(extractedText);
        parsedResume = { ...parsedResume, ...aiParsed };
        aiParsingStatus = 'COMPLETED';
        aiParsingMessage = '';
      } catch (aiErr) {
        console.warn('[Resume AI Parser Warning]:', aiErr.message);
      }
    } else {
      aiParsingStatus = 'NOT_RUN';
    }
    if (aiParsingStatus !== 'COMPLETED') {
      parsedResume = { ...parsedResume, ...extractResumeDetails(extractedText) };
    }

    const safeFileName = originalName.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileId = await saveBufferToGridFS(req.file.buffer, {
      filename: safeFileName,
      contentType: mimeType,
      metadata: { interviewId: String(interview._id), userId: String(req.user._id), scope: 'INTERVIEW' }
    });

    const resumeDoc = await Resume.create({
      userId: req.user._id,
      interviewId: interview._id,
      isProfileDefault: false,
      fileId,
      fileName: safeFileName,
      fileType: ext.replace('.', '').toUpperCase(),
      mimeType,
      fileSize: req.file.size || req.file.buffer.length,
      text: extractedText.slice(0, 30000),
      name: parsedResume.name || req.user.fullName,
      email: parsedResume.email || req.user.email,
      skills: Array.isArray(parsedResume.skills) ? parsedResume.skills.slice(0, 50) : [],
      technologies: Array.isArray(parsedResume.technologies) ? parsedResume.technologies.slice(0, 50) : [],
      projects: Array.isArray(parsedResume.projects) ? parsedResume.projects.slice(0, 30) : [],
      education: Array.isArray(parsedResume.education) ? parsedResume.education.slice(0, 20) : [],
      experience: Array.isArray(parsedResume.experience) ? parsedResume.experience.slice(0, 30) : [],
      aiParsingStatus,
      aiParsingMessage,
      uploadedAt: new Date()
    });

    interview.studentResume = {
      resumeId: resumeDoc._id,
      fileId,
      fileName: safeFileName,
      fileType: ext.replace('.', '').toUpperCase(),
      mimeType,
      fileSize: req.file.size || req.file.buffer.length,
      uploadedBy: req.user._id,
      text: extractedText.slice(0, 30000),
      name: parsedResume.name || req.user.fullName,
      email: parsedResume.email || req.user.email,
      skills: resumeDoc.skills,
      technologies: resumeDoc.technologies,
      projects: resumeDoc.projects,
      education: resumeDoc.education,
      experience: resumeDoc.experience,
      aiParsingStatus,
      aiParsingMessage,
      uploadedAt: resumeDoc.uploadedAt
    };

    await interview.save();
    emitResumeUpdatedToRoom(req, interview);

    if (
      aiParsingStatus === 'COMPLETED' &&
      interview.title.includes('AI Mock') &&
      ['PROJECT', 'MIXED', 'RESUME'].includes(interview.mockMode) &&
      (parsedResume.skills?.length > 0 || parsedResume.projects?.length > 0)
    ) {
      try {
        const skills = [...(parsedResume.skills || []), ...(parsedResume.technologies || []), ...(parsedResume.projects || [])].filter(Boolean);
        const aiGen = await generateQuestionsFromAi({
          mode: interview.mockMode,
          numberOfQuestions: 3,
          skills: skills.slice(0, 8),
          role: `Student with projects: ${(parsedResume.projects || []).slice(0, 2).join(', ')}`,
          type: 'TEXT'
        });
        await persistGeneratedQuestions({
          interviewId: interview._id,
          userId: req.user._id,
          questions: aiGen.questions,
          source: aiGen.fallbackUsed ? 'FALLBACK' : 'AI'
        });
      } catch (err) {
        console.warn('[Auto-Generate AI Questions Warning]:', err.message);
      }
    }

    return sendSuccess(
      res,
      200,
      aiParsingStatus === 'COMPLETED'
        ? 'Resume uploaded and parsed successfully'
        : aiParsingMessage,
      {
        aiParsingStatus,
        aiParsingMessage,
        resume: interview.studentResume
      }
    );
  } catch (error) {
    return sendError(res, error.statusCode || 500, `Resume processing error: ${error.message}`);
  }
};

const attachProfileResume = async (req, res) => {
  try {
    const interview = await findAuthorizedResumeInterview(req.params.id, req.user);
    if (!interview) return sendError(res, 404, 'Interview not found');

    const profileResume = await Resume.findOne({ userId: req.user._id, isProfileDefault: true }).sort({ updatedAt: -1 }).lean();
    if (!profileResume) return sendError(res, 404, 'No profile resume found. Upload a resume first.');

    interview.resumeConsentGranted = true;
    interview.studentResume = {
      resumeId: profileResume._id,
      fileId: profileResume.fileId || null,
      fileName: profileResume.fileName,
      fileType: profileResume.fileType,
      mimeType: profileResume.mimeType,
      fileSize: profileResume.fileSize,
      uploadedBy: req.user._id,
      text: profileResume.text,
      name: profileResume.name || req.user.fullName,
      email: profileResume.email || req.user.email,
      skills: profileResume.skills || [],
      technologies: profileResume.technologies || [],
      projects: profileResume.projects || [],
      education: profileResume.education || [],
      experience: profileResume.experience || [],
      aiParsingStatus: profileResume.aiParsingStatus || 'COMPLETED',
      aiParsingMessage: profileResume.aiParsingMessage || '',
      uploadedAt: profileResume.uploadedAt || new Date()
    };

    await interview.save();
    emitResumeUpdatedToRoom(req, interview);
    return sendSuccess(res, 200, 'Profile resume attached to interview', { resume: interview.studentResume });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getResumeProfile = async (req, res) => {
  try {
    const interview = await findAuthorizedResumeInterview(req.params.id, req.user);
    if (!interview) return sendError(res, 404, 'Interview not found');

    let resume = interview.studentResume;
    if (!resume || (!resume.fileName && !resume.text && !resume.uploadedAt)) {
      const fallbackDoc = await Resume.findOne({ interviewId: interview._id }).sort({ updatedAt: -1 }).lean();
      if (fallbackDoc) resume = fallbackDoc;
    }

    return sendSuccess(res, 200, 'Student resume retrieved', { resume: resume?.uploadedAt || resume?.fileName || resume?.text ? resume : null });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const downloadInterviewResume = async (req, res) => {
  try {
    const interview = await findAuthorizedResumeInterview(req.params.id, req.user);
    if (!interview) return sendError(res, 404, 'Interview not found');

    let fileId = interview.studentResume?.fileId;
    let fileName = interview.studentResume?.fileName || 'resume.pdf';
    let mimeType = interview.studentResume?.mimeType || 'application/pdf';

    if (!fileId) {
      const fallbackDoc = await Resume.findOne({ interviewId: interview._id }).sort({ updatedAt: -1 }).lean();
      if (fallbackDoc?.fileId) {
        fileId = fallbackDoc.fileId;
        fileName = fallbackDoc.fileName || fileName;
        mimeType = fallbackDoc.mimeType || mimeType;
      }
    }

    if (!fileId) {
      return sendError(res, 404, 'No binary resume file is stored for this interview.');
    }

    const found = await getResumeGridFSStream(fileId);
    if (!found) return sendError(res, 404, 'Resume binary not found in storage.');

    const disposition = req.query.inline === 'true' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', mimeType || found.fileDoc.contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${fileName}"`);
    found.stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    return found.stream.pipe(res);
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const swapP2PRoles = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview room not found');
    const isMember = String(interview.createdBy) === String(req.user._id) ||
      (interview.participants || []).some((p) => String(p.user) === String(req.user._id));
    if (!isMember && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Unauthorized');
    }
    if (!interview.isCodingRoom) {
      return sendError(res, 400, 'Role swapping is only supported in P2P and collaborative coding rooms');
    }

    const participants = (interview.participants || []).map((p) => String(p.user));
    const currentInterviewer = interview.p2pRoles?.interviewerUserId ? String(interview.p2pRoles.interviewerUserId) : String(interview.createdBy);
    let currentCandidate = interview.p2pRoles?.candidateUserId ? String(interview.p2pRoles.candidateUserId) : null;
    if (!currentCandidate) {
      currentCandidate = participants.find((id) => id !== currentInterviewer) || null;
    }

    const nextInterviewer = req.body?.interviewerUserId || currentCandidate || currentInterviewer;
    const nextCandidate = req.body?.candidateUserId || (nextInterviewer === currentInterviewer ? currentCandidate : currentInterviewer);

    interview.p2pRoles = {
      interviewerUserId: nextInterviewer || null,
      candidateUserId: nextCandidate || null
    };
    await interview.save();

    const io = req.app?.get?.('io');
    if (io) {
      const payload = { interviewId: String(interview._id), roomCode: interview.roomCode, p2pRoles: interview.p2pRoles };
      io.to(String(interview._id)).emit('p2p:roles-updated', payload);
      if (interview.roomCode) io.to(String(interview.roomCode).toUpperCase()).emit('p2p:roles-updated', payload);
    }

    return sendSuccess(res, 200, 'P2P roles swapped successfully', { p2pRoles: interview.p2pRoles });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const removeRoomParticipant = async (req, res) => {
  try {
    const { targetUserId } = req.body || {};
    if (!targetUserId) return sendError(res, 400, 'targetUserId is required');

    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Room not found');
    const isOwner = String(interview.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Only the room moderator or admin can remove participants');
    }
    if (String(targetUserId) === String(interview.createdBy)) {
      return sendError(res, 400, 'Cannot remove the room creator');
    }

    await Interview.updateOne(
      { _id: interview._id },
      { $pull: { participants: { user: targetUserId } } }
    );

    const io = req.app?.get?.('io');
    if (io && interview.roomCode) {
      io.to(String(interview.roomCode).toUpperCase()).emit('room:participant-removed', {
        interviewId: String(interview._id),
        targetUserId: String(targetUserId),
        removedBy: String(req.user._id)
      });
    }

    return sendSuccess(res, 200, 'Participant removed from room', { targetUserId });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Generate AI questions based on extracted resume skills and projects
 * POST /api/interviews/:id/resume/generate-questions
 */
const generateResumeQuestions = async (req, res) => {
  try {
    const interview = await Interview.findOne({ _id: req.params.id, createdBy: req.user._id });
    if (!interview) return sendError(res, 404, 'Interview not found or unauthorized');
    if (isTerminalStatus(interview.status)) return sendError(res, 409, 'This interview has ended, so questions cannot be added.');

    const resume = interview.studentResume || {};
    const details = resume.text ? extractResumeDetails(resume.text) : { skills: [], projects: [] };
    const listedSkills = [...(resume.skills || []), ...(resume.technologies || [])].filter(Boolean);
    const skills = listedSkills.length ? listedSkills : details.skills;
    const projects = resume.projects?.length ? resume.projects : details.projects;

    if (!resume.text && !skills.length && !projects.length) {
      return sendError(res, 400, 'The candidate has not added a resume to this interview yet.');
    }

    let generated = [];
    if (interview.resumeConsentGranted !== false && (skills.length || projects.length)) {
      try {
        const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/generate-questions`, {
          method: 'POST',
          headers: getAiServiceHeaders(),
          signal: AbortSignal.timeout(30000),
          body: JSON.stringify({
            role: `Student with projects: ${projects.slice(0, 2).join(', ')}`,
            skills: (skills.length ? skills : projects).slice(0, 5),
            difficulty: 'MEDIUM',
            type: 'TEXT',
            numberOfQuestions: 3,
            mode: interview.mockMode || 'PROJECT'
          })
        });
        const aiResult = await aiResponse.json();
        if (aiResponse.ok && aiResult.success) generated = aiResult.data?.questions || [];
      } catch (err) {
        console.warn('[Resume Questions] AI service unavailable, using resume text:', err.message);
      }
    }

    const usedAi = generated.length > 0;
    if (!usedAi) {
      const existing = await Question.find({ interview: interview._id }).select('prompt').lean();
      generated = buildResumeQuestions({ resume, existingPrompts: existing.map((q) => q.prompt) });
    }

    const savedQuestions = await persistGeneratedQuestions({
      interviewId: interview._id,
      userId: req.user._id,
      questions: generated.map((q) => ({ ...q, topic: q.topic || 'Resume Review' })),
      source: usedAi ? 'AI' : 'FALLBACK'
    });
    if (!savedQuestions.length) {
      return sendError(res, 422, 'No new questions could be made from this resume. All of them are already added, or it lists no known skills or projects.');
    }

    req.app?.get?.('io')?.to(String(interview.roomCode).toUpperCase()).emit('questions:added', { interviewId: String(interview._id) });

    return sendSuccess(res, 201, 'Resume-based interview questions generated and saved', {
      questions: savedQuestions
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Save / update System Design interactive canvas state
 * POST /api/interviews/:id/system-design/state
 */
const saveSystemDesignState = async (req, res) => {
  try {
    const { questionId, canvasState, nodes, edges, diagramNotes } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has ended and no longer accepts system design updates.');
    }

    const isParticipant = interview.participants.some(p => String(p.user) === String(req.user._id));
    const isOwner = String(interview.createdBy?._id || interview.createdBy) === String(req.user._id);
    if (!isParticipant && !isOwner) return sendError(res, 403, 'Unauthorized access to interview room');

    const studentId = isParticipant && req.user.accountRole === 'STUDENT' ? req.user._id : (interview.participants.find(p => p.role === 'STUDENT')?.user || req.user._id);
    const clientVersion = Number.isInteger(req.body?.canvasVersion) && req.body.canvasVersion >= 0
      ? req.body.canvasVersion
      : null;

    const filter = { interviewId: req.params.id };
    if (clientVersion !== null) {
      filter.$or = [{ canvasVersion: clientVersion }, { canvasVersion: { $exists: false } }];
    }

    const doc = await SystemDesign.findOneAndUpdate(
      filter,
      {
        $set: {
          interviewId: req.params.id,
          questionId: questionId || null,
          studentId,
          canvasState: canvasState || {},
          nodes: Array.isArray(nodes) ? nodes : [],
          edges: Array.isArray(edges) ? edges : [],
          diagramNotes: String(diagramNotes || '').slice(0, 10000)
        },
        $inc: { canvasVersion: 1 }
      },
      { new: true, upsert: clientVersion === null, setDefaultsOnInsert: true }
    );

    if (!doc && clientVersion !== null) {
      const authoritative = await SystemDesign.findOne({ interviewId: req.params.id }).lean();
      return sendError(res, 409, 'System design canvas version conflict.', { systemDesign: authoritative });
    }

    return sendSuccess(res, 200, 'System design canvas state saved', { systemDesign: doc });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Get current System Design canvas state
 * GET /api/interviews/:id/system-design/state
 */
const getSystemDesignState = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id).select('createdBy participants').lean();
    if (!interview) return sendError(res, 404, 'Interview not found');
    const allowed = String(interview.createdBy) === String(req.user._id)
      || (interview.participants || []).some((p) => String(p.user) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'You are not allowed to view this system design');
    const filter = { interviewId: req.params.id };
    if (req.user.accountRole === 'STUDENT') filter.studentId = req.user._id;
    const doc = await SystemDesign.findOne(filter).lean();
    return sendSuccess(res, 200, 'System design state fetched', { systemDesign: doc || null });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Submit final System Design architecture & trigger AI evaluation
 * POST /api/interviews/:id/system-design/submit
 */
const submitSystemDesign = async (req, res) => {
  try {
    const { questionId, canvasState, nodes, edges, diagramNotes, questionPrompt } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has ended and no longer accepts system design updates.');
    }

    const isStudentParticipant = interview.participants.some(
      (p) => String(p.user) === String(req.user._id) && p.role === 'STUDENT'
    );
    const isStudentOwner = String(interview.createdBy) === String(req.user._id)
      && req.user.accountRole === 'STUDENT';
    if (req.user.accountRole !== 'STUDENT' || (!isStudentParticipant && !isStudentOwner)) {
      return sendError(res, 403, 'Only the interview candidate can submit a system design');
    }

    const studentId = req.user._id;

    let aiEvaluation = null;
    let aiEvaluationStatus = 'FAILED';
    try {
      const aiResponse = await fetch(`${process.env.AI_MONITORING_URL || 'http://localhost:5050'}/api/ai/system-design-evaluation`, {
        method: 'POST',
        headers: getAiServiceHeaders(),
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          questionPrompt: questionPrompt || 'Design a scalable distributed architecture',
          nodes: Array.isArray(nodes) ? nodes : [],
          edges: Array.isArray(edges) ? edges : [],
          candidateNotes: diagramNotes || ''
        })
      });

      if (aiResponse.ok) {
        const aiResult = await aiResponse.json();
        if (aiResult.success && aiResult.data?.evaluation) {
          aiEvaluation = aiResult.data.evaluation;
          aiEvaluationStatus = 'COMPLETED';
        }
      }
    } catch (aiErr) {
      console.warn('[System Design AI Eval Warning]:', aiErr.message);
    }

    const doc = await SystemDesign.findOneAndUpdate(
      { interviewId: req.params.id, studentId },
      {
        interviewId: req.params.id,
        questionId: questionId || null,
        studentId,
        canvasState: canvasState || {},
        nodes: Array.isArray(nodes) ? nodes : [],
        edges: Array.isArray(edges) ? edges : [],
        diagramNotes: String(diagramNotes || '').slice(0, 10000),
        aiEvaluation,
        aiEvaluationStatus,
        isSubmitted: true,
        submittedAt: new Date()
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    return sendSuccess(
      res,
      200,
      aiEvaluationStatus === 'COMPLETED'
        ? 'System design submitted and evaluated successfully'
        : 'System design was saved, but AI evaluation is unavailable',
      {
      systemDesign: doc
      }
    );
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Get System Design AI Evaluation
 * GET /api/interviews/:id/system-design/evaluation
 */
const getSystemDesignEvaluation = async (req, res) => {
  try {
    const interview = await Interview.findById(req.params.id).select('createdBy participants').lean();
    if (!interview) return sendError(res, 404, 'Interview not found');
    const allowed = String(interview.createdBy) === String(req.user._id)
      || (interview.participants || []).some((p) => String(p.user) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return sendError(res, 403, 'You are not allowed to view this system design');
    const filter = { interviewId: req.params.id };
    if (req.user.accountRole === 'STUDENT') filter.studentId = req.user._id;
    const doc = await SystemDesign.findOne(filter).select('aiEvaluation aiEvaluationStatus nodes edges diagramNotes submittedAt').lean();
    if (!doc) return sendError(res, 404, 'No system design submission found');
    return sendSuccess(res, 200, 'System design evaluation fetched', {
      evaluation: doc.aiEvaluation,
      evaluationStatus: doc.aiEvaluationStatus || (doc.aiEvaluation ? 'COMPLETED' : 'NOT_SUBMITTED'),
      systemDesign: doc
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Candidate requests an AI contextual hint for the current problem
 * POST /api/interviews/:id/hint
 */
const generateHint = async (req, res) => {
  try {
    const { questionId, currentCode } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has ended and no longer accepts hint requests.');
    }

    const isParticipant = (interview.participants || []).some(
      (p) => String(p.user) === String(req.user._id)
    );
    if (!isParticipant && String(interview.createdBy) !== String(req.user._id)) {
      return sendError(res, 403, 'Unauthorized access to interview room');
    }

    if (interview.aiMockConfiguration?.hintsEnabled === false) {
      return sendError(res, 400, 'Hints are disabled for this assessment session.');
    }

    let problemPrompt = 'Current technical problem';
    let topic = 'Technical Interview';
    if (questionId) {
      const qDoc = await Question.findById(questionId).select('prompt topic type').lean();
      if (qDoc) {
        problemPrompt = qDoc.prompt;
        topic = qDoc.topic || topic;
      }
    }

    // Call AI service to generate a nudging hint that doesn't reveal the full solution
    let hintText = 'Consider breaking down the problem into smaller subproblems. Think about the edge cases such as empty inputs or boundary constraints.';
    try {
      const aiPrompt = `You are a helpful technical interviewer. The candidate has requested a hint for the following question:
Problem: ${problemPrompt.slice(0, 1000)}
Candidate's Current Attempt / Notes: ${String(currentCode || 'Not started yet').slice(0, 500)}

Provide a concise, constructive 1-2 sentence hint or guiding question that nudges the candidate in the right direction without revealing the complete solution or full code.`;

      const aiResponse = await fetch(`${AI_SERVICE_URL}/api/ai/interview-assistant`, {
        method: 'POST',
        headers: getAiServiceHeaders(),
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          currentQuestion: problemPrompt,
          candidateAnswer: `[CANDIDATE REQUESTED HINT]\nCurrent Progress: ${String(currentCode || '').slice(0, 300)}`,
          expectedKeywords: ['hint', 'approach'],
          interviewType: 'TEXT',
          difficulty: 'MEDIUM',
          previousTurns: []
        })
      });

      if (aiResponse.ok) {
        const aiData = await aiResponse.json();
        if (aiData.data?.assistant?.message) {
          hintText = aiData.data.assistant.message;
        }
      }
    } catch (hErr) {
      console.warn('[Hint Generation Fallback]', hErr.message);
    }

    // Record hint turn without polluting technical/communication scores
    interview.adaptiveTurns.push({
      question: `Hint requested for: ${topic}`,
      candidateAnswer: '[Candidate requested a hint]',
      turnType: 'HINT',
      evaluationStatus: 'NOT_APPLICABLE',
      technicalScore: null,
      communicationScore: null,
      summary: `AI Hint provided: ${hintText}`
    });
    await interview.save();

    return sendSuccess(res, 200, 'Hint generated successfully', {
      hint: hintText
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Persist current question progress
 * POST /api/interviews/:id/progress
 */
const updateCurrentQuestion = async (req, res) => {
  try {
    const { questionIndex } = req.body;
    const interview = await Interview.findById(req.params.id);
    if (!interview) return sendError(res, 404, 'Interview not found');
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has ended and no longer accepts progress updates.');
    }

    const isParticipant = (interview.participants || []).some(
      (p) => String(p.user) === String(req.user._id)
    );
    if (!isParticipant && String(interview.createdBy) !== String(req.user._id)) {
      return sendError(res, 403, 'Unauthorized access to interview room');
    }

    interview.currentQuestionIndex = Number(questionIndex) || 0;
    await interview.save();

    return sendSuccess(res, 200, 'Progress updated', {
      currentQuestionIndex: interview.currentQuestionIndex
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

module.exports = {
  admitCandidate,
  inviteCandidate,
  remindCandidate,
  getTemplates,
  getIceServers,
  getChatHistory,
  createInterview,
  getInterviews,
  getInterviewById,
  getInterviewByRoomCode,
  joinInterviewByCode,
  startInterview,
  completeInterview,
  getDashboardSummary,
  getStudents,
  getAnalytics,
  recordAdaptiveTurn,
  updateNotes,
  saveResumeProfile,
  getReport,
  generateReport,
  uploadResumeFile,
  getResumeProfile,
  downloadInterviewResume,
  attachProfileResume,
  generateResumeQuestions,
  swapP2PRoles,
  removeRoomParticipant,
  saveSystemDesignState,
  getSystemDesignState,
  submitSystemDesign,
  getSystemDesignEvaluation,
  createMockInterview,
  createP2PInterview,
  textSubmit,
  getAnswers,
  getAnswerById,
  cancelInterview,
  generateHint,
  updateCurrentQuestion,
  rescheduleInterview,
  adjustReportScore,
  submitCandidateFeedback,
  retryFailedEvaluations
};
