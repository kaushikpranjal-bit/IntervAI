import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LogOut,
  Trophy,
  BookOpen,
  Shield,
  LayoutDashboard,
  Video,
  Code2,
  Users,
  Sparkles,
  FileText,
  BarChart3,
  FileCheck2,
  ChevronDown,
  Activity,
  PlusCircle,
  Settings,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import ThemeToggle from './common/ThemeToggle';

export default function Navbar() {
  const { user, logout, isAdmin, isCompany, isStudent } = useAuth();
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [openMenu, setOpenMenu] = useState(null);
  const navRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const handleClickOutside = (e) => {
      if (navRef.current && !navRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    setOpenMenu(null);
  }, [location.pathname]);

  const handleLogout = async () => {
    await logout();
    toast.info('Signed out successfully');
    navigate('/login', { replace: true });
  };

  if (isFullscreen && location.pathname.startsWith('/contests/')) {
    return null;
  }

  const isActive = (path) =>
    location.pathname === path || (path !== '/' && path !== '/dashboard' && location.pathname.startsWith(path + '/'));

  const roleBadgeLabel = isAdmin ? 'ADMIN' : isCompany ? 'INTERVIEWER' : 'CANDIDATE';

  return (
    <nav
      ref={navRef}
      style={{
        background: 'rgba(var(--panel-deep), 0.85)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        borderBottom: '1px solid rgba(var(--ink), 0.08)',
        padding: '0.75rem 1.75rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        position: 'sticky',
        top: 0,
        zIndex: 100,
        boxShadow: 'var(--shadow-sm)',
        gap: '1rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem', flexWrap: 'wrap' }}>
        <Link
          to={user ? (isAdmin ? '/admin' : '/dashboard') : '/'}
          style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', textDecoration: 'none', color: 'var(--text-strong)' }}
        >
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              background: 'linear-gradient(135deg, #06b6d4, #6366f1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 12px rgba(6, 182, 212, 0.4)',
            }}
          >
            <Trophy style={{ color: '#fff' }} size={18} />
          </div>
          <span
            style={{
              fontWeight: 800,
              fontSize: '1.25rem',
              letterSpacing: '-0.02em',
              background: 'linear-gradient(135deg, var(--heading-from) 40%, var(--color-cyan) 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            IntervAI
          </span>
        </Link>

        {user && (
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {!isAdmin && (
              <Link to="/dashboard" className={`sc-nav-trigger ${isActive('/dashboard') ? 'active' : ''}`}>
                <LayoutDashboard size={15} /> Dashboard
              </Link>
            )}

            {isStudent && (
              <>
                <Link to="/contests" className={`sc-nav-trigger ${isActive('/contests') ? 'active' : ''}`}>
                  <BookOpen size={15} /> Contests
                </Link>

                <div className="sc-nav-menu">
                  <button
                    type="button"
                    className={`sc-nav-trigger ${
                      ['/join', '/interviews', '/practice', '/peer-interviews', '/rooms'].some((p) =>
                        location.pathname.startsWith(p)
                      )
                        ? 'active'
                        : ''
                    }`}
                    onClick={() => setOpenMenu(openMenu === 'interviews' ? null : 'interviews')}
                  >
                    <Video size={15} style={{ color: 'var(--tint-cyan)' }} />
                    <span style={{ color: 'var(--tint-cyan)' }}>Interviews &amp; Rooms</span>
                    <ChevronDown size={14} />
                  </button>
                  {openMenu === 'interviews' && (
                    <div className="sc-nav-dropdown">
                      <Link to="/join" className="sc-nav-dropdown-item">
                        <Video size={15} /> Join Interview
                      </Link>
                      <Link to="/interviews" className="sc-nav-dropdown-item">
                        <Activity size={15} /> My Interviews
                      </Link>
                      <Link to="/practice" className="sc-nav-dropdown-item">
                        <Sparkles size={15} /> AI Mock Interviews
                      </Link>
                      <Link to="/peer-interviews" className="sc-nav-dropdown-item">
                        <Users size={15} /> Peer Mock Interviews
                      </Link>
                      <Link to="/rooms" className="sc-nav-dropdown-item">
                        <Code2 size={15} /> Group Coding Rooms
                      </Link>
                    </div>
                  )}
                </div>

                <Link to="/questions" className={`sc-nav-trigger ${isActive('/questions') || isActive('/practice/solve') ? 'active' : ''}`}>
                  <Code2 size={15} /> Practice
                </Link>
                <Link to="/resume" className={`sc-nav-trigger ${isActive('/resume') ? 'active' : ''}`}>
                  <FileCheck2 size={15} /> Resume
                </Link>
                <Link to="/submissions" className={`sc-nav-trigger ${isActive('/submissions') ? 'active' : ''}`}>
                  <FileText size={15} /> Submissions
                </Link>
                <Link to="/reports" className={`sc-nav-trigger ${isActive('/reports') ? 'active' : ''}`}>
                  <BarChart3 size={15} /> Reports
                </Link>
              </>
            )}

            {isCompany && (
              <>
                <div className="sc-nav-menu">
                  <button
                    type="button"
                    className={`sc-nav-trigger ${isActive('/interviews') ? 'active' : ''}`}
                    onClick={() => setOpenMenu(openMenu === 'company-interviews' ? null : 'company-interviews')}
                  >
                    <Video size={15} style={{ color: 'var(--tint-cyan)' }} />
                    <span style={{ color: 'var(--tint-cyan)' }}>Interviews</span>
                    <ChevronDown size={14} />
                  </button>
                  {openMenu === 'company-interviews' && (
                    <div className="sc-nav-dropdown">
                      <Link to="/interviews/create" className="sc-nav-dropdown-item">
                        <PlusCircle size={15} /> Create / Schedule Interview
                      </Link>
                      <Link to="/interviews" className="sc-nav-dropdown-item">
                        <Video size={15} /> Manage Interviews
                      </Link>
                      <Link to="/monitoring" className="sc-nav-dropdown-item">
                        <Activity size={15} /> Live Monitoring
                      </Link>
                    </div>
                  )}
                </div>

                <Link to="/assessments/manage" className={`sc-nav-trigger ${isActive('/assessments/manage') ? 'active' : ''}`}>
                  <BookOpen size={15} /> Assessments
                </Link>
                <Link to="/questions" className={`sc-nav-trigger ${isActive('/questions') ? 'active' : ''}`}>
                  <Code2 size={15} /> Question Bank
                </Link>
                <Link to="/candidates" className={`sc-nav-trigger ${isActive('/candidates') || isActive('/students') ? 'active' : ''}`}>
                  <Users size={15} /> Candidates
                </Link>
                <Link to="/reports" className={`sc-nav-trigger ${isActive('/reports') ? 'active' : ''}`}>
                  <FileText size={15} /> Reports
                </Link>
              </>
            )}

            {isAdmin && (
              <>
                <Link
                  to="/admin"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    textDecoration: 'none',
                    color: 'var(--tint-purple)',
                    fontSize: '0.88rem',
                    fontWeight: 700,
                    background: 'rgba(168, 85, 247, 0.14)',
                    padding: '0.35rem 0.8rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(168, 85, 247, 0.35)',
                  }}
                >
                  <Shield size={14} /> Admin Portal
                </Link>
                <Link to="/contests" className={`sc-nav-trigger ${isActive('/contests') ? 'active' : ''}`}>
                  <BookOpen size={15} /> Contests
                </Link>
                <Link to="/questions" className={`sc-nav-trigger ${isActive('/questions') ? 'active' : ''}`}>
                  <Code2 size={15} /> Question Bank
                </Link>
                <Link to="/reports" className={`sc-nav-trigger ${isActive('/reports') ? 'active' : ''}`}>
                  <FileText size={15} /> Reports
                </Link>
              </>
            )}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
        <ThemeToggle />
        {user ? (
          <>
            <Link
              to="/settings"
              title="Profile & Device Settings"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                textDecoration: 'none',
                padding: '0.25rem 0.55rem',
                borderRadius: '10px',
                border: '1px solid rgba(var(--ink), 0.06)',
                background: 'rgba(var(--ink), 0.02)',
              }}
            >
              <div
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  background: isAdmin
                    ? 'linear-gradient(135deg, #a855f7, #6366f1)'
                    : isCompany
                    ? 'linear-gradient(135deg, #6366f1, #06b6d4)'
                    : 'linear-gradient(135deg, #06b6d4, #10b981)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 800,
                  fontSize: '0.8rem',
                  color: 'white',
                }}
              >
                {user.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
              </div>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-strong)', lineHeight: 1.2 }}>
                  {user.fullName || 'User'}
                </div>
                <div
                  style={{
                    fontSize: '0.68rem',
                    color: isAdmin ? 'var(--tint-purple)' : isCompany ? 'var(--tint-sky)' : 'var(--tint-green)',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                  }}
                >
                  {roleBadgeLabel}
                </div>
              </div>
              <Settings size={14} style={{ color: 'var(--text-muted)' }} />
            </Link>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleLogout}
              style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem', borderRadius: '8px' }}
            >
              <LogOut size={13} /> Log Out
            </button>
          </>
        ) : (
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <Link
              to="/login"
              className="btn btn-secondary"
              style={{ padding: '0.45rem 1rem', fontSize: '0.85rem', textDecoration: 'none', borderRadius: '8px' }}
            >
              Login
            </Link>
            <Link
              to="/register"
              className="btn btn-primary"
              style={{ padding: '0.45rem 1rem', fontSize: '0.85rem', textDecoration: 'none', borderRadius: '8px' }}
            >
              Register
            </Link>
          </div>
        )}
      </div>
    </nav>
  );
}
