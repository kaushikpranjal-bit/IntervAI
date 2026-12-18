import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import {
  Video,
  Trophy,
  Sparkles,
  Users,
  Code2,
  FileCheck2,
  ArrowRight,
  Clock,
  FileText,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import interviewApi from '../api/interviewApi';
import assessmentApi from '../api/assessmentApi';
import questionApi from '../api/questionApi';
import LoadingSpinner from '../components/common/LoadingSpinner';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

export default function CandidateDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [interviews, setInterviews] = useState([]);
  const [contests, setContests] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      interviewApi.getInterviews({ limit: 25 }),
      assessmentApi.listContests(),
      questionApi.getAllPracticeSubmissions({ limit: 15 }),
    ])
      .then(([intRes, contRes, subRes]) => {
        if (!active) return;
        if (intRes.status === 'fulfilled') setInterviews(intRes.value.data?.interviews || []);
        if (contRes.status === 'fulfilled') setContests(Array.isArray(contRes.value.data) ? contRes.value.data : []);
        if (subRes.status === 'fulfilled') setSubmissions(subRes.value.data?.submissions || []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load dashboard');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) return <LoadingSpinner fullScreen label="Loading candidate workspace..." />;

  const upcomingInterviews = interviews.filter((i) => ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE'].includes(i.status));
  const completedInterviews = interviews.filter((i) => ['COMPLETED', 'EXPIRED'].includes(i.status));
  const liveContests = contests.filter((c) => c.status === 'LIVE' || c.status === 'UPCOMING');
  const acceptedPractice = submissions.filter((s) => s.status === 'ACCEPTED').length;

  const chartData = {
    labels: submissions.slice(0, 8).reverse().map((s, idx) => s.questionId?.title?.slice(0, 14) || `Sub #${idx + 1}`),
    datasets: [
      {
        label: 'Practice Score',
        data: submissions.slice(0, 8).reverse().map((s) => Number(s.score ?? (s.status === 'ACCEPTED' ? 100 : 0))),
        borderColor: '#06b6d4',
        backgroundColor: 'rgba(6, 182, 212, 0.16)',
        tension: 0.35,
        fill: true,
      },
    ],
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Welcome back, {user?.fullName || 'Candidate'}</h1>
          <p className="sc-subtitle">
            Your unified workspace for live interviews, coding assessments, mock rounds, and practice.
          </p>
        </div>
        <div className="sc-row">
          <Link to="/join" className="btn btn-primary" style={{ textDecoration: 'none' }}>
            <Video size={16} /> Join Interview
          </Link>
          <Link to="/contests" className="btn btn-secondary" style={{ textDecoration: 'none' }}>
            <Trophy size={16} /> Coding Assessments
          </Link>
        </div>
      </div>

      {error && <div className="sc-error-banner" style={{ marginBottom: '1.25rem' }}>{error}</div>}

      {/* KPI Row */}
      <div className="sc-grid-4" style={{ marginBottom: '1.75rem' }}>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Video size={14} style={{ color: 'var(--tint-sky)' }} /> Upcoming Interviews</div>
          <div className="sc-kpi-card__value">{upcomingInterviews.length}</div>
          <div className="sc-kpi-card__sub">Active or scheduled sessions</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Trophy size={14} style={{ color: '#a855f7' }} /> Active Assessments</div>
          <div className="sc-kpi-card__value">{liveContests.length}</div>
          <div className="sc-kpi-card__sub">Live or upcoming contests</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Code2 size={14} style={{ color: '#10b981' }} /> Accepted Solutions</div>
          <div className="sc-kpi-card__value">{acceptedPractice}</div>
          <div className="sc-kpi-card__sub">Out of {submissions.length} recent runs</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><FileText size={14} style={{ color: '#f59e0b' }} /> Completed Sessions</div>
          <div className="sc-kpi-card__value">{completedInterviews.length}</div>
          <div className="sc-kpi-card__sub">Reports &amp; AI feedback ready</div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="sc-grid-4" style={{ marginBottom: '1.75rem' }}>
        {[
          { to: '/practice', icon: Sparkles, title: 'AI Mock Interview', desc: 'DSA, DBMS, OS, CN, OOP, System Design, Resume', color: '#a855f7' },
          { to: '/peer-interviews', icon: Users, title: 'Peer Mock Interview', desc: 'Create room, swap roles, practice live', color: '#06b6d4' },
          { to: '/rooms', icon: Code2, title: 'Group Coding Rooms', desc: '3+ users, shared editor & whiteboard', color: '#6366f1' },
          { to: '/resume', icon: FileCheck2, title: 'Resume Management', desc: 'Upload PDF/DOCX & extract AI skills', color: '#10b981' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.to} to={item.to} className="glass-card glass-card-interactive" style={{ textDecoration: 'none', color: 'inherit', padding: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '9px', background: 'rgba(var(--ink), 0.05)', color: item.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon size={18} />
                </div>
                <ArrowRight size={15} style={{ color: 'var(--text-muted)' }} />
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.98rem', marginBottom: '0.25rem' }}>{item.title}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{item.desc}</div>
            </Link>
          );
        })}
      </div>

      <div className="sc-grid-2">
        {/* Upcoming Interviews */}
        <div className="glass-card">
          <div className="sc-between" style={{ marginBottom: '1rem' }}>
            <h3 className="sc-section-title"><Video size={18} style={{ color: 'var(--color-cyan)' }} /> Upcoming Interviews</h3>
            <Link to="/interviews" style={{ color: 'var(--color-primary)', fontSize: '0.84rem', textDecoration: 'none' }}>View all</Link>
          </div>
          {upcomingInterviews.length === 0 ? (
            <div className="sc-empty">No upcoming interviews yet. Join with a room code or start a mock round.</div>
          ) : (
            <div className="sc-stack">
              {upcomingInterviews.slice(0, 5).map((iv) => (
                <div key={iv._id} className="stat-block sc-between">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{iv.title}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'flex', gap: '8px', alignItems: 'center', marginTop: '3px' }}>
                      <span className="sc-chip">{iv.roomCode}</span>
                      <span><Clock size={12} /> {new Date(iv.scheduledAt || iv.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                  <button
                    className="btn btn-primary sc-btn-sm"
                    onClick={() => navigate(iv.isCodingRoom || iv.mockMode ? `/room/${iv.roomCode}` : `/waiting/${iv.roomCode}`)}
                  >
                    Enter
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Practice Analytics Chart */}
        <div className="glass-card">
          <div className="sc-between" style={{ marginBottom: '1rem' }}>
            <h3 className="sc-section-title"><Trophy size={18} style={{ color: 'var(--color-accent)' }} /> Recent Practice Progress</h3>
            <Link to="/submissions" style={{ color: 'var(--color-primary)', fontSize: '0.84rem', textDecoration: 'none' }}>All submissions</Link>
          </div>
          {submissions.length === 0 ? (
            <div className="sc-empty">Solve problems in Coding Practice to track your performance chart here.</div>
          ) : (
            <div style={{ height: '220px' }}>
              <Line
                data={chartData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: {
                    y: { min: 0, max: 100, grid: { color: 'rgba(148,163,184,0.18)' }, ticks: { color: '#8391a7' } },
                    x: { grid: { display: false }, ticks: { color: '#8391a7' } },
                  },
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
