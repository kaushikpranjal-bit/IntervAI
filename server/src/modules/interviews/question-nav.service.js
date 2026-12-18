const mongoose = require('mongoose');

/**
 * Validates and executes a question index change for an interview session.
 * Guarantees that questionIndex corresponds to the exact ordered list of questions
 * visible to participants, persists the new index, and broadcasts to room members.
 */
async function executeQuestionChange({
  roomId,
  interviewId,
  questionIndex,
  user,
  socketRooms,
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

  // 2. Interview ID format validation
  if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
    return { success: false, code: 'INVALID_INTERVIEW_ID', error: 'A valid interview ID is required to change questions.' };
  }

  // 3. Role authorization check
  const isInterviewer = user?.accountRole === 'COMPANY' || user?.accountRole === 'ADMIN';
  if (!isInterviewer) {
    return { success: false, code: 'FORBIDDEN', error: 'Only an authorized interviewer can change the active interview question.' };
  }

  // 4. Question index numeric validation
  if (!Number.isInteger(questionIndex) || questionIndex < 0) {
    return { success: false, code: 'INVALID_INDEX', error: 'Question index must be a non-negative integer.' };
  }

  try {
    // 5. Retrieve interview session to verify room, ownership, and active status
    const interview = await Interview.findById(interviewId).select('roomCode createdBy status currentQuestionIndex').lean();
    if (!interview) {
      return { success: false, code: 'NOT_FOUND', error: 'Interview not found' };
    }

    if (interview.roomCode !== roomId.toUpperCase()) {
      return { success: false, code: 'ROOM_MISMATCH', error: 'Room code does not match the specified interview.' };
    }

    const isOwner = String(interview.createdBy) === String(user?._id) || user?.accountRole === 'ADMIN';
    if (!isOwner) {
      return { success: false, code: 'UNAUTHORIZED', error: 'You are not authorized to control questions for this interview.' };
    }

    if (interview.status !== 'ACTIVE' && interview.status !== 'WAITING' && interview.status !== 'CREATED') {
      return {
        success: false,
        code: 'INACTIVE_INTERVIEW',
        error: `Cannot change questions on an interview with status "${interview.status}".`
      };
    }

    // 6. Query the exact ordered list visible to participants (deterministic tie-breaking on order, createdAt, _id)
    const interviewQuestions = await Question.find({ interview: interviewId })
      .sort({ order: 1, createdAt: 1, _id: 1 })
      .select('_id order title prompt type')
      .lean();

    if (interviewQuestions.length === 0) {
      if (questionIndex !== 0) {
        return {
          success: false,
          code: 'OUT_OF_RANGE',
          error: 'No questions are configured for this interview.'
        };
      }
    } else if (questionIndex >= interviewQuestions.length) {
      return {
        success: false,
        code: 'OUT_OF_RANGE',
        error: `Question index ${questionIndex} is out of range. Allowed range is 0 to ${interviewQuestions.length - 1}.`
      };
    }

    const targetQuestion = interviewQuestions[questionIndex] || null;

    // 7. Persist new index and verify update returned the updated document
    const updated = await Interview.findByIdAndUpdate(
      interviewId,
      { $set: { currentQuestionIndex: questionIndex } },
      { new: true }
    );

    if (!updated) {
      return {
        success: false,
        code: 'NOT_FOUND',
        error: 'Interview document was not found or could not be updated.'
      };
    }

    // 8. Broadcast only after all authorizations, bounds checks, and DB persistence succeed
    if (io && roomId) {
      io.to(roomId).emit('question:change', {
        questionIndex,
        questionId: targetQuestion?._id || null
      });
    }

    return {
      success: true,
      questionIndex,
      questionId: targetQuestion?._id || null,
      totalQuestions: interviewQuestions.length
    };
  } catch (err) {
    console.error('[QuestionNav Service Error]:', err.message);
    return {
      success: false,
      code: 'SERVER_ERROR',
      error: 'Failed to update active question index in database.'
    };
  }
}

module.exports = {
  executeQuestionChange
};
