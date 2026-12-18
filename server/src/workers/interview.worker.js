const { Queue, Worker } = require('bullmq');
const mongoose = require('mongoose');
const { getPrimaryRedisClient, isRedisEnabled, store } = require('../integrations/redis/redis.client');
const Interview = require('../modules/interviews/interview.model');
const InterviewReport = require('../modules/interviews/report.model');
const { buildAndSaveReport } = require('../modules/interviews/report.service');
const { normalizeStatus } = require('../modules/interviews/interview.status');
const { Submission: AssessmentSubmission, gradeAssessmentSubmissionById } = require('../modules/assessments.models');
const {
  expireInterviewIfPastDeadline,
  finalizeWorkspaceAndGenerateReport
} = require('../modules/interviews/lifecycle.service');
const logger = require('../shared/utilities/logger');

const QUEUE_NAME = 'intervai-jobs';

let jobQueue = null;
let jobWorker = null;
let fallbackSweepTimer = null;

async function processJobPayload(name, data, context = {}) {
  if (name === 'workspace:flush') {
    const { interviewId, generateReport } = data || {};
    if (!interviewId) return null;
    const interview = await Interview.findById(interviewId);
    if (!interview) return null;
    const status = normalizeStatus(interview.status);
    const shouldGenerateReport =
      typeof generateReport === 'boolean'
        ? generateReport && ['COMPLETED', 'EXPIRED'].includes(status)
        : ['COMPLETED', 'EXPIRED'].includes(status);

    const res = await finalizeWorkspaceAndGenerateReport(interview, {
      ...context,
      generateReport: shouldGenerateReport,
      enqueueWorkspaceFlush,
      enqueueReport: enqueueReportGeneration
    });
    if (res?.flushResult?.status === 'FAILED') {
      const err = new Error(res.flushResult.error || 'Workspace flush retry failed');
      err.code = 'WORKSPACE_FLUSH_FAILED';
      throw err;
    }
    return res;
  }

  if (name === 'report:generate') {
    const { interviewId } = data || {};
    if (!interviewId) return null;
    const releaseLock = await store.acquireLock(`report-gen:${interviewId}`, 30000, { retries: 2 }).catch(() => null);
    try {
      const interview = await Interview.findById(interviewId);
      if (!interview) return null;
      if (interview.workspaceFlushPending) {
        const flushRes = await finalizeWorkspaceAndGenerateReport(interview, {
          ...context,
          generateReport: true,
          enqueueWorkspaceFlush,
          enqueueReport: enqueueReportGeneration
        });
        if (flushRes?.flushResult?.status === 'FAILED') {
          const err = new Error(flushRes.flushResult.error || 'Workspace flush pending before report generation');
          err.code = 'WORKSPACE_FLUSH_PENDING';
          throw err;
        }
        return flushRes.report;
      }
      const report = await buildAndSaveReport(interview);
      await Interview.updateOne({ _id: interview._id }, { $set: { reportPending: false } }).catch(() => {});
      return report;
    } finally {
      if (releaseLock) await releaseLock().catch(() => {});
    }
  }

  if (name === 'interview:expire') {
    const { interviewId } = data || {};
    if (!interviewId) return null;
    return expireInterviewIfPastDeadline(interviewId, {
      ...context,
      enqueueWorkspaceFlush,
      enqueueReport: enqueueReportGeneration
    });
  }

  if (name === 'assessment:grade') {
    const { submissionId } = data || {};
    if (!submissionId) return null;
    return gradeAssessmentSubmissionById(submissionId);
  }

  return null;
}

