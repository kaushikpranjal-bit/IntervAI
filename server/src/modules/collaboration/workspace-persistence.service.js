const Interview = require('../interviews/interview.model');
const SystemDesign = require('../interviews/systemDesign.model');
const { store } = require('../../integrations/redis/redis.client');
const logger = require('../../shared/utilities/logger');

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withPersistenceRetries(label, meta, fn, maxRetries = DEFAULT_MAX_RETRIES) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      logger.warn(`${label}_retry`, {
        ...meta,
        attempt,
        maxRetries,
        error: err?.message || 'Unknown persistence error'
      });
      if (attempt < maxRetries) {
        await sleep(DEFAULT_BASE_DELAY_MS * attempt);
      }
    }
  }

  logger.error(`${label}_failed`, {
    ...meta,
    error: lastError?.message || 'Unknown persistence error'
  });
  throw lastError;
}

/**
 * Persist authoritative code snapshot to MongoDB with bounded retries and strict
 * monotonic version guard so stale writers can never overwrite newer snapshots.
 */
async function persistCodeSnapshotWithRetry({ interviewId, code, language, codeVersion }) {
  if (!interviewId || typeof codeVersion !== 'number') return null;

  return withPersistenceRetries(
    'workspace_code_persistence',
    { interviewId: String(interviewId), codeVersion },
    () =>
      Interview.updateOne(
        {
          _id: interviewId,
          $or: [
            { 'workspaceSnapshot.version': { $lt: codeVersion } },
            { 'workspaceSnapshot.version': { $exists: false } }
          ]
        },
        {
          $set: {
            'workspaceSnapshot.code': String(code ?? ''),
            'workspaceSnapshot.language': language || 'javascript',
            'workspaceSnapshot.version': codeVersion,
            'workspaceSnapshot.updatedAt': new Date()
          }
        }
      )
  );
}

/**
 * Persist authoritative system design snapshot with bounded retries and true atomic
 * compare-and-retry loop so concurrent initial inserts never lose newer versions.
 */
async function resolveStudentIdForDesign(interviewId, suppliedStudentId) {
  if (suppliedStudentId) return suppliedStudentId;
  const interview = await Interview.findById(interviewId)
    .select('participants createdBy')
    .lean();
  if (!interview) return null;
  const studentParticipant = (interview.participants || []).find((p) => p.role === 'STUDENT');
  return studentParticipant?.user || interview.participants?.[0]?.user || interview.createdBy || null;
}

async function persistSystemDesignWithRetry({
  interviewId,
  studentId = null,
  nodes,
  edges,
  diagramNotes,
  canvasState,
  canvasVersion
}) {
  if (!interviewId || typeof canvasVersion !== 'number') return null;

  const payload = {
    nodes: Array.isArray(nodes) ? nodes : [],
    edges: Array.isArray(edges) ? edges : [],
    diagramNotes: String(diagramNotes || ''),
    canvasState: canvasState && typeof canvasState === 'object' ? canvasState : {},
    canvasVersion
  };

  let resolvedStudentId = studentId || null;

  return withPersistenceRetries(
    'workspace_design_persistence',
    { interviewId: String(interviewId), canvasVersion },
    async () => {
      const MAX_CAS_LOOPS = 6;
      for (let casAttempt = 0; casAttempt < MAX_CAS_LOOPS; casAttempt += 1) {
        // 1. Atomic conditional update ONLY if stored canvasVersion < incoming canvasVersion
        const updated = await SystemDesign.findOneAndUpdate(
          {
            interviewId,
            $or: [
              { canvasVersion: { $lt: canvasVersion } },
              { canvasVersion: { $exists: false } }
            ]
          },
          { $set: payload },
          { new: true }
        );
        if (updated) {
          return { persisted: true, version: canvasVersion };
        }

        // 2. Re-evaluate authoritative version in MongoDB
        const existing = await SystemDesign.findOne({ interviewId })
          .select('canvasVersion')
          .lean();
        if (existing) {
          const authVer = Number(existing.canvasVersion || 0);
          if (authVer >= canvasVersion) {
            return { persisted: false, superseded: true, authoritativeVersion: authVer };
          }
          // Concurrent writer bumped version but still below incoming canvasVersion; retry CAS!
          continue;
        }

        // 3. Document absent: serialize initialization under short lock + handle E11000 cleanly
        const releaseInitLock = await store
          .acquireLock(`design-init:${String(interviewId)}`, 5000, { retries: 8, retryDelayMs: 25 })
          .catch(() => null);
        try {
          // Re-check inside lock before creating absent doc (skip re-check only if our prior attempt hit a miss and lock couldn't be acquired? No - CAS retry handles races)
          const updatedInsideLock = await SystemDesign.findOneAndUpdate(
            {
              interviewId,
              $or: [
                { canvasVersion: { $lt: canvasVersion } },
                { canvasVersion: { $exists: false } }
              ]
            },
            { $set: payload },
            { new: true }
          );
          if (updatedInsideLock) {
            return { persisted: true, version: canvasVersion };
          }
          const existingInsideLock = await SystemDesign.findOne({ interviewId })
            .select('canvasVersion')
            .lean();
          if (existingInsideLock) {
            const authVer = Number(existingInsideLock.canvasVersion || 0);
            if (authVer >= canvasVersion) {
              return { persisted: false, superseded: true, authoritativeVersion: authVer };
            }
            continue;
          }

          if (!resolvedStudentId) {
            resolvedStudentId = await resolveStudentIdForDesign(interviewId, studentId);
          }
          await SystemDesign.create({
            interviewId,
            ...(resolvedStudentId ? { studentId: resolvedStudentId } : {}),
            ...payload
          });
          return { persisted: true, created: true, version: canvasVersion };
        } catch (err) {
          if (err?.code === 11000) {
            logger.info('workspace_design_init_race_retry', {
              interviewId: String(interviewId),
              canvasVersion,
              casAttempt: casAttempt + 1
            });
            continue;
          }
          throw err;
        } finally {
          if (releaseInitLock) await releaseInitLock().catch(() => {});
        }
      }

      const finalErr = new Error(
        `System design CAS persistence exceeded ${MAX_CAS_LOOPS} retries for version ${canvasVersion}`
      );
      finalErr.code = 'DESIGN_CAS_CONTENTION';
      throw finalErr;
    }
  );
}

