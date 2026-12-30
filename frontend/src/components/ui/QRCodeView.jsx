import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function QRCodeView({ value, pairingUrl, tunnelUrl, lanUrl, size = 360 }) {
  const qrValue = value || pairingUrl || '';
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let active = true;
    if (!qrValue) {
      setDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(qrValue, {
      // Integer pixels per module and a full quiet zone for long signed URLs.
      scale: 8,
      margin: 4,
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setDataUrl({ value: qrValue, url });
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrValue]);

  if (!qrValue) return null;

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '8px', width: size + 20, maxWidth: '100%', minWidth: 0 }}>
      <div
        style={{
          display: 'inline-flex',
          width: '100%', boxSizing: 'border-box', padding: '8px',
          background: '#ffffff',
          borderRadius: '12px',
          border: '2px solid rgba(99, 102, 241, 0.4)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
        }}
      >
        {dataUrl?.value === qrValue ? (
          <img src={dataUrl.url} alt="Secondary camera QR code" width={size} height={size} style={{ display: 'block', width: '100%', height: 'auto', imageRendering: 'pixelated' }} />
        ) : (
          <div style={{ width: '100%', aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0f172a', fontSize: '0.8rem' }}>
            Generating QR...
          </div>
        )}
      </div>
      {(tunnelUrl || lanUrl) && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', wordBreak: 'break-all', maxWidth: `${size + 60}px`, textAlign: 'center' }}>
          {qrValue}
        </div>
      )}
    </div>
  );
}
