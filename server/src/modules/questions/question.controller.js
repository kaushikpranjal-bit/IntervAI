const mongoose = require('mongoose');
const Question = require('./question.model');
const QuestionProgress = require('./question-progress.model');
const Interview = require('../interviews/interview.model');
const User = require('../auth/auth.model');
const { getAiServiceHeaders } = require('../../shared/utils/ai-service.utils');
const { getQuestionAiAssistance } = require('./question-ai.service');

const { deriveTitle, escapeRegex, sanitizeQuestionForClient } = require('./question.service');

const normalizePromptText = (val) => String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Create a new question in the company repository or attach to an interview
 * POST /api/questions
 */
const createQuestion = async (req, res) => {
  try {
    const {
      title,
      interview,
      interviewId,
      source,
      type,
      prompt,
      topic,
      difficulty,
      order,
      options,
      correctOptionIndex,
      expectedKeywords,
      constraints,
      examples,
      testCases,
      starterCode,
      driverCode,
      referenceSolution,
      solution,
      hiddenTests,
      initialCanvasState,
      isPublished,
      tags
    } = req.body;

    if (!type || !prompt) {
      return res.status(400).json({ success: false, message: 'type and prompt are required' });
    }

    const targetInterviewId = interviewId || interview || null;
    let finalCompanyId = req.user._id;

    if (targetInterviewId) {
      const interviewExists = await Interview.findById(targetInterviewId);
      if (!interviewExists) {
        return res.status(404).json({ success: false, message: 'Target interview not found' });
      }
      if (String(interviewExists.createdBy) !== String(req.user._id) && req.user.accountRole !== 'ADMIN') {
        return res.status(403).json({ success: false, message: 'You can only add questions to interviews you own.' });
      }
      finalCompanyId = interviewExists.createdBy;
    }

    const cleanTitle = (title && title.trim()) || deriveTitle(prompt, topic, type);

    let nextOrder = Number(order) || 1;
    if (targetInterviewId) {
      const lastQ = await Question.findOne({ interview: targetInterviewId }).sort({ order: -1 }).select('order').lean();
      nextOrder = (lastQ?.order || 0) + 1;
    }

    const resolvedReviewStatus = req.body.reviewStatus || (isPublished ? 'PUBLISHED' : 'DRAFT');
    const resolvedIsPublished = resolvedReviewStatus === 'PUBLISHED' ? true : Boolean(isPublished);
    const resolvedAccessType = req.body.accessType || (req.body.isJudgeReady === false ? 'LINK_ONLY' : 'JUDGE_READY');
    const resolvedIsJudgeReady = req.body.isJudgeReady !== undefined ? Boolean(req.body.isJudgeReady) : (resolvedAccessType !== 'LINK_ONLY');

    const normalizedPrompt = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!targetInterviewId) {
      const existingDup = await Question.findOne({
        companyId: finalCompanyId,
        interview: null,
        normalizedPrompt
      }).lean();
      if (existingDup) {
        return res.status(409).json({
          success: false,
          message: 'A duplicate question with this prompt already exists in your repository.'
        });
      }
    }

    const question = await Question.create({
      title: cleanTitle,
      interview: targetInterviewId,
      companyId: finalCompanyId,
      createdBy: req.user._id,
      source: source || 'MANUAL',
      sourceName: req.body.sourceName || '',
      sourceUrl: req.body.sourceUrl || '',
      licenseStatus: req.body.licenseStatus || 'ORIGINAL',
      accessType: resolvedAccessType,
      isJudgeReady: resolvedIsJudgeReady,
      reviewStatus: resolvedReviewStatus,
      type,
      prompt: prompt.trim(),
      topic: topic || '',
      difficulty: difficulty || 'MEDIUM',
      order: nextOrder,
      isPublished: resolvedIsPublished,
      isRepositoryQuestion: !targetInterviewId,
      tags: Array.isArray(tags) ? tags : [],
      options,
      correctOptionIndex,
      expectedKeywords: expectedKeywords || [],
      constraints: constraints || [],
      examples: examples || [],
      testCases: testCases || [],
      starterCode: starterCode || driverCode || '',
      driverCode: driverCode || starterCode || '',
      referenceSolution: referenceSolution || solution || '',
      solution: solution || referenceSolution || '',
      hiddenTests: hiddenTests || [],
      initialCanvasState,
      timeLimitSeconds: req.body.timeLimitSeconds || null,
      rubric: req.body.rubric
    });

    return res.status(201).json({
      success: true,
      message: 'Question created successfully in repository',
      data: { question }
    });
  } catch (error) {
    console.error('[Questions] Create error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'A question with this order already exists for this interview' });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Update an existing question in the company repository
 * PUT /api/questions/:id
 */
const updateQuestion = async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const isOwner = String(question.companyId || question.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'You are not authorized to update this question.' });
    }

    const allowedUpdates = [
      'prompt', 'topic', 'difficulty', 'type', 'isPublished',
      'options', 'correctOptionIndex', 'expectedKeywords', 'constraints',
      'examples', 'testCases', 'starterCode', 'driverCode', 'solution',
      'referenceSolution', 'hiddenTests', 'tags', 'initialCanvasState',
      'reviewStatus', 'accessType', 'isJudgeReady', 'sourceUrl', 'sourceName', 'licenseStatus',
      'timeLimitSeconds', 'rubric'
    ];

    allowedUpdates.forEach((field) => {
      if (req.body[field] !== undefined) {
        question[field] = req.body[field];
      }
    });

    if (req.body.reviewStatus !== undefined) {
      if (req.body.reviewStatus === 'PUBLISHED') {
        question.isPublished = true;
      } else if (['DRAFT', 'IN_REVIEW', 'APPROVED'].includes(req.body.reviewStatus)) {
        question.isPublished = false;
      }
    }

    if (req.body.title !== undefined) {
      question.title = (req.body.title && req.body.title.trim()) || deriveTitle(question.prompt, question.topic, question.type);
    }

    question.version = (question.version || 1) + 1;
    await question.save();

    return res.status(200).json({
      success: true,
      message: 'Question updated successfully',
      data: { question }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Toggle question publication for student practice
 * PATCH /api/questions/:id/publish
 */
const togglePublishQuestion = async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const isOwner = String(question.companyId || question.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'You are not authorized to modify this question.' });
    }

    question.isPublished = req.body?.isPublished !== undefined
      ? Boolean(req.body.isPublished)
      : !question.isPublished;

    await question.save();

    return res.status(200).json({
      success: true,
      message: `Question ${question.isPublished ? 'published for practice' : 'moved to private'}`,
      data: { isPublished: question.isPublished, question }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Assign a repository question to an interview with snapshot cloning
 * POST /api/questions/assign-to-interview
 */
const assignQuestionToInterview = async (req, res) => {
  try {
    const { questionId, interviewId } = req.body;
    if (!questionId || !interviewId) {
      return res.status(400).json({ success: false, message: 'questionId and interviewId are required' });
    }

    const [question, interview] = await Promise.all([
      Question.findById(questionId),
      Interview.findById(interviewId)
    ]);

    if (!question) return res.status(404).json({ success: false, message: 'Question not found' });
    if (!interview) return res.status(404).json({ success: false, message: 'Interview not found' });

    const isOwner = String(question.companyId || question.createdBy) === String(req.user._id);
    const ownsInterview = String(interview.createdBy) === String(req.user._id);

    if ((!isOwner || !ownsInterview) && req.user.accountRole !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'You can only assign your company questions to your interviews.' });
    }

    const lastQuestion = await Question.findOne({ interview: interview._id }).sort({ order: -1 }).select('order').lean();
    const nextOrder = (lastQuestion?.order || 0) + 1;

    // Snapshot creation: copies question into interview so future edits do NOT alter scheduled/completed interviews
    const snapshot = await Question.create({
      title: question.title || deriveTitle(question.prompt, question.topic, question.type),
      interview: interview._id,
      companyId: interview.createdBy,
      createdBy: req.user._id,
      source: question.source,
      type: question.type,
      prompt: question.prompt,
      topic: question.topic,
      difficulty: question.difficulty,
      order: nextOrder,
      isPublished: question.isPublished,
      isRepositoryQuestion: false,
      tags: question.tags,
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      expectedKeywords: question.expectedKeywords,
      constraints: question.constraints,
      examples: question.examples,
      testCases: question.testCases,
      starterCode: question.starterCode,
      driverCode: question.driverCode,
      solution: question.solution,
      referenceSolution: question.referenceSolution,
      hiddenTests: question.hiddenTests,
      initialCanvasState: question.initialCanvasState,
      sourceQuestionId: question._id,
      sourceVersion: question.version || 1,
      timeLimitSeconds: question.timeLimitSeconds || null,
      rubric: question.rubric
    });

    return res.status(201).json({
      success: true,
      message: 'Question assigned to interview successfully',
      data: { question: snapshot }
    });
  } catch (error) {
    console.error('[Questions] Assign error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Fetch questions by interview session
 * GET /api/questions/interview/:interviewId
 */
const getQuestionsByInterview = async (req, res) => {
  try {
    const { interviewId } = req.params;
    const interviewExists = await Interview.findById(interviewId).select('createdBy participants').lean();
    if (!interviewExists) {
      return res.status(404).json({ success: false, message: 'Interview not found' });
    }
    const allowed = String(interviewExists.createdBy) === String(req.user._id)
      || (interviewExists.participants || []).some((p) => String(p.user) === String(req.user._id))
      || req.user.accountRole === 'ADMIN';
    if (!allowed) return res.status(403).json({ success: false, message: 'You are not authorized to view these questions.' });

    const isPrivilegedViewer = String(interviewExists.createdBy) === String(req.user._id)
      || req.user.accountRole === 'ADMIN';

    const questions = await Question.find({ interview: interviewId }).sort({ order: 1, createdAt: 1, _id: 1 }).lean();
    return res.status(200).json({
      success: true,
      message: 'Questions fetched successfully',
      data: { questions: questions.map((question) => sanitizeQuestionForClient(question, isPrivilegedViewer)) }
    });
  } catch (error) {
    console.error('[Questions] Fetch error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch questions' });
  }
};

/**
 * Fetch question by ID with strict role-based data sanitization
 * GET /api/questions/:id
 */
const getQuestionById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid question ID format' });
    }

    const question = await Question.findById(id).lean();
    if (!question) return res.status(404).json({ success: false, message: 'Question not found' });

    const isCompanyUser = req.user.accountRole === 'COMPANY';
    const isAdmin = req.user.accountRole === 'ADMIN';

    let isCompanyOwner = isCompanyUser && (
      String(question.companyId?._id || question.companyId) === String(req.user._id) ||
      String(question.createdBy?._id || question.createdBy) === String(req.user._id)
    );

    let isInterviewParticipant = false;
    if (question.interview) {
      const interview = await Interview.findById(question.interview).select('createdBy participants').lean();
      if (interview) {
        if (isCompanyUser && String(interview.createdBy) === String(req.user._id)) isCompanyOwner = true;
        if ((interview.participants || []).some((p) => String(p.user) === String(req.user._id))) {
          isInterviewParticipant = true;
        }
      }
    }

    const isCreator = String(question.createdBy?._id || question.createdBy) === String(req.user._id);
    const canView = isAdmin || isCompanyOwner || isInterviewParticipant || isCreator || Boolean(question.isPublished);
    if (!canView) {
      return res.status(403).json({ success: false, message: 'You are not authorized to view this question.' });
    }

    const allowPrivileged = isAdmin || isCompanyOwner;

    let userProgress = null;
    if (req.user.accountRole === 'STUDENT') {
      userProgress = await QuestionProgress.findOne({
        userId: req.user._id,
        questionId: question._id
      }).lean();
    }

    return res.status(200).json({
      success: true,
      message: 'Question fetched successfully',
      data: {
        question: sanitizeQuestionForClient(question, allowPrivileged),
        userProgress: userProgress || { status: 'UNSOLVED', submissionsCount: 0 }
      }
    });
  } catch (error) {
    console.error('[Questions] Get by ID error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Failed to fetch question' });
  }
};

