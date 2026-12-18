const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const { io: ioClient } = require('socket.io-client');

process.env.REDIS_ENABLED = 'true';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379';
process.env.REDIS_STRICT = 'true';
process.env.NODE_ENV = 'test';

const { createApp, buildOriginChecker } = require('../src/app');
const { attachSocketGateway } = require('../src/sockets');
const { initRedis, closeRedis, getPrimaryRedisClient } = require('../src/integrations/redis/redis.client');
const roomState = require('../src/modules/collaboration/room-state.service');
const workspacePersistence = require('../src/modules/collaboration/workspace-persistence.service');
const lifecycle = require('../src/modules/interviews/lifecycle.service');
const { buildAndSaveReport } = require('../src/modules/interviews/report.service');
const { processJobPayload, reconcilePendingJobs } = require('../src/workers/interview.worker');
const { generateToken } = require('../src/shared/utils/jwt.utils');
const User = require('../src/modules/auth/auth.model');
const Interview = require('../src/modules/interviews/interview.model');
const InterviewReport = require('../src/modules/interviews/report.model');
const SystemDesign = require('../src/modules/interviews/systemDesign.model');

const TEST_DB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai_v41_test';

function connectSocket(url, token) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false
    });
    const timer = setTimeout(() => {
      client.disconnect();
      reject(new Error('Socket connect timed out'));
    }, 4000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      client.disconnect();
      reject(err);
    });
  });
}

