import React, { useState, useEffect, useRef } from 'react';
import { useSocket } from '../../context/SocketContext';
import { useAuth } from '../../context/AuthContext';
import monitoringApi from '../../api/monitoringApi';
import QRCodeView from '../ui/QRCodeView';
import CvProctoringPanel from './CvProctoringPanel';
import CameraTile from './CameraTile';
import {
  ShieldAlert,
  Video,
  MessageSquare,
  Send,
  AlertTriangle,
  CheckCircle2,
  XCircle,
} from 'lucide-react';

export default function MonitorPanel({
  roomCode,
  interviewId,
  interview,
  localStream = null,
  candidateStream = null,
  secondaryStream = null,
  isSecondaryCamActive: propSecondaryActive = false,
  dualCamPairing = null,
}) {
  const { socket } = useSocket();
  const { user, isStudent, isCompany } = useAuth();
  const [activeTab, setActiveTab] = useState('proctor'); // 'proctor', 'chat'

  // Determine if this interview session is a Company interview
  const isCompanyInterview = Boolean(
    !interview?.mockMode && (
      isCompany ||
      interview?.createdBy?.accountRole === 'COMPANY' ||
      interview?.createdBy?.accountRole === 'INTERVIEWER' ||
      interview?.participants?.some((p) => p.role === 'COMPANY' || p.role === 'INTERVIEWER') ||
      Boolean(interview?.settings?.enableSecondaryCamera)
    )
  );

  // Real persisted proctoring log; no demo records.
  const [violations, setViolations] = useState([]);
  const [monitoringError, setMonitoringError] = useState('');

  // Real-time interview chat. Starts empty for a new room.
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');

  useEffect(() => {
    if (!interviewId) return;
    let cancelled = false;
    monitoringApi.getInterviewViolations(interviewId).then((response) => {
      if (cancelled) return;
      setMonitoringError('');
      const rows = response?.data?.violations || [];
      setViolations(rows.map((row) => ({
        id: row._id,
        message: `${row.studentId?.fullName || 'Student'}: ${String(row.violationType || 'OTHER').replaceAll('_', ' ')}`,
        time: new Date(row.timestamp || row.createdAt || Date.now()).toLocaleTimeString(),
        severity: row.severity || 'MEDIUM',
        reviewStatus: row.reviewStatus || 'UNREVIEWED',
        type: row.reviewStatus === 'DISMISSED' ? 'dismissed' : 'warning',
      })));
    }).catch((error) => {
      if (!cancelled) {
        setMonitoringError(error?.response?.data?.message || error?.message || 'Unable to load monitoring events.');
      }
    });
    return () => { cancelled = true; };
  }, [interviewId]);

  // Dual-Camera States (only applicable in company interviews, token provided centrally)
  const isSecondaryCamActive = Boolean(propSecondaryActive || secondaryStream);
  const pairingUrl = dualCamPairing?.pairingUrl || '';
  const pairingMeta = dualCamPairing?.pairingMeta || { tunnelUrl: '', lanUrl: '' };
  const secondaryVideoRef = useRef(null);

  // Sync secondary stream to video element when tab becomes active
  useEffect(() => {
    if (secondaryVideoRef.current && secondaryStream) {
      if (secondaryVideoRef.current.srcObject !== secondaryStream) {
        secondaryVideoRef.current.srcObject = secondaryStream;
      }
      secondaryVideoRef.current.play().catch(() => {});
    }
  }, [secondaryStream, activeTab]);

  const handleReviewViolation = async (logId, reviewStatus) => {
    try {
      await monitoringApi.reviewViolation(logId, { reviewStatus });
      setViolations((prev) =>
        prev.map((v) =>
          String(v.id) === String(logId)
            ? { ...v, reviewStatus, type: reviewStatus === 'DISMISSED' ? 'dismissed' : 'warning' }
            : v
        )
      );
    } catch (err) {
      setMonitoringError(err.message || 'Unable to update review status');
    }
  };

  useEffect(() => {
    if (!interviewId) return;
    import('../../api/interviewApi').then(({ default: interviewApi }) => {
      interviewApi.getChatHistory(interviewId).then((res) => {
        const rows = res?.data?.messages || [];
        if (rows.length > 0) {
          setMessages(rows.map((m) => ({
            id: m._id,
            userId: m.userId,
            sender: m.senderName,
            role: m.senderRole,
            text: m.text,
            time: new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            isMe: String(m.userId) === String(user?.id || user?._id),
          })));
        }
      }).catch(() => {});
    });
  }, [interviewId, user?.id, user?._id]);

  useEffect(() => {
    if (!socket) return;
    const onChat = (data) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === data.id)) return prev;
        return [...prev, { ...data, time: new Date(data.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), isMe: String(data.userId) === String(user?.id || user?._id) }];
      });
    };
    socket.on('chat:message', onChat);
    return () => socket.off('chat:message', onChat);
  }, [socket, user]);

  // Tab switch, fullscreen exit, and clipboard violation detection respecting interview settings
  useEffect(() => {
    if (!isCompanyInterview || !isStudent || !socket || !roomCode || !interviewId) return;

    const settings = interview?.settings || {};
    const detectTabSwitch = settings.detectTabSwitch !== false;
    const requireFullscreen = Boolean(settings.requireFullscreen);
    const allowCopyPaste = Boolean(settings.allowCopyPaste);

    const lastByType = {};
    const emitViolation = (violationType, severity = 'MEDIUM', metadata = {}) => {
      const now = Date.now();
      if (now - (lastByType[violationType] || 0) < 2500) return;
      lastByType[violationType] = now;
      socket.emit('monitoring:violation', {
        roomId: roomCode,
        studentId: user?.id || user?._id,
        violationType,
        severity,
        metadata,
        interviewId,
      });
    };

    const handleVisibilityChange = () => {
      if (detectTabSwitch && document.hidden) {
        emitViolation('TAB_HIDDEN', 'HIGH', { reason: 'Browser tab lost focus or was hidden' });
      }
    };

    const handleFullscreenChange = () => {
      if (requireFullscreen && !document.fullscreenElement) {
        emitViolation('FULLSCREEN_EXIT', 'MEDIUM', { reason: 'Candidate exited fullscreen mode' });
      }
    };

    const handleCopy = () => {
      if (!allowCopyPaste) {
        emitViolation('COPY', 'LOW', { reason: 'Clipboard copy event detected' });
      }
    };

    const handlePaste = () => {
      if (!allowCopyPaste) {
        emitViolation('PASTE', 'LOW', { reason: 'Clipboard paste event detected' });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
    };
  }, [socket, roomCode, interviewId, user, isStudent, interview?.settings, isCompanyInterview]);

  // Socket Violation Alert (Preserved existing logic)
  useEffect(() => {
    if (!socket) return;

    const handleViolationAlert = (data) => {
      const id = data.logId || `${data.studentId}-${data.violationType}-${data.timestamp}`;
      setViolations((prev) => {
        if (prev.some((violation) => String(violation.id) === String(id))) return prev;
        return [
        {
          id,
          message: `${data.studentName || data.studentId || 'Student'}: ${String(data.violationType || 'Monitoring violation').replaceAll('_', ' ')}`,
          time: new Date(data.timestamp || Date.now()).toLocaleTimeString(),
          severity: data.severity || 'MEDIUM',
          reviewStatus: data.reviewStatus || 'UNREVIEWED',
          type: 'warning',
        },
        ...prev,
        ];
      });
    };

    socket.on('violation-alert', handleViolationAlert);
    return () => {
      socket.off('violation-alert', handleViolationAlert);
    };
  }, [socket]);

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;

    const newMsg = {
      id: Date.now(),
      sender: user?.fullName || 'User',
      text: chatInput.trim(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isMe: true,
    };

    if (socket && roomCode) {
      socket.emit('chat:message', { roomId: roomCode, text: newMsg.text });
    }
    setChatInput('');
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'rgba(var(--panel), 0.9)', borderLeft: '1px solid var(--border-glass)', fontSize: '0.78rem', overflow: 'hidden', color: 'var(--text-primary)' }}>
      {/* Tab Switcher Ribbon */}
      <div style={{ height: '42px', background: 'rgba(var(--ink), 0.03)', borderBottom: '1px solid var(--border-glass)', padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <button
            type="button"
            onClick={() => setActiveTab('proctor')}
            style={{
              padding: '5px 10px',
              borderRadius: '6px',
              fontSize: '0.75rem',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              border: activeTab === 'proctor' ? '1px solid rgba(99, 102, 241, 0.4)' : '1px solid transparent',
              background: activeTab === 'proctor' ? 'rgba(99, 102, 241, 0.16)' : 'transparent',
              color: activeTab === 'proctor' ? 'var(--text-primary)' : 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            <Video size={13} />
            <span>{isCompanyInterview ? 'Dual-Cam' : 'Proctoring'}</span>
            {violations.some((v) => v.type === 'warning') && (
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--accent-amber)' }} />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            style={{
              padding: '5px 10px',
              borderRadius: '6px',
              fontSize: '0.75rem',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              border: activeTab === 'chat' ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid transparent',
              background: activeTab === 'chat' ? 'rgba(16, 185, 129, 0.16)' : 'transparent',
              color: activeTab === 'chat' ? 'var(--text-primary)' : 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            <MessageSquare size={13} />
            <span>Chat ({messages.length})</span>
          </button>
        </div>
      </div>

      {isStudent && isCompanyInterview && (
        <div
          style={
            activeTab === 'proctor'
              ? { padding: '12px 14px 0' }
              : { position: 'fixed', left: '-9999px', top: 0, height: '1px', width: '1px', overflow: 'hidden', opacity: 0, pointerEvents: 'none' }
          }
        >
          <CvProctoringPanel interviewId={interviewId} localStream={localStream} />
        </div>
      )}

      {/* Tab 1: Dual-Camera Proctoring & Violation Logs */}
      {activeTab === 'proctor' && (
        <div style={{ flex: 1, padding: '14px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ padding: '10px', borderRadius: '8px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', fontSize: '0.74rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
            {isCompanyInterview
              ? 'Automated monitoring signals are advisory telemetry for human review—never automatic rejections. Primary CV runs locally without storing raw video; the secondary phone camera streams live P2P video only.'
              : 'Informal peer practice & group coding mode: strict proctoring is disabled so you can collaborate freely.'}
          </div>

          {isCompanyInterview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', fontWeight: 600 }}>
                <span>Student Feeds</span>
                <span style={{ fontSize: '0.7rem', color: isSecondaryCamActive ? 'var(--accent-emerald)' : 'var(--text-muted)' }}>
                  {isSecondaryCamActive ? 'Secondary camera connected' : 'Secondary camera not connected'}
                </span>
              </div>

              <CameraTile
                label="Primary Face Cam"
                stream={candidateStream}
                muted
                placeholderText="Waiting for candidate camera"
                isActive={Boolean(candidateStream)}
              />

              <CameraTile
                stream={secondaryStream}
                videoRef={secondaryVideoRef}
                label="Secondary Angle"
                isSecondary={true}
                isActive={isSecondaryCamActive || Boolean(secondaryStream)}
                placeholderText="Secondary Phone Camera (Scan QR to pair)"
                subLabel="Over-the-shoulder workspace view"
              />
            </div>
          )}

          {isCompanyInterview && pairingUrl && (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: '4px' }}>
              <QRCodeView
                roomCode={roomCode}
                pairingUrl={pairingUrl}
                tunnelUrl={pairingMeta.tunnelUrl}
                lanUrl={pairingMeta.lanUrl}
              />
            </div>
          )}

          {monitoringError && (
            <p role="alert" style={{ fontSize: '0.74rem', color: 'var(--accent-rose)', background: 'rgba(244,63,94,0.1)', border: '1px solid rgba(244,63,94,0.25)', padding: '8px', borderRadius: '6px', margin: 0 }}>
              {monitoringError}
            </p>
          )}

          {isCompanyInterview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', fontWeight: 700 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <ShieldAlert size={14} color="var(--accent-amber)" />
                  <span>Violation & Telemetry Log</span>
                </span>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {violations.length} events
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
                {violations.length === 0 ? (
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center', padding: '12px', background: 'rgba(var(--ink), 0.02)', borderRadius: '8px', border: '1px dashed var(--border-glass)' }}>
                    No alerts detected.
                  </div>
                ) : (
                  violations.map((v) => (
                    <div
                      key={v.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: `1px solid ${v.reviewStatus === 'DISMISSED' ? 'var(--border-glass)' : v.type === 'warning' ? 'rgba(245,158,11,0.3)' : 'var(--border-glass)'}`,
                        background: v.reviewStatus === 'DISMISSED' ? 'rgba(var(--ink), 0.02)' : v.type === 'warning' ? 'rgba(245,158,11,0.08)' : 'rgba(var(--ink), 0.04)',
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '8px',
                        fontSize: '0.74rem',
                        opacity: v.reviewStatus === 'DISMISSED' ? 0.55 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px', minWidth: 0 }}>
                        {v.reviewStatus === 'DISMISSED' ? (
                          <XCircle size={13} color="var(--text-muted)" style={{ flexShrink: 0, marginTop: '2px' }} />
                        ) : v.type === 'warning' ? (
                          <AlertTriangle size={13} color="var(--accent-amber)" style={{ flexShrink: 0, marginTop: '2px' }} />
                        ) : (
                          <CheckCircle2 size={13} color="var(--accent-emerald)" style={{ flexShrink: 0, marginTop: '2px' }} />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', textDecoration: v.reviewStatus === 'DISMISSED' ? 'line-through' : 'none' }}>{v.message}</span>
                          {isCompany && v.id && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                              <button
                                type="button"
                                onClick={() => handleReviewViolation(v.id, 'CONFIRMED')}
                                className={`btn btn-sm ${v.reviewStatus === 'CONFIRMED' ? 'btn-success' : 'btn-secondary'}`}
                                style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReviewViolation(v.id, 'DISMISSED')}
                                className="btn btn-secondary btn-sm"
                                style={{ padding: '2px 7px', fontSize: '0.68rem' }}
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', flexShrink: 0, fontFamily: 'var(--font-mono)' }}>
                        {v.time}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Live Collaborative Chat */}
      {activeTab === 'chat' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'rgba(var(--panel), 0.7)' }}>
          <div style={{ flex: 1, padding: '12px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', userSelect: 'text' }}>
            {messages.length === 0 ? (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center', padding: '24px 0' }}>
                No chat messages yet. Start collaborating below.
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.isMe ? 'flex-end' : 'flex-start' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '2px' }}>
                    <strong style={{ color: 'var(--text-secondary)' }}>{m.sender}</strong>
                    <span>•</span>
                    <span>{m.time}</span>
                  </div>
                  <div
                    style={{
                      maxWidth: '85%',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      fontSize: '0.78rem',
                      lineHeight: 1.45,
                      background: m.isMe ? 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))' : 'rgba(var(--ink), 0.06)',
                      border: m.isMe ? 'none' : '1px solid var(--border-glass)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {m.text}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSendMessage} style={{ padding: '10px', background: 'rgba(var(--ink), 0.02)', borderTop: '1px solid var(--border-glass)', display: 'flex', gap: '6px' }}>
            <input
              type="text"
              placeholder="Send message to room..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              className="form-input"
              style={{ flex: 1, padding: '7px 10px', fontSize: '0.78rem' }}
            />
            <button type="submit" disabled={!chatInput.trim()} className="btn btn-primary btn-sm">
              <Send size={13} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
