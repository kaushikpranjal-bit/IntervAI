const { extractResumeDetails } = require('../interviews/resume-fallback.service');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');
const { verifyToken } = require('../../shared/utils/jwt.utils');
const authService = require('./auth.service');
const User = require('./auth.model');
const Resume = require('../interviews/resume.model');
const {
  extractTextFromResumeBuffer,
  parseResumeWithAiService,
  saveBufferToGridFS,
  getResumeGridFSStream,
  deleteResumeFromGridFS
} = require('../interviews/resume.service');
const { issueCsrfCookie } = require('../../shared/middlewares/csrf.middleware');

const REFRESH_COOKIE_NAME = 'intervai_refresh';

function getRefreshCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  const secure = process.env.COOKIE_SECURE === 'true' || isProd;
  return {
    httpOnly: true,
    secure,
    sameSite: process.env.COOKIE_SAME_SITE || 'lax',
    path: '/api/auth',
    maxAge: 7 * 24 * 60 * 60 * 1000
  };
}

function setRefreshCookies(res, refreshToken) {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
  return issueCsrfCookie(res);
}

function clearAuthCookies(res) {
  const opts = getRefreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: '/api/auth'
  });
  res.clearCookie('intervai_csrf', { path: '/' });
}

function stripRefreshToken(result) {
  if (!result || typeof result !== 'object') return result;
  const { refreshToken: _omitted, ...safePayload } = result;
  return safePayload;
}

function extractBearerSession(req) {
  try {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      const decoded = verifyToken(header.split(' ')[1]);
      return { jti: decoded?.jti || null, userId: decoded?.id || null };
    }
  } catch (_) {}
  return { jti: null, userId: null };
}

const registerUser = async (req, res, next) => {
  try {
    const result = await authService.registerStudent({
      ...req.body,
      userAgent: req.get('user-agent'),
      ipAddress: req.ip
    });
    const csrfToken = setRefreshCookies(res, result.refreshToken);
    return sendSuccess(res, 201, 'User registered successfully', {
      ...stripRefreshToken(result),
      csrfToken
    });
  } catch (error) {
    return next(error);
  }
};

const loginUser = async (req, res, next) => {
  try {
    const result = await authService.loginUser({
      ...req.body,
      userAgent: req.get('user-agent'),
      ipAddress: req.ip
    });
    const csrfToken = setRefreshCookies(res, result.refreshToken);
    return sendSuccess(res, 200, 'Login successful', {
      ...stripRefreshToken(result),
      csrfToken
    });
  } catch (error) {
    return next(error);
  }
};

const refreshTokenHandler = async (req, res, next) => {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    const result = await authService.rotateRefreshSession({
      rawRefreshToken,
      userAgent: req.get('user-agent'),
      ipAddress: req.ip,
      io: req.app.get('io')
    });
    const csrfToken = setRefreshCookies(res, result.refreshToken);
    return sendSuccess(res, 200, 'Session refreshed successfully', {
      ...stripRefreshToken(result),
      csrfToken
    });
  } catch (error) {
    clearAuthCookies(res);
    return next(error);
  }
};

const logoutUser = async (req, res, next) => {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    const bearer = extractBearerSession(req);
    await authService.logoutSingleSession({
      rawRefreshToken,
      userId: req.user?._id || bearer.userId,
      accessJti: bearer.jti,
      io: req.app.get('io'),
      ipAddress: req.ip
    });
    clearAuthCookies(res);
    return sendSuccess(res, 200, 'Logged out successfully', { loggedOut: true });
  } catch (error) {
    return next(error);
  }
};

const logoutAllDevices = async (req, res, next) => {
  try {
    await authService.logoutAllSessions({
      userId: req.user._id,
      io: req.app.get('io'),
      ipAddress: req.ip
    });
    clearAuthCookies(res);
    return sendSuccess(res, 200, 'Logged out from all devices', { loggedOutAll: true });
  } catch (error) {
    return next(error);
  }
};

const getCsrfToken = (req, res) => {
  const csrfToken = issueCsrfCookie(res);
  return sendSuccess(res, 200, 'CSRF token issued', { csrfToken });
};

const forgotPassword = async (req, res, next) => {
  try {
    const result = await authService.requestPasswordReset({
      email: req.body.email,
      ipAddress: req.ip
    });
    const message =
      result.deliveryStatus === 'SMTP_NOT_CONFIGURED'
        ? 'Email delivery (SMTP) is not configured in this environment.'
        : 'If an account exists for that email, reset instructions have been issued.';
    return sendSuccess(res, 200, message, result);
  } catch (error) {
    return next(error);
  }
};

const resendVerification = async (req, res, next) => {
  try {
    const result = await authService.resendVerificationEmail({
      email: req.body.email,
      ipAddress: req.ip
    });
    return sendSuccess(res, 200, 'If an unverified account exists for that email, a verification link has been sent.', result);
  } catch (error) {
    return next(error);
  }
};

const resetPassword = async (req, res, next) => {
  try {
    await authService.resetPassword({
      token: req.body.token,
      password: req.body.password,
      io: req.app.get('io'),
      ipAddress: req.ip
    });
    clearAuthCookies(res);
    return sendSuccess(res, 200, 'Password reset successful. Please sign in with your new password.', { reset: true });
  } catch (error) {
    return next(error);
  }
};

