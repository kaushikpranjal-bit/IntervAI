const User = require('../auth/auth.model');
const RefreshToken = require('../auth/refresh-token.model');
const Interview = require('../interviews/interview.model');
const Question = require('../questions/question.model');
const ViolationLog = require('../monitoring/violation.model');
const InterviewReport = require('../interviews/report.model');
const { AuditLog, recordAuditLog } = require('./audit-log.model');
const { revokeUserVersion } = require('../auth/session-revocation.service');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');

const listUsers = async (req, res) => {
  try {
    const users = await User.find()
      .select('-passwordHash -passwordResetTokenHash -emailVerificationTokenHash')
      .sort({ createdAt: -1 })
      .lean();
    return sendSuccess(res, 200, 'Users retrieved successfully', { users });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const updateUser = async (req, res) => {
  try {
    const { role, isActive } = req.body;
    const allowed = ['STUDENT', 'COMPANY', 'ADMIN'];
    const mongoUpdate = {};
    let shouldRevokeSessions = false;

    if (role !== undefined) {
      if (!allowed.includes(role)) return sendError(res, 400, 'Invalid role');
      mongoUpdate.accountRole = role;
      shouldRevokeSessions = true;
    }
    if (isActive !== undefined) {
      mongoUpdate.isActive = Boolean(isActive);
      if (!mongoUpdate.isActive) {
        shouldRevokeSessions = true;
      }
    }

    const finalOp = shouldRevokeSessions
      ? { $set: mongoUpdate, $inc: { tokenVersion: 1 } }
      : { $set: mongoUpdate };

    const user = await User.findByIdAndUpdate(req.params.id, finalOp, { new: true })
      .select('-passwordHash -passwordResetTokenHash -emailVerificationTokenHash')
      .lean();
    if (!user) return sendError(res, 404, 'User not found');

    if (shouldRevokeSessions) {
      await RefreshToken.updateMany(
        { userId: req.params.id, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
            revokedReason: isActive === false ? 'ADMIN_DEACTIVATED' : 'ADMIN_ROLE_CHANGED'
          }
        }
      );
      await revokeUserVersion(
        req.params.id,
        user.tokenVersion || 1,
        req.app.get('io'),
        isActive === false ? 'Account deactivated by administrator.' : 'Role changed; please sign in again.'
      );
    }

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'ADMIN_USER_UPDATED',
      targetType: 'USER',
      targetId: String(user._id),
      status: 'SUCCESS',
      metadata: { role: user.accountRole, isActive: user.isActive },
      ipAddress: req.ip
    });

    return sendSuccess(res, 200, 'User updated successfully', { user });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const createManagedUser = async (req, res) => {
  try {
    const { fullName, email, password, accountRole } = req.body;
    if (!fullName || !email || !password || !['STUDENT', 'COMPANY', 'ADMIN'].includes(accountRole)) {
      return sendError(res, 400, 'fullName, email, password and a valid accountRole are required');
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    if (await User.findOne({ email: normalizedEmail })) {
      return sendError(res, 400, 'User already exists');
    }
    const user = await User.create({
      fullName: String(fullName).trim(),
      email: normalizedEmail,
      passwordHash: password,
      accountRole,
      isEmailVerified: true
    });
    const safe = user.toObject();
    delete safe.passwordHash;

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'ADMIN_USER_CREATED',
      targetType: 'USER',
      targetId: String(user._id),
      status: 'SUCCESS',
      metadata: { accountRole },
      ipAddress: req.ip
    });

    return sendSuccess(res, 201, 'User created successfully', { user: safe });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listCompanies = async (req, res) => {
  try {
    const companies = await User.find({ accountRole: 'COMPANY' })
      .select('-passwordHash -passwordResetTokenHash -emailVerificationTokenHash')
      .sort({ createdAt: -1 })
      .lean();
    return sendSuccess(res, 200, 'Companies retrieved successfully', { companies });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listInterviews = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    const filter = {};
    if (req.query.status && req.query.status !== 'ALL') {
      filter.status = req.query.status;
    }
    const interviews = await Interview.find(filter)
      .populate('createdBy', 'fullName email accountRole')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return sendSuccess(res, 200, 'Platform interviews retrieved', { interviews, count: interviews.length });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listQuestionsForModeration = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    const filter = { isRepositoryQuestion: true };
    if (req.query.reviewStatus && req.query.reviewStatus !== 'ALL') {
      filter.reviewStatus = req.query.reviewStatus;
    }
    const questions = await Question.find(filter)
      .populate('createdBy', 'fullName email accountRole')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return sendSuccess(res, 200, 'Moderation questions retrieved', { questions, count: questions.length });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listAuditLogs = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const filter = {};
    if (req.query.action) filter.action = req.query.action;
    if (req.query.status) filter.status = req.query.status;
    const logs = await AuditLog.find(filter)
      .populate('actorId', 'fullName email accountRole')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return sendSuccess(res, 200, 'Audit logs retrieved', { logs, count: logs.length });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listViolations = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    const filter = {};
    if (req.query.reviewStatus && req.query.reviewStatus !== 'ALL') {
      filter.reviewStatus = req.query.reviewStatus;
    }
    if (req.query.severity && req.query.severity !== 'ALL') {
      filter.severity = req.query.severity;
    }
    const violations = await ViolationLog.find(filter)
      .populate('studentId', 'fullName email')
      .populate('interviewId', 'title roomCode status')
      .sort({ timestamp: -1 })
      .limit(limit)
      .lean();
    return sendSuccess(res, 200, 'Monitoring events retrieved', { violations, count: violations.length });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

const listReports = async (req, res) => {
  try {
    const reports = await InterviewReport.find()
      .populate('interviewId', 'title roomCode status createdBy')
      .populate('studentId', 'fullName email')
      .sort({ generatedAt: -1 })
      .limit(200)
      .lean();
    return sendSuccess(res, 200, 'Reports retrieved successfully', { reports, count: reports.length });
  } catch (e) {
    return sendError(res, 500, e.message);
  }
};

module.exports = {
  listUsers,
  updateUser,
  createManagedUser,
  listCompanies,
  listInterviews,
  listQuestionsForModeration,
  listAuditLogs,
  listViolations,
  listReports
};
