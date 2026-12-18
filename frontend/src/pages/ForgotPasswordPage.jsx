import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ArrowLeft } from 'lucide-react';
import authApi from '../api/authApi';
import { toast } from '../context/ToastContext';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await authApi.forgotPassword(email.trim());
      const msg = res?.data?.deliveryStatus === 'SMTP_NOT_CONFIGURED'
        ? 'Password reset token was generated, but SMTP email delivery is not configured in this environment.'
        : 'If an account exists for that email, password reset instructions have been issued.';
      setMessage(msg);
      toast.info(msg);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to request password reset';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', padding: '1rem' }}>
      <div className="glass-card" style={{ width: '100%', maxWidth: '420px', animation: 'slideUp 0.4s ease-out' }}>
        <div style={{ textAlign: 'center', marginBottom: '1.75rem' }}>
          <div style={{ display: 'inline-flex', padding: '1rem', borderRadius: '50%', background: 'rgba(6, 182, 212, 0.1)', color: 'var(--color-cyan)', marginBottom: '1rem' }}>
            <Mail size={30} />
          </div>
          <h2 className="gradient-text" style={{ fontSize: '1.65rem' }}>Reset Password</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginTop: '0.25rem' }}>
            Enter your account email to receive reset instructions
          </p>
        </div>

        {error && <div className="sc-error-banner" style={{ marginBottom: '1rem' }}>{error}</div>}
        {message && <div className="sc-success-banner" style={{ marginBottom: '1rem' }}>{message}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>Email Address</label>
            <input
              type="email"
              className="input-field"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '0.85rem' }} disabled={loading}>
            {loading ? 'Sending...' : 'Request Reset Link'}
          </button>
        </form>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '1.5rem', fontSize: '0.85rem' }}>
          <Link to="/login" style={{ color: 'var(--text-secondary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <ArrowLeft size={14} /> Back to Login
          </Link>
          <Link to="/reset-password" style={{ color: 'var(--color-primary)', textDecoration: 'none' }}>
            Have a reset token?
          </Link>
        </div>
      </div>
    </div>
  );
}
