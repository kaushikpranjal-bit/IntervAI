const mongoose = require('mongoose');

const violationLogSchema = new mongoose.Schema(
  {
    interviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Interview',
      required: true,
      index: true
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    violationType: {
      type: String,
      enum: [
        'TAB_HIDDEN',
        'FULLSCREEN_EXIT',
        'COPY',
        'PASTE',
        'CAMERA_OFF',
        'MIC_OFF',
        'SCREEN_SHARE_STOPPED',
        'DUAL_CAM_DISCONNECTED',
        'NO_FACE',
        'MULTIPLE_FACES',
        'LOOKING_AWAY',
        'CANDIDATE_ABSENT',
        'MULTIPLE_PEOPLE',
        'PROHIBITED_OBJECT',
        'TAB_SWITCH_DETECTED',
        'OTHER'
      ],
      required: true
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    severity: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'MEDIUM'
    },
    reviewStatus: {
      type: String,
      enum: ['UNREVIEWED', 'CONFIRMED', 'DISMISSED'],
      default: 'UNREVIEWED',
      index: true
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    reviewedAt: {
      type: Date,
      default: null
    },
    reviewNote: {
      type: String,
      default: '',
      maxlength: 500
    },
    timestamp: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

violationLogSchema.index({ interviewId: 1, timestamp: -1 });
violationLogSchema.index({ interviewId: 1, studentId: 1, reviewStatus: 1 });

const ViolationLog = mongoose.model('ViolationLog', violationLogSchema);

module.exports = ViolationLog;
