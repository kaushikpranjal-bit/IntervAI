import React from 'react';
import { Loader2 } from 'lucide-react';

export default function LoadingSpinner({ fullScreen = false, label = 'Loading...' }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.75rem',
        padding: '2.5rem',
        minHeight: fullScreen ? '75vh' : '180px',
        color: 'var(--text-secondary)',
      }}
    >
      <Loader2 size={28} className="spinning" style={{ color: 'var(--color-primary)' }} />
      <span style={{ fontSize: '0.9rem', fontWeight: 500 }}>{label}</span>
    </div>
  );
}
