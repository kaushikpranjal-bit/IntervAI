import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pencil,
  Eraser,
  Type,
  Square,
  Circle,
  Minus,
  MoveUpRight,
  Hand,
  Undo2,
  Redo2,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize,
} from 'lucide-react';

/**
 * Collaborative whiteboard for Collaborative Rooms.
 *
 * Sync model (see server/src/sockets/handlers/whiteboard.handler.js): every stroke, shape or text
 * is one item with its own id. Items are added or removed individually, so two people drawing at
 * the same time never overwrite each other. Undo/redo only touches your own actions.
 */

const COLORS = ['#111827', '#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed'];
const WIDTHS = [2, 4, 8];
const MAX_POINTS = 1500;
const ADD_BATCH = 20;
// Restores (undo of an erase or clear) send ids only, so they can be much larger
const RESTORE_BATCH = 500;
const MIN_SCALE = 0.2;
const MAX_SCALE = 4;

const TOOLS = [
  { id: 'pen', label: 'Pen (P)', icon: Pencil, key: 'p' },
  { id: 'eraser', label: 'Eraser (E)', icon: Eraser, key: 'e' },
  { id: 'text', label: 'Text (T)', icon: Type, key: 't' },
  { id: 'line', label: 'Line (L)', icon: Minus, key: 'l' },
  { id: 'arrow', label: 'Arrow (A)', icon: MoveUpRight, key: 'a' },
  { id: 'rect', label: 'Rectangle (R)', icon: Square, key: 'r' },
  { id: 'ellipse', label: 'Ellipse (O)', icon: Circle, key: 'o' },
  { id: 'pan', label: 'Move the board (H)', icon: Hand, key: 'h' },
];

const newElementId = () => {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `wb_${rand}`.slice(0, 48);
};

/** The shape the server accepts for an add: drops server-assigned and local-only fields. */
const toWire = (el) => {
  const out = { ...el };
  delete out.pending;
  delete out.seq;
  delete out.pos;
  delete out.authorId;
  return out;
};

/** What an undo entry keeps of an item: everything except local and ordering fields (the author stays). */
const forUndo = (el) => {
  const out = { ...el };
  delete out.pending;
  delete out.seq;
  delete out.pos;
  return out;
};

