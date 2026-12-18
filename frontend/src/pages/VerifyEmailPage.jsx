import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import authApi from '../api/authApi';

export default function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') || '');
  const [status, setStatus] = useState(searchParams.get('token') ? 'verifying' : 'idle');
  const [message, setMessage] = useState('');

  const verify = async (tok) => {
    if (!tok.trim()) return;
    setStatus('verifying');
    try {
      await authApi.verifyEmail(tok.trim());
      setStatus('success');
      setMessage('Email verified successfully! You can now access all features.');
    } catch (err) {
      setStatus('error');
      setMessage(err.response?.data?.message || err.message || 'Verification failed or token expired.');
    }
  };

  useEffect(() => {
    const t = searchParams.get('token');
    if (t) verify(t);
  }, [searchParams]);

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', padding: '1rem' }}>
      <div className="glass-card" style={{ width: '100%', maxWidth: '420px', textAlign: 'center' }}>
        <h2 className="gradient-text" style={{ fontSize: '1.65rem', marginBottom: '0.5rem' }}>Email Verification</h2>
        {status === 'success' && (
          <div className="sc-success-banner" style={{ margin: '1rem 0', justifyContent: 'center' }}>
            <CheckCircle2 size={18} /> <span>{message}</span>
          </div>
        )}
        {status === 'error' && (
          <div className="sc-error-banner" style={{ margin: '1rem 0', justifyContent: 'center' }}>
            <AlertCircle size={18} /> <span>{message}</span>
          </div>
        )}
        {status !== 'success' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              verify(token);
            }}
            style={{ marginTop: '1rem', textAlign: 'left' }}
          >
            <div className="form-group">
              <label>Verification Token</label>
              <input className="input-field" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste verification token" required />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={status === 'verifying'}>
              {status === 'verifying' ? 'Verifying...' : 'Verify Email'}
            </button>
          </form>
        )}
        <div style={{ marginTop: '1.5rem' }}>
          <Link to="/login" className="btn btn-secondary" style={{ textDecoration: 'none' }}>Go to Login</Link>
        </div>
      </div>
    </div>
  );
}
