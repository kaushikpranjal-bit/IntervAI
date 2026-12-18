const Interview = require('./interview.model');
const InterviewReport = require('./report.model');
const DualCamSession = require('../monitoring/dual-cam-session.model');
const { assertTransition, isActiveStatus, isTerminalStatus, normalizeStatus } = require('./interview.status');
const { buildAndSaveReport } = require('./report.service');
const roomState = require('../collaboration/room-state.service');
const { flushRoomWorkspaceToMongo } = require('../collaboration/workspace-persistence.service');
const { store } = require('../../integrations/redis/redis.client');
const { recordAuditLog } = require('../admin/audit-log.model');
const logger = require('../../shared/utilities/logger');
const { revokeDualCamInterview } = require('../auth/session-revocation.service');

const ACTIVE_OR_PENDING_STATUSES = ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE', 'LIVE', 'IN_PROGRESS', 'DRAFT'];
const COMPLETABLE_STATUSES = ['ACTIVE', 'LIVE', 'IN_PROGRESS'];

function createConflictError(message, code = 'LIFECYCLE_CONFLICT') {
  const err = new Error(message);
  err.statusCode = 409;
  err.code = code;
  return err;
}

function resolveWorkerDispatchers({ enqueueWorkspaceFlush = null, enqueueReport = null } = {}) {
  let flushFn = enqueueWorkspaceFlush;
  let reportFn = enqueueReport;
  if (!flushFn || !reportFn) {
    try {
      // Lazy require avoids circular dependency with interview.worker.js
      const worker = require('../../workers/interview.worker');
      if (!flushFn) flushFn = worker.enqueueWorkspaceFlush;
      if (!reportFn) reportFn = worker.enqueueReportGeneration;
    } catch (_) {}
  }
  return { flushFn, reportFn };
}

/**
 * Idempotently freezes the Redis room, flushes authoritative workspace data to MongoDB,
 * clears Redis ONLY on verified persistence or absence of changes, and conditionally
 * builds the InterviewReport without risking incomplete workspace snapshots.
 */
