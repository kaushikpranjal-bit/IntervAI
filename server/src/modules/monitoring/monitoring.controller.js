const crypto = require('crypto');
const mongoose = require('mongoose');
const ViolationLog = require('./violation.model');
const DualCamSession = require('./dual-cam-session.model');
const Interview = require('../interviews/interview.model');
const { generateToken, verifyToken } = require('../../shared/utils/jwt.utils');
const { sendSuccess, sendError } = require('../../shared/utils/response.utils');
const { isActiveStatus, isTerminalStatus } = require('../interviews/interview.status');
const { recordAuditLog } = require('../admin/audit-log.model');
const { disconnectMatchingSockets, revokeDualCamInterview } = require('../auth/session-revocation.service');
const { buildIceServersForUser } = require('../interviews/ice.service');

const logViolation = async (req, res) => {
  try {
    const { interviewId, violationType, metadata, severity } = req.body;

    if (!interviewId || !violationType) {
      return sendError(res, 400, 'interviewId and violationType are required');
    }
    if (!mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Invalid interviewId');
    }

    const studentId = req.user._id;
    const interview = await Interview.findById(interviewId);
    if (!interview) {
      return sendError(res, 404, 'Interview session not found');
    }

    const isStudentParticipant = interview.participants.some(
      (participant) =>
        String(participant.user) === String(req.user._id) &&
        participant.role === 'STUDENT'
    );
    if (
      req.user.accountRole !== 'STUDENT' ||
      !isStudentParticipant ||
      !isActiveStatus(interview.status)
    ) {
      return sendError(res, 403, 'Monitoring events are only accepted from the active interview candidate');
    }

    const violationLog = await ViolationLog.create({
      interviewId,
      studentId,
      violationType,
      metadata: metadata || {},
      severity: severity || 'MEDIUM'
    });

    const totalViolations = await ViolationLog.countDocuments({
      interviewId,
      studentId,
      reviewStatus: { $ne: 'DISMISSED' }
    });

    return sendSuccess(res, 201, 'Violation logged successfully', {
      violationLog,
      totalViolations
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getInterviewViolations = async (req, res) => {
  try {
    const { interviewId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Invalid interviewId');
    }

    const interview = await Interview.findById(interviewId)
      .select('createdBy participants')
      .lean();
    if (!interview) {
      return sendError(res, 404, 'Interview session not found');
    }
    const isOwner = String(interview.createdBy) === String(req.user._id);
    const isParticipant = (interview.participants || []).some(
      (participant) => String(participant.user) === String(req.user._id)
    );
    if (!isOwner && !isParticipant && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'You are not authorized to view monitoring events for this interview');
    }

    const filter = { interviewId };
    if (req.user.accountRole === 'STUDENT') filter.studentId = req.user._id;
    const violations = await ViolationLog.find(filter)
      .populate('studentId', 'fullName email avatarUrl')
      .sort({ timestamp: -1 });

    return sendSuccess(res, 200, 'Violation logs retrieved', {
      count: violations.length,
      violations
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

/**
 * Human review / false-positive dismissal of a monitoring incident
 * PATCH /api/monitoring/violations/:id/review
 */
const reviewViolation = async (req, res) => {
  try {
    const { id } = req.params;
    const { reviewStatus, reviewNote } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return sendError(res, 400, 'Invalid violation ID');
    }

    const violation = await ViolationLog.findById(id);
    if (!violation) {
      return sendError(res, 404, 'Monitoring event not found');
    }

    const interview = await Interview.findById(violation.interviewId)
      .select('createdBy')
      .lean();
    if (!interview) {
      return sendError(res, 404, 'Associated interview not found');
    }

    const isOwner = String(interview.createdBy) === String(req.user._id);
    if (!isOwner && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Only the owning company interviewer or admin can review monitoring incidents.');
    }

    violation.reviewStatus = reviewStatus;
    violation.reviewedBy = req.user._id;
    violation.reviewedAt = new Date();
    violation.reviewNote = String(reviewNote || '').slice(0, 500);
    await violation.save();

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'MONITORING_VIOLATION_REVIEWED',
      targetType: 'VIOLATION',
      targetId: String(violation._id),
      status: 'SUCCESS',
      metadata: { reviewStatus, interviewId: String(violation.interviewId) },
      ipAddress: req.ip
    });

    return sendSuccess(res, 200, 'Monitoring event review updated', { violation });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const PAIRING_CODE_MINUTES = 15;

/**
 * Generate a short-lived, interview- and candidate-scoped pairing token (15 mins)
 * POST /api/monitoring/dual-camera/token
 */
const generateDualCamToken = async (req, res) => {
  try {
    const { interviewId, renew = false } = req.body;

    if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'A valid interviewId is required');
    }

    const interview = await Interview.findById(interviewId)
      .select('_id roomCode status mockMode participants createdBy settings invitedCandidateEmail')
      .populate('createdBy', 'accountRole')
      .lean();

    if (!interview) {
      return sendError(res, 404, 'Interview not found.');
    }

    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Cannot pair a secondary camera for an ended interview.');
    }

    const isOwner = String(interview.createdBy?._id || interview.createdBy) === String(req.user._id);
    const isParticipant = (interview.participants || []).some(
      (p) => String(p.user?._id || p.user) === String(req.user._id)
    );
    const isAdmin = req.user.accountRole === 'ADMIN';
    const isInvitedCandidate =
      Boolean(interview.invitedCandidateEmail) &&
      String(interview.invitedCandidateEmail).toLowerCase() === String(req.user.email || '').toLowerCase();

    // Strict authorization: never allow an un-enrolled random user to generate a pairing token
    if (!isOwner && !isParticipant && !isInvitedCandidate && !isAdmin) {
      return sendError(res, 403, 'You are not authorized to pair a secondary camera for this interview.');
    }

    const hasCompanyParticipant = (interview.participants || []).some((p) => p.role === 'COMPANY');
    const isCompanyCreated = interview.createdBy?.accountRole === 'COMPANY';
    const isLiveCompanyInterview = !interview.mockMode && (hasCompanyParticipant || isCompanyCreated);

    if (interview.settings?.enableSecondaryCamera === false) return sendError(res,403,'Secondary camera is disabled for this interview.');
    if (!isLiveCompanyInterview) {
      return sendError(res, 403, 'Dual camera is only available in company interview sessions.');
    }

    const expiresAt = new Date(Date.now() + PAIRING_CODE_MINUTES * 60 * 1000);
    const sessionScope = { interviewId, studentId: req.user._id };
    let session = null;

    if (renew === true) {
      // The candidate asked for a new QR: cancel every earlier pairing and disconnect the old phone
      await DualCamSession.updateMany(
        { ...sessionScope, status: { $in: ['PENDING', 'ACTIVE', 'DISCONNECTED'] } },
        { $set: { status: 'REVOKED', revokedAt: new Date(), revokedReason: 'SUPERSEDED' } }
      );
      await revokeDualCamInterview(interviewId, req.app.get('io'), 'Superseded by a new pairing token.');
    } else {
      // Opening or refreshing the interview room must not disconnect a phone that is already paired,
      // and a QR that is still on screen (or just scanned) must stay valid
      const open = { ...sessionScope, revokedAt: null, expiresAt: { $gt: new Date() } };
      const active = await DualCamSession.findOne({ ...open, status: 'ACTIVE' }).sort({ connectedAt: -1 });
      if (active && req.app.get('io')?.sockets?.sockets?.has(active.activeSocketId)) session = active;
      else session = await DualCamSession.findOneAndUpdate({ ...open, status: 'PENDING' }, { $set: { expiresAt } }, { new: true, sort: { createdAt: -1 } });
    }

    if (!session) {
      session = await DualCamSession.create({
        ...sessionScope,
        jti: crypto.randomUUID(),
        roomCode: interview.roomCode,
        status: 'PENDING',
        expiresAt
      });
    }
    const jti = session.jti;

    // The session document decides how long a pairing is valid; the token only identifies it
    const pairingToken = generateToken(
      {
        interviewId,
        studentId: req.user._id,
        deviceType: 'SECONDARY_CAM',
        type: 'DUAL_CAM_PAIRING',
        jti
      },
      { expiresIn: '12h', jwtid: jti }
    );

    const requestOrigin = req.get('origin') || (req.get('host') ? `${req.protocol || 'http'}://${req.get('host')}` : null);
    const isLocalRequest = !requestOrigin || requestOrigin.includes('localhost') || requestOrigin.includes('127.0.0.1');
    const publicClientUrl = (process.env.PUBLIC_CLIENT_URL || '').trim();

    let lanIp = '127.0.0.1';
    try {
      const os = require('os');
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
          if (iface.family === 'IPv4' && !iface.internal) {
            lanIp = iface.address;
            break;
          }
        }
        if (lanIp !== '127.0.0.1') break;
      }
    } catch (_) {}

    const roomParam = interview.roomCode ? `&room=${encodeURIComponent(interview.roomCode)}` : '';
    const tunnelUrl = publicClientUrl
      ? `${publicClientUrl.replace(/\/$/, '')}/dual-camera?token=${encodeURIComponent(pairingToken)}&interview=${encodeURIComponent(interviewId)}${roomParam}`
      : null;
    let reqPort = process.env.FRONTEND_PORT || '3000';
    try {
      if (requestOrigin) {
        const parsed = new URL(requestOrigin);
        reqPort = parsed.port || (parsed.protocol === 'https:' ? '' : '80');
      }
    } catch (_) {}
    const portSuffix = reqPort && reqPort !== '80' && reqPort !== '443' ? `:${reqPort}` : '';
    const lanUrl = `http://${lanIp}${portSuffix}/dual-camera?token=${encodeURIComponent(pairingToken)}&interview=${encodeURIComponent(interviewId)}${roomParam}`;
    const chosenBaseUrl = publicClientUrl || (!isLocalRequest ? requestOrigin : `http://${lanIp}${portSuffix}`);
    const pairingUrl = `${chosenBaseUrl.replace(/\/$/, '')}/dual-camera?token=${encodeURIComponent(pairingToken)}&interview=${encodeURIComponent(interviewId)}${roomParam}`;

    await recordAuditLog({
      actorId: req.user._id,
      actorRole: req.user.accountRole,
      action: 'DUAL_CAM_TOKEN_ISSUED',
      targetType: 'INTERVIEW',
      targetId: String(interviewId),
      status: 'SUCCESS',
      ipAddress: req.ip
    });

    return sendSuccess(res, 200, 'Dual-camera pairing token generated', {
      pairingToken,
      pairingUrl,
      tunnelUrl,
      lanUrl,
      expiresInMinutes: PAIRING_CODE_MINUTES
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getDualCamStatus = async (req, res) => {
  try {
    const { interviewId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Invalid interviewId');
    }

    const doc = await Interview.findById(interviewId).select('roomCode createdBy participants').lean();
    if (!doc) {
      return sendError(res, 404, 'Interview not found');
    }

    const isOwner = String(doc.createdBy) === String(req.user._id);
    const isParticipant = (doc.participants || []).some((p) => String(p.user) === String(req.user._id));
    if (!isOwner && !isParticipant && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'You are not authorized to inspect dual-camera status for this interview.');
    }

    const activeDualCams = req.app.get('activeDualCams');
    const sId = String(interviewId);
    let camData = null;

    if (activeDualCams) {
      camData = activeDualCams.get(sId) || (doc.roomCode ? activeDualCams.get(String(doc.roomCode).toUpperCase()) : null);
    }

    return sendSuccess(res, 200, 'Dual-camera status retrieved', {
      connected: Boolean(camData),
      socketId: camData?.socketId || null,
      interviewId: sId,
      connectedAt: camData?.connectedAt || null
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const revokeDualCamSessions = async (req, res) => {
  try {
    const { interviewId } = req.body;
    if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Valid interviewId is required');
    }

    const interview = await Interview.findById(interviewId).select('createdBy participants roomCode').lean();
    if (!interview) return sendError(res, 404, 'Interview not found');

    const isOwner = String(interview.createdBy) === String(req.user._id);
    const isParticipant = (interview.participants || []).some((p) => String(p.user) === String(req.user._id));
    if (!isOwner && !isParticipant && req.user.accountRole !== 'ADMIN') {
      return sendError(res, 403, 'Unauthorized');
    }

    await DualCamSession.updateMany(
      { interviewId, status: { $in: ['PENDING', 'ACTIVE', 'DISCONNECTED'] } },
      { $set: { status: 'REVOKED', revokedAt: new Date(), revokedReason: 'MANUAL_REVOKE' } }
    );

    const activeDualCams = req.app.get('activeDualCams');
    const io = req.app.get('io');
    const sId = String(interviewId);
    await revokeDualCamInterview(sId, io, 'Dual-camera pairing session was revoked.');
    if (activeDualCams) {
      activeDualCams.delete(sId);
      if (interview.roomCode) activeDualCams.delete(String(interview.roomCode).toUpperCase());
    }
    if (io) {
      io.to(sId).emit('dual-camera:status', { connected: false, interviewId: sId });
      if (interview.roomCode) {
        io.to(String(interview.roomCode).toUpperCase()).emit('dual-camera:status', { connected: false, interviewId: sId });
      }
    }

    return sendSuccess(res, 200, 'Dual-camera pairing sessions revoked', { revoked: true });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const getDualCamIceServers = async (req, res) => {
  try {
    const pairingToken = req.body?.pairingToken || req.headers.authorization?.split(' ')[1];
    if (!pairingToken) {
      return sendError(res, 401, 'Pairing token is required');
    }

    let decoded;
    try {
      decoded = verifyToken(pairingToken);
    } catch {
      return sendError(res, 401, 'Invalid or expired pairing token');
    }

    const pairedStudentId = decoded?.studentId || decoded?.candidateId;
    if (decoded?.type !== 'DUAL_CAM_PAIRING' || !decoded?.jti || !pairedStudentId || !decoded?.interviewId) {
      return sendError(res, 401, 'Invalid pairing token claims');
    }

    const session = await DualCamSession.findOne({ jti: decoded.jti }).lean();
    if (!session || session.revokedAt || session.status === 'REVOKED' || session.expiresAt <= new Date()) {
      return sendError(res, 401, 'Pairing session is revoked or expired');
    }

    return sendSuccess(res, 200, 'Dual-camera ICE configuration retrieved', {
      iceServers: buildIceServersForUser(String(pairedStudentId)).iceServers
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

const recordMonitoringHeartbeat = async (req, res) => {
  try {
    const { interviewId, monitoringStatus, cameraConnected, failureReason, elapsedSeconds } = req.body;
    if (!interviewId || !mongoose.Types.ObjectId.isValid(interviewId)) {
      return sendError(res, 400, 'Valid interviewId is required');
    }

    const interview = await Interview.findById(interviewId);
    if (!interview) return sendError(res, 404, 'Interview not found');

    const isStudentParticipant = (interview.participants || []).some(
      (p) => String(p.user) === String(req.user._id) && p.role === 'STUDENT'
    );
    if (req.user.accountRole !== 'STUDENT' || !isStudentParticipant) {
      return sendError(res, 403, 'Only the enrolled interview candidate can update monitoring status.');
    }
    if (isTerminalStatus(interview.status)) {
      return sendError(res, 409, 'Interview has already concluded.');
    }

    const now = new Date();
    const prev = interview.proctoringSession || {};
    const startedAt = prev.monitoringStartedAt || (monitoringStatus === 'ACTIVE' ? now : null);

    let monitoringDuration = Number(prev.monitoringDuration || 0);
    if (monitoringStatus === 'ACTIVE' && prev.lastHeartbeatAt) {
      const deltaSec = Math.max(0, Math.min(60, Math.round((now.getTime() - new Date(prev.lastHeartbeatAt).getTime()) / 1000)));
      monitoringDuration += deltaSec;
    } else if (typeof elapsedSeconds === 'number' && Number.isFinite(elapsedSeconds) && elapsedSeconds > monitoringDuration) {
      monitoringDuration = Math.round(elapsedSeconds);
    }

    let interruptionCount = Number(prev.interruptionCount || 0);
    if (prev.monitoringStatus === 'ACTIVE' && (monitoringStatus === 'DISCONNECTED' || monitoringStatus === 'FAILED')) {
      interruptionCount += 1;
    }

    let coverage = prev.monitoringCoverage ?? null;
    if (interview.startedAt) {
      const interviewElapsedSec = Math.max(1, Math.round((now.getTime() - new Date(interview.startedAt).getTime()) / 1000));
      coverage = Math.max(0, Math.min(100, Math.round((monitoringDuration / interviewElapsedSec) * 100)));
    }

    interview.proctoringSession = {
      monitoringStatus: monitoringStatus || prev.monitoringStatus || 'ACTIVE',
      monitoringStartedAt: startedAt,
      monitoringEndedAt: monitoringStatus === 'COMPLETED' ? now : (prev.monitoringEndedAt || null),
      lastHeartbeatAt: now,
      monitoringDuration,
      cameraConnected: cameraConnected !== undefined ? Boolean(cameraConnected) : Boolean(prev.cameraConnected),
      monitoringCoverage: coverage,
      interruptionCount,
      failureReason: failureReason ? String(failureReason).slice(0, 300) : (prev.failureReason || '')
    };

    await interview.save();

    return sendSuccess(res, 200, 'Monitoring heartbeat recorded', {
      proctoringSession: interview.proctoringSession
    });
  } catch (error) {
    return sendError(res, 500, error.message);
  }
};

module.exports = {
  logViolation,
  getInterviewViolations,
  reviewViolation,
  recordMonitoringHeartbeat,
  generateDualCamToken,
  getDualCamStatus,
  revokeDualCamSessions,
  getDualCamIceServers
};
