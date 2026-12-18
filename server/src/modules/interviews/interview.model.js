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

const voiceTurnSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['MAIN', 'FOLLOW_UP'], required: true },
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', default: null },
    prompt: { type: String, required: true },
    type: { type: String, enum: ['TEXT', 'CODING'], default: 'TEXT' },
    topic: { type: String, default: '' },
    source: { type: String, enum: ['TOPIC', 'RESUME', 'CODING', 'FOLLOW_UP'], default: 'TOPIC' },
    status: { type: String, enum: ['ASKED', 'EVALUATING', 'ANSWERED', 'SKIPPED'], default: 'ASKED' },
    answer: { type: String, default: '' },
    code: { type: String, default: '' },
    codeResult: { type: String, default: '' },
    inputMode: { type: String, enum: ['VOICE', 'TEXT', 'MIXED', null], default: null },
    answerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Answer', default: null },
    evaluationStatus: { type: String, enum: ['NONE', 'PENDING', 'COMPLETED', 'FAILED'], default: 'NONE' },
    evaluationError: { type: String, default: '' },
    technicalScore: { type: Number, default: null },
    relevanceScore: { type: Number, default: null },
    communicationScore: { type: Number, default: null },
    summary: { type: String, default: '' },
    strengths: [{ type: String }],
    improvements: [{ type: String }],
    followUpReason: { type: String, default: '' },
    askedAt: { type: Date, default: Date.now },
    answeredAt: { type: Date, default: null }
  },
  { _id: true }
);

const voiceSessionSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['READY', 'IN_PROGRESS', 'FINISHED'], default: 'READY' },
    currentTurn: { type: Number, default: 0 },
    nextPlanIndex: { type: Number, default: 1 },
    plannedQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }],
    maxTurns: { type: Number, default: 10 },
    followUpsPerQuestion: { type: Number, default: 1 },
    turns: [voiceTurnSchema],
    // Skills, technologies, projects and experience only: no name, email or phone
    resumeProfile: { type: mongoose.Schema.Types.Mixed, default: null },
    finishedAt: { type: Date, default: null },
    planSources: [{ type: String }],
    // Set when the last answer ends the interview; the client then calls finish
    pendingFinish: { type: String, enum: ['COMPLETED', 'TIME_UP', 'ENDED_EARLY', null], default: null },
    finishReason: { type: String, enum: ['COMPLETED', 'TIME_UP', 'ENDED_EARLY', null], default: null },
    insights: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { _id: false }
);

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
      enum: ['DSA', 'CORE_CS', 'DBMS', 'OS', 'CN', 'OOP', 'WEB_DEV', 'PROJECT', 'SYSTEM_DESIGN', 'SQL', 'RESUME', 'HR', 'MIXED', 'VOICE'],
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
      isAdaptive: { type: Boolean, default: true },
      // Voice mock interviews only (absent on older mock interviews, which open in the interview room)
      format: { type: String, enum: ['ROOM', 'VOICE'] },
      questionCount: { type: Number },
      codingQuestions: { type: Number },
      resumeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Resume' }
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
    // Voice mock interview state (null for every other interview)
    voiceSession: { type: voiceSessionSchema, default: null },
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
