import React, { useEffect, useState } from 'react';
import { UserPlus, Shield, Search } from 'lucide-react';
import adminApi from '../api/adminApi';
import { toast } from '../context/ToastContext';

export default function AdminUsersPage() {
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accountRole, setAccountRole] = useState('STUDENT');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    adminApi.users()
      .then((res) => setUsers(res.data?.users || []))
      .catch((err) => toast.error(err.message || 'Failed to load users'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await adminApi.createUser({ fullName, email, password, accountRole });
      toast.success(`${accountRole} account provisioned!`);
      setShowCreate(false);
      setFullName('');
      setEmail('');
      setPassword('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Provisioning failed');
    }
  };

  const handleToggleActive = async (u) => {
    try {
      await adminApi.updateUser(u._id, { isActive: !u.isActive });
      toast.info(`User ${u.isActive ? 'deactivated' : 'activated'}`);
      load();
    } catch (err) {
      toast.error(err.message || 'Update failed');
    }
  };

  const handleRoleChange = async (u, nextRole) => {
    try {
      await adminApi.updateUser(u._id, { role: nextRole });
      toast.success('Role updated');
      load();
    } catch (err) {
      toast.error(err.message || 'Role update failed');
    }
  };

  const filtered = users.filter((u) => {
    if (roleFilter !== 'ALL' && u.accountRole !== roleFilter) return false;
    const term = search.trim().toLowerCase();
    return !term || `${u.fullName} ${u.email} ${u.accountRole}`.toLowerCase().includes(term);
  });

  return (
    <div className="sc-stack">
      <div className="sc-between">
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>User Management</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
            Provision trusted interviewer/admin accounts, assign roles, and manage access.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
          <UserPlus size={15} /> {showCreate ? 'Close Form' : 'Provision Account'}
        </button>
      </div>

      {showCreate && (
        <div className="glass-card">
          <h3 style={{ marginBottom: '1rem' }}>Provision New Account</h3>
          <form onSubmit={handleCreate} className="sc-grid-2" style={{ gap: '0.85rem' }}>
            <input className="input-field" placeholder="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <input type="email" className="input-field" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input type="password" className="input-field" placeholder="Password (8+ chars strong)" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <select className="sc-select" value={accountRole} onChange={(e) => setAccountRole(e.target.value)}>
              <option value="STUDENT">STUDENT / CANDIDATE</option>
              <option value="COMPANY">COMPANY / INTERVIEWER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
            <button type="submit" className="btn btn-primary">Create Account</button>
          </form>
        </div>
      )}

      <div className="glass-card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <div className="proctor-search" style={{ flex: '1 1 240px', maxWidth: '360px' }}>
            <Search size={15} className="proctor-search__icon" />
            <input className="proctor-search__input" placeholder="Search name, email, role..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="proctor-sort" aria-label="Filter users by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="ALL">All Users</option>
            <option value="STUDENT">Candidates</option>
            <option value="COMPANY">Companies</option>
          </select>
        </div>
        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center' }}>Loading users...</div>
        ) : filtered.length === 0 ? (
          <div className="sc-empty">No users found.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u._id}>
                    <td style={{ fontWeight: 600 }}>{u.fullName}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{u.email}</td>
                    <td>
                      <select
                        className="proctor-sort"
                        value={u.accountRole}
                        onChange={(e) => handleRoleChange(u, e.target.value)}
                      >
                        <option value="STUDENT">STUDENT</option>
                        <option value="COMPANY">COMPANY</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${u.isActive !== false ? 'badge-live' : 'badge-danger'}`}>
                        {u.isActive !== false ? 'ACTIVE' : 'DISABLED'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-secondary sc-btn-sm" onClick={() => handleToggleActive(u)}>
                        <Shield size={12} /> {u.isActive !== false ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
