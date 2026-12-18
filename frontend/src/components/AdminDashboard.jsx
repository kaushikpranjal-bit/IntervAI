import React, { useState } from 'react';
import { useNavigate, useLocation, Routes, Route, Navigate } from 'react-router-dom';
import {
  CalendarRange,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Users,
  Video,
  ShieldAlert,
  FileSearch,
} from 'lucide-react';
import { motion } from 'framer-motion';
import AdminContestManager from './AdminContestManager';
import AdminUsersPage from '../pages/AdminUsersPage';
import AdminInterviewsPage from '../pages/AdminInterviewsPage';
import AdminProctoringPage from '../pages/AdminProctoringPage';
import AdminAuditLogsPage from '../pages/AdminAuditLogsPage';

export default function AdminDashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem('admin_sidebar_collapsed') === 'true');

  const toggleSidebar = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('admin_sidebar_collapsed', String(next));
      return next;
    });
  };

  const getActiveTab = () => {
    const path = location.pathname;
    if (path.includes('/admin/users')) return 'users';
    if (path.includes('/admin/interviews')) return 'interviews';
    if (path.includes('/admin/proctoring')) return 'proctoring';
    if (path.includes('/admin/audit-logs')) return 'audit-logs';
    return 'contests';
  };

  const activeSubTab = getActiveTab();

  const navItems = [
    { key: 'contests', label: 'Manage Contests', icon: CalendarRange, path: '/admin/contests' },
    { key: 'users', label: 'User Management', icon: Users, path: '/admin/users' },
    { key: 'interviews', label: 'Manage Interviews', icon: Video, path: '/admin/interviews' },
    { key: 'proctoring', label: 'Proctoring Review', icon: ShieldAlert, path: '/admin/proctoring' },
    { key: 'audit-logs', label: 'Audit Logs', icon: FileSearch, path: '/admin/audit-logs' },
  ];

  return (
    <div className={`main-content admin-shell ${isCollapsed ? 'is-collapsed' : ''}`}>
      <motion.div className="admin-shell__side" animate={{ width: isCollapsed ? 72 : 246 }} transition={{ duration: 0.25, ease: 'easeInOut' }} style={{ flexShrink: 0 }}>
        <div
          className="glass-card admin-shell__card"
          style={{
            padding: isCollapsed ? '1rem 0.5rem' : '1.25rem',
            height: 'fit-content',
            position: 'sticky',
            top: '80px',
            transition: 'padding 0.25s ease',
          }}
        >
          <div className="admin-shell__head" style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: isCollapsed ? 'center' : 'space-between',
            marginBottom: '1.15rem',
            borderBottom: '1px solid var(--border-color)',
            paddingBottom: '0.85rem',
          }}>
            {!isCollapsed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                <ShieldCheck size={20} style={{ color: 'var(--color-accent)', flexShrink: 0 }} />
                <h3 style={{ fontSize: '1.08rem', fontWeight: 700, margin: 0, whiteSpace: 'nowrap' }}>Admin Portal</h3>
              </div>
            )}
            <button
              onClick={toggleSidebar}
              title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              style={{
                background: 'rgba(var(--ink), 0.05)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '30px',
                height: '30px',
                padding: 0,
              }}
            >
              {isCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>

          <div className="admin-shell__nav" style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSubTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => navigate(item.path)}
                  title={isCollapsed ? item.label : undefined}
                  className={`btn admin-shell__tab ${isActive ? 'btn-primary' : 'btn-secondary'}`}
                  style={{
                    justifyContent: isCollapsed ? 'center' : 'flex-start',
                    border: isActive ? undefined : '1px solid transparent',
                    background: isActive ? undefined : 'transparent',
                    padding: isCollapsed ? '0.6rem 0' : '0.58rem 0.85rem',
                    width: '100%',
                  }}
                >
                  <Icon size={17} style={{ flexShrink: 0 }} />
                  {!isCollapsed && (
                    <span className="admin-shell__label" style={{ fontSize: '0.88rem', fontWeight: isActive ? 700 : 500, whiteSpace: 'nowrap' }}>
                      {item.label}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>

      <div className="admin-shell__main">
        <Routes>
          <Route index element={<Navigate to="contests" replace />} />
          <Route path="contests" element={<AdminContestManager basePath="/admin/contests" />} />
          <Route path="contests/:contestId" element={<AdminContestManager basePath="/admin/contests" />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="interviews" element={<AdminInterviewsPage />} />
          <Route path="proctoring" element={<AdminProctoringPage />} />
          <Route path="audit-logs" element={<AdminAuditLogsPage />} />
          <Route path="*" element={<Navigate to="contests" replace />} />
        </Routes>
      </div>
    </div>
  );
}
