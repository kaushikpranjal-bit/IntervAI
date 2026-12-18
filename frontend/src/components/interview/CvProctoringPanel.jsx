import React, { useEffect, useRef, useState } from 'react';
import { useSocket } from '../../context/SocketContext';
import { useAuth } from '../../context/AuthContext';
import monitoringApi from '../../api/monitoringApi';
import { CvProctoringController } from '../../cv-proctoring/proctoring-controller';

const VIOLATION_SEVERITY = {
  CANDIDATE_ABSENT: 'HIGH',
  MULTIPLE_PEOPLE: 'HIGH',
  PROHIBITED_OBJECT: 'HIGH',
  LOOKING_AWAY: 'MEDIUM',
};

export default function CvProctoringPanel({ interviewId, localStream = null }) {
  const { socket } = useSocket();
  const { isStudent } = useAuth();

  const videoRef = useRef(null);
  const controllerRef = useRef(null);

  const [status, setStatus] = useState('starting');
  const [faceStatus, setFaceStatus] = useState('—');
  const [lastViolation, setLastViolation] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isStudent || !interviewId || !videoRef.current) {
      return undefined;
    }

    let cancelled = false;
    let heartbeatTimer = null;
    const startedAtMs = Date.now();
    const videoEl = videoRef.current;

    const sendHeartbeat = (monitoringStatus, cameraConnected, failureReason = '') => {
      const elapsedSeconds = Math.max(0, Math.round((Date.now() - startedAtMs) / 1000));
      if (socket?.connected) {
        socket.emit('monitoring:heartbeat', {
          interviewId,
          monitoringStatus,
          cameraConnected,
          failureReason,
          elapsedSeconds,
        });
      } else {
        monitoringApi.recordHeartbeat({
          interviewId,
          monitoringStatus,
          cameraConnected,
          failureReason,
          elapsedSeconds,
        }).catch(() => {});
      }
    };

    const controller = new CvProctoringController({
      detectionIntervalMs: 500,
      violationPersistenceMs: 3000,
      callbacks: {
        onDetection: (result) => {
          if (cancelled) return;
          setFaceStatus(result.status);
        },

        onViolation: (violation) => {
          if (cancelled) return;

          setLastViolation(violation);

          if (!socket?.connected) {
            setError('A violation was detected locally but could not be sent because the monitoring connection is unavailable.');
            return;
          }

          socket.emit('monitoring:violation', {
            interviewId,
            violationType: violation.type,
            metadata: violation.metadata || {},
            severity:
              VIOLATION_SEVERITY[violation.type] || 'MEDIUM',
          });
        },
      },
    });

    controllerRef.current = controller;
    const onMonitoringError = (payload) => {
      if (!cancelled) {
        setError(payload?.message || 'The monitoring service could not save a detected violation.');
      }
    };
    socket?.on('error-event', onMonitoringError);

    async function start() {
      try {
        setStatus('starting');
        setError('');

        await controller.start(videoRef.current, localStream || undefined);

        if (!cancelled) {
          setStatus('active');
          sendHeartbeat('ACTIVE', true);
          heartbeatTimer = setInterval(() => {
            if (!cancelled) {
              sendHeartbeat('ACTIVE', true);
            }
          }, 10000);
        }
      } catch (err) {
        console.warn('[CV Proctoring] Failed to start:', err?.message || err);

        if (!cancelled) {
          setStatus('error');
          const msg = String(err?.message || '').toLowerCase();
          if (err?.name === 'NotAllowedError' || msg.includes('permission')) {
            setError('Camera permission is denied. Hardware access issues are not logged as suspicious behavior.');
            sendHeartbeat('FAILED', false, 'Camera permission denied');
          } else if (err?.name === 'NotFoundError' || msg.includes('device')) {
            setError('No camera device was detected. Hardware availability errors are separated from integrity alerts.');
            sendHeartbeat('FAILED', false, 'No camera device detected');
          } else {
            const errText = err?.message || 'Unable to start camera-based proctoring (device or model unavailable).';
            setError(errText);
            sendHeartbeat('FAILED', false, errText);
          }
        }

        try { controller.stop(); } catch (_) {}
      }
    }

    start();

    return () => {
      cancelled = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      sendHeartbeat('DISCONNECTED', false, 'Monitoring panel closed');
      socket?.off('error-event', onMonitoringError);
      try { controller.stop(); } catch (_) {}
      if (videoEl) {
        try { videoEl.srcObject = null; } catch (_) {}
      }
      controllerRef.current = null;
    };
  }, [interviewId, isStudent, localStream, socket]);

  if (!isStudent) {
    return null;
  }

  return (
    <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-primary)' }}>
          AI Proctoring & Vision
        </span>
        <span
          style={{
            fontSize: '0.7rem',
            fontWeight: 600,
            color: status === 'active' ? 'var(--accent-emerald)' : status === 'error' ? 'var(--accent-rose)' : 'var(--accent-amber)',
          }}
        >
          {status === 'active' ? '● Detecting on this device' : status === 'error' ? 'Error' : 'Starting...'}
        </span>
      </div>

      <div style={{ borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-glass)', background: '#05060a', position: 'relative' }}>
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block' }}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '0.7rem' }}>
        <div style={{ padding: '8px', borderRadius: '8px', background: 'rgba(var(--panel), 0.7)', border: '1px solid var(--border-glass)' }}>
          <div style={{ color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Face status</div>
          <div style={{ marginTop: '3px', fontWeight: 600, color: 'var(--text-primary)' }}>{faceStatus}</div>
        </div>

        <div style={{ padding: '8px', borderRadius: '8px', background: 'rgba(var(--panel), 0.7)', border: '1px solid var(--border-glass)' }}>
          <div style={{ color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Last alert</div>
          <div style={{ marginTop: '3px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {lastViolation?.type || 'None'}
          </div>
        </div>
      </div>

      {error && (
        <p style={{ fontSize: '0.72rem', color: 'var(--accent-rose)', background: 'rgba(244,63,94,0.1)', padding: '8px', borderRadius: '6px', border: '1px solid rgba(244,63,94,0.25)', margin: 0, lineHeight: 1.4 }}>
          {error}
        </p>
      )}
    </div>
  );
}