async function finalizeWorkspaceAndGenerateReport(
  interview,
  {
    io = null,
    generateReport = false,
    enqueueWorkspaceFlush = null,
    enqueueReport = null
  } = {}
) {
  if (!interview?._id) {
    return { flushResult: { status: 'NO_CHANGES' }, cleared: false, report: null, interview: null };
  }

  const interviewIdStr = String(interview._id);
  const { flushFn, reportFn } = resolveWorkerDispatchers({ enqueueWorkspaceFlush, enqueueReport });
  const releaseLock = await store
    .acquireLock(`finalize-flush:${interviewIdStr}`, 15000, { retries: 5, retryDelayMs: 60 })
    .catch(() => null);

  if (!releaseLock) {
    // Another worker is currently finalizing this interview; re-schedule idempotent verification if needed.
    return {
      flushResult: { status: 'CONTENTION', reason: 'FINALIZE_LOCK_HELD' },
      cleared: false,
      report: null,
      deferred: true,
      interview
    };
  }

  try {
    if (interview.roomCode) {
      await roomState.freezeRoomForFinalization(interview.roomCode).catch(() => null);
    }

    let flushResult;
    try {
      flushResult = await flushRoomWorkspaceToMongo({
        roomCode: interview.roomCode,
        interviewId: interview._id,
        getRoomStateFn: roomState.getRoomState
      });
    } catch (flushErr) {
      flushResult = {
        status: 'FAILED',
        stage: 'UNEXPECTED_FLUSH_ERROR',
        error: flushErr?.message || 'Workspace flush failed.'
      };
    }

    if (!flushResult || flushResult.status === 'FAILED') {
      const errMsg = String(flushResult?.error || flushResult?.stage || 'Workspace flush failed').slice(0, 500);
      logger.error('durable_workspace_flush_failed_retaining_redis', {
        interviewId: interviewIdStr,
        roomCode: interview.roomCode,
        stage: flushResult?.stage,
        error: errMsg
      });

      await Interview.updateOne(
        { _id: interview._id },
        {
          $set: {
            workspaceFlushPending: true,
            workspaceFlushError: errMsg,
            ...(generateReport ? { reportPending: true } : {})
          }
        }
      ).catch(() => {});

      if (flushFn) {
        await flushFn(interview._id, { generateReport }).catch(() => {});
      }

      return {
        flushResult: flushResult || { status: 'FAILED', stage: 'UNKNOWN' },
        cleared: false,
        report: null,
        reportDeferred: generateReport,
        interview
      };
    }

    const flushedAt = new Date();
    let durabilityRecorded = false;
    try {
      await Interview.updateOne(
        { _id: interview._id },
        {
          $set: {
            workspaceFlushPending: false,
            workspaceFlushError: null,
            workspaceFlushedAt: flushedAt
          }
        }
      );
      durabilityRecorded = true;
    } catch (markErr) {
      logger.error('workspace_flush_flag_update_failed_retaining_redis', {
        interviewId: interviewIdStr,
        error: markErr?.message
      });
      if (flushFn) {
        await flushFn(interview._id, { generateReport }).catch(() => {});
      }
      return {
        flushResult: {
          status: 'FAILED',
          stage: 'MONGO_DURABILITY_MARKER',
          error: markErr?.message || 'Failed to record workspace flush completion.'
        },
        cleared: false,
        report: null,
        reportDeferred: generateReport,
        interview
      };
    }

    if (durabilityRecorded && interview.roomCode) {
      await roomState.clearRoom(interview.roomCode).catch(() => {});
    }

    let latestInterview = interview;
    try {
      latestInterview = (await Interview.findById(interview._id)) || interview;
    } catch (_) {}

    if (!generateReport) {
      return { flushResult, cleared: true, report: null, interview: latestInterview };
    }

    let report = null;
    try {
      report = await buildAndSaveReport(latestInterview);
      await Interview.updateOne(
        { _id: interview._id },
        { $set: { reportPending: false } }
      ).catch(() => {});
      if (latestInterview) {
        latestInterview.reportPending = false;
      }
    } catch (reportErr) {
      logger.warn('finalization_report_generation_failed', {
        interviewId: interviewIdStr,
        error: reportErr?.message
      });
      await Interview.updateOne(
        { _id: interview._id },
        { $set: { reportPending: true } }
      ).catch(() => {});
      if (reportFn) {
        await reportFn(interview._id).catch(() => {});
      }
    }

    return { flushResult, cleared: true, report, interview: latestInterview };
  } finally {
    await releaseLock().catch(() => {});
  }
}

async function revokeInterviewDualCamSessions(interviewId, roomCode, io, activeDualCams) {
  await DualCamSession.updateMany(
    { interviewId, status: { $in: ['PENDING', 'ACTIVE', 'DISCONNECTED'] } },
    { $set: { status: 'REVOKED', revokedAt: new Date(), revokedReason: 'INTERVIEW_ENDED' } }
  ).catch(() => {});

  const sId = String(interviewId);
  await revokeDualCamInterview(sId, io, 'Interview concluded.');
  if (activeDualCams) {
    activeDualCams.delete(sId);
    if (roomCode) activeDualCams.delete(String(roomCode).toUpperCase());
  }
  if (io) {
    io.to(sId).emit('dual-camera:status', { connected: false, interviewId: sId });
    if (roomCode) {
      io.to(String(roomCode).toUpperCase()).emit('dual-camera:status', { connected: false, interviewId: sId });
    }
  }
}

