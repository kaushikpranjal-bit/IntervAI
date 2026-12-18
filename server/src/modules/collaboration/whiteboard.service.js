const mongoose = require('mongoose');
const { Whiteboard, WhiteboardElement } = require('./whiteboard.model');
const { ValidationError, ForbiddenError, ConflictError } = require('../../shared/errors/AppError');

const LIMITS = Object.freeze({
  ELEMENTS_PER_ROOM: 2000,
  ELEMENTS_PER_ADD: 20,
  IDS_PER_REMOVE: 500,
  POINTS_PER_STROKE: 1500,
  TEXT_CHARS: 500,
  ELEMENT_BYTES: 32 * 1024,
  COORD: 100000
});

const KINDS = new Set(['pen', 'line', 'arrow', 'rect', 'ellipse', 'text']);
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const coord = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ValidationError('Whiteboard coordinates must be numbers.');
  return Math.round(Math.max(-LIMITS.COORD, Math.min(LIMITS.COORD, n)) * 10) / 10;
};

/** Accepts only the known fields of each item kind; everything else is dropped. */
function sanitizeElement(raw) {
  if (!raw || typeof raw !== 'object') throw new ValidationError('Invalid whiteboard item.');
  const elementId = String(raw.id || '');
  if (!ID_PATTERN.test(elementId)) throw new ValidationError('Invalid whiteboard item id.');
  const kind = String(raw.kind || '');
  if (!KINDS.has(kind)) throw new ValidationError('Unsupported whiteboard item.');

  const color = COLOR_PATTERN.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : '#1f2937';
  const width = Math.max(1, Math.min(40, Math.round(Number(raw.width) || 3)));
  let data;

  if (kind === 'pen') {
    const points = Array.isArray(raw.points) ? raw.points : [];
    if (points.length < 2 || points.length % 2 !== 0 || points.length > LIMITS.POINTS_PER_STROKE * 2) {
      throw new ValidationError('A stroke needs between 1 and 1500 points.');
    }
    data = { color, width, points: points.map(coord) };
  } else if (kind === 'text') {
    const text = String(raw.text || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .slice(0, LIMITS.TEXT_CHARS);
    if (!text.trim()) throw new ValidationError('Text items cannot be empty.');
    data = { color, x: coord(raw.x), y: coord(raw.y), text, fontSize: Math.max(10, Math.min(96, Math.round(Number(raw.fontSize) || 20))) };
  } else {
    data = { color, width, x1: coord(raw.x1), y1: coord(raw.y1), x2: coord(raw.x2), y2: coord(raw.y2) };
  }

  const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
  if (bytes > LIMITS.ELEMENT_BYTES) throw new ValidationError('Whiteboard item is too large.');
  return { elementId, kind, data, bytes };
}

const toClient = (doc) => ({
  id: doc.elementId,
  kind: doc.kind,
  authorId: String(doc.authorId),
  seq: doc.seq,
  pos: doc.pos || 0,
  ...doc.data
});

/** Atomically takes the next operation number for the room (creating the counter on first use). */
async function nextSeq(interviewId, extra = {}) {
  const board = await Whiteboard.findOneAndUpdate(
    { interviewId },
    { $inc: { seq: 1 }, ...extra },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return board.seq;
}

async function getBoard(interviewId) {
  const [board, elements] = await Promise.all([
    Whiteboard.findOne({ interviewId }).lean(),
    WhiteboardElement.find({ interviewId }).sort({ seq: 1, pos: 1 }).lean()
  ]);
  return { seq: board?.seq || 0, clearSeq: board?.clearSeq || 0, elements: elements.map(toClient) };
}

async function addElements({ interviewId, authorId, elements }) {
  if (!Array.isArray(elements) || elements.length === 0) throw new ValidationError('Nothing to add.');
  if (elements.length > LIMITS.ELEMENTS_PER_ADD) throw new ValidationError(`At most ${LIMITS.ELEMENTS_PER_ADD} items per update.`);
  const clean = elements.map(sanitizeElement);

  const existing = await WhiteboardElement.countDocuments({ interviewId });
  if (existing + clean.length > LIMITS.ELEMENTS_PER_ROOM) {
    throw new ConflictError(`The whiteboard is full (${LIMITS.ELEMENTS_PER_ROOM} items). Erase or clear some items first.`, 'BOARD_FULL');
  }

  const seq = await nextSeq(interviewId);
  const docs = clean.map((el, pos) => ({ interviewId, authorId, seq, pos, ...el }));
  try {
    await WhiteboardElement.insertMany(docs, { ordered: false });
  } catch (err) {
    // A retried operation re-sends ids that are already stored; those are kept as they are.
    const onlyDuplicates = (err?.writeErrors || []).length > 0 && err.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
    if (!onlyDuplicates && err?.code !== 11000) throw err;
  }
  const stored = await WhiteboardElement.find({ interviewId, elementId: { $in: clean.map((c) => c.elementId) }, seq }).lean();
  return { seq, elements: stored.sort((a, b) => a.pos - b.pos).map(toClient) };
}

async function removeElements({ interviewId, ids }) {
  if (!Array.isArray(ids) || ids.length === 0) throw new ValidationError('Nothing to remove.');
  if (ids.length > LIMITS.IDS_PER_REMOVE) throw new ValidationError(`At most ${LIMITS.IDS_PER_REMOVE} items per update.`);
  const cleanIds = [...new Set(ids.map(String).filter((id) => ID_PATTERN.test(id)))];
  if (cleanIds.length === 0) throw new ValidationError('Nothing to remove.');
  await WhiteboardElement.deleteMany({ interviewId, elementId: { $in: cleanIds } });
  const seq = await nextSeq(interviewId);
  return { seq, ids: cleanIds };
}

/**
 * scope 'all': the room moderator (or an admin) wipes the board.
 * scope 'mine': anyone removes only the items they drew.
 */
async function clearBoard({ interviewId, actorId, scope, canClearAll }) {
  if (scope === 'all') {
    if (!canClearAll) throw new ForbiddenError('Only the room moderator can clear the whole board.', 'FORBIDDEN_CLEAR');
    const seq = await nextSeq(interviewId);
    await Whiteboard.updateOne({ interviewId }, { $max: { clearSeq: seq } });
    await WhiteboardElement.deleteMany({ interviewId, seq: { $lt: seq } });
    return { seq, scope: 'all', clearSeq: seq };
  }
  const mine = await WhiteboardElement.find({ interviewId, authorId: actorId }).select('elementId').lean();
  const ids = mine.map((m) => m.elementId);
  if (ids.length) await WhiteboardElement.deleteMany({ interviewId, elementId: { $in: ids } });
  const seq = await nextSeq(interviewId);
  return { seq, scope: 'mine', ids };
}

const toObjectId = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));

module.exports = {
  LIMITS,
  sanitizeElement,
  getBoard,
  addElements,
  removeElements,
  clearBoard,
  toObjectId
};
