const mongoose = require('mongoose');

const resumeSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    interviewId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Interview',
      default: null,
      index: true
    },
    isProfileDefault: {
      type: Boolean,
      default: false,
      index: true
    },
    fileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    fileName: {
      type: String,
      required: true,
      trim: true
    },
    fileType: {
      type: String,
      enum: ['PDF', 'DOCX', 'TXT', 'MD', 'TEXT'],
      default: 'PDF'
    },
    mimeType: {
      type: String,
      default: 'application/pdf'
    },
    fileSize: {
      type: Number,
      default: 0
    },
    text: {
      type: String,
      default: ''
    },
    name: {
      type: String,
      default: ''
    },
    email: {
      type: String,
      default: ''
    },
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
    aiParsingMessage: {
      type: String,
      default: ''
    },
    uploadedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

resumeSchema.index({ userId: 1, isProfileDefault: 1, updatedAt: -1 });
resumeSchema.index({ interviewId: 1, updatedAt: -1 });

const Resume = mongoose.model('Resume', resumeSchema);

module.exports = Resume;