const byOrder = (a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || (a.pos || 0) - (b.pos || 0);

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTest(el, x, y, tol) {
  if (el.kind === 'pen') {
    const p = el.points;
    if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= tol + el.width;
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (distToSegment(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= tol + el.width / 2) return true;
    }
    return false;
  }
  if (el.kind === 'line' || el.kind === 'arrow') return distToSegment(x, y, el.x1, el.y1, el.x2, el.y2) <= tol + el.width / 2;
  if (el.kind === 'rect' || el.kind === 'ellipse') {
    const [minX, maxX] = [Math.min(el.x1, el.x2), Math.max(el.x1, el.x2)];
    const [minY, maxY] = [Math.min(el.y1, el.y2), Math.max(el.y1, el.y2)];
    return x >= minX - tol && x <= maxX + tol && y >= minY - tol && y <= maxY + tol;
  }
  if (el.kind === 'text') {
    const lines = String(el.text).split('\n');
    const w = Math.max(...lines.map((l) => l.length)) * el.fontSize * 0.6;
    const h = lines.length * el.fontSize * 1.25;
    return x >= el.x - tol && x <= el.x + w + tol && y >= el.y - tol && y <= el.y + h + tol;
  }
  return false;
}

function ElementShape({ el, ghost = false }) {
  const common = { stroke: el.color, strokeWidth: el.width, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round', opacity: ghost ? 0.45 : 1 };
  switch (el.kind) {
    case 'pen': {
      const p = el.points;
      if (p.length === 2) return <circle cx={p[0]} cy={p[1]} r={el.width / 2} fill={el.color} opacity={common.opacity} />;
      let d = `M${p[0]} ${p[1]}`;
      for (let i = 2; i < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
      return <path d={d} {...common} />;
    }
    case 'line':
      return <line x1={el.x1} y1={el.y1} x2={el.x2} y2={el.y2} {...common} />;
    case 'arrow': {
      const angle = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
      const head = Math.max(10, el.width * 3.5);
      const a1 = angle + Math.PI - Math.PI / 7;
      const a2 = angle + Math.PI + Math.PI / 7;
      return (
        <g opacity={common.opacity}>
          <line x1={el.x1} y1={el.y1} x2={el.x2} y2={el.y2} {...common} opacity={1} />
          <polyline
            points={`${el.x2 + head * Math.cos(a1)},${el.y2 + head * Math.sin(a1)} ${el.x2},${el.y2} ${el.x2 + head * Math.cos(a2)},${el.y2 + head * Math.sin(a2)}`}
            {...common}
            opacity={1}
          />
        </g>
      );
    }
    case 'rect':
      return <rect x={Math.min(el.x1, el.x2)} y={Math.min(el.y1, el.y2)} width={Math.abs(el.x2 - el.x1)} height={Math.abs(el.y2 - el.y1)} rx={4} {...common} />;
    case 'ellipse':
      return <ellipse cx={(el.x1 + el.x2) / 2} cy={(el.y1 + el.y2) / 2} rx={Math.abs(el.x2 - el.x1) / 2} ry={Math.abs(el.y2 - el.y1) / 2} {...common} />;
    case 'text':
      return (
        <text x={el.x} y={el.y} fill={el.color} fontSize={el.fontSize} fontFamily="Inter, system-ui, sans-serif" opacity={common.opacity} style={{ whiteSpace: 'pre' }}>
          {String(el.text).split('\n').map((line, i) => (
            <tspan key={i} x={el.x} dy={i === 0 ? el.fontSize : el.fontSize * 1.25}>{line || ' '}</tspan>
          ))}
        </text>
      );
    default:
      return null;
  }
}

export default function Whiteboard({ socket, roomCode, userId, isModerator, onClose }) {
  const [elements, setElements] = useState(() => new Map());
  const [previews, setPreviews] = useState({});
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[1]);
  const [width, setWidth] = useState(WIDTHS[1]);
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  const [draft, setDraftState] = useState(null);
  const draftRef = useRef(null);
  const setDraft = (next) => {
    draftRef.current = typeof next === 'function' ? next(draftRef.current) : next;
    setDraftState(draftRef.current);
  };
  const [textBox, setTextBox] = useState(null);
  const [status, setStatus] = useState({ state: 'loading', message: 'Loading whiteboard…' });
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);

  const containerRef = useRef(null);
  const svgRef = useRef(null);
  const elementsRef = useRef(elements);
  useEffect(() => {
    elementsRef.current = elements;
  }, [elements]);
  const seqRef = useRef({ last: 0, clear: 0 });
  const pointerRef = useRef(null);
  const erasedRef = useRef(new Map());
  const lastPreviewRef = useRef(0);
  const resyncTimerRef = useRef(null);
  const pendingOpsRef = useRef(0);

  const sortedElements = useMemo(() => [...elements.values()].sort(byOrder), [elements]);

  const setSaving = (delta) => {
    pendingOpsRef.current = Math.max(0, pendingOpsRef.current + delta);
    setStatus((s) => (s.state === 'error' ? s : { state: pendingOpsRef.current ? 'saving' : 'synced', message: pendingOpsRef.current ? 'Saving…' : 'All changes saved' }));
  };

  // ---------------------------------------------------------------- sync
  const sync = useCallback(() => {
    if (!socket || !roomCode) return;
    socket.emit('whiteboard:sync', { roomId: roomCode }, (res) => {
      if (!res?.ok) {
        setStatus({ state: 'error', message: res?.message || 'The whiteboard could not be loaded.' });
        return;
      }
      seqRef.current = { last: res.seq || 0, clear: res.clearSeq || 0 };
      setElements((prev) => {
        const next = new Map(res.elements.map((el) => [el.id, el]));
        // Keep our own items that are still on their way to the server
        for (const el of prev.values()) if (el.pending && !next.has(el.id)) next.set(el.id, el);
        return next;
      });
      setStatus({ state: 'synced', message: 'All changes saved' });
    });
  }, [socket, roomCode]);

  const scheduleResync = useCallback(() => {
    clearTimeout(resyncTimerRef.current);
    resyncTimerRef.current = setTimeout(sync, 300);
  }, [sync]);

  const applyRemoteOp = useCallback(
    ({ op, seq }) => {
      if (seq > seqRef.current.last + 1) scheduleResync();
      seqRef.current.last = Math.max(seqRef.current.last, seq || 0);
      if (op.kind === 'add') {
        setElements((prev) => {
          const next = new Map(prev);
          for (const el of op.elements) if ((el.seq || 0) >= seqRef.current.clear) next.set(el.id, el);
          return next;
        });
        setPreviews((prev) => {
          const ids = new Set(op.elements.map((e) => e.id));
          const next = { ...prev };
          for (const [uid, p] of Object.entries(prev)) if (p?.element && ids.has(p.element.id)) delete next[uid];
          return next;
        });
      } else if (op.kind === 'remove') {
        setElements((prev) => {
          const next = new Map(prev);
          op.ids.forEach((id) => next.delete(id));
          return next;
        });
      } else if (op.kind === 'clear') {
        seqRef.current.clear = Math.max(seqRef.current.clear, op.clearSeq || seq);
        setElements((prev) => {
          const next = new Map();
          for (const el of prev.values()) if (el.pending || (el.seq || 0) >= seqRef.current.clear) next.set(el.id, el);
          return next;
        });
      }
    },
    [scheduleResync]
  );

  useEffect(() => {
    if (!socket) return undefined;
    sync();
    const onOp = (msg) => applyRemoteOp(msg);
    const onPreview = ({ userId: uid, name, element }) => {
      if (uid === String(userId)) return;
      setPreviews((prev) => ({ ...prev, [uid]: element ? { element, name, at: Date.now() } : null }));
    };
    socket.on('whiteboard:op', onOp);
    socket.on('whiteboard:preview', onPreview);
    socket.on('connect', sync);
    socket.on('room-state', sync);
    const sweep = setInterval(() => {
      setPreviews((prev) => {
        const now = Date.now();
        const next = Object.fromEntries(Object.entries(prev).filter(([, p]) => p && now - p.at < 3000));
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
    }, 1000);
    return () => {
      socket.off('whiteboard:op', onOp);
      socket.off('whiteboard:preview', onPreview);
      socket.off('connect', sync);
      socket.off('room-state', sync);
      clearInterval(sweep);
      clearTimeout(resyncTimerRef.current);
    };
  }, [socket, sync, applyRemoteOp, userId]);

  // ---------------------------------------------------------------- sending
  const sendOp = useCallback(
    (op) =>
      new Promise((resolve) => {
        if (!socket?.connected) {
          setStatus({ state: 'error', message: 'Offline: reconnecting… your last change was not saved.' });
          resolve(null);
          return;
        }
        setSaving(1);
        socket.timeout(10000).emit('whiteboard:op', { roomId: roomCode, op }, (err, res) => {
          setSaving(-1);
          if (err || !res?.ok) {
            setStatus({ state: 'error', message: res?.message || 'A whiteboard change could not be saved.' });
            scheduleResync();
            resolve(null);
            return;
          }
          seqRef.current.last = Math.max(seqRef.current.last, res.seq || 0);
          resolve(res);
        });
      }),
    [socket, roomCode, scheduleResync]
  );

  const addElements = useCallback(
    async (els) => {
      if (!els.length) return;
      setElements((prev) => {
        const next = new Map(prev);
        els.forEach((el) => next.set(el.id, { ...el, authorId: String(userId), pending: true }));
        return next;
      });
      for (let i = 0; i < els.length; i += ADD_BATCH) {
        const chunk = els.slice(i, i + ADD_BATCH).map(toWire);
        const res = await sendOp({ kind: 'add', elements: chunk });
        setElements((prev) => {
          const next = new Map(prev);
          if (res) res.op.elements.forEach((el) => next.set(el.id, el));
          else chunk.forEach((el) => next.delete(el.id));
          return next;
        });
      }
    },
    [sendOp, userId]
  );

  const removeElements = useCallback(
    async (ids) => {
      if (!ids.length) return;
      setElements((prev) => {
        const next = new Map(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      const res = await sendOp({ kind: 'remove', ids });
      if (!res) scheduleResync();
    },
    [sendOp, scheduleResync]
  );

  /**
   * Undo of an erase or clear: the server brings the same items back with their original author
   * (they are never re-created under the person pressing undo).
   */
  const restoreElements = useCallback(
    async (els) => {
      if (!els.length) return;
      setElements((prev) => {
        const next = new Map(prev);
        els.forEach((el) => next.set(el.id, { ...el, authorId: el.authorId || String(userId), pending: true }));
        return next;
      });
      for (let i = 0; i < els.length; i += RESTORE_BATCH) {
        const ids = els.slice(i, i + RESTORE_BATCH).map((el) => el.id);
        const res = await sendOp({ kind: 'restore', ids });
        const restored = new Set(res ? res.op.elements.map((el) => el.id) : []);
        setElements((prev) => {
          const next = new Map(prev);
          if (res) res.op.elements.forEach((el) => next.set(el.id, el));
          // Items the server could not restore (for example already back, or purged) are not shown as pending
          ids.forEach((id) => {
            if (!restored.has(id) && next.get(id)?.pending) next.delete(id);
          });
          return next;
        });
        if (!res || restored.size < ids.length) scheduleResync();
      }
    },
    [sendOp, userId, scheduleResync]
  );

  const record = (entry) => {
    setUndoStack((s) => [...s.slice(-99), entry]);
    setRedoStack([]);
  };

  const undo = useCallback(async () => {
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, entry]);
    if (entry.type === 'add') await removeElements(entry.elements.map((e) => e.id));
    else await restoreElements(entry.elements);
  }, [undoStack, restoreElements, removeElements]);

  const redo = useCallback(async () => {
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return;
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, entry]);
    // Redo of a drawing brings back the same item (undo erased it)
    if (entry.type === 'add') await restoreElements(entry.elements);
    else await removeElements(entry.elements.map((e) => e.id));
  }, [redoStack, restoreElements, removeElements]);

  const clearBoard = async (scope) => {
    const all = [...elementsRef.current.values()];
    const affected = scope === 'all' ? all : all.filter((el) => el.authorId === String(userId));
    if (affected.length === 0) return;
    const question =
      scope === 'all'
        ? `Clear the whole board for everyone? This removes ${affected.length} item(s). You can undo it.`
        : `Remove the ${affected.length} item(s) you drew? Other people's drawings stay.`;
    if (!window.confirm(question)) return;
    const res = await sendOp({ kind: 'clear', scope });
    if (!res) return;
    if (scope === 'all') applyRemoteOp({ op: res.op, seq: res.seq });
    else setElements((prev) => {
      const next = new Map(prev);
      res.op.ids.forEach((id) => next.delete(id));
      return next;
    });
    record({ type: 'remove', elements: affected.map(forUndo) });
  };

  // ---------------------------------------------------------------- input
  const toWorld = (e) => {
    const rect = svgRef.current.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.scale, y: (e.clientY - rect.top - view.y) / view.scale };
  };

  const sendPreview = (element) => {
    const now = Date.now();
    if (!socket || now - lastPreviewRef.current < 120) return;
    lastPreviewRef.current = now;
    const el = element.kind === 'pen' && element.points.length > 600 ? { ...element, points: element.points.slice(-600) } : element;
    socket.emit('whiteboard:preview', { roomId: roomCode, element: el });
  };

  const eraseAt = (pt) => {
    const tol = 6 / view.scale;
    const hits = [];
    for (const el of elementsRef.current.values()) {
      if (!erasedRef.current.has(el.id) && hitTest(el, pt.x, pt.y, tol)) hits.push(el);
    }
    if (!hits.length) return;
    hits.forEach((el) => erasedRef.current.set(el.id, el));
    setElements((prev) => {
      const next = new Map(prev);
      hits.forEach((el) => next.delete(el.id));
      return next;
    });
  };

  const onPointerDown = (e) => {
    if (textBox) return;
    if (e.button !== 0 && e.button !== 1) return;
    const pt = toWorld(e);
    if (tool === 'text' && e.button === 0) {
      // Keep focus off the board so the new text box can take it
      e.preventDefault();
      const rect = svgRef.current.getBoundingClientRect();
      setTextBox({ x: pt.x, y: pt.y, left: e.clientX - rect.left, top: e.clientY - rect.top, value: '' });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'pan' || e.button === 1) {
      pointerRef.current = { mode: 'pan', startX: e.clientX, startY: e.clientY, view };
      return;
    }
    if (tool === 'eraser') {
      erasedRef.current = new Map();
      pointerRef.current = { mode: 'erase' };
      eraseAt(pt);
      return;
    }
    const base = { id: newElementId(), kind: tool, color, width };
    const element = tool === 'pen' ? { ...base, points: [pt.x, pt.y] } : { ...base, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
    pointerRef.current = { mode: 'draw' };
    setDraft(element);
  };

  const onPointerMove = (e) => {
    const p = pointerRef.current;
    if (!p) return;
    if (p.mode === 'pan') {
      setView({ ...p.view, x: p.view.x + e.clientX - p.startX, y: p.view.y + e.clientY - p.startY });
      return;
    }
    const pt = toWorld(e);
    if (p.mode === 'erase') {
      eraseAt(pt);
      return;
    }
    setDraft((d) => {
      if (!d) return d;
      let next;
      if (d.kind === 'pen') {
        const n = d.points.length;
        if (n >= MAX_POINTS * 2 || Math.hypot(pt.x - d.points[n - 2], pt.y - d.points[n - 1]) < 1.5 / view.scale) return d;
        next = { ...d, points: [...d.points, Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10] };
      } else {
        next = { ...d, x2: pt.x, y2: pt.y };
      }
      sendPreview(next);
      return next;
    });
  };

  const onPointerUp = () => {
    const p = pointerRef.current;
    pointerRef.current = null;
    if (!p) return;
    if (p.mode === 'erase') {
      const erased = [...erasedRef.current.values()];
      erasedRef.current = new Map();
      if (erased.length) {
        removeElements(erased.map((el) => el.id));
        record({ type: 'remove', elements: erased.map(forUndo) });
      }
      return;
    }
    if (p.mode !== 'draw') return;
    const d = draftRef.current;
    setDraft(null);
    if (!d) return;
    const tiny = d.kind !== 'pen' && Math.hypot(d.x2 - d.x1, d.y2 - d.y1) < 3;
    if (!tiny) {
      addElements([d]);
      record({ type: 'add', elements: [d] });
    }
    if (socket) socket.emit('whiteboard:preview', { roomId: roomCode, element: null });
  };

  const commitText = () => {
    const box = textBox;
    setTextBox(null);
    const text = box?.value?.trim();
    if (!text) return;
    const el = { id: newElementId(), kind: 'text', color, x: box.x, y: box.y, text: box.value.slice(0, 500), fontSize: 14 + width * 2 };
    addElements([el]);
    record({ type: 'add', elements: [el] });
  };

  const zoomBy = (factor, center) => {
    setView((v) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
      const rect = svgRef.current?.getBoundingClientRect();
      const cx = center?.x ?? (rect ? rect.width / 2 : 0);
      const cy = center?.y ?? (rect ? rect.height / 2 : 0);
      const k = scale / v.scale;
      return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  };

  useEffect(() => {
    const node = svgRef.current;
    if (!node) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = node.getBoundingClientRect();
        zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (e) => {
    if (textBox) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (!mod && !e.altKey) {
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
    }
  };

  const otherDrawers = Object.values(previews).filter(Boolean);
  const cursor = tool === 'pan' ? 'grab' : tool === 'text' ? 'text' : tool === 'eraser' ? 'cell' : 'crosshair';

  return (
    <div className="cr-wb" ref={containerRef} tabIndex={0} onKeyDown={onKeyDown} aria-label="Shared whiteboard">
      <div className="cr-wb-toolbar" role="toolbar" aria-label="Whiteboard tools">
        {TOOLS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className={`cr-wb-tool ${tool === id ? 'cr-wb-tool--active' : ''}`} title={label} aria-label={label} aria-pressed={tool === id} onClick={() => setTool(id)}>
            <Icon size={15} />
          </button>
        ))}
        <span className="cr-wb-sep" />
        {COLORS.map((c) => (
          <button key={c} type="button" className={`cr-wb-swatch ${color === c ? 'cr-wb-swatch--active' : ''}`} style={{ background: c }} title={`Colour ${c}`} aria-label={`Colour ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} />
        ))}
        <span className="cr-wb-sep" />
        {WIDTHS.map((w) => (
          <button key={w} type="button" className={`cr-wb-tool ${width === w ? 'cr-wb-tool--active' : ''}`} title={`Thickness ${w}`} aria-label={`Thickness ${w}`} aria-pressed={width === w} onClick={() => setWidth(w)}>
            <span style={{ width: 14, height: w, borderRadius: w, background: 'currentColor' }} />
          </button>
        ))}
        <span className="cr-wb-sep" />
        <button type="button" className="cr-wb-tool" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!undoStack.length} onClick={undo}><Undo2 size={15} /></button>
        <button type="button" className="cr-wb-tool" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!redoStack.length} onClick={redo}><Redo2 size={15} /></button>
        <span className="cr-wb-sep" />
        <button type="button" className="cr-wb-tool" title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><ZoomOut size={15} /></button>
        <span style={{ fontSize: '0.72rem', minWidth: 38, textAlign: 'center', color: 'var(--text-secondary)' }}>{Math.round(view.scale * 100)}%</span>
        <button type="button" className="cr-wb-tool" title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><ZoomIn size={15} /></button>
        <button type="button" className="cr-wb-tool" title="Reset view" aria-label="Reset view" onClick={() => setView({ x: 0, y: 0, scale: 1 })}><Maximize size={15} /></button>
        <span className="cr-wb-sep" />
        <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => clearBoard('mine')} title="Remove only what you drew">
          <Trash2 size={13} /> Clear mine
        </button>
        {isModerator && (
          <button type="button" className="btn btn-danger sc-btn-sm" onClick={() => clearBoard('all')} title="Room moderator: clear the board for everyone">
            <Trash2 size={13} /> Clear board
          </button>
        )}
        {onClose && (
          <button type="button" className="btn btn-secondary sc-btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose}>
            Back to code
          </button>
        )}
      </div>

      <div className="cr-wb-canvas">
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          style={{ display: 'block', cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
            {sortedElements.map((el) => <ElementShape key={el.id} el={el} />)}
            {otherDrawers.map((p) => <ElementShape key={`preview-${p.element.id}`} el={p.element} ghost />)}
            {draft && <ElementShape el={draft} />}
          </g>
        </svg>
        {textBox && (
          <textarea
            className="cr-wb-text-input"
            autoFocus
            rows={2}
            maxLength={500}
            aria-label="Text to add to the whiteboard"
            style={{ left: textBox.left, top: textBox.top, color, fontSize: (14 + width * 2) * view.scale }}
            value={textBox.value}
            onChange={(e) => setTextBox({ ...textBox, value: e.target.value })}
            onBlur={commitText}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                commitText();
              } else if (e.key === 'Escape') {
                setTextBox(null);
              }
            }}
          />
        )}
        <div className="cr-wb-status" role="status" style={status.state === 'error' ? { color: '#b91c1c', borderColor: 'rgba(185,28,28,0.4)' } : undefined}>
          {status.message}
          {otherDrawers.length > 0 && ` · ${otherDrawers.map((p) => p.name).join(', ')} drawing`}
        </div>
      </div>
    </div>
  );
}
