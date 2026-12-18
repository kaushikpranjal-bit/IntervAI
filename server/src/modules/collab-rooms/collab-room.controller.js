const service = require('./collab-room.service');
const { sendSuccess } = require('../../shared/utils/response.utils');
const logger = require('../../shared/utilities/logger');

/** AppErrors keep their status and code; anything else is a 500 without internal details. */
function sendFailure(res, error, fallbackMessage) {
  if (error && error.statusCode >= 400 && error.statusCode < 600) {
    return res.status(error.statusCode).json({ success: false, message: error.message, code: error.code || null });
  }
  logger.error('collab_room_request_failed', { error: error?.message });
  return res.status(500).json({ success: false, message: fallbackMessage, code: 'INTERNAL_ERROR' });
}

const createRoom = async (req, res) => {
  try {
    const result = await service.createCollabRoom({ user: req.user, input: req.body });
    return sendSuccess(res, 201, 'Collaborative room created', {
      interview: result.interview,
      question: result.question,
      collab: result.collab
    });
  } catch (error) {
    return sendFailure(res, error, 'The room could not be created. Please try again.');
  }
};

const listRooms = async (req, res) => {
  try {
    return sendSuccess(res, 200, 'Collaborative rooms retrieved', await service.listRooms({ user: req.user }));
  } catch (error) {
    return sendFailure(res, error, 'Rooms could not be loaded.');
  }
};

const listProblems = async (req, res) => {
  try {
    return sendSuccess(res, 200, 'Problems retrieved', await service.listLibraryProblems(req.query));
  } catch (error) {
    return sendFailure(res, error, 'Problems could not be loaded.');
  }
};

const getProblem = async (req, res) => {
  try {
    const problem = await service.findLibraryProblem(req.params.problemId);
    return sendSuccess(res, 200, 'Problem retrieved', { problem: service.toProblemPreview(problem) });
  } catch (error) {
    return sendFailure(res, error, 'The problem could not be loaded.');
  }
};

const getMembers = async (req, res) => {
  try {
    const members = await service.getMembers(req.params.id);
    if (!members) return res.status(404).json({ success: false, message: 'Room not found.', code: 'NOT_FOUND' });
    const uid = String(req.user._id);
    const allowed =
      req.user.accountRole === 'ADMIN' ||
      members.collab?.moderatorUserId === uid ||
      members.participants.some((p) => String(p.user?._id || p.user) === uid);
    if (!allowed) return res.status(403).json({ success: false, message: 'You are not a member of this room.', code: 'FORBIDDEN' });
    return sendSuccess(res, 200, 'Room members retrieved', members);
  } catch (error) {
    return sendFailure(res, error, 'Room members could not be loaded.');
  }
};

const generateProblem = async (req, res) => {
  try {
    return sendSuccess(res, 200, 'AI problem draft generated', await service.generateAiProblemDraft(req.body));
  } catch (error) {
    return sendFailure(res, error, 'AI generation failed. Choose another problem source.');
  }
};

const generateTestCases = async (req, res) => {
  try {
    return sendSuccess(res, 200, 'AI test cases generated', await service.generateAiTestCases(req.body));
  } catch (error) {
    return sendFailure(res, error, 'AI generation failed. Add test cases manually.');
  }
};

module.exports = {
  createRoom,
  listRooms,
  listProblems,
  getProblem,
  getMembers,
  generateProblem,
  generateTestCases
};
