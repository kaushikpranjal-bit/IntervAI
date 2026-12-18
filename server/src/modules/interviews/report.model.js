const mongoose = require('mongoose');

const interviewReportSchema = new mongoose.Schema({
  interviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'Interview', unique: true, required: true, index: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  version: { type: Number, default: 1, min: 1 },
  evaluationState: {
    type: String,
    enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'AI_UNAVAILABLE', 'PARTIALLY_EVALUATED', 'FAILED'],
    default: 'COMPLETED',
    index: true
  },
  technicalScore: { type: Number, default: null },
  codingScore: { type: Number, default: null },
  communicationScore: { type: Number, default: null },
  integrityScore: { type: Number, default: null },
  overallScore: { type: Number, default: null },
  reportStatus: { type: String, enum: ['COMPLETED', 'INCOMPLETE'], default: 'COMPLETED' },
  missingComponents: [{ type: String }],
  measuredComponents: [{ type: String }],
  scoringPolicyUsed: { type: mongoose.Schema.Types.Mixed, default: null },
  scoringBreakdown: { type: mongoose.Schema.Types.Mixed, default: null },
  questionBreakdown: { type: [mongoose.Schema.Types.Mixed], default: [] },
  monitoringSummary: { type: mongoose.Schema.Types.Mixed, default: null },
  failedEvaluationsCount: { type: Number, default: 0 },
  pendingEvaluationsCount: { type: Number, default: 0 },
  durationSeconds: { type: Number, default: null },
  questionsAnswered: { type: Number, default: 0 },
  submissions: { type: Number, default: 0 },
  testsPassed: { type: Number, default: 0 },
  testsTotal: { type: Number, default: 0 },
  violations: { type: Number, default: 0 },
  interviewerNotes: { type: String, default: '' },
  interviewerFeedback: { type: String, default: '' },
  candidateFeedback: {
    rating: { type: Number, min: 1, max: 5, default: null },
    comments: { type: String, default: '' },
    submittedAt: { type: Date, default: null }
  },
  manualScoreAdjustment: {
    originalOverallScore: { type: Number, default: null },
    adjustedOverallScore: { type: Number, default: null },
    reason: { type: String, default: '' },
    adjustedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    adjustedByName: { type: String, default: '' },
    adjustedAt: { type: Date, default: null }
  },
  manualAdjustmentHistory: [{
    field: { type: String, default: 'overallScore' },
    originalScore: { type: Number, default: null },
    updatedScore: { type: Number, default: null },
    reason: { type: String, required: true },
    adjustedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    adjustedByName: { type: String, default: '' },
    adjustedAt: { type: Date, default: Date.now }
  }],
  monitoringEvents: [{
    violationType: String,
    severity: String,
    reviewStatus: String,
    timestamp: Date
  }],
  strengths: [{ type: String }],
  improvements: [{ type: String }],
  recommendedTopics: [{ type: String }],
  aiSummary: { type: String, default: '' },
  aiSummaryStatus: { type: String, enum: ['COMPLETED', 'UNAVAILABLE'], default: 'UNAVAILABLE' },
  topicBreakdown: [{ topic: String, score: Number }],
  resumeSkills: [{ type: String }],
  systemDesignScore: { type: Number, default: null },
  questionEvaluations: [new mongoose.Schema({
    questionTitle: String,
    type: { type: String },
    score: Number,
    summary: String,
    followUpsCount: Number
  }, { _id: false })],
  // Voice mock interviews: technical accuracy, relevance, communication, strengths, weaknesses, suggestions
  voiceInsights: { type: mongoose.Schema.Types.Mixed, default: null },
  generatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('InterviewReport', interviewReportSchema);
