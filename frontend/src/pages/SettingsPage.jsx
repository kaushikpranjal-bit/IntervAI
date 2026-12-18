import React, { useState } from 'react';
import { User, Lock, Shield, LogOut } from 'lucide-react';
import authApi from '../api/authApi';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';

export default function SettingsPage() {
  const { user, updateUserSession, logoutAllDevices } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [preferredLanguage, setPreferredLanguage] = useState(user?.preferences?.preferredLanguage || 'python');
  const [emailNotifications, setEmailNotifications] = useState(user?.preferences?.emailNotifications !== false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await authApi.updateProfile({
        fullName: fullName.trim(),
        preferences: { preferredLanguage, emailNotifications }
      });
      if (res.data?.user) updateUserSession(res.data.user);
      toast.success('Profile updated!');
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      toast.success('Password updated successfully!');
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to change password');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Profile &amp; Security Settings</h1>
          <p className="sc-subtitle">Manage your account preferences, security credentials, and active sessions</p>
        </div>
      </div>

      <div className="sc-grid-2">
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1.25rem' }}>
            <User size={18} style={{ color: 'var(--color-cyan)' }} /> Profile Details
          </h3>
          <form onSubmit={handleSaveProfile}>
            <div className="form-group">
              <label>Full Name</label>
              <input className="input-field" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            </div>
            <div className="form-group">
              <label>Email</label>
              <input className="input-field" value={user?.email || ''} disabled style={{ opacity: 0.65 }} />
            </div>
            <div className="form-group">
              <label>Role</label>
              <input className="input-field" value={user?.accountRole || ''} disabled style={{ opacity: 0.65 }} />
            </div>
            <div className="form-group">
              <label>Preferred Coding Language</label>
              <select className="sc-select" value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value)}>
                <option value="python">Python</option>
                <option value="javascript">JavaScript</option>
                <option value="cpp">C++</option>
                <option value="java">Java</option>
                <option value="c">C</option>
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1.25rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={emailNotifications} onChange={(e) => setEmailNotifications(e.target.checked)} />
              <span>Receive interview invitations &amp; reminders by email</span>
            </label>
            <button type="submit" className="btn btn-primary" disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Preferences'}
            </button>
          </form>
        </div>

        <div className="sc-stack">
          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '1.25rem' }}>
              <Lock size={18} style={{ color: 'var(--color-accent)' }} /> Change Password
            </h3>
            <form onSubmit={handleChangePassword}>
              <div className="form-group">
                <label>Current Password</label>
                <input type="password" className="input-field" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
              </div>
              <div className="form-group">
                <label>New Password</label>
                <input type="password" className="input-field" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="8+ chars, upper, lower, number, symbol" required />
              </div>
              <button type="submit" className="btn btn-primary" disabled={savingPassword}>
                {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          </div>

          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '0.75rem' }}>
              <Shield size={18} style={{ color: 'var(--color-danger)' }} /> Session Security
            </h3>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
              Sign out from all browsers and revoke all active refresh tokens immediately.
            </p>
            <button type="button" className="btn btn-danger" onClick={logoutAllDevices}>
              <LogOut size={15} /> Sign Out From All Devices
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