const verifyEmail = async (req, res, next) => {
  try {
    const result = await authService.verifyEmailToken({
      token: req.body.token,
      ipAddress: req.ip
    });
    return sendSuccess(res, 200, 'Email verified successfully', result);
  } catch (error) {
    return next(error);
  }
};

const getMe = async (req, res) => {
  try {
    return sendSuccess(res, 200, 'Profile retrieved successfully', {
      user: authService.formatSafeUser(req.user)
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const updateProfile = async (req, res, next) => {
  try {
    const user = await authService.updateProfile({
      userId: req.user._id,
      updates: req.body
    });
    return sendSuccess(res, 200, 'Profile updated successfully', { user });
  } catch (error) {
    return next(error);
  }
};

const changePassword = async (req, res, next) => {
  try {
    const result = await authService.changePassword({
      userId: req.user._id,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      io: req.app.get('io'),
      ipAddress: req.ip
    });
    const csrfToken = setRefreshCookies(res, result.refreshToken);
    return sendSuccess(res, 200, 'Password updated successfully', {
      ...stripRefreshToken(result),
      csrfToken
    });
  } catch (error) {
    return next(error);
  }
};

const uploadProfileResume = async (req, res) => {
  try {
    if (!req.file) return sendError(res, 400, 'No resume file uploaded');
    const originalName = req.file.originalname || 'resume.pdf';
    const mimeType = req.file.mimetype || 'application/pdf';
    const { ext, extractedText } = await extractTextFromResumeBuffer(req.file.buffer, originalName, mimeType);
    const consentDenied = req.body?.consent === 'false' || req.body?.consent === false;

    let parsedResume = {
      name: req.user.fullName || 'Candidate',
      email: req.user.email || '',
      skills: [],
      technologies: [],
      projects: [],
      education: [],
      experience: []
    };
    let aiParsingStatus = 'FAILED';
    let aiParsingMessage = consentDenied
      ? 'Resume saved; external AI parsing skipped because consent was not granted.'
      : 'Resume saved. Skills and projects were read from the text without AI.';

    if (!consentDenied) {
      try {
        const aiParsed = await parseResumeWithAiService(extractedText);
        parsedResume = { ...parsedResume, ...aiParsed };
        aiParsingStatus = 'COMPLETED';
        aiParsingMessage = '';
      } catch (_) {}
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
      metadata: { userId: String(req.user._id), scope: 'PROFILE' }
    });

    const previousDefault = await Resume.findOne({ userId: req.user._id, isProfileDefault: true }).lean();
    await Resume.updateMany({ userId: req.user._id, isProfileDefault: true }, { $set: { isProfileDefault: false } });

    const resumeDoc = await Resume.create({
      userId: req.user._id,
      interviewId: null,
      isProfileDefault: true,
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

    await User.updateOne({ _id: req.user._id }, { $set: { defaultResumeId: resumeDoc._id } });
    if (previousDefault?.fileId && !previousDefault.interviewId) {
      await deleteResumeFromGridFS(previousDefault.fileId);
    }

    return sendSuccess(res, 200, aiParsingStatus === 'COMPLETED' ? 'Profile resume uploaded and parsed' : aiParsingMessage, {
      resume: resumeDoc,
      aiParsingStatus,
      aiParsingMessage
    });
  } catch (error) {
    return sendError(res, error.statusCode || 500, error.message);
  }
};

const getProfileResume = async (req, res) => {
  try {
    const resume = await Resume.findOne({ userId: req.user._id, isProfileDefault: true }).sort({ updatedAt: -1 }).lean();
    return sendSuccess(res, 200, 'Profile resume retrieved', { resume: resume || null });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const downloadProfileResume = async (req, res) => {
  try {
    const resume = await Resume.findOne({ userId: req.user._id, isProfileDefault: true }).sort({ updatedAt: -1 }).lean();
    if (!resume?.fileId) return sendError(res, 404, 'No stored profile resume file found');
    const found = await getResumeGridFSStream(resume.fileId);
    if (!found) return sendError(res, 404, 'Resume binary not found in storage');

    const disposition = req.query.inline === 'true' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', resume.mimeType || found.fileDoc.contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${resume.fileName || 'resume.pdf'}"`);
    found.stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    return found.stream.pipe(res);
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const deleteProfileResume = async (req, res) => {
  try {
    const existing = await Resume.findOne({ userId: req.user._id, isProfileDefault: true });
    if (!existing) return sendSuccess(res, 200, 'No profile resume to remove', { deleted: false });
    if (existing.fileId && !existing.interviewId) {
      await deleteResumeFromGridFS(existing.fileId);
    }
    await Resume.deleteOne({ _id: existing._id });
    await User.updateOne({ _id: req.user._id }, { $set: { defaultResumeId: null } });
    return sendSuccess(res, 200, 'Profile resume removed', { deleted: true });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

module.exports = {
  registerUser,
  loginUser,
  refreshTokenHandler,
  logoutUser,
  logoutAllDevices,
  getCsrfToken,
  forgotPassword,
  resendVerification,
  resetPassword,
  verifyEmail,
  getMe,
  updateProfile,
  changePassword,
  uploadProfileResume,
  getProfileResume,
  downloadProfileResume,
  deleteProfileResume
};
