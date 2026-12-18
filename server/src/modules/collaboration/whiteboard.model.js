const mongoose = require('mongoose');

/**
 * Collaborative Rooms whiteboard.
 *
 * Every drawn item (stroke, shape, arrow, text) is its own document with a client-generated id,
 * so concurrent drawing by several people is a set of independent inserts: nobody's update can
 * replace someone else's work. `seq` orders items (z-order) and lets clients detect missed events.
 */
const whiteboardElementSchema = new mongoose.Schema(
  {
    interviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'Interview', required: true },
    elementId: { type: String, required: true },
    seq: { type: Number, required: true },
    // Position inside the operation that added it (one operation can add several items)
    pos: { type: Number, default: 0 },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['pen', 'line', 'arrow', 'rect', 'ellipse', 'text'], required: true },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    bytes: { type: Number, default: 0 },
    // Erased / cleared items are kept (soft-deleted) so an undo can restore them with their
    // original author. Live items have deletedAt = null.
    deletedAt: { type: Date, default: null },
    deletedSeq: { type: Number, default: null }
  },
  { timestamps: true }
);

whiteboardElementSchema.index({ interviewId: 1, elementId: 1 }, { unique: true });
whiteboardElementSchema.index({ interviewId: 1, seq: 1, pos: 1 });
whiteboardElementSchema.index({ interviewId: 1, deletedAt: 1, deletedSeq: 1 });

/** One per room: the operation counter. */
const whiteboardSchema = new mongoose.Schema(
  {
    interviewId: { type: mongoose.Schema.Types.ObjectId, ref: 'Interview', required: true, unique: true },
    seq: { type: Number, default: 0 },
    // Sequence number of the last "clear board"; items added before it are gone
    clearSeq: { type: Number, default: 0 }
  },
  { timestamps: true }
);

const WhiteboardElement = mongoose.model('WhiteboardElement', whiteboardElementSchema);
const Whiteboard = mongoose.model('Whiteboard', whiteboardSchema);

module.exports = { Whiteboard, WhiteboardElement };