async function reconcilePendingJobs({ io = null, activeDualCams = null } = {}) {
  if (mongoose.connection.readyState !== 1) return { expired: 0, flushesRecovered: 0, reportsRecovered: 0 };

  let expiredCount = 0;
  let flushesRecovered = 0;
  let reportsRecovered = 0;

  // 1. Expire any interviews past their deadline
  const overdue = await Interview.find({
    status: { $in: ['ACTIVE', 'WAITING', 'CREATED', 'SCHEDULED'] },
    expectedEndsAt: { $lte: new Date() }
  })
    .select('_id')
    .limit(20)
    .lean();

  for (const doc of overdue) {
    const expired = await expireInterviewIfPastDeadline(doc._id, {
      io,
      activeDualCams,
      enqueueWorkspaceFlush,
      enqueueReport: enqueueReportGeneration
    }).catch(() => null);
    if (expired) expiredCount += 1;
  }

  // 2. Recover any finalized interviews with pending durable workspace flushes BEFORE report generation
  const pendingFlushes = await Interview.find({
    status: { $in: ['COMPLETED', 'EXPIRED', 'CANCELLED'] },
    workspaceFlushPending: true
  })
    .select('_id status')
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();

  for (const doc of pendingFlushes) {
    const flushed = await processJobPayload(
      'workspace:flush',
      {
        interviewId: String(doc._id),
        generateReport: ['COMPLETED', 'EXPIRED'].includes(normalizeStatus(doc.status))
      },
      { io, activeDualCams }
    ).catch(() => null);
    if (flushed && flushed.flushResult?.status !== 'FAILED') {
      flushesRecovered += 1;
    }
  }

  // 3. Recover any recently ended interviews whose workspace is durable and missing a persisted InterviewReport
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const ended = await Interview.find({
    status: { $in: ['COMPLETED', 'EXPIRED'] },
    workspaceFlushPending: { $ne: true },
    updatedAt: { $gte: sevenDaysAgo }
  })
    .select('_id')
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();

  if (ended.length > 0) {
    const endedIds = ended.map((d) => d._id);
    const existingReports = await InterviewReport.find({ interviewId: { $in: endedIds } })
      .select('interviewId')
      .lean();
    const reportedSet = new Set(existingReports.map((r) => String(r.interviewId)));
    for (const doc of ended) {
      if (!reportedSet.has(String(doc._id))) {
        const rep = await processJobPayload('report:generate', { interviewId: String(doc._id) }, { io, activeDualCams }).catch(() => null);
        if (rep) reportsRecovered += 1;
      }
    }
  }

  return { expired: expiredCount, flushesRecovered, reportsRecovered };
}

async function reconcileAssessmentSubmissions() {
  if (mongoose.connection.readyState !== 1) return 0;
  const staleThreshold = new Date(Date.now() - 15000);
  const pending = await AssessmentSubmission.find({
    gradedAt: null,
    status: { $in: ['QUEUED', 'JUDGING'] },
    updatedAt: { $lte: staleThreshold }
  })
    .select('_id')
    .limit(20)
    .lean();

  let recovered = 0;
  for (const sub of pending) {
    // Reset claim so stalled JUDGING jobs from a crashed worker can be reclaimed
    await AssessmentSubmission.updateOne(
      { _id: sub._id, gradedAt: null },
      { $set: { status: 'QUEUED', claimToken: null } }
    ).catch(() => {});
    const res = await gradeAssessmentSubmissionById(sub._id).catch(() => null);
    if (res) recovered += 1;
  }
  return recovered;
}

async function initBackgroundWorkers({ io = null, activeDualCams = null } = {}) {
  const redisClient = getPrimaryRedisClient();

  if (isRedisEnabled() && redisClient) {
    try {
      const connection = { url: process.env.REDIS_URL };
      jobQueue = new Queue(QUEUE_NAME, {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 200,
          removeOnFail: 100
        }
      });

      jobWorker = new Worker(
        QUEUE_NAME,
        async (job) => processJobPayload(job.name, job.data, { io, activeDualCams }),
        { connection, concurrency: 5 }
      );

      jobQueue.on('error', (err) => {
        logger.warn('bullmq_queue_error', { message: err.message });
      });

      jobWorker.on('error', (err) => {
        logger.warn('bullmq_worker_error', { message: err.message });
      });

      jobWorker.on('failed', (job, err) => {
        logger.error('bullmq_job_failed', {
          jobId: job?.id,
          jobName: job?.name,
          message: err.message
        });
      });

      logger.info('bullmq_worker_started', { queue: QUEUE_NAME });
    } catch (err) {
      logger.warn('bullmq_init_failed_using_fallback', { message: err.message });
      jobQueue = null;
      jobWorker = null;
    }
  }

  // Reconcile any missed expirations/reports on startup & periodically
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(() => {
      reconcilePendingJobs({ io, activeDualCams }).catch(() => {});
      reconcileAssessmentSubmissions().catch(() => {});
    }, 2000).unref?.();
  }

  if (!fallbackSweepTimer && process.env.NODE_ENV !== 'test') {
    fallbackSweepTimer = setInterval(async () => {
      try {
        await reconcilePendingJobs({ io, activeDualCams });
        await reconcileAssessmentSubmissions();
      } catch (_) {}
    }, 30000);
    fallbackSweepTimer.unref?.();
  }

  return {
    queueActive: Boolean(jobQueue),
    workerActive: Boolean(jobWorker)
  };
}

