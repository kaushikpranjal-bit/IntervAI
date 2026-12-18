import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Laptop,
  Server,
  Cpu,
  Database,
  Zap,
  Layers,
  Network,
  HardDrive,
  Globe,
  Trash2,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Move,
  ArrowRight,
  FileText,
  Hand,
} from 'lucide-react';
import interviewApi from '../../api/interviewApi';

const COMPONENT_TYPES = [
  { type: 'CLIENT', label: 'Client / User', icon: Laptop, color: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' },
  { type: 'LOAD_BALANCER', label: 'Load Balancer', icon: Server, color: 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100' },
  { type: 'API_GATEWAY', label: 'API Gateway', icon: Network, color: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100' },
  { type: 'SERVICE', label: 'Application Server', icon: Cpu, color: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' },
  { type: 'DATABASE', label: 'Database (SQL/NoSQL)', icon: Database, color: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' },
  { type: 'CACHE', label: 'Cache (Redis)', icon: Zap, color: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100' },
  { type: 'QUEUE', label: 'Message Queue', icon: Layers, color: 'bg-cyan-50 text-cyan-700 border-cyan-200 hover:bg-cyan-100' },
  { type: 'STORAGE', label: 'Object Storage', icon: HardDrive, color: 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100' },
  { type: 'EXTERNAL_SERVICE', label: 'External Service', icon: Globe, color: 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100' },
];

export default function SystemDesignCanvas({
  interviewId,
  question,
  socket,
  roomCode,
  isCompany,
  onSubmitted
}) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [diagramNotes, setDiagramNotes] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [connectSourceId, setConnectSourceId] = useState(null);
  const [activeTool, setActiveTool] = useState('select'); // 'select', 'connect', 'delete'
  
  const [history, setHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [aiEval, setAiEval] = useState(null);
  const [aiEvalStatus, setAiEvalStatus] = useState('NOT_SUBMITTED');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const canvasRef = useRef(null);
  const draggingNodeRef = useRef(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const canvasVersionRef = useRef(0);
  const inFlightCanvasSyncRef = useRef(false);
  const pendingCanvasSyncRef = useRef(null);

  // Load existing System Design state
  useEffect(() => {
    if (interviewId) {
      loadState();
    }
  }, [interviewId]);

  const loadState = async () => {
    try {
      const res = await interviewApi.getSystemDesignState(interviewId);
      const data = res.data?.systemDesign;
      if (data) {
        if (Array.isArray(data.nodes)) setNodes(data.nodes);
        if (Array.isArray(data.edges)) setEdges(data.edges);
        if (data.diagramNotes) setDiagramNotes(data.diagramNotes);
        if (typeof data.canvasVersion === 'number') canvasVersionRef.current = data.canvasVersion;
        if (data.aiEvaluation) setAiEval(data.aiEvaluation);
        setAiEvalStatus(data.aiEvaluationStatus || (data.aiEvaluation ? 'COMPLETED' : 'NOT_SUBMITTED'));
      }
    } catch (_) {}
  };

  // Push state to history stack for Undo/Redo
  const pushHistory = (newNodes, newEdges) => {
    const nextHistory = history.slice(0, historyIdx + 1);
    nextHistory.push({ nodes: JSON.parse(JSON.stringify(newNodes)), edges: JSON.parse(JSON.stringify(newEdges)) });
    setHistory(nextHistory);
    setHistoryIdx(nextHistory.length - 1);
  };

  const flushCanvasSync = useCallback(() => {
    if (!socket || !roomCode || inFlightCanvasSyncRef.current || !pendingCanvasSyncRef.current) return;
    const payload = pendingCanvasSyncRef.current;
    pendingCanvasSyncRef.current = null;
    inFlightCanvasSyncRef.current = true;

    socket.emit(
      'system-design:change',
      {
        roomId: roomCode,
        nodes: payload.nodes,
        edges: payload.edges,
        diagramNotes: payload.diagramNotes,
        canvasVersion: canvasVersionRef.current,
      },
      (ack) => {
        inFlightCanvasSyncRef.current = false;
        if (ack?.ok && typeof ack.canvasVersion === 'number') {
          canvasVersionRef.current = ack.canvasVersion;
          if (pendingCanvasSyncRef.current) {
            flushCanvasSync();
          }
        } else if (ack?.stale && typeof ack.canvasVersion === 'number') {
          canvasVersionRef.current = ack.canvasVersion;
          pendingCanvasSyncRef.current = null;
        }
      }
    );
  }, [socket, roomCode]);

  // Broadcast real-time canvas updates via Socket.IO using strict serialized version queue
  const broadcastChange = useCallback((updatedNodes, updatedEdges, notes) => {
    if (socket && roomCode) {
      pendingCanvasSyncRef.current = {
        nodes: updatedNodes,
        edges: updatedEdges,
        diagramNotes: notes !== undefined ? notes : diagramNotes,
      };
      flushCanvasSync();
    }
  }, [socket, roomCode, diagramNotes, flushCanvasSync]);

  // Socket.IO Listener for live collaboration updates
  useEffect(() => {
    if (!socket) return;

    const handleRemoteUpdate = (payload) => {
      if (payload) {
        if (payload.staleRejected) {
          pendingCanvasSyncRef.current = null;
          inFlightCanvasSyncRef.current = false;
        }
        if (typeof payload.canvasVersion === 'number') {
          canvasVersionRef.current = payload.canvasVersion;
        }
        if (Array.isArray(payload.nodes)) setNodes(payload.nodes);
        if (Array.isArray(payload.edges)) setEdges(payload.edges);
        if (payload.diagramNotes !== undefined) setDiagramNotes(payload.diagramNotes);
      }
    };

    const handleRoomState = (payload) => {
      pendingCanvasSyncRef.current = null;
      inFlightCanvasSyncRef.current = false;
      if (typeof payload?.canvasVersion === 'number') {
        canvasVersionRef.current = payload.canvasVersion;
      }
      if (payload?.systemDesign) {
        if (Array.isArray(payload.systemDesign.nodes)) setNodes(payload.systemDesign.nodes);
        if (Array.isArray(payload.systemDesign.edges)) setEdges(payload.systemDesign.edges);
        if (payload.systemDesign.diagramNotes !== undefined) setDiagramNotes(payload.systemDesign.diagramNotes);
      }
    };

    const handleCanvasAck = (payload) => {
      if (typeof payload?.canvasVersion === 'number' && payload.canvasVersion > canvasVersionRef.current) {
        canvasVersionRef.current = payload.canvasVersion;
      }
    };

    socket.on('system-design:update', handleRemoteUpdate);
    socket.on('system-design:ack', handleCanvasAck);
    socket.on('room-state', handleRoomState);
    return () => {
      socket.off('system-design:update', handleRemoteUpdate);
      socket.off('system-design:ack', handleCanvasAck);
      socket.off('room-state', handleRoomState);
    };
  }, [socket]);

  // Add component node to canvas
  const handleAddComponent = (compType) => {
    const comp = COMPONENT_TYPES.find(c => c.type === compType);
    const newNode = {
      id: `node-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: compType,
      label: comp ? comp.label : compType,
      x: 100 + (nodes.length % 5) * 40,
      y: 100 + (nodes.length % 5) * 30,
      notes: ''
    };

    const nextNodes = [...nodes, newNode];
    setNodes(nextNodes);
    pushHistory(nextNodes, edges);
    broadcastChange(nextNodes, edges);
  };

  // Node Drag Handlers
  const handleNodeMouseDown = (e, nodeId) => {
    if (activeTool === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(nodeId);
      } else if (connectSourceId !== nodeId) {
        // Create edge from connectSourceId to nodeId
        const newEdge = {
          id: `edge-${connectSourceId}-${nodeId}`,
          from: connectSourceId,
          to: nodeId,
          label: 'HTTP/RPC'
        };

        const edgeExists = edges.some(e => e.from === connectSourceId && e.to === nodeId);
        if (!edgeExists) {
          const nextEdges = [...edges, newEdge];
          setEdges(nextEdges);
          pushHistory(nodes, nextEdges);
          broadcastChange(nodes, nextEdges);
        }
        setConnectSourceId(null);
      }
      return;
    }

    if (activeTool === 'delete') {
      handleDeleteNode(nodeId);
      return;
    }

    setSelectedNodeId(nodeId);
    draggingNodeRef.current = nodeId;
    const node = nodes.find(n => n.id === nodeId);
    if (node) {
      dragOffsetRef.current = { x: e.clientX - node.x, y: e.clientY - node.y };
    }
  };

  // Debounced autosave of system design snapshot
  useEffect(() => {
    if (!interviewId || (nodes.length === 0 && edges.length === 0 && !diagramNotes)) return undefined;
    const timer = setTimeout(() => {
      interviewApi
        .saveSystemDesignState(interviewId, {
          questionId: question?._id || null,
          nodes,
          edges,
          diagramNotes,
          canvasState: { zoom, pan },
        })
        .catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, [interviewId, question?._id, nodes, edges, diagramNotes, zoom, pan]);

  const handleCanvasMouseMove = (e) => {
    if (isPanningRef.current) {
      setPan({
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      });
      return;
    }
    if (!draggingNodeRef.current) return;
    const nodeId = draggingNodeRef.current;
    const newX = Math.max(10, e.clientX - dragOffsetRef.current.x);
    const newY = Math.max(10, e.clientY - dragOffsetRef.current.y);

    setNodes(prev => {
      const next = prev.map(n => n.id === nodeId ? { ...n, x: newX, y: newY } : n);
      broadcastChange(next, edges);
      return next;
    });
  };

  const handleCanvasMouseUp = () => {
    if (isPanningRef.current) {
      isPanningRef.current = false;
    }
    if (draggingNodeRef.current) {
      draggingNodeRef.current = null;
      pushHistory(nodes, edges);
    }
  };

  const handleDeleteNode = (nodeId) => {
    const nextNodes = nodes.filter(n => n.id !== nodeId);
    const nextEdges = edges.filter(e => e.from !== nodeId && e.to !== nodeId);
    setNodes(nextNodes);
    setEdges(nextEdges);
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    pushHistory(nextNodes, nextEdges);
    broadcastChange(nextNodes, nextEdges);
  };

  const handleDeleteEdge = (edgeId) => {
    const nextEdges = edges.filter(e => e.id !== edgeId);
    setEdges(nextEdges);
    pushHistory(nodes, nextEdges);
    broadcastChange(nodes, nextEdges);
  };

  // Undo / Redo
  const handleUndo = () => {
    if (historyIdx > 0) {
      const prevIdx = historyIdx - 1;
      const state = history[prevIdx];
      setNodes(state.nodes);
      setEdges(state.edges);
      setHistoryIdx(prevIdx);
      broadcastChange(state.nodes, state.edges);
    }
  };

  const handleRedo = () => {
    if (historyIdx < history.length - 1) {
      const nextIdx = historyIdx + 1;
      const state = history[nextIdx];
      setNodes(state.nodes);
      setEdges(state.edges);
      setHistoryIdx(nextIdx);
      broadcastChange(state.nodes, state.edges);
    }
  };

  const handleClearCanvas = () => {
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    pushHistory([], []);
    broadcastChange([], []);
  };

  // Save Architecture Draft
  const handleSaveState = async () => {
    if (!interviewId) return;
    setSaving(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      await interviewApi.saveSystemDesignState(interviewId, {
        questionId: question?._id || null,
        nodes,
        edges,
        diagramNotes
      });
      setStatusMsg('Architecture draft saved successfully.');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save draft');
    } finally {
      setSaving(false);
    }
  };

  // Submit Architecture for AI Evaluation
  const handleSubmitArchitecture = async () => {
    if (!interviewId) return;
    setSubmitting(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await interviewApi.submitSystemDesign(interviewId, {
        questionId: question?._id || null,
        questionPrompt: question?.prompt || 'System Design Interview Problem',
        nodes,
        edges,
        diagramNotes
      });

      if (res.data?.systemDesign) {
        const systemDesign = res.data?.systemDesign;
        const evaluationStatus = systemDesign?.aiEvaluationStatus || 'FAILED';
        setAiEvalStatus(evaluationStatus);
        setStatusMsg(
          evaluationStatus === 'COMPLETED'
            ? 'Architecture submitted and AI evaluation completed.'
            : 'Architecture saved, but AI evaluation is unavailable.'
        );
        if (systemDesign?.aiEvaluation) {
          setAiEval(systemDesign.aiEvaluation);
        }
        if (onSubmitted) onSubmitted(systemDesign);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Failed to submit architecture');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedNode = nodes.find(n => n.id === selectedNodeId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--bg-primary)', color: 'var(--text-primary)', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--border-glass)' }}>
      {/* Header Bar */}
      <div style={{ background: 'rgba(var(--panel), 0.9)', borderBottom: '1px solid var(--border-glass)', padding: '12px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="badge badge-info" style={{ fontSize: '0.68rem' }}>
              SYSTEM DESIGN WHITEBOARD
            </span>
            <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', fontWeight: 600, color: socket?.connected ? 'var(--accent-emerald)' : 'var(--accent-amber)' }}>
              {socket?.connected ? '● Live Sync Connected' : '○ Live Sync Disconnected'}
            </span>
          </div>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)', margin: '4px 0 0' }}>
            {question?.prompt || 'System Design Whiteboard'}
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveState} disabled={saving}>
            {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
            Save Draft
          </button>

          {!isCompany && (
            <button type="button" className="btn btn-primary btn-sm" onClick={handleSubmitArchitecture} disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 size={14} /> Evaluating Architecture...
                </>
              ) : (
                <>
                  <Send size={14} /> Submit &amp; Evaluate
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          style={{
            background: aiEvalStatus === 'FAILED' ? 'rgba(245,158,11,0.1)' : 'rgba(16,185,129,0.1)',
            borderBottom: '1px solid var(--border-glass)',
            color: aiEvalStatus === 'FAILED' ? 'var(--accent-amber)' : 'var(--accent-emerald)',
            padding: '8px 16px',
            fontSize: '0.78rem',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          {aiEvalStatus === 'FAILED' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{statusMsg}</span>
        </div>
      )}

      {aiEvalStatus === 'FAILED' && !statusMsg && (
        <div role="status" style={{ background: 'rgba(245,158,11,0.1)', borderBottom: '1px solid rgba(245,158,11,0.25)', padding: '8px 16px', fontSize: '0.78rem', color: 'var(--accent-amber)' }}>
          This architecture was saved, but AI evaluation is unavailable.
        </div>
      )}

      {errorMsg && (
        <div style={{ background: 'rgba(244,63,94,0.1)', borderBottom: '1px solid rgba(244,63,94,0.25)', padding: '8px 16px', fontSize: '0.78rem', color: 'var(--accent-rose)', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <AlertCircle size={15} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Canvas Workspace & Toolbar */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden', position: 'relative' }}>
        <div style={{ width: '215px', background: 'rgba(var(--panel), 0.9)', borderRight: '1px solid var(--border-glass)', padding: '12px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', flexShrink: 0 }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Components
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {COMPONENT_TYPES.map((comp) => {
              const IconComp = comp.icon;
              return (
                <button
                  type="button"
                  key={comp.type}
                  onClick={() => handleAddComponent(comp.type)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 10px',
                    fontSize: '0.76rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-glass)',
                    background: 'rgba(var(--ink), 0.04)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <IconComp size={15} color="var(--accent-cyan)" />
                  <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{comp.label}</span>
                </button>
              );
            })}
          </div>

          <div style={{ paddingTop: '10px', borderTop: '1px solid var(--border-glass)', fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
            Tools &amp; Mode
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
            <button
              type="button"
              className={`btn btn-sm ${activeTool === 'select' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '6px 4px', fontSize: '0.7rem' }}
              onClick={() => { setActiveTool('select'); setConnectSourceId(null); }}
            >
              <Move size={13} /> Move
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeTool === 'connect' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '6px 4px', fontSize: '0.7rem' }}
              onClick={() => setActiveTool('connect')}
            >
              <ArrowRight size={13} /> Link
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeTool === 'pan' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flexDirection: 'column', padding: '6px 4px', fontSize: '0.7rem' }}
              onClick={() => { setActiveTool('pan'); setConnectSourceId(null); }}
            >
              <Hand size={13} /> Pan
            </button>
          </div>

          <div style={{ paddingTop: '10px', borderTop: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button type="button" className="btn btn-secondary btn-sm" style={{ padding: '5px' }} onClick={handleUndo} title="Undo"><Undo2 size={14} /></button>
            <button type="button" className="btn btn-secondary btn-sm" style={{ padding: '5px' }} onClick={handleRedo} title="Redo"><Redo2 size={14} /></button>
            <button type="button" className="btn btn-secondary btn-sm" style={{ padding: '5px' }} onClick={() => setZoom((z) => Math.min(1.5, z + 0.1))} title="Zoom In"><ZoomIn size={14} /></button>
            <button type="button" className="btn btn-secondary btn-sm" style={{ padding: '5px' }} onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))} title="Zoom Out"><ZoomOut size={14} /></button>
            <button type="button" className="btn btn-danger btn-sm" style={{ padding: '5px' }} onClick={handleClearCanvas} title="Clear"><RotateCcw size={14} /></button>
          </div>
        </div>

        <div
          ref={canvasRef}
          onMouseDown={(e) => {
            if (activeTool === 'pan' || e.button === 1) {
              isPanningRef.current = true;
              panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
            }
          }}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          style={{
            flex: 1,
            position: 'relative',
            overflow: 'hidden',
            userSelect: 'none',
            backgroundColor: 'var(--bg-primary)',
            backgroundImage: 'radial-gradient(circle, rgba(99, 102, 241, 0.25) 1.2px, transparent 1.2px)',
            backgroundSize: '24px 24px',
            cursor: activeTool === 'pan' ? 'grab' : 'crosshair',
          }}
        >
          <div style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'top left', width: '100%', height: '100%' }}>
            <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 0 }}>
              <defs>
                <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto">
                  <polygon points="0 0, 10 3.5, 0 7" fill="#06b6d4" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const fromNode = nodes.find((n) => n.id === edge.from);
                const toNode = nodes.find((n) => n.id === edge.to);
                if (!fromNode || !toNode) return null;
                const x1 = fromNode.x + 80;
                const y1 = fromNode.y + 25;
                const x2 = toNode.x + 80;
                const y2 = toNode.y + 25;
                return (
                  <g key={edge.id} style={{ pointerEvents: 'auto', cursor: 'pointer' }} onClick={() => handleDeleteEdge(edge.id)}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#06b6d4" strokeWidth="2.5" markerEnd="url(#arrowhead)" strokeDasharray="4" />
                    <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} fill="var(--text-primary)" fontSize="11" fontWeight="600" textAnchor="middle">
                      {edge.label || ''}
                    </text>
                  </g>
                );
              })}
            </svg>

            {nodes.map((node) => {
              const comp = COMPONENT_TYPES.find((c) => c.type === node.type) || COMPONENT_TYPES[0];
              const IconComp = comp.icon;
              const isSelected = selectedNodeId === node.id;
              const isConnectSource = connectSourceId === node.id;

              return (
                <div
                  key={node.id}
                  onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                  style={{
                    position: 'absolute',
                    left: `${node.x}px`,
                    top: `${node.y}px`,
                    zIndex: 10,
                    width: '176px',
                    padding: '10px',
                    borderRadius: '10px',
                    border: `1.5px solid ${isConnectSource ? '#f59e0b' : isSelected ? '#6366f1' : 'var(--border-glass)'}`,
                    background: 'rgba(var(--panel), 0.96)',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    cursor: 'grab',
                  }}
                >
                  <IconComp size={18} color="var(--accent-cyan)" style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <input
                      type="text"
                      value={node.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        const updated = nodes.map((n) => (n.id === node.id ? { ...n, label: val } : n));
                        setNodes(updated);
                        broadcastChange(updated, edges);
                      }}
                      style={{ background: 'transparent', fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)', border: 'none', borderBottom: '1px solid transparent', outline: 'none', width: '100%' }}
                    />
                    <span style={{ fontSize: '0.66rem', color: 'var(--text-muted)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{comp.type}</span>
                  </div>

                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
                    onClick={(e) => { e.stopPropagation(); handleDeleteNode(node.id); }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ width: '250px', background: 'rgba(var(--panel), 0.9)', borderLeft: '1px solid var(--border-glass)', padding: '14px', display: 'flex', flexDirection: 'column', gap: '14px', overflowY: 'auto', flexShrink: 0, fontSize: '0.78rem' }}>
          <div>
            <h4 style={{ fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FileText size={14} color="var(--accent-cyan)" /> Architectural Notes
            </h4>
            <textarea
              rows={6}
              value={diagramNotes}
              onChange={(e) => {
                const val = e.target.value;
                setDiagramNotes(val);
                broadcastChange(nodes, edges, val);
              }}
              placeholder="Explain architecture, data flow, caching, and trade-offs..."
              className="form-input"
              style={{ fontSize: '0.76rem', padding: '8px' }}
            />
          </div>

          {selectedNode && (
            <div style={{ paddingTop: '10px', borderTop: '1px solid var(--border-glass)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <strong style={{ color: 'var(--text-primary)' }}>Selected Node</strong>
              <div>
                <label className="form-label" style={{ fontSize: '0.68rem' }}>Label</label>
                <input
                  type="text"
                  value={selectedNode.label}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNodes(nodes.map((n) => (n.id === selectedNode.id ? { ...n, label: val } : n)));
                  }}
                  className="form-input"
                  style={{ fontSize: '0.76rem', padding: '6px 8px' }}
                />
              </div>
              <div>
                <label className="form-label" style={{ fontSize: '0.68rem' }}>Notes</label>
                <input
                  type="text"
                  value={selectedNode.notes || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNodes(nodes.map((n) => (n.id === selectedNode.id ? { ...n, notes: val } : n)));
                  }}
                  placeholder="e.g. Redis Cluster (3 shards)"
                  className="form-input"
                  style={{ fontSize: '0.76rem', padding: '6px 8px' }}
                />
              </div>
            </div>
          )}

          {aiEval && (
            <div style={{ paddingTop: '10px', borderTop: '1px solid var(--border-glass)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--accent-emerald)' }}>
                <Sparkles size={14} /> AI Evaluation
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', textAlign: 'center' }}>
                <div style={{ background: 'rgba(var(--ink), 0.03)', padding: '8px', borderRadius: '8px', border: '1px solid var(--border-glass)' }}>
                  <span style={{ fontSize: '0.66rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Overall</span>
                  <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-emerald)' }}>{aiEval.overallScore}/100</div>
                </div>
                <div style={{ background: 'rgba(var(--ink), 0.03)', padding: '8px', borderRadius: '8px', border: '1px solid var(--border-glass)' }}>
                  <span style={{ fontSize: '0.66rem', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Scalability</span>
                  <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-cyan)' }}>{aiEval.scalabilityScore}/100</div>
                </div>
              </div>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.5, background: 'rgba(var(--ink), 0.03)', padding: '8px', borderRadius: '8px', border: '1px solid var(--border-glass)', margin: 0 }}>
                {aiEval.summary}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
