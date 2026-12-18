const mongoose = require('mongoose');

const questionSchema = new mongoose.Schema(
  {
    interview: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Interview',
      required: false,
      default: null,
      index: true
    },
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false,
      default: null
    },
    title: {
      type: String,
      trim: true,
      default: ''
    },
    isPublished: {
      type: Boolean,
      default: false,
      index: true
    },
    reviewStatus: {
      type: String,
      enum: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED'],
      default: 'PUBLISHED',
      index: true
    },
    accessType: {
      type: String,
      enum: ['LINK_ONLY', 'JUDGE_READY'],
      default: 'JUDGE_READY',
      index: true
    },
    isJudgeReady: {
      type: Boolean,
      default: true,
      index: true
    },
    sourceUrl: {
      type: String,
      trim: true,
      default: ''
    },
    sourceName: {
      type: String,
      trim: true,
      default: ''
    },
    licenseStatus: {
      type: String,
      enum: ['ATTRIBUTION_LINK', 'ORIGINAL', 'OPEN_SOURCE'],
      default: 'ORIGINAL'
    },
    externalId: {
      type: String,
      trim: true,
      default: undefined
    },
    isRepositoryQuestion: {
      type: Boolean,
      default: true,
      index: true
    },
    tags: {
      type: [String],
      default: []
    },
    source: {
      type: String,
      enum: ['MANUAL', 'AI', 'AI_GENERATED', 'FALLBACK', 'CURATED'],
      default: 'MANUAL'
    },
    type: {
      type: String,
      enum: ['CODING', 'MCQ', 'TEXT', 'THEORY', 'SYSTEM_DESIGN'],
      required: true
    },
    prompt: {
      type: String,
      required: [true, 'Question prompt is required'],
      trim: true
    },
    normalizedPrompt: {
      type: String,
      trim: true,
      set: (val) => (typeof val === 'string' ? val.trim().toLowerCase().replace(/\s+/g, ' ') : val),
      default: undefined
    },
    topic: {
      type: String,
      trim: true,
      default: ''
    },
    difficulty: {
      type: String,
      enum: ['EASY', 'MEDIUM', 'HARD'],
      default: 'MEDIUM'
    },
    order: {
      type: Number,
      default: 1,
      min: 1
    },

    // MCQ fields
    options: {
      type: [String],
      default: undefined
    },
    correctOptionIndex: {
      type: Number,
      min: 0
    },

    // TEXT / interview evaluation fields
    expectedKeywords: {
      type: [String],
      default: []
    },

    // CODING fields
    constraints: {
      type: [String],
      default: undefined
    },
    examples: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined
    },
    testCases: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined
    },
    starterCode: {
      type: String,
      default: ''
    },
    driverCode: {
      type: String,
      default: ''
    },
    solution: {
      type: String,
      default: ''
    },
    referenceSolution: {
      type: String,
      default: ''
    },
    hiddenTests: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined
    },

    // SYSTEM_DESIGN fields
    initialCanvasState: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    },

    // Versioning & snapshot tracking
    version: {
      type: Number,
      default: 1,
      min: 1
    },
    sourceQuestionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Question',
      default: null
    },
    sourceVersion: {
      type: Number,
      default: null
    },
    timeLimitSeconds: {
      type: Number,
      default: null,
      min: 30,
      max: 10800
    },
    rubric: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined
    }
  },
  {
    timestamps: true
  }
);

questionSchema.pre('validate', function (next) {
  if (this.prompt && typeof this.prompt === 'string') {
    this.normalizedPrompt = this.prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  }
  if (typeof next === 'function') next();
});

questionSchema.index(
  { interview: 1, order: 1 },
  {
    name: 'interview_1_order_1',
    unique: true,
    partialFilterExpression: { interview: { $type: 'objectId' } }
  }
);
questionSchema.index(
  { interview: 1, normalizedPrompt: 1 },
  {
    name: 'interview_1_normalizedPrompt_1_unique',
    unique: true,
    partialFilterExpression: {
      interview: { $type: 'objectId' },
      normalizedPrompt: { $type: 'string' }
    },
    background: true
  }
);
questionSchema.index({ companyId: 1, createdAt: -1 });
questionSchema.index({ companyId: 1, isPublished: 1 });
questionSchema.index(
  { externalId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalId: { $type: 'string' } }
  }
);
questionSchema.index({ isPublished: 1, reviewStatus: 1, difficulty: 1 });
questionSchema.index({ isPublished: 1, reviewStatus: 1, topic: 1 });
questionSchema.index({ isPublished: 1, isJudgeReady: 1 });

const Question = mongoose.model('Question', questionSchema);

module.exports = Question;
