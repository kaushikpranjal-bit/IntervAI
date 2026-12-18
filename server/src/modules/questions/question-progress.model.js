const mongoose = require('mongoose');

const questionProgressSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    questionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Question',
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: ['UNSOLVED', 'ATTEMPTED', 'SOLVED'],
      default: 'UNSOLVED',
      index: true
    },
    submissionsCount: {
      type: Number,
      default: 0
    },
    bestScore: {
      type: Number,
      default: 0
    },
    bestRuntime: {
      type: String,
      default: ''
    },
    bestMemory: {
      type: Number,
      default: 0
    },
    lastLanguage: {
      type: String,
      default: ''
    },
    lastSubmittedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

// Ensure one progress record per user per question
questionProgressSchema.index({ userId: 1, questionId: 1 }, { unique: true });
questionProgressSchema.index({ userId: 1, status: 1 });

const QuestionProgress = mongoose.model('QuestionProgress', questionProgressSchema);

module.exports = QuestionProgress;
