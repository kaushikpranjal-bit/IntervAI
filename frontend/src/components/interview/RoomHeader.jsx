import React, { useState, useEffect } from 'react';
import {
  Code2,
  Copy,
  Check,
  Clock,
  Video,
  VideoOff,
  Mic,
  MicOff,
  MonitorUp,
  Maximize2,
  Minimize2,
  LogOut,
  StopCircle,
  PanelLeftClose,
  PanelLeft,
  PanelRightClose,
  PanelRight,
  ArrowLeftRight,
  PenTool,
} from 'lucide-react';
import ThemeToggle from '../common/ThemeToggle';

export default function RoomHeader({
  roomCode,
  title,
  durationMinutes = 60,
  startedAt = null,
  expectedEndsAt = null,
  onLeave,
  onOpenEndModal,
  ending = false,
  editingState = 'granted',
  editorName = 'You',
  isCompany = false,
  isProblemPaneCollapsed = false,
  onToggleProblemPane,
  isRightSidebarCollapsed = false,
  onToggleRightSidebar,
  mediaStatus = { camera: false, mic: false, screen: false, connected: false },
  onOpenMediaTab,
  isP2P = false,
  onSwapRoles,
  swappingRoles = false,
  showWhiteboard = false,
  onToggleWhiteboard,
}) {
  const [copied, setCopied] = useState(false);

  const computeInitialTime = () => {
    if (expectedEndsAt) {
      return Math.max(0, Math.floor((new Date(expectedEndsAt).getTime() - Date.now()) / 1000));
    }
    if (startedAt) {
      const elapsed = Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000);
      const total = (durationMinutes || 60) * 60;
      return Math.max(0, total - elapsed);
    }
    return (durationMinutes || 60) * 60;
  };

  const [timeLeft, setTimeLeft] = useState(computeInitialTime);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    setTimeLeft(computeInitialTime());
  }, [startedAt, expectedEndsAt, durationMinutes]);

  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTime = (secs) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const copyCode = () => {
    navigator.clipboard.writeText(roomCode || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const isLowTime = timeLeft < 300;

  return (
    <header
      style={{
        height: '52px',
        background: 'rgba(var(--panel), 0.94)',
        borderBottom: '1px solid var(--border-glass)',
        padding: '0 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '0.8rem',
        color: 'var(--text-primary)',
        flexShrink: 0,
        userSelect: 'none',
        zIndex: 30,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '26px',
              height: '26px',
              borderRadius: '7px',
              background: 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            <Code2 size={14} />
          </div>
          <span className="brand-text" style={{ fontSize: '0.95rem', fontWeight: 700 }}>
            IntervAI
          </span>
        </div>

        <span style={{ color: 'var(--border-glass-hover)' }}>/</span>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            background: 'rgba(var(--ink), 0.04)',
            border: '1px solid var(--border-glass)',
            padding: '3px 8px',
            borderRadius: '6px',
          }}
        >
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', fontWeight: 700, color: 'var(--accent-cyan)' }}>
            {roomCode}
          </span>
          <button
            type="button"
            onClick={copyCode}
            style={{
              background: 'none',
              border: 'none',
              color: copied ? 'var(--accent-emerald)' : 'var(--text-muted)',
              cursor: 'pointer',
              padding: '2px',
              display: 'inline-flex',
            }}
            title="Copy room code"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>

        <span style={{ color: 'var(--text-secondary)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '240px' }}>
          {title || 'Collaborative Session'}
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 10px',
            borderRadius: '999px',
            background: editingState === 'granted' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(99, 102, 241, 0.12)',
            border: `1px solid ${editingState === 'granted' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(99, 102, 241, 0.3)'}`,
            fontSize: '0.73rem',
            fontWeight: 600,
            color: editingState === 'granted' ? 'var(--accent-emerald)' : 'var(--text-primary)',
          }}
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: editingState === 'granted' ? 'var(--accent-emerald)' : 'var(--accent-cyan)',
            }}
          />
          <span>{editingState === 'granted' ? "You're editing" : `${editorName} is editing`}</span>
        </div>

        <button
          type="button"
          onClick={onOpenMediaTab}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 10px',
            borderRadius: '7px',
            background: 'rgba(var(--ink), 0.04)',
            border: '1px solid var(--border-glass)',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            fontSize: '0.73rem',
          }}
          title="Open Media Controls"
        >
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              background: mediaStatus.connected ? 'var(--accent-emerald)' : 'var(--text-muted)',
            }}
          />
          <span>{mediaStatus.connected ? 'Stream Live' : 'Standby'}</span>
          {mediaStatus.mic ? <Mic size={13} color="var(--accent-emerald)" /> : <MicOff size={13} color="var(--accent-rose)" />}
          {mediaStatus.camera ? <Video size={13} color="var(--accent-cyan)" /> : <VideoOff size={13} color="var(--text-muted)" />}
          {mediaStatus.screen && <MonitorUp size={13} color="var(--accent-primary)" />}
        </button>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontFamily: 'var(--font-mono)',
            fontSize: '0.78rem',
            padding: '4px 10px',
            borderRadius: '7px',
            border: `1px solid ${isLowTime ? 'rgba(244,63,94,0.45)' : 'var(--border-glass)'}`,
            background: isLowTime ? 'rgba(244,63,94,0.14)' : 'rgba(var(--ink), 0.04)',
            color: isLowTime ? 'var(--accent-rose)' : 'var(--text-primary)',
            fontWeight: 700,
          }}
          title="Session countdown"
        >
          <Clock size={13} />
          <span>{formatTime(timeLeft)}</span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        {isP2P && onSwapRoles && (
          <button
            type="button"
            onClick={onSwapRoles}
            disabled={swappingRoles}
            className="btn btn-secondary btn-sm"
            style={{ fontSize: '0.74rem', padding: '5px 10px' }}
            title="Switch Interviewer / Candidate roles"
          >
            <ArrowLeftRight size={13} />
            <span>{swappingRoles ? 'Swapping...' : 'Swap Roles'}</span>
          </button>
        )}

        {onToggleWhiteboard && (
          <button
            type="button"
            onClick={onToggleWhiteboard}
            className={`btn btn-sm ${showWhiteboard ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '0.74rem', padding: '5px 10px' }}
            title="Toggle Shared Whiteboard"
          >
            <PenTool size={13} />
            <span>Whiteboard</span>
          </button>
        )}

        {onToggleProblemPane && (
          <button
            type="button"
            onClick={onToggleProblemPane}
            className="btn btn-secondary btn-sm"
            style={{ fontSize: '0.74rem', padding: '5px 9px' }}
            title={isProblemPaneCollapsed ? 'Show Problem Panel' : 'Collapse Problem Panel'}
          >
            {isProblemPaneCollapsed ? <PanelLeft size={13} /> : <PanelLeftClose size={13} />}
          </button>
        )}

        {onToggleRightSidebar && (
          <button
            type="button"
            onClick={onToggleRightSidebar}
            className="btn btn-secondary btn-sm"
            style={{ fontSize: '0.74rem', padding: '5px 9px' }}
            title={isRightSidebarCollapsed ? 'Show Right Widgets' : 'Collapse Right Widgets'}
          >
            {isRightSidebarCollapsed ? <PanelRight size={13} /> : <PanelRightClose size={13} />}
          </button>
        )}

        <ThemeToggle compact />

        <button
          type="button"
          onClick={toggleFullscreen}
          className="btn btn-secondary btn-sm"
          style={{ fontSize: '0.74rem', padding: '5px 8px' }}
          title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>

        <button
          type="button"
          onClick={onLeave}
          className="btn btn-secondary btn-sm"
          style={{ fontSize: '0.74rem', padding: '5px 10px' }}
          title="Leave Room"
        >
          <LogOut size={13} />
          <span>Leave</span>
        </button>

        {isCompany && (
          <button
            type="button"
            onClick={onOpenEndModal}
            disabled={ending}
            className="btn btn-danger btn-sm"
            style={{ fontSize: '0.74rem', padding: '5px 10px' }}
            title="Conclude interview and generate the report"
          >
            <StopCircle size={13} />
            <span>{ending ? 'Ending...' : 'End Interview'}</span>
          </button>
        )}
      </div>
    </header>
  );
}
