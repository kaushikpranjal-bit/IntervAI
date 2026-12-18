import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ShieldAlert, ArrowLeft } from 'lucide-react';

export default function AccessDeniedPage() {
  const location = useLocation();
  return (
    <div className="sc-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 'calc(100vh - 100px)' }}>
      <div className="glass-card" style={{ maxWidth: '460px', width: '100%', padding: '2.5rem', textAlign: 'center' }}>
        <div style={{ width: '52px', height: '52px', borderRadius: '14px', background: 'rgba(244,63,94,0.14)', border: '1px solid rgba(244,63,94,0.35)', color: 'var(--accent-rose)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1rem' }}>
          <ShieldAlert size={26} />
        </div>
        <div>
          <span className="badge badge-hard" style={{ marginBottom: '0.75rem' }}>403 • Access Restricted</span>
        </div>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: '0.4rem 0 0.6rem' }}>Access Restricted</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.55, marginBottom: '1.5rem' }}>
          Your account role does not have permission to open <code>{location.pathname}</code>.
        </p>
        <Link to="/dashboard" className="btn btn-primary" style={{ textDecoration: 'none' }}>
          <ArrowLeft size={15} /> Return to Dashboard
        </Link>
      </div>
    </div>
  );
}
