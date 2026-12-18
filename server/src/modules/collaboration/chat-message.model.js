const mongoose = require('mongoose');

const chatMessageSchema = new mongoose.Schema(
  {
    interviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'Interview', required: true, index: true },
    roomCode: { type: String, required: true, uppercase: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderName: { type: String, required: true },
    senderRole: { type: String, required: true },
    text: { type: String, required: true, maxlength: 2000 }
  },
  { timestamps: true }
);

chatMessageSchema.index({ interviewId: 1, createdAt: 1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