/**
 * Company Question Library (Company repository)
 * GET /api/questions/library
 */
const getQuestionLibrary = async (req, res) => {
  try {
    const targetCompanyId = req.user.accountRole === 'ADMIN' && req.query.companyId
      ? req.query.companyId
      : req.user._id;

    const { type, difficulty, topic, search, source, isPublished, reviewStatus } = req.query;

    const filter = {
      $or: [
        { companyId: targetCompanyId },
        { createdBy: targetCompanyId }
      ]
    };

    if (type && type !== 'ALL') {
      filter.type = (type === 'THEORY' || type === 'TEXT') ? { $in: ['THEORY', 'TEXT'] } : type;
    }
    if (difficulty && difficulty !== 'ALL') filter.difficulty = difficulty.toUpperCase();
    if (topic && topic !== 'ALL') filter.topic = new RegExp(escapeRegex(topic), 'i');
    if (source && source !== 'ALL') filter.source = source;
    if (reviewStatus && reviewStatus !== 'ALL') filter.reviewStatus = reviewStatus;
    if (isPublished !== undefined && isPublished !== 'ALL') {
      filter.isPublished = isPublished === 'true';
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { title: searchRegex },
          { prompt: searchRegex },
          { topic: searchRegex },
          { tags: searchRegex }
        ]
      });
    }

    const questions = await Question.find(filter)
      .populate('interview', 'title roomCode status')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: {
        questions: questions.map((q) => sanitizeQuestionForClient(q, true)),
        count: questions.length
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Public/Authorized Practice Library for Candidates and Interviewers
 * GET /api/questions/practice
 */
const getPracticeQuestions = async (req, res) => {
  try {
    const {
      type,
      difficulty,
      topic,
      search,
      companyId,
      status,
      accessType,
      page = 1,
      limit = 20
    } = req.query;

    const pageNum = Math.max(Number(page) || 1, 1);
    const limitNum = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const skip = (pageNum - 1) * limitNum;

    const filter = {};
    const isStudent = req.user.accountRole === 'STUDENT';

    if (isStudent) {
      // Find interviews where student is enrolled
      const studentInterviews = await Interview.find({ 'participants.user': req.user._id }).select('_id').lean();
      const participantInterviewIds = studentInterviews.map((i) => i._id);

      // Candidate can only see published questions OR questions from their assigned interviews
      filter.$or = [
        { isPublished: true, reviewStatus: { $in: ['PUBLISHED', null, undefined] } },
        { interview: { $in: participantInterviewIds } }
      ];

      if (companyId && companyId !== 'ALL' && companyId !== 'All') {
        filter.companyId = companyId;
      }
    } else if (req.user.accountRole === 'COMPANY') {
      filter.$or = [
        { companyId: req.user._id },
        { createdBy: req.user._id },
        { isPublished: true }
      ];
    }

    if (type && type !== 'ALL') {
      filter.type = (type === 'THEORY' || type === 'TEXT') ? { $in: ['THEORY', 'TEXT'] } : type;
    }
    if (difficulty && difficulty !== 'ALL') {
      filter.difficulty = difficulty.toUpperCase();
    }
    if (topic && topic !== 'ALL') {
      filter.topic = new RegExp(escapeRegex(topic), 'i');
    }
    if (accessType && accessType !== 'ALL') {
      filter.$and = filter.$and || [];
      if (accessType === 'LINK_ONLY') {
        filter.$and.push({ $or: [{ accessType: 'LINK_ONLY' }, { isJudgeReady: false }] });
      } else if (accessType === 'JUDGE_READY') {
        filter.$and.push({ $or: [{ accessType: 'JUDGE_READY' }, { isJudgeReady: true }] });
      }
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { title: searchRegex },
          { prompt: searchRegex },
          { topic: searchRegex },
          { tags: searchRegex }
        ]
      });
    }

    // Load candidate's progress map for status matching and badge attachment
    let userProgressMap = new Map();
    let userStats = {
      totalAvailable: 0,
      solvedCount: 0,
      attemptedCount: 0,
      unsolvedCount: 0,
      easySolved: 0,
      mediumSolved: 0,
      hardSolved: 0
    };

    if (isStudent) {
      const allUserProgress = await QuestionProgress.find({ userId: req.user._id }).lean();
      const solvedIds = [];
      const attemptedIds = [];

      allUserProgress.forEach((p) => {
        userProgressMap.set(String(p.questionId), p);
        if (p.status === 'SOLVED') solvedIds.push(p.questionId);
        else if (p.status === 'ATTEMPTED') attemptedIds.push(p.questionId);
      });

      // Filter by status if specified
      if (status && status !== 'ALL') {
        filter.$and = filter.$and || [];
        if (status === 'SOLVED') {
          filter.$and.push({ _id: { $in: solvedIds } });
        } else if (status === 'ATTEMPTED') {
          filter.$and.push({ _id: { $in: attemptedIds } });
        } else if (status === 'UNSOLVED') {
          filter.$and.push({ _id: { $nin: [...solvedIds, ...attemptedIds] } });
        }
      }

      // Compute aggregate stats across all available published questions
      const totalAvailable = await Question.countDocuments({
        isPublished: true,
        reviewStatus: { $in: ['PUBLISHED', null, undefined] }
      });

      const solvedQuestions = solvedIds.length > 0
        ? await Question.find({ _id: { $in: solvedIds } }).select('difficulty').lean()
        : [];

      userStats = {
        totalAvailable,
        solvedCount: solvedIds.length,
        attemptedCount: attemptedIds.length,
        unsolvedCount: Math.max(0, totalAvailable - solvedIds.length - attemptedIds.length),
        easySolved: solvedQuestions.filter((q) => q.difficulty === 'EASY').length,
        mediumSolved: solvedQuestions.filter((q) => q.difficulty === 'MEDIUM').length,
        hardSolved: solvedQuestions.filter((q) => q.difficulty === 'HARD').length
      };
    }

    const totalMatching = await Question.countDocuments(filter);

    const questions = await Question.find(filter)
      .populate('companyId', 'fullName email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    const isPrivileged = req.user.accountRole === 'ADMIN';

    return res.status(200).json({
      success: true,
      message: 'Practice questions retrieved successfully',
      data: {
        questions: questions.map((q) => {
          const isOwner = String(q.companyId?._id || q.companyId || q.createdBy) === String(req.user._id);
          const sanitized = sanitizeQuestionForClient(q, isPrivileged || isOwner);
          const prog = userProgressMap.get(String(q._id));
          return {
            ...sanitized,
            userStatus: prog?.status || 'UNSOLVED',
            userProgress: prog || null
          };
        }),
        count: totalMatching,
        pagination: {
          total: totalMatching,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(totalMatching / limitNum) || 1
        },
        stats: userStats
      }
    });
  } catch (error) {
    console.error('[Questions] Practice fetch error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Delete question from repository
 * DELETE /api/questions/:id
 */
const deleteQuestion = async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const isOwner = String(question.companyId || question.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'You are not authorized to delete this question.' });
    }

    await Question.deleteOne({ _id: question._id });
    return res.status(200).json({ success: true, message: 'Question deleted successfully from repository' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to delete question' });
  }
};

