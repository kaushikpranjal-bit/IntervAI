const mongoose = require('mongoose');

// In-memory active locks to prevent concurrent race conditions on the same event loop
const activeFollowUpLocks = new Set();
const recentPushes = new Map();

function normalizePrompt(prompt) {
  return String(prompt || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Execute follow-up question push with concurrency safety, normalization,
 * persistent deduplication, and atomic compensation.
 */
async function executeFollowUpPush({
  roomId,
  interviewId,
  followUpQuestion,
  difficulty = 'MEDIUM',
  user,
  socketRooms,
  socket,
  io,
  QuestionModel,
  InterviewModel
}) {
  const Question = QuestionModel || require('../questions/question.model');
  const Interview = InterviewModel || require('./interview.model');

  // 1. Room membership verification
  if (!roomId || (socketRooms && !socketRooms.has(roomId))) {
    return { success: false, code: 'INVALID_ROOM', error: 'You are not in the specified interview room.' };
  }

  // 2. Interview ID validation
  if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
    return { success: false, code: 'INVALID_INTERVIEW_ID', error: 'A valid interview ID is required to push follow-up questions.' };
  }

  // 3. Role authorization
  const isCompanyUser = user?.accountRole === 'COMPANY' || user?.accountRole === 'ADMIN';
  if (!isCompanyUser) {
    return { success: false, code: 'FORBIDDEN', error: 'Only an authorized interviewer can push follow-up questions.' };
  }

  // 4. Prompt content validation
  const rawPrompt = String(followUpQuestion || '').trim();
  if (!rawPrompt || rawPrompt.length < 5 || rawPrompt.length > 5000) {
    return { success: false, code: 'INVALID_PROMPT', error: 'Follow-up question prompt is invalid or too short.' };
  }

  const normalized = normalizePrompt(rawPrompt);

  // 5. Concurrency lock to prevent race conditions on simultaneous requests
  const lockKey = `${interviewId}:${normalized}`;
  if (activeFollowUpLocks.has(lockKey)) {
    return { success: false, code: 'RACE_CONDITION', error: 'A follow-up question push with this prompt is already in progress. Please wait.' };
  }

  // Rapid repeat check (within 3 seconds)
  const lastPushTime = recentPushes.get(lockKey);
  const now = Date.now();
  if (lastPushTime && now - lastPushTime < 3000) {
    return { success: false, code: 'DUPLICATE_RAPID', error: 'This follow-up question was just submitted. Please wait before retrying.' };
  }

  activeFollowUpLocks.add(lockKey);
  recentPushes.set(lockKey, now);

  let createdQuestionDoc = null;

  try {
    // 6. Interview session verification
    const interview = await Interview.findById(interviewId);
    if (!interview) {
      return { success: false, code: 'NOT_FOUND', error: 'Interview not found' };
    }

    if (interview.roomCode !== roomId.toUpperCase()) {
      return { success: false, code: 'ROOM_MISMATCH', error: 'Room code does not match the specified interview.' };
    }

    const isOwner = String(interview.createdBy) === String(user?._id) || user?.accountRole === 'ADMIN';
    if (!isOwner) {
      return { success: false, code: 'UNAUTHORIZED', error: 'You are not authorized to push questions to this interview.' };
    }

    if (interview.status !== 'ACTIVE') {
      return {
        success: false,
        code: 'INACTIVE_INTERVIEW',
        error: `Cannot push follow-up questions to an interview with status "${interview.status}". Interview must be ACTIVE.`
      };
    }

    // 7. Case-insensitive persistent deduplication in MongoDB
    const regexPattern = new RegExp(`^${escapeRegex(normalized)}$`, 'i');
    const duplicateInDb = await Question.findOne({
      interview: interviewId,
      $or: [
        { normalizedPrompt: normalized },
        { prompt: { $regex: regexPattern } }
      ]
    }).lean();

    if (duplicateInDb) {
      return {
        success: false,
        code: 'DUPLICATE_QUESTION',
        error: 'This follow-up question has already been pushed and exists in this interview.'
      };
    }

    // Also check interview.adaptiveTurns for existing prompts
    const existsInTurns = (interview.adaptiveTurns || []).some(
      (turn) => normalizePrompt(turn.question) === normalized
    );
    if (existsInTurns) {
      return {
        success: false,
        code: 'DUPLICATE_QUESTION',
        error: 'This follow-up question has already been recorded in this interview.'
      };
    }

    // 8 & 9. Order assignment and document creation with bounded order-collision retry loop
    const MAX_ORDER_COLLISION_RETRIES = 3;
    let orderCollisionCount = 0;

    while (orderCollisionCount < MAX_ORDER_COLLISION_RETRIES) {
      try {
        const lastQ = await Question.findOne({ interview: interviewId }).sort({ order: -1 }).select('order').lean();
        nextOrder = (lastQ?.order || 0) + 1;
        nextIndex = nextOrder - 1;

        createdQuestionDoc = await Question.create({
          interview: interviewId,
          companyId: interview.createdBy,
          createdBy: user._id,
          source: 'AI_GENERATED',
          type: 'TEXT',
          title: `Adaptive Follow-Up #${nextOrder}`,
          prompt: rawPrompt,
          normalizedPrompt: normalized,
          topic: 'Adaptive Follow-Up',
          difficulty: difficulty || 'MEDIUM',
          order: nextOrder,
          isPublished: false,
          isRepositoryQuestion: false
        });
        break; // Successfully created
      } catch (createErr) {
        if (createErr.code === 11000 || createErr.codeName === 'DuplicateKey') {
          const isOrderDup = createErr.keyPattern?.order || String(createErr.message || '').includes('order');
          const isPromptDup = createErr.keyPattern?.normalizedPrompt || String(createErr.message || '').includes('normalizedPrompt') || String(createErr.message || '').includes('prompt');

          if (isPromptDup) {
            return {
              success: false,
              code: 'DUPLICATE_QUESTION',
              error: 'This follow-up question has already been pushed and exists in this interview.'
            };
          }

          if (isOrderDup) {
            orderCollisionCount++;
            if (orderCollisionCount < MAX_ORDER_COLLISION_RETRIES) {
              console.warn(`[FollowUp Service] Order collision detected (order: ${nextOrder}). Retrying (${orderCollisionCount}/${MAX_ORDER_COLLISION_RETRIES})...`);
              continue;
            }
            return {
              success: false,
              code: 'ORDER_COLLISION_EXHAUSTED',
              error: 'Failed to assign an interview question order due to concurrent submissions. Please retry.'
            };
          }
        }
        throw createErr;
      }
    }

    // 10. Update Interview with atomic cross-instance reservation and compensation rollback
    let updatedInterview = null;
    try {
      const updateFilter = {
        _id: interviewId,
        status: 'ACTIVE',
        'adaptiveTurns.normalizedPrompt': { $ne: normalized }
      };

      updatedInterview = await (Interview.findOneAndUpdate
        ? Interview.findOneAndUpdate(
            updateFilter,
            {
              $set: { currentQuestionIndex: nextIndex },
              $push: {
                adaptiveTurns: {
                  question: rawPrompt,
                  normalizedPrompt: normalized,
                  candidateAnswer: '',
                  technicalScore: 0,
                  communicationScore: 0,
                  summary: 'Interviewer pushed follow-up question',
                  createdAt: new Date()
                }
              }
            },
            { new: true }
          )
        : Interview.findByIdAndUpdate(
            interviewId,
            {
              $set: { currentQuestionIndex: nextIndex },
              $push: {
                adaptiveTurns: {
                  question: rawPrompt,
                  normalizedPrompt: normalized,
                  candidateAnswer: '',
                  technicalScore: 0,
                  communicationScore: 0,
                  summary: 'Interviewer pushed follow-up question',
                  createdAt: new Date()
                }
              }
            },
            { new: true }
          ));

      if (!updatedInterview) {
        // Inspect whether update failed due to duplicate turn on another instance
        const existingDoc = await Interview.findById(interviewId);
        if (existingDoc) {
          const turnConflict = (existingDoc.adaptiveTurns || []).some(
            (t) => (t.normalizedPrompt && t.normalizedPrompt === normalized) || normalizePrompt(t.question) === normalized
          );
          if (turnConflict) {
            // Concurrent duplicate across instances detected! Delete created question to compensate
            if (createdQuestionDoc && createdQuestionDoc._id) {
              try {
                await Question.findByIdAndDelete(createdQuestionDoc._id);
              } catch (_) {}
            }
            return {
              success: false,
              code: 'DUPLICATE_QUESTION',
              error: 'This follow-up question has already been pushed and exists in this interview.'
            };
          }
        }
        throw new Error('Interview document was not found or could not be updated.');
      }
    } catch (updateErr) {
      // Rollback: delete created question doc to prevent orphaned state
      let cleanupFailed = false;
      let cleanupErrorMessage = null;
      if (createdQuestionDoc && createdQuestionDoc._id) {
        try {
          await Question.findByIdAndDelete(createdQuestionDoc._id);
        } catch (cleanupErr) {
          cleanupFailed = true;
          cleanupErrorMessage = cleanupErr.message;
          console.error('[FollowUp Compensation Cleanup Error]: Failed to delete orphaned question after update failure:', cleanupErr.message);
        }
      }
      const fullErrorMsg = cleanupFailed
        ? `Failed to update interview with follow-up turn: ${updateErr.message}. Additionally, compensation cleanup failed: ${cleanupErrorMessage}`
        : `Failed to update interview with follow-up turn: ${updateErr.message}`;
      throw new Error(fullErrorMsg);
    }

    // 11. Prepare payload and emit ONLY after successful database persistence
    const payload = {
      question: rawPrompt,
      questionDoc: {
        _id: createdQuestionDoc._id,
        title: createdQuestionDoc.title,
        prompt: createdQuestionDoc.prompt,
        description: createdQuestionDoc.prompt,
        difficulty: createdQuestionDoc.difficulty,
        type: createdQuestionDoc.type,
        order: createdQuestionDoc.order,
        isFollowUp: true
      },
      questionIndex: nextIndex,
      difficulty: difficulty || 'MEDIUM',
      pushedBy: user?.fullName || 'Interviewer',
      timestamp: new Date().toISOString()
    };

    if (io && roomId) {
      io.to(roomId).emit('question:followup:received', payload);
      io.to(roomId).emit('question:change', { questionIndex: nextIndex });
    }

    return {
      success: true,
      payload,
      questionDoc: createdQuestionDoc,
      questionIndex: nextIndex
    };
  } catch (err) {
    console.error('[FollowUp Service Error]:', err.message);
    return {
      success: false,
      code: 'SERVER_ERROR',
      error: err.message || 'Failed to persist follow-up question to database.'
    };
  } finally {
    activeFollowUpLocks.delete(lockKey);
  }
}

module.exports = {
  normalizePrompt,
  executeFollowUpPush,
  _activeFollowUpLocks: activeFollowUpLocks,
  _recentPushes: recentPushes
};
