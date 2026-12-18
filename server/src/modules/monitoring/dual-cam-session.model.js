const mongoose = require('mongoose');

const dualCamSessionSchema = new mongoose.Schema(
  {
    jti: { type: String, required: true, unique: true, index: true },
    interviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'Interview', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    roomCode: { type: String, required: true, uppercase: true },
    status: {
      type: String,
      enum: ['PENDING', 'ACTIVE', 'DISCONNECTED', 'REVOKED', 'EXPIRED'],
      default: 'PENDING',
      index: true
    },
    activeSocketId: { type: String, default: null },
    reconnectTokenHash: { type: String, default: null },
    connectionCount: { type: Number, default: 0 },
    consumedAt: { type: Date, default: null },
    connectedAt: { type: Date, default: null },
    disconnectedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null }
  },
  { timestamps: true }
);

dualCamSessionSchema.index({ interviewId: 1, status: 1 });
dualCamSessionSchema.index({ interviewId: 1, studentId: 1, status: 1 });
dualCamSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.model('DualCamSession', dualCamSessionSchema);