/**
 * Flushes live authoritative Redis room state to MongoDB right before clearing a room
 * on interview completion or expiration. Explicitly distinguishes FLUSHED, NO_CHANGES,
 * and FAILED so callers NEVER clear Redis state on failed persistence.
 */
async function flushRoomWorkspaceToMongo({ roomCode, interviewId, getRoomStateFn }) {
  if (!roomCode || !interviewId || typeof getRoomStateFn !== 'function') {
    return { status: 'NO_CHANGES', flushed: false, reason: 'MISSING_ARGS' };
  }

  let state;
  try {
    state = await getRoomStateFn(roomCode);
  } catch (err) {
    logger.error('workspace_flush_redis_read_failed', {
      roomCode,
      interviewId: String(interviewId),
      error: err?.message
    });
    return { status: 'FAILED', flushed: false, stage: 'REDIS_READ', error: err?.message || 'Redis read failed' };
  }

  const tasks = [];
  const hasCodeChanges = state?.code !== null && state?.code !== undefined && Number(state.codeVersion) > 0;
  const hasDesignChanges = Boolean(state?.systemDesign) && Number(state.canvasVersion) > 0;

  if (hasCodeChanges) {
    tasks.push(
      persistCodeSnapshotWithRetry({
        interviewId,
        code: state.code,
        language: state.language || 'javascript',
        codeVersion: Number(state.codeVersion)
      })
    );
  }
  if (hasDesignChanges) {
    tasks.push(
      persistSystemDesignWithRetry({
        interviewId,
        nodes: state.systemDesign.nodes,
        edges: state.systemDesign.edges,
        diagramNotes: state.systemDesign.diagramNotes,
        canvasState: state.systemDesign.canvasState,
        canvasVersion: Number(state.canvasVersion)
      })
    );
  }

  if (tasks.length === 0) {
    return { status: 'NO_CHANGES', flushed: false, reason: 'NO_LIVE_UPDATES' };
  }

  try {
    await Promise.all(tasks);
    return {
      status: 'FLUSHED',
      flushed: true,
      codeVersion: hasCodeChanges ? Number(state.codeVersion) : 0,
      canvasVersion: hasDesignChanges ? Number(state.canvasVersion) : 0
    };
  } catch (err) {
    logger.error('workspace_flush_mongo_write_failed', {
      roomCode,
      interviewId: String(interviewId),
      error: err?.message
    });
    return { status: 'FAILED', flushed: false, stage: 'MONGO_WRITE', error: err?.message || 'Mongo write failed' };
  }
}

module.exports = {
  withPersistenceRetries,
  persistCodeSnapshotWithRetry,
  persistSystemDesignWithRetry,
  flushRoomWorkspaceToMongo
};
