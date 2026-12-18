import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function QRCodeView({ value, pairingUrl, tunnelUrl, lanUrl, size = 180 }) {
  const qrValue = value || pairingUrl || '';
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let active = true;
    if (!qrValue) {
      setDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(qrValue, {
      width: size,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrValue, size]);

  if (!qrValue) return null;

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
      <div
        style={{
          display: 'inline-flex',
          padding: '10px',
          background: '#ffffff',
          borderRadius: '12px',
          border: '2px solid rgba(99, 102, 241, 0.4)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
        }}
      >
        {dataUrl ? (
          <img src={dataUrl} alt="Secondary camera QR code" width={size} height={size} style={{ display: 'block', borderRadius: '4px' }} />
        ) : (
          <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0f172a', fontSize: '0.8rem' }}>
            Generating QR...
          </div>
        )}
      </div>
      {(tunnelUrl || lanUrl) && (
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', wordBreak: 'break-all', maxWidth: `${size + 60}px`, textAlign: 'center' }}>
          {tunnelUrl || lanUrl}
        </div>
      )}
    </div>
  );
}