async function enqueueWorkspaceFlush(interviewId, { generateReport = false } = {}) {
  const idStr = String(interviewId);
  if (jobQueue) {
    const jobId = `flush-${idStr}`;
    const existing = await jobQueue.getJob(jobId).catch(() => null);
    if (existing) {
      const state = await existing.getState().catch(() => '');
      if (state === 'completed' || state === 'failed') {
        await existing.remove().catch(() => {});
      } else {
        return { queued: true, deduplicated: true, mode: 'bullmq' };
      }
    }
    await jobQueue.add(
      'workspace:flush',
      { interviewId: idStr, generateReport: Boolean(generateReport) },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 3000 }
      }
    );
    return { queued: true, mode: 'bullmq' };
  }

  // Bounded in-process async retry fallback when BullMQ queue isn't initialized (e.g. local/test without worker)
  if (process.env.NODE_ENV !== 'test') {
    setImmediate(async () => {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          await processJobPayload('workspace:flush', { interviewId: idStr, generateReport: Boolean(generateReport) });
          return;
        } catch (_) {
          await new Promise((r) => setTimeout(r, attempt * 2000));
        }
      }
    });
  }
  return { queued: true, mode: 'in-process' };
}

async function enqueueReportGeneration(interviewId) {
  const idStr = String(interviewId);
  if (jobQueue) {
    const jobId = `report-${idStr}`;
    const existing = await jobQueue.getJob(jobId).catch(() => null);
    if (existing) {
      const state = await existing.getState().catch(() => '');
      if (state === 'completed' || state === 'failed') {
        await existing.remove().catch(() => {});
      } else {
        return { queued: true, deduplicated: true, mode: 'bullmq' };
      }
    }
    await jobQueue.add(
      'report:generate',
      { interviewId: idStr },
      { jobId }
    );
    return { queued: true, mode: 'bullmq' };
  }

  // In-process async retry fallback
  setImmediate(async () => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await processJobPayload('report:generate', { interviewId: idStr });
        return;
      } catch (_) {
        await new Promise((r) => setTimeout(r, attempt * 1000));
      }
    }
  });
  return { queued: true, mode: 'in-process' };
}

async function scheduleInterviewExpiration(interviewId, expectedEndsAt) {
  if (!expectedEndsAt) return;
  const delayMs = Math.max(0, new Date(expectedEndsAt).getTime() - Date.now());
  const idStr = String(interviewId);

  if (jobQueue) {
    await jobQueue.add(
      'interview:expire',
      { interviewId: idStr },
      {
        delay: delayMs,
        jobId: `expire-${idStr}`
      }
    );
  }
}

async function enqueueAssessmentGrading(submissionId) {
  const idStr = String(submissionId);
  if (jobQueue) {
    const jobId = `grade-${idStr}`;
    const existing = await jobQueue.getJob(jobId).catch(() => null);
    if (existing) {
      const state = await existing.getState().catch(() => '');
      if (state === 'completed' || state === 'failed') {
        await existing.remove().catch(() => {});
      } else {
        return { queued: true, deduplicated: true, mode: 'bullmq' };
      }
    }
    await jobQueue.add(
      'assessment:grade',
      { submissionId: idStr },
      {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 }
      }
    );
    return { queued: true, mode: 'bullmq' };
  }

  setImmediate(() => {
    gradeAssessmentSubmissionById(idStr).catch((err) => {
      logger.error('assessment_inprocess_grade_failed', { submissionId: idStr, message: err?.message });
    });
  });
  return { queued: true, mode: 'in-process' };
}

function getWorkerHealth() {
  return {
    bullmqConfigured: isRedisEnabled(),
    queueReady: Boolean(jobQueue),
    workerReady: Boolean(jobWorker),
    sweeperActive: Boolean(fallbackSweepTimer)
  };
}

async function closeBackgroundWorkers() {
  if (fallbackSweepTimer) {
    clearInterval(fallbackSweepTimer);
    fallbackSweepTimer = null;
  }
  await Promise.all([
    jobWorker ? jobWorker.close().catch(() => {}) : Promise.resolve(),
    jobQueue ? jobQueue.close().catch(() => {}) : Promise.resolve()
  ]);
  jobWorker = null;
  jobQueue = null;
}

module.exports = {
  initBackgroundWorkers,
  processJobPayload,
  reconcilePendingJobs,
  reconcileAssessmentSubmissions,
  enqueueWorkspaceFlush,
  enqueueReportGeneration,
  enqueueAssessmentGrading,
  scheduleInterviewExpiration,
  getWorkerHealth,
  closeBackgroundWorkers
};
