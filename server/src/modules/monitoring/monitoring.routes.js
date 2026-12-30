const express = require('express');
const router = express.Router();
const { z } = require('zod');
const {
  logViolation,
  getInterviewViolations,
  reviewViolation,
  recordMonitoringHeartbeat,
  generateDualCamToken,
  getDualCamStatus,
  revokeDualCamSessions,
  getDualCamIceServers
} = require('./monitoring.controller');
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const { validateBody } = require('../../shared/validation/validate.middleware');

router.post('/dual-camera/ice-servers', getDualCamIceServers);
router.use(authMiddleware);

const logViolationSchema = z.object({
  interviewId: z.string().min(1),
  violationType: z.string().min(1).max(64),
  metadata: z.record(z.any()).optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional()
});

const reviewViolationSchema = z.object({
  reviewStatus: z.enum(['UNREVIEWED', 'CONFIRMED', 'DISMISSED']),
  reviewNote: z.string().max(500).optional()
});

const dualCamTokenSchema = z.object({
  interviewId: z.string().min(1),
  renew: z.boolean().optional()
});

const heartbeatSchema = z.object({
  interviewId: z.string().min(1),
  monitoringStatus: z.enum(['ACTIVE', 'DISCONNECTED', 'FAILED', 'COMPLETED', 'NOT_MEASURED']).optional(),
  cameraConnected: z.boolean().optional(),
  failureReason: z.string().max(300).optional(),
  elapsedSeconds: z.number().min(0).optional()
});

router.post('/violations', validateBody(logViolationSchema), logViolation);
router.post('/session/heartbeat', validateBody(heartbeatSchema), recordMonitoringHeartbeat);
router.get('/violations/:interviewId', getInterviewViolations);
router.patch('/violations/:id/review', validateBody(reviewViolationSchema), reviewViolation);
router.post('/dual-camera/token', validateBody(dualCamTokenSchema), generateDualCamToken);
router.post('/dual-camera/revoke', validateBody(dualCamTokenSchema), revokeDualCamSessions);
router.get('/dual-camera/status/:interviewId', getDualCamStatus);

module.exports = router;
