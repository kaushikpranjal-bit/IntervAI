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
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import ThemeToggle from './common/ThemeToggle';

export default function Navbar() {
  const { user, logout, isAdmin, isCompany, isStudent } = useAuth();
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [openMenu, setOpenMenu] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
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
        setMobileOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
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
  const roleKey = isAdmin ? 'admin' : isCompany ? 'company' : 'student';
  const toggleMenu = (name) => setOpenMenu(openMenu === name ? null : name);
  const studentInterviewActive = ['/join', '/interviews', '/practice', '/peer-interviews', '/rooms'].some((p) =>
    location.pathname.startsWith(p)
  );

  return (
    <nav ref={navRef} className="app-nav" aria-label="Primary">
      <div className="app-nav__bar">
        <Link to={user ? (isAdmin ? '/admin' : '/dashboard') : '/'} className="app-nav__brand">
          <span className="app-nav__logo">
            <Trophy size={17} />
          </span>
          <span className="app-nav__wordmark">IntervAI</span>
        </Link>

        {user && (
          <div id="app-nav-links" className={`app-nav__links ${mobileOpen ? 'is-open' : ''}`}>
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
                    className={`sc-nav-trigger ${studentInterviewActive ? 'active' : ''}`}
                    aria-expanded={openMenu === 'interviews'}
                    aria-haspopup="true"
                    onClick={() => toggleMenu('interviews')}
                  >
                    <Video size={15} />
                    <span>Interviews &amp; Rooms</span>
                    <ChevronDown size={14} className="app-nav__chevron" />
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
                    className={`sc-nav-trigger ${isActive('/interviews') || isActive('/monitoring') ? 'active' : ''}`}
                    aria-expanded={openMenu === 'company-interviews'}
                    aria-haspopup="true"
                    onClick={() => toggleMenu('company-interviews')}
                  >
                    <Video size={15} />
                    <span>Interviews</span>
                    <ChevronDown size={14} className="app-nav__chevron" />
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
                <Link to="/admin" className={`sc-nav-trigger app-nav__admin ${isActive('/admin') ? 'active' : ''}`}>
                  <Shield size={15} /> Admin Portal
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

        <div className="app-nav__actions">
          <ThemeToggle compact />
          {user ? (
            <>
              <Link to="/settings" title="Profile & Device Settings" className="app-nav__user">
                <span className={`app-nav__avatar app-nav__avatar--${roleKey}`}>
                  {user.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
                </span>
                <span className="app-nav__user-text">
                  <span className="app-nav__user-name">{user.fullName || 'User'}</span>
                  <span className={`app-nav__role app-nav__role--${roleKey}`}>{roleBadgeLabel}</span>
                </span>
                <Settings size={14} className="app-nav__user-gear" />
              </Link>
              <button type="button" className="btn btn-secondary app-nav__logout" onClick={handleLogout} title="Log out">
                <LogOut size={14} /> <span className="app-nav__logout-label">Log Out</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary app-nav__toggle"
                aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={mobileOpen}
                aria-controls="app-nav-links"
                onClick={() => setMobileOpen((v) => !v)}
              >
                {mobileOpen ? <X size={18} /> : <Menu size={18} />}
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-secondary app-nav__auth">
                Login
              </Link>
              <Link to="/register" className="btn btn-primary app-nav__auth">
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
