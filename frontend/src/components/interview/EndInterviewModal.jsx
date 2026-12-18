import React, { useEffect } from 'react';
import { AlertTriangle, StopCircle, Info, X, Loader2 } from 'lucide-react';

export default function EndInterviewModal({
  isOpen,
  onClose,
  onConfirm,
  ending = false,
}) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !ending) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, ending, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-interview-title"
      className="modal-overlay"
      style={{ zIndex: 100 }}
    >
      <div className="glass-card modal-card" style={{ maxWidth: '460px', width: '100%', padding: '24px', position: 'relative', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <button
          type="button"
          onClick={onClose}
          disabled={ending}
          style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
          title="Cancel"
        >
          <X size={16} />
        </button>

        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', paddingRight: '24px' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(244,63,94,0.12)', border: '1px solid rgba(244,63,94,0.3)', color: 'var(--accent-rose)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <AlertTriangle size={20} />
          </div>
          <div>
            <h3 id="end-interview-title" style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
              End Interview Session?
            </h3>
            <p style={{ marginTop: '6px', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 0 }}>
              This permanently finalizes the assessment for all participants and generates the final report.
            </p>
          </div>
        </div>

        <div style={{ padding: '12px 14px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.28)', borderRadius: '10px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          <div style={{ fontWeight: 700, color: 'var(--accent-amber)', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
            <Info size={14} />
            <span>Important session consequences:</span>
          </div>
          <ul style={{ margin: 0, paddingLeft: '18px', lineHeight: 1.6 }}>
            <li>The candidate will be redirected to their dashboard.</li>
            <li>Code editor and submission access will be locked.</li>
            <li>Judge0 metrics and AI observations are saved into the report.</li>
            <li>This session cannot be resumed once completed.</li>
          </ul>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', paddingTop: '4px' }}>
          <button type="button" disabled={ending} onClick={onClose} className="btn btn-secondary btn-sm">
            Keep Working
          </button>
          <button type="button" disabled={ending} onClick={onConfirm} className="btn btn-danger btn-sm">
            {ending ? (
              <>
                <Loader2 size={14} />
                <span>Generating Report...</span>
              </>
            ) : (
              <>
                <StopCircle size={14} />
                <span>Confirm &amp; End Interview</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
