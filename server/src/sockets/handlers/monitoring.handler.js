const Interview = require('../../modules/interviews/interview.model');
const ViolationLog = require('../../modules/monitoring/violation.model');
const { authorizeInterviewSocketEvent } = require('../middleware/socket-auth.middleware');
const { isActiveStatus } = require('../../modules/interviews/interview.status');

const VIOLATION_TYPE_MAP = {
  TAB_SWITCH_DETECTED: 'TAB_HIDDEN',
  TAB_HIDDEN: 'TAB_HIDDEN',
  NO_FACE: 'NO_FACE',
  CANDIDATE_ABSENT: 'CANDIDATE_ABSENT',
  MULTIPLE_FACES: 'MULTIPLE_FACES',
  MULTIPLE_PEOPLE: 'MULTIPLE_PEOPLE',
  PROHIBITED_OBJECT: 'PROHIBITED_OBJECT',
  PHONE_DETECTED: 'PROHIBITED_OBJECT',
  LOOKING_AWAY: 'LOOKING_AWAY',
  FULLSCREEN_EXIT: 'FULLSCREEN_EXIT',
  COPY: 'COPY',
  PASTE: 'PASTE',
  CAMERA_OFF: 'CAMERA_OFF',
  MIC_OFF: 'MIC_OFF',
  SCREEN_SHARE_STOPPED: 'SCREEN_SHARE_STOPPED',
  DUAL_CAM_DISCONNECTED: 'DUAL_CAM_DISCONNECTED'
};

const VALID_SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

function registerMonitoringHandlers({ io, socket }) {
  socket.on('monitoring:violation', async (rawPayload = {}) => {
    try {
      const { interviewId, violationType, metadata, severity } = rawPayload || {};
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        interviewId,
        allowedRoles: ['STUDENT'],
        requireRoomJoined: true,
        payload: rawPayload
      });

      if (!authz.ok) {
        socket.emit('error-event', { code: authz.code, message: authz.message });
        return;
      }

      const isStudentParticipant = (authz.interview.participants || []).some(
        (p) => String(p.user) === String(socket.user._id) && p.role === 'STUDENT'
      );
      if (!isStudentParticipant || !isActiveStatus(authz.interview.status)) {
        socket.emit('error-event', {
          message: 'Monitoring event was not accepted for this interview.'
        });
        return;
      }

      const normalizedViolationType = VIOLATION_TYPE_MAP[violationType] || 'OTHER';
      const normalizedSeverity = VALID_SEVERITIES.has(severity) ? severity : 'MEDIUM';

      // Deduplicate identical violations emitted within 1.5 seconds
      const recentWindow = new Date(Date.now() - 1500);
      const duplicate = await ViolationLog.findOne({
        interviewId: authz.interview._id,
        studentId: socket.user._id,
        violationType: normalizedViolationType,
        timestamp: { $gte: recentWindow }
      }).lean();

      if (duplicate) {
        return;
      }

      const violationLog = await ViolationLog.create({
        interviewId: authz.interview._id,
        studentId: socket.user._id,
        violationType: normalizedViolationType,
        metadata: metadata && typeof metadata === 'object' ? metadata : {},
        severity: normalizedSeverity
      });

      const totalViolations = await ViolationLog.countDocuments({
        interviewId: authz.interview._id,
        studentId: socket.user._id
      });

      io.to(authz.roomCode).emit('violation-alert', {
        logId: violationLog._id,
        studentId: socket.user._id,
        studentName: socket.user.fullName,
        violationType: normalizedViolationType,
        metadata: violationLog.metadata,
        severity: violationLog.severity,
        reviewStatus: violationLog.reviewStatus || 'UNREVIEWED',
        totalViolations,
        timestamp: violationLog.timestamp
      });
    } catch (err) {
      socket.emit('error-event', { message: 'Failed to record violation log' });
    }
  });

  socket.on('monitoring:heartbeat', async (rawPayload = {}) => {
    try {
      const { interviewId, monitoringStatus, cameraConnected, failureReason, elapsedSeconds } = rawPayload || {};
      const authz = await authorizeInterviewSocketEvent({
        socket,
        io,
        interviewId,
        allowedRoles: ['STUDENT'],
        requireRoomJoined: true,
        payload: rawPayload
      });
      if (!authz.ok || !isActiveStatus(authz.interview.status)) return;

      const interview = await Interview.findById(authz.interview._id);
      if (!interview) return;

      const now = new Date();
      const prev = interview.proctoringSession || {};
      const nextStatus = ['ACTIVE', 'DISCONNECTED', 'FAILED', 'COMPLETED', 'NOT_MEASURED'].includes(monitoringStatus)
        ? monitoringStatus
        : (prev.monitoringStatus || 'ACTIVE');

      let duration = Number(prev.monitoringDuration || 0);
      if (nextStatus === 'ACTIVE' && prev.lastHeartbeatAt) {
        const delta = Math.max(0, Math.min(60, Math.round((now.getTime() - new Date(prev.lastHeartbeatAt).getTime()) / 1000)));
        duration += delta;
      } else if (typeof elapsedSeconds === 'number' && Number.isFinite(elapsedSeconds) && elapsedSeconds > duration) {
        duration = Math.round(elapsedSeconds);
      }

      let interruptions = Number(prev.interruptionCount || 0);
      if (prev.monitoringStatus === 'ACTIVE' && (nextStatus === 'DISCONNECTED' || nextStatus === 'FAILED')) {
        interruptions += 1;
      }

      let coverage = prev.monitoringCoverage ?? null;
      if (interview.startedAt) {
        const interviewElapsed = Math.max(1, Math.round((now.getTime() - new Date(interview.startedAt).getTime()) / 1000));
        coverage = Math.max(0, Math.min(100, Math.round((duration / interviewElapsed) * 100)));
      }

      interview.proctoringSession = {
        monitoringStatus: nextStatus,
        monitoringStartedAt: prev.monitoringStartedAt || (nextStatus === 'ACTIVE' ? now : null),
        monitoringEndedAt: nextStatus === 'COMPLETED' ? now : (prev.monitoringEndedAt || null),
        lastHeartbeatAt: now,
        monitoringDuration: duration,
        cameraConnected: cameraConnected !== undefined ? Boolean(cameraConnected) : Boolean(prev.cameraConnected),
        monitoringCoverage: coverage,
        interruptionCount: interruptions,
        failureReason: failureReason ? String(failureReason).slice(0, 300) : (prev.failureReason || '')
      };
      await interview.save();
    } catch (_) {}
  });
}

module.exports = registerMonitoringHandlers;