async function finalizeProctoringSession(interviewId, endedAt = new Date()) {
  try {
    const doc = await Interview.findById(interviewId).select('startedAt proctoringSession').lean();
    if (!doc?.proctoringSession) return;
    const ps = doc.proctoringSession;
    if (ps.monitoringStatus === 'NOT_MEASURED' && !ps.monitoringStartedAt) return;
    const finalStatus = ps.monitoringStatus === 'ACTIVE' ? 'COMPLETED' : ps.monitoringStatus;
    let coverage = ps.monitoringCoverage ?? null;
    if (doc.startedAt) {
      const totalSec = Math.max(1, Math.round((endedAt.getTime() - new Date(doc.startedAt).getTime()) / 1000));
      coverage = Math.max(0, Math.min(100, Math.round(((ps.monitoringDuration || 0) / totalSec) * 100)));
    }
    await Interview.updateOne(
      { _id: interviewId },
      {
        $set: {
          'proctoringSession.monitoringStatus': finalStatus,
          'proctoringSession.monitoringEndedAt': ps.monitoringEndedAt || endedAt,
          'proctoringSession.monitoringCoverage': coverage
        }
      }
    );
  } catch (_) {}
}

async function expireInterviewIfPastDeadline(
  interviewId,
  { io = null, activeDualCams = null, enqueueWorkspaceFlush = null, enqueueReport = null } = {}
) {
  const now = new Date();
  const interview = await Interview.findOneAndUpdate(
    {
      _id: interviewId,
      status: { $in: ACTIVE_OR_PENDING_STATUSES },
      expectedEndsAt: { $lte: now }
    },
    {
      $set: {
        status: 'EXPIRED',
        expiredAt: now,
        workspaceFlushPending: true,
        reportPending: true
      }
    },
    { new: true }
  );

  if (!interview) return null;

  if (interview.roomCode) {
    await roomState.freezeRoomForFinalization(interview.roomCode).catch(() => null);
  }
  await finalizeProctoringSession(interview._id, now);
  await revokeInterviewDualCamSessions(interview._id, interview.roomCode, io, activeDualCams);

  if (io && interview.roomCode) {
    io.to(interview.roomCode).emit('interview:status', {
      status: 'EXPIRED',
      interviewId: interview._id
    });
  }

  const finalRes = await finalizeWorkspaceAndGenerateReport(interview, {
    io,
    generateReport: true,
    enqueueWorkspaceFlush,
    enqueueReport
  });

  await recordAuditLog({
    actorRole: 'SYSTEM',
    action: 'INTERVIEW_AUTO_EXPIRED',
    targetType: 'INTERVIEW',
    targetId: String(interview._id),
    status: 'SUCCESS'
  }).catch(() => {});

  return {
    interview: finalRes.interview || interview,
    report: finalRes.report,
    flushStatus: finalRes.flushResult?.status || null
  };
}

async function startInterviewAtomic({ interviewId, user, io, scheduleExpiration }) {
  const interview = await Interview.findOne({
    _id: interviewId,
    $or: [{ createdBy: user._id }, { 'participants.user': user._id }]
  });
  if (!interview) {
    const err = new Error('Interview not found');
    err.statusCode = 404;
    throw err;
  }

  const isOwner = String(interview.createdBy) === String(user._id);
  const isAdmin = user.accountRole === 'ADMIN';
  if (!isOwner && !isAdmin) {
    const err = new Error('Only the owning company or an admin can start this interview.');
    err.statusCode = 403;
    throw err;
  }

  if (isActiveStatus(interview.status)) {
    return { interview, alreadyActive: true };
  }

  assertTransition(interview.status, 'ACTIVE');

  const startedAt = new Date();
  const durationMs = (Number(interview.durationMinutes) || 60) * 60 * 1000;
  const expectedEndsAt = new Date(startedAt.getTime() + durationMs);

  const updated = await Interview.findOneAndUpdate(
    { _id: interview._id, status: { $in: ['CREATED', 'SCHEDULED', 'WAITING'] } },
    {
      $set: {
        status: 'ACTIVE',
        startedAt,
        expectedEndsAt
      }
    },
    { new: true }
  );

  const finalInterview = updated || (await Interview.findById(interview._id));

  if (io && finalInterview.roomCode) {
    io.to(finalInterview.roomCode).emit('interview:status', {
      status: 'ACTIVE',
      interviewId: finalInterview._id,
      startedAt: finalInterview.startedAt,
      expectedEndsAt: finalInterview.expectedEndsAt
    });
  }

  if (scheduleExpiration) {
    await scheduleExpiration(finalInterview._id, finalInterview.expectedEndsAt);
  }

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'INTERVIEW_STARTED',
    targetType: 'INTERVIEW',
    targetId: String(finalInterview._id),
    status: 'SUCCESS'
  });

  return { interview: finalInterview, alreadyActive: false };
}

