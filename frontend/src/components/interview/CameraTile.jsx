import React, { useEffect, useRef } from 'react';
import { Camera, Smartphone, VideoOff } from 'lucide-react';
import VideoTile from './VideoTile';

/**
 * Standardized video tile component for primary and secondary cameras.
 * Responsively sizes across narrow mobile viewports and desktop dashboards,
 * safely attaching MediaStream objects and preventing stale references.
 */
export default function CameraTile({
  stream = null,
  videoRef: externalVideoRef = null,
  label = 'Camera',
  subLabel = '',
  isSecondary = false,
  isActive = false,
  placeholderText = '',
  muted = true,
  className = '',
}) {
  const internalVideoRef = useRef(null);
  const activeVideoRef = externalVideoRef || internalVideoRef;

  useEffect(() => {
    const videoEl = activeVideoRef.current;
    if (!videoEl) return;

    if (stream) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch(() => {});
    } else if (!externalVideoRef) {
      videoEl.srcObject = null;
    }
  }, [stream, activeVideoRef, externalVideoRef]);

  return (
    <VideoTile name={label} active={Boolean(stream)} minHeight={132}>
      <video
        ref={activeVideoRef}
        autoPlay
        playsInline
        muted={muted}
        style={{
          opacity: isActive || stream ? 1 : 0,
          transition: 'opacity 0.25s ease',
        }}
      />

      {!isActive && !stream && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '12px', textAlign: 'center', pointerEvents: 'none', background: 'rgba(var(--panel), 0.92)' }}>
          <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'rgba(99,102,241,0.14)', border: '1px solid rgba(99,102,241,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '6px' }}>
            {isSecondary ? <Smartphone size={15} color="var(--accent-cyan)" /> : <Camera size={15} color="var(--accent-primary)" />}
          </div>
          <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            {placeholderText || (isSecondary ? 'Secondary Angle (Scan QR)' : 'Camera processing')}
          </span>
          {subLabel && (
            <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '3px' }}>{subLabel}</span>
          )}
        </div>
      )}

      <div style={{ position: 'absolute', top: '8px', left: '8px', zIndex: 10, maxWidth: 'calc(100% - 52px)', display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(var(--panel-deep), 0.85)', border: '1px solid var(--border-glass)', padding: '2px 8px', borderRadius: '6px', fontSize: '0.68rem', fontWeight: 600, color: 'var(--text-primary)' }}>
        <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: isActive || stream ? 'var(--accent-emerald)' : 'var(--accent-amber)' }} />
        <span>{label}</span>
      </div>
    </VideoTile>
  );
}