/**
 * Bulk create questions into company repository or interview
 * POST /api/questions/bulk
 */
const bulkCreateQuestions = async (req, res) => {
  try {
    const { interviewId, questions, isPublished } = req.body;
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, message: 'questions array is required' });
    }

    let finalCompanyId = req.user._id;
    let finalInterviewId = null;
    let nextOrder = 1;

    if (interviewId) {
      const interview = await Interview.findOne({ _id: interviewId, createdBy: req.user._id });
      if (!interview && req.user.accountRole !== 'ADMIN') {
        return res.status(404).json({ success: false, message: 'Interview not found or not owned by you' });
      }
      if (interview) {
        finalInterviewId = interview._id;
        finalCompanyId = interview.createdBy;
        const lastQuestion = await Question.findOne({ interview: interview._id }).sort({ order: -1 }).select('order').lean();
        nextOrder = (lastQuestion?.order || 0) + 1;
      }
    }

    const docs = questions.map((question) => ({
      title: question.title || deriveTitle(question.prompt || question.question, question.topic, question.type),
      interview: finalInterviewId,
      companyId: finalCompanyId,
      createdBy: req.user._id,
      source: question.source || 'AI',
      type: ['CODING', 'MCQ', 'TEXT', 'THEORY', 'SYSTEM_DESIGN'].includes(question.type) ? question.type : 'TEXT',
      prompt: (question.prompt || question.question || question.title || 'Technical problem').trim(),
      topic: question.topic || '',
      difficulty: question.difficulty || 'MEDIUM',
      order: nextOrder++,
      isPublished: question.isPublished !== undefined ? Boolean(question.isPublished) : Boolean(isPublished),
      isRepositoryQuestion: true,
      tags: question.tags || [],
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      expectedKeywords: question.expectedKeywords || [],
      constraints: question.constraints || [],
      examples: question.examples || [],
      testCases: question.testCases || [],
      starterCode: question.starterCode || question.driverCode || '',
      driverCode: question.driverCode || question.starterCode || '',
      referenceSolution: question.referenceSolution || question.solution || '',
      solution: question.solution || question.referenceSolution || '',
      hiddenTests: question.hiddenTests || [],
      initialCanvasState: question.initialCanvasState
    }));

    const created = await Question.insertMany(docs);
    return res.status(201).json({
      success: true,
      message: `${created.length} questions saved to company repository successfully`,
      data: { questions: created, count: created.length }
    });
  } catch (error) {
    console.error('[Questions] Bulk create error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Generate questions using Gemini and optionally persist to repository
 * POST /api/questions/generate-ai
 */
const generateQuestionsWithAI = async (req, res) => {
  try {
    const { role, skills, difficulty, type, numberOfQuestions, interviewId, save } = req.body;

    if (!role || !Array.isArray(skills) || skills.length === 0) {
      return res.status(400).json({ success: false, message: 'role and at least one skill are required' });
    }

    let generated = [];
    let fallbackUsed = false;
    try {
      const aiResponse = await fetch(`${process.env.AI_MONITORING_URL || 'http://localhost:5050'}/api/ai/generate-questions`, {
        method: 'POST',
        headers: getAiServiceHeaders(),
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          role,
          skills,
          difficulty: difficulty || 'MEDIUM',
          type: type || 'CODING',
          numberOfQuestions: Math.min(Math.max(Number(numberOfQuestions) || 1, 1), 10),
          mode: req.body.mode
        })
      });

      const aiResult = await aiResponse.json();
      if (aiResponse.ok && aiResult.success && Array.isArray(aiResult.data?.questions)) {
        generated = aiResult.data.questions.map((q) => ({ ...q, source: 'AI_GENERATED' }));
      }
    } catch (aiErr) {
      console.warn('[Questions] AI service fetch failed, activating server fallback:', aiErr.message);
    }

    if (!generated.length) {
      fallbackUsed = true;
      // High-quality server-side fallback ensures UI never crashes
      const count = Math.min(Math.max(Number(numberOfQuestions) || 1, 1), 10);
      const requestedType = String(type || 'CODING').toUpperCase();
      const excludeSet = new Set(
        (Array.isArray(req.body.excludePrompts) ? req.body.excludePrompts : [])
          .map(normalizePromptText)
          .filter(Boolean)
      );

      const FALLBACK_BANK = [
        {
          title: 'Two Sum Optimal Indices',
          prompt: 'Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target. You may assume that each input would have exactly one solution. Return indices in increasing order.',
          topic: 'Arrays & Hashing',
          difficulty: difficulty || 'EASY',
          type: 'CODING',
          constraints: ['2 <= nums.length <= 10^4', '-10^9 <= nums[i] <= 10^9', 'Only one valid answer exists.'],
          examples: [{ input: 'nums = [2,7,11,15], target = 9', output: '[0,1]', explanation: 'nums[0] + nums[1] == 9' }],
          testCases: [{ input: '[2,7,11,15]\n9', expectedOutput: '[0,1]' }, { input: '[3,2,4]\n6', expectedOutput: '[1,2]' }, { input: '[3,3]\n6', expectedOutput: '[0,1]' }],
          starterCode: 'function twoSum(nums, target) {\n  // Write your solution here\n}'
        },
        {
          title: 'Valid Parentheses Matching',
          prompt: 'Given a string s containing just the characters "(", ")", "{", "}", "[" and "]", determine if the input string is valid by matching matching pairs in LIFO order.',
          topic: 'Stacks & Strings',
          difficulty: difficulty || 'EASY',
          type: 'CODING',
          constraints: ['1 <= s.length <= 10^4', 's consists of parentheses only "()[]{}"'],
          examples: [{ input: 's = "()[]{}"', output: 'true' }],
          testCases: [{ input: '"()"', expectedOutput: 'true' }, { input: '"()[]{}"', expectedOutput: 'true' }, { input: '"(]"', expectedOutput: 'false' }],
          starterCode: 'function isValid(s) {\n  // Write your solution here\n}'
        },
        {
          title: 'Maximum Subarray (Kadane)',
          prompt: 'Given an integer array nums, find the subarray with the largest sum, and return its sum in O(n) runtime complexity.',
          topic: 'Dynamic Programming',
          difficulty: difficulty || 'MEDIUM',
          type: 'CODING',
          constraints: ['1 <= nums.length <= 10^5', '-10^4 <= nums[i] <= 10^4'],
          examples: [{ input: 'nums = [-2,1,-3,4,-1,2,1,-5,4]', output: '6' }],
          testCases: [{ input: '[-2,1,-3,4,-1,2,1,-5,4]', expectedOutput: '6' }, { input: '[1]', expectedOutput: '1' }, { input: '[5,4,-1,7,8]', expectedOutput: '23' }],
          starterCode: 'function maxSubArray(nums) {\n  // Write your solution here\n}'
        },
        {
          title: 'Binary Search in Sorted Array',
          prompt: 'Given a sorted array of distinct integers nums and a target integer, return the index of target if found, or -1 otherwise, using O(log n) binary search.',
          topic: 'Binary Search',
          difficulty: difficulty || 'EASY',
          type: 'CODING',
          constraints: ['1 <= nums.length <= 10^4', '-10^4 < nums[i], target < 10^4'],
          examples: [{ input: 'nums = [-1,0,3,5,9,12], target = 9', output: '4' }],
          testCases: [{ input: '[-1,0,3,5,9,12]\n9', expectedOutput: '4' }, { input: '[-1,0,3,5,9,12]\n2', expectedOutput: '-1' }],
          starterCode: 'function search(nums, target) {\n  // Write your solution here\n}'
        },
        {
          title: 'Climbing Stairs Combinatorics',
          prompt: 'You are climbing a staircase with n steps. Each time you can climb 1 or 2 steps. Return how many distinct ways you can reach the top.',
          topic: 'Dynamic Programming',
          difficulty: difficulty || 'EASY',
          type: 'CODING',
          constraints: ['1 <= n <= 45'],
          examples: [{ input: 'n = 3', output: '3' }],
          testCases: [{ input: '2', expectedOutput: '2' }, { input: '3', expectedOutput: '3' }, { input: '5', expectedOutput: '8' }],
          starterCode: 'function climbStairs(n) {\n  // Write your solution here\n}'
        },
        {
          title: 'Merge Sorted Array In-Place',
          prompt: 'Given two non-decreasing integer arrays nums1 and nums2 of lengths m and n, merge nums2 into nums1 in sorted order in O(m + n) time.',
          topic: 'Arrays & Two Pointers',
          difficulty: difficulty || 'EASY',
          type: 'CODING',
          constraints: ['0 <= m, n <= 200'],
          examples: [{ input: 'nums1 = [1,2,3,0,0,0], m = 3, nums2 = [2,5,6], n = 3', output: '[1,2,2,3,5,6]' }],
          testCases: [{ input: '[1,2,3,0,0,0]\n3\n[2,5,6]\n3', expectedOutput: '[1,2,2,3,5,6]' }],
          starterCode: 'function merge(nums1, m, nums2, n) {\n  // Write your solution here\n}'
        },
        {
          title: 'ACID Transactions in Database Systems',
          prompt: 'In a relational database management system (RDBMS), what does the "I" in ACID properties guarantee during concurrent transaction execution?',
          topic: 'Database Management Systems',
          difficulty: difficulty || 'MEDIUM',
          type: 'MCQ',
          options: [
            'Data is indexed automatically for rapid query execution.',
            'Transactions occur concurrently without interfering with one another intermediate states.',
            'All operations inside a transaction are executed idempotently.',
            'Integrity constraints are enforced through foreign keys.'
          ],
          correctOptionIndex: 1
        },
        {
          title: 'HTTP Method Idempotency',
          prompt: 'Which HTTP request method is defined as idempotent but not safe according to HTTP semantics?',
          topic: 'Computer Networks',
          difficulty: difficulty || 'EASY',
          type: 'MCQ',
          options: ['POST', 'PUT', 'CONNECT', 'GET'],
          correctOptionIndex: 1
        },
        {
          title: 'JavaScript Event Loop & Microtasks',
          prompt: 'Explain how the JavaScript Event Loop coordinates execution between Call Stack, Microtask Queue (Promises), and Macrotask Queue (setTimeout/setInterval).',
          topic: 'JavaScript Runtime',
          difficulty: difficulty || 'MEDIUM',
          type: 'TEXT',
          expectedKeywords: ['event loop', 'call stack', 'microtask', 'macrotask', 'Promise']
        },
        {
          title: 'DBMS B+ Tree vs Hash Indexing',
          prompt: 'Compare B+ Tree indexes against Hash indexes in relational databases. When does each structure outperform the other?',
          topic: 'OS & DBMS',
          difficulty: difficulty || 'MEDIUM',
          type: 'TEXT',
          expectedKeywords: ['B+ tree', 'range query', 'hash', 'O(1)', 'O(log n)']
        },
        {
          title: 'Operating System Deadlocks',
          prompt: 'State the four Coffman conditions required for a resource deadlock to occur and explain one practical prevention mechanism.',
          topic: 'Operating Systems',
          difficulty: difficulty || 'MEDIUM',
          type: 'TEXT',
          expectedKeywords: ['mutual exclusion', 'hold and wait', 'no preemption', 'circular wait']
        },
        {
          title: 'SQL Second Highest Salary Query',
          prompt: 'Write an SQL query to retrieve the second highest distinct salary from an Employees table and explain how it handles ties.',
          topic: 'SQL',
          difficulty: difficulty || 'MEDIUM',
          type: 'TEXT',
          expectedKeywords: ['DISTINCT', 'DENSE_RANK', 'MAX', 'NULL']
        },
        {
          title: 'URL Shortener Architecture',
          prompt: 'Design a scalable URL shortener handling 100M daily active links, custom aliases, expiration, and click analytics.',
          topic: 'System Design',
          difficulty: difficulty || 'MEDIUM',
          type: 'SYSTEM_DESIGN',
          expectedKeywords: ['base62', 'cache', 'sharding', 'rate limiter', 'redirect']
        },
        {
          title: 'Distributed Rate Limiter',
          prompt: 'Architect a distributed rate limiter enforcing per-tenant quotas at 100k RPS with low latency and fault tolerance.',
          topic: 'System Design',
          difficulty: difficulty || 'HARD',
          type: 'SYSTEM_DESIGN',
          expectedKeywords: ['token bucket', 'sliding window', 'redis', 'atomic lua']
        }
      ];

      const primaryPool = FALLBACK_BANK.filter((q) => q.type === requestedType);
      const candidatePool = [...primaryPool, ...FALLBACK_BANK.filter((q) => q.type !== requestedType)];

      for (const item of candidatePool) {
        if (generated.length >= count) break;
        const np = normalizePromptText(item.prompt);
        if (excludeSet.has(np)) continue;
        excludeSet.add(np);
        generated.push({ ...item });
      }

      let variantIdx = 1;
      while (generated.length < count) {
        const base = (primaryPool.length ? primaryPool : FALLBACK_BANK)[(generated.length) % (primaryPool.length || FALLBACK_BANK.length)];
        const skillFocus = Array.isArray(skills) && skills.length ? skills[0] : base.topic;
        const uniquePrompt = `${base.prompt} [Scenario ${variantIdx}: emphasize ${skillFocus} edge cases]`;
        const np = normalizePromptText(uniquePrompt);
        variantIdx += 1;
        if (excludeSet.has(np)) continue;
        excludeSet.add(np);
        generated.push({
          ...base,
          title: `${base.title} (Variant ${variantIdx - 1})`,
          prompt: uniquePrompt
        });
      }
    }

    generated = generated.map((q) => ({
      ...q,
      source: fallbackUsed ? 'FALLBACK' : (q.source || 'AI_GENERATED'),
      title: q.title || deriveTitle(q.prompt || q.question, q.topic, q.type)
    }));

    let savedQuestions = [];

    if (save) {
      let finalCompanyId = req.user._id;
      let finalInterviewId = null;

      if (interviewId) {
        const interview = await Interview.findOne({ _id: interviewId, createdBy: req.user._id });
        if (!interview && req.user.accountRole !== 'ADMIN') {
          return res.status(404).json({ success: false, message: 'Interview not found or not owned by you' });
        }
        if (interview) {
          finalCompanyId = interview.createdBy;
          finalInterviewId = interview._id;
        }
      }

      let nextOrder = 1;
      const existingPromptSet = new Set();
      if (finalInterviewId) {
        const existingQs = await Question.find({ interview: finalInterviewId })
          .sort({ order: -1 })
          .select('order prompt normalizedPrompt')
          .lean();
        nextOrder = (existingQs[0]?.order || 0) + 1;
        for (const eq of existingQs) {
          const np = normalizePromptText(eq.normalizedPrompt || eq.prompt);
          if (np) existingPromptSet.add(np);
        }
      }

      const toInsert = [];
      for (const question of generated) {
        const promptText = String(question.prompt || question.question || '').trim();
        if (!promptText) continue;
        const np = normalizePromptText(promptText);
        if (finalInterviewId && existingPromptSet.has(np)) continue;
        existingPromptSet.add(np);
        toInsert.push({
          title: question.title || deriveTitle(promptText, question.topic, question.type),
          interview: finalInterviewId,
          companyId: finalCompanyId,
          createdBy: req.user._id,
          source: fallbackUsed ? 'FALLBACK' : 'AI',
          type: question.type || type || 'CODING',
          prompt: promptText,
          topic: question.topic || '',
          difficulty: question.difficulty || difficulty || 'MEDIUM',
          order: nextOrder++,
          isPublished: false,
          isRepositoryQuestion: true,
          options: question.options,
          correctOptionIndex: question.correctOptionIndex,
          expectedKeywords: question.expectedKeywords || [],
          constraints: question.constraints || [],
          examples: question.examples || [],
          testCases: question.testCases || [],
          starterCode: question.starterCode || question.driverCode || '',
          driverCode: question.driverCode || question.starterCode || '',
          referenceSolution: question.referenceSolution || question.solution || '',
          solution: question.solution || question.referenceSolution || '',
          hiddenTests: question.hiddenTests || []
        });
      }

      if (toInsert.length > 0) {
        savedQuestions = await Question.insertMany(toInsert);
      }
    }

    return res.status(200).json({
      success: true,
      message: savedQuestions.length
        ? (fallbackUsed ? 'Curated fallback questions saved to repository (AI unavailable)' : 'AI questions generated and saved to repository')
        : (fallbackUsed ? 'AI unavailable; curated fallback questions returned' : 'AI questions generated successfully'),
      data: { questions: generated, savedQuestions, count: generated.length, fallbackUsed }
    });
  } catch (error) {
    console.error('[Questions] AI generation error:', error);
    return res.status(502).json({ success: false, message: 'AI question generation service unavailable. Please try again.' });
  }
};