async function completeInterviewAtomic({
  interviewId,
  user,
  io,
  activeDualCams,
  enqueueWorkspaceFlush = null,
  enqueueReport = null
}) {
  const interview = await Interview.findOne({
    _id: interviewId,
    $or: [{ createdBy: user._id }, { 'participants.user': user._id }]
  });
  if (!interview) {
    const err = new Error('Interview not found');
    err.statusCode = 404;
    throw err;
  }

  const isOwner = String(interview.createdBy) === String(user._id);
  const isCompany = user.accountRole === 'COMPANY';
  const isAdmin = user.accountRole === 'ADMIN';
  if (!isOwner && !isCompany && !isAdmin) {
    const err = new Error('Only the session creator, owning company, or an admin can complete this interview.');
    err.statusCode = 403;
    throw err;
  }
  if (isCompany && !isOwner && !isAdmin) {
    const err = new Error('Only the owning company or an admin can complete this interview.');
    err.statusCode = 403;
    throw err;
  }

  const currentStatus = normalizeStatus(interview.status);
  if (currentStatus === 'COMPLETED') {
    if (interview.workspaceFlushPending || interview.reportPending) {
      const recovered = await finalizeWorkspaceAndGenerateReport(interview, {
        io,
        generateReport: true,
        enqueueWorkspaceFlush,
        enqueueReport
      });
      return {
        interview: recovered.interview || interview,
        report: recovered.report,
        flushStatus: recovered.flushResult?.status || null,
        alreadyCompleted: true
      };
    }
    const existingReport = await InterviewReport.findOne({ interviewId: interview._id }).lean();
    return { interview, report: existingReport, flushStatus: 'NO_CHANGES', alreadyCompleted: true };
  }

  if (isTerminalStatus(currentStatus)) {
    throw createConflictError(`Interview cannot move from ${interview.status} to COMPLETED.`);
  }

  assertTransition(interview.status, 'COMPLETED');

  const completedAt = new Date();
  const updated = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      status: { $in: COMPLETABLE_STATUSES }
    },
    {
      $set: {
        status: 'COMPLETED',
        completedAt,
        workspaceFlushPending: true,
        reportPending: true
      }
    },
    { new: true }
  );

  if (!updated) {
    const latest = await Interview.findById(interview._id);
    if (!latest) {
      const err = new Error('Interview not found');
      err.statusCode = 404;
      throw err;
    }
    const latestStatus = normalizeStatus(latest.status);
    if (latestStatus === 'COMPLETED') {
      if (latest.workspaceFlushPending || latest.reportPending) {
        const recovered = await finalizeWorkspaceAndGenerateReport(latest, {
          io,
          generateReport: true,
          enqueueWorkspaceFlush,
          enqueueReport
        });
        return {
          interview: recovered.interview || latest,
          report: recovered.report,
          flushStatus: recovered.flushResult?.status || null,
          alreadyCompleted: true
        };
      }
      const existingReport = await InterviewReport.findOne({ interviewId: latest._id }).lean();
      return { interview: latest, report: existingReport, flushStatus: 'NO_CHANGES', alreadyCompleted: true };
    }
    throw createConflictError(`Interview concurrently transitioned to ${latest.status} and cannot be completed.`);
  }

  if (updated.roomCode) {
    await roomState.freezeRoomForFinalization(updated.roomCode).catch(() => null);
  }
  await finalizeProctoringSession(updated._id, completedAt);
  await revokeInterviewDualCamSessions(updated._id, updated.roomCode, io, activeDualCams);

  if (io && updated.roomCode) {
    io.to(updated.roomCode).emit('interview:status', {
      status: 'COMPLETED',
      interviewId: updated._id
    });
  }

  const finalRes = await finalizeWorkspaceAndGenerateReport(updated, {
    io,
    generateReport: true,
    enqueueWorkspaceFlush,
    enqueueReport
  });

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'INTERVIEW_COMPLETED',
    targetType: 'INTERVIEW',
    targetId: String(updated._id),
    status: 'SUCCESS'
  }).catch(() => {});

  return {
    interview: finalRes.interview || updated,
    report: finalRes.report,
    flushStatus: finalRes.flushResult?.status || null,
    alreadyCompleted: false
  };
}