function emitAck(socket, event, payload, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timed out for event ${event}`)), timeoutMs);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

test('IntervAI V4.1 Durable Finalization, Recovery After Outages, Transition Mutual Exclusion & System Design Concurrency', async (t) => {
  try {
    await mongoose.connect(TEST_DB_URI, { serverSelectionTimeoutMS: 2500 });
    await initRedis();
  } catch (err) {
    t.skip(`BLOCKED: Isolated MongoDB or Redis unavailable (${err.message})`);
    return;
  }

  let io;
  let httpServer;
  const createdRoomCodes = [];

  try {
    const staleV41Interviews = await Interview.find({ title: /^V41-TEST-/ }).select('_id').lean();
    const staleIds = staleV41Interviews.map((d) => d._id);
    if (staleIds.length > 0) {
      await Promise.all([
        InterviewReport.deleteMany({ interviewId: { $in: staleIds } }),
        SystemDesign.deleteMany({ interviewId: { $in: staleIds } }),
        Interview.deleteMany({ _id: { $in: staleIds } })
      ]);
    }
    await User.deleteMany({ email: /@v41test\.test$/ });
    await SystemDesign.syncIndexes().catch(() => {});

    const companyUser = await User.create({
      fullName: 'V41 Company',
      email: 'comp@v41test.test',
      passwordHash: '$2b$10$dummyhashfordurabilitytestingonly1234567890abcdef',
      accountRole: 'COMPANY',
      isEmailVerified: true
    });
    const studentUser = await User.create({
      fullName: 'V41 Candidate',
      email: 'cand@v41test.test',
      passwordHash: '$2b$10$dummyhashfordurabilitytestingonly1234567890abcdef',
      accountRole: 'STUDENT',
      isEmailVerified: true
    });

    const app = createApp();
    httpServer = http.createServer(app);
    io = await attachSocketGateway({
      server: httpServer,
      isAllowedOrigin: buildOriginChecker(),
      app
    });
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

    await t.test('1. Prolonged MongoDB outage retains Redis workspace, defers report, blocks post-finalization edits, and recovers cleanly', async () => {
      const roomCode = `V41DUR${Date.now().toString().slice(-4)}`;
      createdRoomCodes.push(roomCode);

      const interview = await Interview.create({
        title: `V41-TEST-Durable-${Date.now()}`,
        createdBy: companyUser._id,
        companyName: 'V41 Corp',
        role: 'Backend Engineer',
        skills: ['Node.js', 'Redis'],
        roomCode,
        status: 'ACTIVE',
        startedAt: new Date(Date.now() - 60000),
        expectedEndsAt: new Date(Date.now() + 3600000),
        participants: [
          { user: companyUser._id, role: 'INTERVIEWER' },
          { user: studentUser._id, role: 'STUDENT' }
        ]
      });

      const compSock = await connectSocket(baseUrl, generateToken({ id: companyUser._id, role: companyUser.accountRole, tv: 0 }));
      const candSock = await connectSocket(baseUrl, generateToken({ id: studentUser._id, role: studentUser.accountRole, tv: 0 }));

      try {
        await Promise.all([
          new Promise((res) => {
            compSock.once('room-state', res);
            compSock.emit('join-room', { roomId: roomCode, role: 'COMPANY' });
          }),
          new Promise((res) => {
            candSock.once('room-state', res);
            candSock.emit('join-room', { roomId: roomCode, role: 'STUDENT' });
          })
        ]);

        // Grant token and write live code + system design updates to Redis
        const grantAck = await emitAck(compSock, 'coding:token:grant', {
          roomId: roomCode,
          targetUserId: String(studentUser._id),
          targetUserName: studentUser.fullName,
          targetSocketId: candSock.id
        });
        assert.equal(grantAck.ok, true);

        const codeAck = await emitAck(candSock, 'code-change', {
          roomId: roomCode,
          code: 'const durableResult = 42;',
          language: 'javascript',
          version: 0
        });
        assert.equal(codeAck.ok, true);
        assert.equal(codeAck.version, 1);

        const designAck = await emitAck(candSock, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: 'n1', type: 'SERVICE', label: 'Durable API', x: 10, y: 20 }],
          edges: [],
          diagramNotes: 'Durable notes',
          canvasVersion: 0
        });
        assert.equal(designAck.ok, true);
        assert.equal(designAck.canvasVersion, 1);

        // Update Redis directly with newer state simulating un-flushed edits during transient DB hitch
        const latestCodeAck = await emitAck(candSock, 'code-change', {
          roomId: roomCode,
          code: 'const durableResult = 84; // unsaved in mongo',
          language: 'typescript',
          version: 1
        });
        assert.equal(latestCodeAck.ok, true);
        assert.equal(latestCodeAck.version, 2);

        const latestDesignAck = await emitAck(candSock, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: 'n1', type: 'CACHE', label: 'Durable Redis Cache', x: 30, y: 40 }],
          edges: [],
          diagramNotes: 'Updated canvas v2',
          canvasVersion: 1
        });
        assert.equal(latestDesignAck.ok, true);
        assert.equal(latestDesignAck.canvasVersion, 2);

        // Simulate prolonged MongoDB failure ONLY on flush writes AFTER status transition commits
        const origInterviewUpdateOne = Interview.updateOne.bind(Interview);
        const origDesignFindOneAndUpdate = SystemDesign.findOneAndUpdate.bind(SystemDesign);
        let flushEnqueued = [];

        Interview.updateOne = async (...args) => {
          const updateDoc = args[1] || {};
          if (updateDoc.$set && 'workspaceSnapshot.code' in updateDoc.$set) {
            throw new Error('MongoNetworkError: simulated write failure during flush');
          }
          return origInterviewUpdateOne(...args);
        };
        SystemDesign.findOneAndUpdate = async () => {
          throw new Error('MongoNetworkError: simulated canvas write failure');
        };

        let compRes;
        try {
          compRes = await lifecycle.completeInterviewAtomic({
            interviewId: interview._id,
            user: companyUser,
            io,
            enqueueWorkspaceFlush: async (id, opts) => {
              flushEnqueued.push({ id: String(id), opts });
              return { queued: true, mode: 'test-spy' };
            },
            enqueueReport: async () => ({ queued: true })
          });
        } finally {
          Interview.updateOne = origInterviewUpdateOne;
          SystemDesign.findOneAndUpdate = origDesignFindOneAndUpdate;
        }

        assert.equal(compRes.flushStatus, 'FAILED');
        assert.equal(compRes.report, null, 'Report must NOT be generated when workspace flush failed');
        assert.equal(flushEnqueued.length, 1, 'Recovery flush job must be queued');

        const persistedPending = await Interview.findById(interview._id).lean();
        assert.equal(persistedPending.status, 'COMPLETED');
        assert.equal(persistedPending.workspaceFlushPending, true);
        assert.equal(persistedPending.reportPending, true);
        assert.ok(persistedPending.workspaceFlushError.includes('simulated write failure'));

        // Premature report generation must be blocked while workspaceFlushPending=true
        await assert.rejects(
          () => buildAndSaveReport(persistedPending),
          (err) => err.code === 'WORKSPACE_FLUSH_PENDING' && err.statusCode === 409
        );
        const reportDuringOutage = await InterviewReport.findOne({ interviewId: interview._id }).lean();
        assert.equal(reportDuringOutage, null);

        // Redis workspace MUST be preserved and finalized
        const retainedState = await roomState.getRoomState(roomCode);
        assert.equal(retainedState.finalized, true);
        assert.equal(retainedState.code, 'const durableResult = 84; // unsaved in mongo');
        assert.equal(retainedState.codeVersion, 2);
        assert.equal(retainedState.language, 'typescript');
        assert.equal(retainedState.canvasVersion, 2);
        assert.equal(retainedState.systemDesign.nodes[0].label, 'Durable Redis Cache');

        // Post-finalization socket writes & in-flight boundary mutations must be rejected cleanly
        const postCodeAck = await emitAck(candSock, 'code-change', {
          roomId: roomCode,
          code: 'const tampered = true;',
          language: 'javascript',
          version: 2
        });
        assert.equal(postCodeAck.ok, false);
        assert.ok(['INTERVIEW_ENDED', 'ROOM_FINALIZED'].includes(postCodeAck.code));

        const postDesignAck = await emitAck(candSock, 'system-design:change', {
          roomId: roomCode,
          nodes: [{ id: 'bad', type: 'SERVICE', label: 'Tampered', x: 0, y: 0 }],
          edges: [],
          canvasVersion: 2
        });
        assert.equal(postDesignAck.ok, false);
        assert.ok(['INTERVIEW_ENDED', 'ROOM_FINALIZED'].includes(postDesignAck.code));

        // Direct Lua boundary protection even for an in-flight call that passed authz pre-transition
        const inFlightCode = await roomState.updateCodeState(roomCode, {
          code: 'const inflightTamper = true;',
          language: 'javascript',
          clientVersion: 2,
          actorUserId: String(studentUser._id),
          actorSocketId: candSock.id,
          enforceTokenOwnership: true
        });
        assert.equal(inFlightCode.finalized, true);
        assert.equal(inFlightCode.reason, 'ROOM_FINALIZED');

        const inFlightDesign = await roomState.updateSystemDesignState(
          roomCode,
          { nodes: [{ id: 'bad', type: 'SERVICE', label: 'Tampered', x: 0, y: 0 }], edges: [] },
          { clientCanvasVersion: 2 }
        );
        assert.equal(inFlightDesign.finalized, true);
        assert.equal(inFlightDesign.reason, 'ROOM_FINALIZED');

        await assert.rejects(
          () =>
            roomState.setTokenAtomic(roomCode, {
              holderUserId: String(companyUser._id),
              holderSocketId: compSock.id
            }),
          (err) => err.code === 'ROOM_FINALIZED'
        );

        const stillRetained = await roomState.getRoomState(roomCode);
        assert.equal(stillRetained.code, 'const durableResult = 84; // unsaved in mongo');
        assert.equal(stillRetained.canvasVersion, 2);

        // Simulate worker / backend recovery after MongoDB comes back online
        const recSummary = await reconcilePendingJobs({ io });
        assert.ok(recSummary.flushesRecovered >= 1, 'Pending workspace flush must be recovered');

        // Now Redis is cleared, Mongo has latest workspace, workspaceFlushPending=false, and report is complete
        const postRecoveryRedis = await roomState.getRoomState(roomCode);
        assert.equal(postRecoveryRedis.code, null);
        assert.equal(postRecoveryRedis.systemDesign, null);

        const recoveredInterview = await Interview.findById(interview._id).lean();
        assert.equal(recoveredInterview.workspaceFlushPending, false);
        assert.equal(recoveredInterview.workspaceFlushError, null);
        assert.ok(recoveredInterview.workspaceFlushedAt);
        assert.equal(recoveredInterview.workspaceSnapshot.code, 'const durableResult = 84; // unsaved in mongo');
        assert.equal(recoveredInterview.workspaceSnapshot.version, 2);
        assert.equal(recoveredInterview.reportPending, false);

        const recoveredDesign = await SystemDesign.findOne({ interviewId: interview._id }).lean();
        assert.equal(recoveredDesign.canvasVersion, 2);
        assert.equal(recoveredDesign.nodes[0].label, 'Durable Redis Cache');

        const recoveredReport = await InterviewReport.findOne({ interviewId: interview._id }).lean();
        assert.ok(recoveredReport, 'InterviewReport must be generated once workspace flush succeeds');

        // Idempotent repeat completion does not duplicate or overwrite
        const secondComp = await lifecycle.completeInterviewAtomic({
          interviewId: interview._id,
          user: companyUser,
          io
        });
        assert.equal(secondComp.alreadyCompleted, true);
      } finally {
        compSock.disconnect();
        candSock.disconnect();
      }
    });

    await t.test('2. Automatic expiration retains Redis workspace on Redis read failure and recovers later', async () => {
      const roomCode = `V41EXP${Date.now().toString().slice(-4)}`;
      createdRoomCodes.push(roomCode);

      const interview = await Interview.create({
        title: `V41-TEST-Expire-${Date.now()}`,
        createdBy: companyUser._id,
        companyName: 'V41 Corp',
        role: 'SRE',
        roomCode,
        status: 'ACTIVE',
        startedAt: new Date(Date.now() - 120000),
        expectedEndsAt: new Date(Date.now() - 5000),
        participants: [{ user: companyUser._id, role: 'INTERVIEWER' }]
      });

      const tok = await roomState.ensureDefaultToken(roomCode, {
        userId: String(companyUser._id),
        userName: companyUser.fullName,
        socketId: 'sock-exp-1'
      });
      assert.ok(tok);
      const upd = await roomState.updateCodeState(roomCode, {
        code: 'const autoExpiredCode = 99;',
        language: 'javascript',
        clientVersion: 0,
        actorUserId: String(companyUser._id),
        actorSocketId: 'sock-exp-1',
        enforceTokenOwnership: true
      });
      assert.equal(upd.codeVersion, 1);

      // Force Redis hgetall failure during initial expiration flush
      const client = getPrimaryRedisClient();
      const origHgetall = client.hgetall.bind(client);
      client.hgetall = async () => {
        throw new Error('READONLY Redis transient read outage');
      };

      let expRes;
      try {
        expRes = await lifecycle.expireInterviewIfPastDeadline(interview._id, {
          enqueueWorkspaceFlush: async () => ({ queued: true })
        });
      } finally {
        client.hgetall = origHgetall;
      }

      assert.equal(expRes.flushStatus, 'FAILED');
      assert.equal(expRes.report, null);

      const afterOutageRedis = await roomState.getRoomState(roomCode);
      assert.equal(afterOutageRedis.finalized, true);
      assert.equal(afterOutageRedis.code, 'const autoExpiredCode = 99;');

      const flushJobRes = await processJobPayload('workspace:flush', { interviewId: String(interview._id) });
      assert.equal(flushJobRes.flushResult.status, 'FLUSHED');
      assert.equal(flushJobRes.cleared, true);
      assert.ok(flushJobRes.report);

      const postFlushInterview = await Interview.findById(interview._id).lean();
      assert.equal(postFlushInterview.workspaceFlushPending, false);
      assert.equal(postFlushInterview.workspaceSnapshot.code, 'const autoExpiredCode = 99;');

      const postFlushRedis = await roomState.getRoomState(roomCode);
      assert.equal(postFlushRedis.code, null);
    });

    await t.test('3. Concurrent completion, cancellation, and expiration transitions are mutually exclusive', async () => {
      const roomCode = `V41MUT${Date.now().toString().slice(-4)}`;
      createdRoomCodes.push(roomCode);

      const interview = await Interview.create({
        title: `V41-TEST-Race-${Date.now()}`,
        createdBy: companyUser._id,
        companyName: 'V41 Corp',
        role: 'Architect',
        roomCode,
        status: 'ACTIVE',
        startedAt: new Date(Date.now() - 120000),
        expectedEndsAt: new Date(Date.now() - 1000),
        participants: [{ user: companyUser._id, role: 'INTERVIEWER' }]
      });

      const [rComplete, rCancel, rExpire] = await Promise.allSettled([
        lifecycle.completeInterviewAtomic({ interviewId: interview._id, user: companyUser }),
        lifecycle.cancelInterviewAtomic({ interviewId: interview._id, user: companyUser }),
        lifecycle.expireInterviewIfPastDeadline(interview._id)
      ]);

      const finalDoc = await Interview.findById(interview._id).lean();
      assert.ok(['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(finalDoc.status));

      // Verify winners vs conflicts match the actual winning status
      if (finalDoc.status === 'COMPLETED') {
        assert.equal(rComplete.status, 'fulfilled');
        assert.equal(rCancel.status, 'rejected');
        assert.equal(rCancel.reason.statusCode, 409);
        assert.equal(rExpire.status, 'fulfilled');
        assert.equal(rExpire.value, null);
      } else if (finalDoc.status === 'CANCELLED') {
        assert.equal(rCancel.status, 'fulfilled');
        assert.equal(rComplete.status, 'rejected');
        assert.equal(rComplete.reason.statusCode, 409);
        assert.equal(rExpire.status, 'fulfilled');
        assert.equal(rExpire.value, null);
      } else if (finalDoc.status === 'EXPIRED') {
        assert.equal(rExpire.status, 'fulfilled');
        assert.ok(rExpire.value);
        assert.equal(rComplete.status, 'rejected');
        assert.equal(rComplete.reason.statusCode, 409);
        assert.equal(rCancel.status, 'rejected');
        assert.equal(rCancel.reason.statusCode, 409);
      }

      // Subsequent opposing transitions must also reject and never overwrite finalDoc.status
      if (finalDoc.status !== 'CANCELLED') {
        await assert.rejects(
          () => lifecycle.cancelInterviewAtomic({ interviewId: interview._id, user: companyUser }),
          (err) => err.statusCode === 409
        );
      }
      if (finalDoc.status !== 'COMPLETED') {
        await assert.rejects(
          () => lifecycle.completeInterviewAtomic({ interviewId: interview._id, user: companyUser }),
          (err) => err.statusCode === 409
        );
      }
      const unchangedDoc = await Interview.findById(interview._id).lean();
      assert.equal(unchangedDoc.status, finalDoc.status);
    });

    await t.test('4. persistSystemDesignWithRetry handles concurrent initial creation (E11000) without losing newest version', async () => {
      const roomCode = `V41DES${Date.now().toString().slice(-4)}`;
      createdRoomCodes.push(roomCode);

      const interview = await Interview.create({
        title: `V41-TEST-Design-${Date.now()}`,
        createdBy: companyUser._id,
        companyName: 'V41 Corp',
        role: 'Principal Engineer',
        roomCode,
        status: 'ACTIVE',
        participants: [{ user: companyUser._id, role: 'INTERVIEWER' }]
      });

      // Concurrent initial creation of v1, v3, v2
      const results = await Promise.all([
        workspacePersistence.persistSystemDesignWithRetry({
          interviewId: interview._id,
          nodes: [{ id: 'n1', type: 'SERVICE', label: 'v1-init', x: 1, y: 1 }],
          edges: [],
          diagramNotes: 'v1',
          canvasVersion: 1
        }),
        workspacePersistence.persistSystemDesignWithRetry({
          interviewId: interview._id,
          nodes: [{ id: 'n3', type: 'SERVICE', label: 'v3-newest', x: 3, y: 3 }],
          edges: [],
          diagramNotes: 'v3',
          canvasVersion: 3
        }),
        workspacePersistence.persistSystemDesignWithRetry({
          interviewId: interview._id,
          nodes: [{ id: 'n2', type: 'SERVICE', label: 'v2-mid', x: 2, y: 2 }],
          edges: [],
          diagramNotes: 'v2',
          canvasVersion: 2
        })
      ]);

      assert.equal(results.every((r) => r && (r.persisted || r.superseded)), true);

      const docs = await SystemDesign.find({ interviewId: interview._id }).lean();
      assert.equal(docs.length, 1);
      assert.equal(docs[0].canvasVersion, 3);
      assert.equal(docs[0].nodes[0].label, 'v3-newest');

      // Delayed out-of-order stale version must never overwrite v3
      const staleRes = await workspacePersistence.persistSystemDesignWithRetry({
        interviewId: interview._id,
        nodes: [{ id: 'n1-late', type: 'SERVICE', label: 'v2-late', x: 0, y: 0 }],
        edges: [],
        diagramNotes: 'late',
        canvasVersion: 2
      });
      assert.equal(staleRes.superseded, true);

      // Simulate explicit E11000 collision where initial lookup misses twice (outer & locked) before concurrent create finishes
      const origFindOneAndUpdate = SystemDesign.findOneAndUpdate.bind(SystemDesign);
      const origFindOne = SystemDesign.findOne.bind(SystemDesign);
      let injectedUpdateMiss = 0;
      let injectedFindMiss = 0;
      SystemDesign.findOneAndUpdate = async (...args) => {
        if (injectedUpdateMiss < 2) {
          injectedUpdateMiss += 1;
          return null;
        }
        return origFindOneAndUpdate(...args);
      };
      SystemDesign.findOne = (...args) => {
        if (injectedFindMiss < 2) {
          injectedFindMiss += 1;
          return {
            select: () => ({
              lean: async () => null
            })
          };
        }
        return origFindOne(...args);
      };

      let v4Res;
      try {
        v4Res = await workspacePersistence.persistSystemDesignWithRetry({
          interviewId: interview._id,
          nodes: [{ id: 'n4', type: 'DATABASE', label: 'v4-after-11000', x: 4, y: 4 }],
          edges: [],
          diagramNotes: 'v4',
          canvasVersion: 4
        });
      } finally {
        SystemDesign.findOneAndUpdate = origFindOneAndUpdate;
        SystemDesign.findOne = origFindOne;
      }

      assert.equal(v4Res.persisted, true);
      assert.equal(v4Res.version, 4);

      const finalDesign = await SystemDesign.findOne({ interviewId: interview._id }).lean();
      assert.equal(finalDesign.canvasVersion, 4);
      assert.equal(finalDesign.nodes[0].label, 'v4-after-11000');
    });
  } finally {
    for (const rc of createdRoomCodes) {
      await roomState.clearRoom(rc).catch(() => {});
    }
    const createdV41Interviews = await Interview.find({ title: /^V41-TEST-/ }).select('_id').lean().catch(() => []);
    const createdIds = createdV41Interviews.map((d) => d._id);
    await Promise.all([
      User.deleteMany({ email: /@v41test\.test$/ }).catch(() => {}),
      ...(createdIds.length > 0
        ? [
            InterviewReport.deleteMany({ interviewId: { $in: createdIds } }).catch(() => {}),
            SystemDesign.deleteMany({ interviewId: { $in: createdIds } }).catch(() => {}),
            Interview.deleteMany({ _id: { $in: createdIds } }).catch(() => {})
          ]
        : [])
    ]);
    if (io) {
      await new Promise((resolve) => io.close(resolve)).catch(() => {});
    }
    if (httpServer && httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve)).catch(() => {});
    }
    await closeRedis().catch(() => {});
    await mongoose.disconnect().catch(() => {});
  }
});
