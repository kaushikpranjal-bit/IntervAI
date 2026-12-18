const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorRole: { type: String, default: 'SYSTEM' },
    action: { type: String, required: true, index: true },
    targetType: { type: String, default: 'SYSTEM' },
    targetId: { type: String, default: null, index: true },
    status: { type: String, enum: ['SUCCESS', 'DENIED', 'ERROR'], default: 'SUCCESS' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: '' },
    requestId: { type: String, default: '' }
  },
  { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

async function recordAuditLog(entry) {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    return await AuditLog.create(entry);
  } catch (_) {
    return null;
  }
}

module.exports = {
  AuditLog,
  recordAuditLog
};
