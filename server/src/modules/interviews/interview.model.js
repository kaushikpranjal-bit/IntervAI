const mongoose = require('mongoose');

const participantSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: {
    type: String,
    enum: ['COMPANY', 'STUDENT', 'CANDIDATE', 'INTERVIEWER'],
    set: (v) => (v === 'CANDIDATE' ? 'STUDENT' : v === 'INTERVIEWER' ? 'COMPANY' : v),
    required: true
  },
  inviteStatus: {
    type: String,
    enum: ['INVITED', 'JOINED', 'DECLINED', 'LEFT', 'ADMITTED'],
    default: 'JOINED'
  },
  joinedAt: {
    type: Date,
    default: Date.now
  },
  leftAt: {
    type: Date,
    default: null
  }
});

const collabRoomSchema = new mongoose.Schema(
  {
    sessionType: { type: String, enum: ['PEER_INTERVIEW', 'GROUP_CODING'] },
    problemSource: { type: String, enum: ['LIBRARY', 'AI', 'PROBLEM_ID', 'CUSTOM', 'DISCUSSION'] },
    evaluationMode: { type: String, enum: ['TESTS', 'NONE'] },
    testCaseSource: { type: String, enum: ['PROBLEM', 'AI', 'MANUAL', 'NONE'] },
    maxParticipants: { type: Number, min: 2, max: 8 },
    discussionTopic: { type: String, maxlength: 200 },
    sourceQuestionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question' },
    // Users the moderator removed; they cannot rejoin this room
    removedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    schemaVersion: { type: Number }
  },
  { _id: false }
);

const interviewSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Interview title is required'],
      trim: true,
      minlength: [3, 'Title must be at least 3 characters'],
      maxlength: [120, 'Title cannot exceed 120 characters']
    },
    description: {
      type: String,
      default: ''
    },
    roomCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    interviewType: {
      type: String,
      enum: ['CODING', 'TECHNICAL', 'HR', 'MIXED', 'SYSTEM_DESIGN', 'RESUME'],
      default: 'TECHNICAL'
    },
    isCodingRoom: {
      type: Boolean,
      default: false
    },
    visibility: {
      type: String,
      enum: ['PRIVATE', 'PUBLIC'],
      default: 'PRIVATE',
      index: true
    },
    // Peer interview identities. Set once (creator + first joiner) and never swapped.
    p2pRoles: {
      interviewerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      candidateUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
    },
    // Collaborative Rooms configuration. Absent on company/AI-mock interviews and on rooms created
    // before Collaborative Rooms existed (see collab-room.config.js for how those are read).
    collabRoom: {
      type: collabRoomSchema,
      default: undefined
    },
    isTemplate: {
      type: Boolean,
      default: false,
      index: true
    },
    templateName: {
      type: String,
      default: ''
    },
    invitedCandidateEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: null
    },
    invitedCandidateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    mockMode: {
      type: String,
      enum: ['DSA', 'CORE_CS', 'DBMS', 'OS', 'CN', 'OOP', 'WEB_DEV', 'PROJECT', 'SYSTEM_DESIGN', 'SQL', 'RESUME', 'HR', 'MIXED'],
      default: undefined
    },
    aiMockConfiguration: {
      mode: { type: String, default: 'MIXED' },
      topics: [{ type: String }],
      durationMinutes: { type: Number, default: 60 },
      counts: {
        mcq: { type: Number, default: 8 },
        theory: { type: Number, default: 3 },
        coding: { type: Number, default: 2 }
      },
      difficulty: { type: String, default: 'ADAPTIVE' },
      language: { type: String, default: 'javascript' },
      followUpDepth: { type: String, enum: ['DISABLED', 'MODERATE', 'DEEP'], default: 'MODERATE' },
      hintsEnabled: { type: Boolean, default: true },
      includeResumeQuestions: { type: Boolean, default: true },
      isAdaptive: { type: Boolean, default: true }
    },
    currentQuestionIndex: {
      type: Number,
      default: 0
    },
    scheduledAt: {
      type: Date,
      default: Date.now
    },
    durationMinutes: {
      type: Number,
      default: 60,
      min: 15,
      max: 180
    },
    status: {
      type: String,
      enum: ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'],
      default: 'CREATED'
    },
    participants: [participantSchema],
    settings: {
      requireFullscreen: { type: Boolean, default: true },
      allowCopyPaste: { type: Boolean, default: false },
      detectTabSwitch: { type: Boolean, default: true },
      enablePrimaryCamera: { type: Boolean, default: true },
      enableMicrophone: { type: Boolean, default: true },
      enableScreenShare: { type: Boolean, default: false },
      enableCvProctoring: { type: Boolean, default: true },
      enableCameraPrototype: { type: Boolean, default: false },
      enableSecondaryCamera: { type: Boolean, default: false },
      maxViolations: { type: Number, default: 3 },
      dataRetentionDays: { type: Number, default: 30 }
    },
    scoringWeights: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    instructions: {
      type: String,
      default: '',
      maxlength: 4000
    },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    companyNotes: { type: String, default: '' },
    resumeConsentGranted: { type: Boolean, default: false },
    studentResume: {
      resumeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Resume', default: null },
      fileId: { type: mongoose.Schema.Types.ObjectId, default: null },
      fileName: { type: String, default: '' },
      fileType: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      fileSize: { type: Number, default: 0 },
      uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      text: { type: String, default: '' },
      name: { type: String, default: '' },
      email: { type: String, default: '' },
      skills: [{ type: String }],
      technologies: [{ type: String }],
      projects: [{ type: String }],
      education: [{ type: String }],
      experience: [{ type: String }],
      aiParsingStatus: {
        type: String,
        enum: ['NOT_RUN', 'COMPLETED', 'FAILED'],
        default: 'NOT_RUN'
      },
      aiParsingMessage: { type: String, default: '' },
      uploadedAt: { type: Date, default: null }
    },
    adaptiveTurns: [{
      question: String,
      normalizedPrompt: { type: String, trim: true },
      candidateAnswer: String,
      turnType: { type: String, enum: ['ANSWER', 'HINT', 'FOLLOW_UP'], default: 'ANSWER' },
      evaluationStatus: {
        type: String,
        enum: ['PENDING', 'COMPLETED', 'FAILED', 'NOT_APPLICABLE'],
        default: 'COMPLETED'
      },
      technicalScore: { type: Number, default: null },
      communicationScore: { type: Number, default: null },
      summary: String,
      evaluationError: { type: String, default: '' },
      createdAt: { type: Date, default: Date.now }
    }],
    proctoringSession: {
      monitoringStatus: {
        type: String,
        enum: ['NOT_MEASURED', 'ACTIVE', 'DISCONNECTED', 'FAILED', 'COMPLETED'],
        default: 'NOT_MEASURED'
      },
      monitoringStartedAt: { type: Date, default: null },
      monitoringEndedAt: { type: Date, default: null },
      lastHeartbeatAt: { type: Date, default: null },
      monitoringDuration: { type: Number, default: 0 },
      cameraConnected: { type: Boolean, default: false },
      monitoringCoverage: { type: Number, default: null },
      interruptionCount: { type: Number, default: 0 },
      failureReason: { type: String, default: '' }
    },
    rescheduleHistory: [{
      previousScheduledAt: Date,
      newScheduledAt: Date,
      reason: String,
      rescheduledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      rescheduledAt: { type: Date, default: Date.now }
    }],
    candidateFeedback: {
      rating: { type: Number, min: 1, max: 5, default: null },
      comments: { type: String, default: '' },
      submittedAt: { type: Date, default: null }
    },
    workspaceSnapshot: {
      code: { type: String, default: '' },
      language: { type: String, default: 'javascript' },
      version: { type: Number, default: 0 },
      updatedAt: { type: Date, default: null }
    },
    workspaceFlushPending: { type: Boolean, default: false },
    workspaceFlushError: { type: String, default: '' },
    workspaceFlushedAt: { type: Date, default: null },
    reportPending: { type: Boolean, default: false },
    cancelledAt: { type: Date, default: null },
    patternConfiguration: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    expectedEndsAt: {
      type: Date,
      default: null
    },
    aiGenerationStatus: {
      type: String,
      enum: ['NOT_REQUESTED', 'COMPLETED', 'FALLBACK'],
      default: 'NOT_REQUESTED'
    },
    aiGenerationMessage: { type: String, default: '' }
  },
  {
    timestamps: true
  }
);

interviewSchema.index({ createdBy: 1, createdAt: -1 });
interviewSchema.index({ 'participants.user': 1, createdAt: -1 });
interviewSchema.index({ status: 1, expectedEndsAt: 1 });
interviewSchema.index({ invitedCandidateEmail: 1, status: 1 });

const Interview = mongoose.model('Interview', interviewSchema);

module.exports = Interview;