async function cancelInterviewAtomic({
  interviewId,
  user,
  io = null,
  activeDualCams = null,
  enqueueWorkspaceFlush = null
}) {
  const query = user?.accountRole === 'ADMIN'
    ? { _id: interviewId }
    : { _id: interviewId, createdBy: user._id };
  const interview = await Interview.findOne(query);
  if (!interview) {
    const err = new Error('Interview not found');
    err.statusCode = 404;
    throw err;
  }

  const currentStatus = normalizeStatus(interview.status);
  if (currentStatus === 'CANCELLED') {
    if (interview.workspaceFlushPending) {
      const recovered = await finalizeWorkspaceAndGenerateReport(interview, {
        io,
        generateReport: false,
        enqueueWorkspaceFlush
      });
      return {
        interview: recovered.interview || interview,
        flushStatus: recovered.flushResult?.status || null,
        alreadyCancelled: true
      };
    }
    return { interview, flushStatus: 'NO_CHANGES', alreadyCancelled: true };
  }

  if (isTerminalStatus(currentStatus)) {
    throw createConflictError(`Interview cannot move from ${interview.status} to CANCELLED.`);
  }

  assertTransition(interview.status, 'CANCELLED');

  const cancelledAt = new Date();
  const updated = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      status: { $in: ACTIVE_OR_PENDING_STATUSES }
    },
    {
      $set: {
        status: 'CANCELLED',
        cancelledAt,
        workspaceFlushPending: true
      }
    },
    { new: true }
  );

  if (!updated) {
    const latest = await Interview.findById(interview._id);
    if (!latest) {
      const err = new Error('Interview not found');
      err.statusCode = 404;
      throw err;
    }
    if (normalizeStatus(latest.status) === 'CANCELLED') {
      return { interview: latest, flushStatus: 'NO_CHANGES', alreadyCancelled: true };
    }
    throw createConflictError(`Interview concurrently transitioned to ${latest.status} and cannot be cancelled.`);
  }

  if (updated.roomCode) {
    await roomState.freezeRoomForFinalization(updated.roomCode).catch(() => null);
  }
  await finalizeProctoringSession(updated._id, cancelledAt);
  await revokeInterviewDualCamSessions(updated._id, updated.roomCode, io, activeDualCams);

  if (io && updated.roomCode) {
    io.to(updated.roomCode).emit('interview:status', {
      status: 'CANCELLED',
      interviewId: updated._id
    });
  }

  const finalRes = await finalizeWorkspaceAndGenerateReport(updated, {
    io,
    generateReport: false,
    enqueueWorkspaceFlush
  });

  await recordAuditLog({
    actorId: user._id,
    actorRole: user.accountRole,
    action: 'INTERVIEW_CANCELLED',
    targetType: 'INTERVIEW',
    targetId: String(updated._id),
    status: 'SUCCESS'
  }).catch(() => {});

  return {
    interview: finalRes.interview || updated,
    flushStatus: finalRes.flushResult?.status || null,
    alreadyCancelled: false
  };
}

module.exports = {
  revokeInterviewDualCamSessions,
  finalizeWorkspaceAndGenerateReport,
  expireInterviewIfPastDeadline,
  startInterviewAtomic,
  completeInterviewAtomic,
  cancelInterviewAtomic
};