/**
 * List companies with available questions for candidate filtering
 * GET /api/questions/companies
 */
const getCompaniesForPractice = async (req, res) => {
  try {
    const publishedQuestions = await Question.find({ isPublished: true }).select('companyId createdBy').lean();
    const companyIds = [...new Set(publishedQuestions.map((q) => String(q.companyId || q.createdBy)).filter(Boolean))];

    const companies = await User.find({
      $or: [
        { _id: { $in: companyIds } },
        { accountRole: 'COMPANY' }
      ]
    }).select('_id fullName email').lean();

    return res.status(200).json({
      success: true,
      data: { companies }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Update Question Review Status Workflow (Company & Admin)
 * PATCH /api/questions/:id/review-status
 * Workflow: DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHED
 */
const updateReviewStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { reviewStatus } = req.body;

    const validStatuses = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED'];
    if (!validStatuses.includes(reviewStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid review status. Allowed values: ${validStatuses.join(', ')}`
      });
    }

    const question = await Question.findById(id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const isOwner = String(question.companyId || question.createdBy) === String(req.user._id);
    const isAdmin = req.user.accountRole === 'ADMIN';

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to update review status for this question.'
      });
    }

    // Validation before submission or publication
    if (reviewStatus === 'IN_REVIEW' || reviewStatus === 'PUBLISHED') {
      if (!question.title || !question.prompt || !question.type || !question.difficulty) {
        return res.status(400).json({
          success: false,
          message: 'Question must have a title, prompt, type, and difficulty before submitting for review or publishing.'
        });
      }
    }

    question.reviewStatus = reviewStatus;
    if (reviewStatus === 'PUBLISHED') {
      question.isPublished = true;
    } else {
      question.isPublished = false;
    }

    await question.save();

    return res.status(200).json({
      success: true,
      message: `Question review status updated to ${reviewStatus}`,
      data: {
        question: sanitizeQuestionForClient(question.toObject(), true),
        reviewStatus: question.reviewStatus,
        isPublished: question.isPublished
      }
    });
  } catch (error) {
    console.error('[Questions] Review status update error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Manually update/toggle candidate practice progress (e.g. for external link-only problems)
 * POST /api/questions/:id/progress
 */
const updateCandidateProgress = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['SOLVED', 'ATTEMPTED', 'UNSOLVED'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'status must be one of SOLVED, ATTEMPTED, UNSOLVED'
      });
    }

    const question = await Question.findById(id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const progress = await QuestionProgress.findOneAndUpdate(
      { userId: req.user._id, questionId: question._id },
      {
        $set: {
          status,
          lastSubmittedAt: new Date()
        },
        $inc: { submissionsCount: status === 'UNSOLVED' ? 0 : 1 }
      },
      { upsert: true, new: true }
    );

    return res.status(200).json({
      success: true,
      message: `Progress updated to ${status}`,
      data: { progress }
    });
  } catch (error) {
    console.error('[Questions] Update progress error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Request on-demand AI Assistance (explain, hint, approach, complexity, code error)
 * POST /api/questions/:id/ai-assist
 */
const getAiAssist = async (req, res) => {
  try {
    const { id } = req.params;
    const { type, hintLevel, currentCode, errorMessage } = req.body;

    const allowedTypes = ['EXPLAIN', 'HINT', 'APPROACH', 'COMPLEXITY', 'CODE_ERROR'];
    if (!allowedTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `type must be one of: ${allowedTypes.join(', ')}`
      });
    }

    const question = await Question.findById(id).lean();
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    // Access check: published questions, curated bank, company owner, or interview participants
    const userRole = req.user.accountRole || req.user.role || 'STUDENT';
    const isAdmin = userRole === 'ADMIN';
    const isCompanyUser = userRole === 'COMPANY';
    const userId = String(req.user._id || req.user.id);
    const isOwner = (isCompanyUser || isAdmin) && String(question.companyId || question.createdBy) === userId;

    let isInterviewParticipant = false;
    if (question.interview) {
      const interview = await Interview.findById(question.interview).select('participants createdBy').lean();
      if (interview) {
        if (String(interview.createdBy) === userId) isInterviewParticipant = true;
        if ((interview.participants || []).some((p) => String(p.user?._id || p.user) === userId)) {
          isInterviewParticipant = true;
        }
      }
    }

    const isCurated = question.accessType === 'LINK_ONLY' || question.accessType === 'JUDGE_READY';
    const canAccess = Boolean(question.isPublished) || isOwner || isAdmin || isInterviewParticipant || isCurated;

    if (!canAccess) {
      return res.status(403).json({ success: false, message: 'You are not authorized to practice this question.' });
    }

    const assistance = await getQuestionAiAssistance({
      question,
      type,
      hintLevel: Number(hintLevel) || 1,
      currentCode,
      errorMessage
    });

    return res.status(200).json({
      success: true,
      data: assistance
    });
  } catch (error) {
    console.error('[Questions] AI Assist error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createQuestion,
  updateQuestion,
  togglePublishQuestion,
  assignQuestionToInterview,
  getQuestionsByInterview,
  getQuestionById,
  getQuestionLibrary,
  getPracticeQuestions,
  deleteQuestion,
  bulkCreateQuestions,
  generateQuestionsWithAI,
  getCompaniesForPractice,
  sanitizeQuestionForClient,
  updateReviewStatus,
  updateCandidateProgress,
  getAiAssist
};
