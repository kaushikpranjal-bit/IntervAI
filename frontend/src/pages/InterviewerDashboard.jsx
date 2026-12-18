import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar } from 'react-chartjs-2';
import {
  Video,
  PlusCircle,
  Trophy,
  Users,
  FileText,
  Activity,
  Code2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import interviewApi from '../api/interviewApi';
import assessmentApi from '../api/assessmentApi';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function InterviewerDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState(null);
  const [interviews, setInterviews] = useState([]);
  const [contests, setContests] = useState([]);
  const [analytics, setAnalytics] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      interviewApi.getDashboardSummary(),
      interviewApi.getInterviews({ limit: 10 }),
      assessmentApi.adminListContests(),
      interviewApi.getAnalytics(),
    ])
      .then(([sumRes, intRes, contRes, anaRes]) => {
        if (!active) return;
        if (sumRes.status === 'fulfilled') setSummary(sumRes.value.data?.summary || null);
        if (intRes.status === 'fulfilled') setInterviews(intRes.value.data?.interviews || []);
        if (contRes.status === 'fulfilled') setContests(Array.isArray(contRes.value.data) ? contRes.value.data : []);
        if (anaRes.status === 'fulfilled') setAnalytics(anaRes.value.data?.analytics || null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  if (loading) return <LoadingSpinner fullScreen label="Loading interviewer dashboard..." />;

  const statusChart = {
    labels: ['Created/Scheduled', 'Waiting/Active', 'Completed', 'Cancelled/Expired'],
    datasets: [
      {
        label: 'Interviews',
        data: [
          interviews.filter((i) => ['CREATED', 'SCHEDULED'].includes(i.status)).length,
          interviews.filter((i) => ['WAITING', 'ACTIVE'].includes(i.status)).length,
          interviews.filter((i) => i.status === 'COMPLETED').length,
          interviews.filter((i) => ['CANCELLED', 'EXPIRED'].includes(i.status)).length,
        ],
        backgroundColor: ['rgba(99,102,241,0.65)', 'rgba(16,185,129,0.65)', 'rgba(6,182,212,0.65)', 'rgba(239,68,68,0.55)'],
      },
    ],
  };
  const pipelineEmpty = statusChart.datasets[0].data.every((n) => n === 0);

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Interviewer Command Center</h1>
          <p className="sc-subtitle">Welcome, {user?.fullName}. Manage interviews, coding assessments, candidates, and live evaluations.</p>
        </div>
        <div className="sc-row">
          <Link to="/interviews/create" className="btn btn-primary" style={{ textDecoration: 'none' }}>
            <PlusCircle size={16} /> Create Interview
          </Link>
          <Link to="/assessments/manage" className="btn btn-secondary" style={{ textDecoration: 'none' }}>
            <Trophy size={16} /> Manage Assessments
          </Link>
        </div>
      </div>

      <div className="sc-grid-4" style={{ marginBottom: '1.75rem' }}>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Video size={14} style={{ color: 'var(--tint-sky)' }} /> Total Interviews</div>
          <div className="sc-kpi-card__value">{summary?.totalInterviews ?? interviews.length}</div>
          <div className="sc-kpi-card__sub">{summary?.ongoingInterviews ?? 0} live now</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Trophy size={14} style={{ color: '#a855f7' }} /> Assessments</div>
          <div className="sc-kpi-card__value">{contests.length}</div>
          <div className="sc-kpi-card__sub">{contests.filter((c) => c.status === 'LIVE').length} currently live</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Users size={14} style={{ color: '#10b981' }} /> Interviews Evaluated</div>
          <div className="sc-kpi-card__value">{analytics?.reportsGenerated ?? summary?.completedInterviews ?? 0}</div>
          <div className="sc-kpi-card__sub">Avg score: {analytics?.averageOverallScore ?? '—'}</div>
        </div>
        <div className="sc-kpi-card">
          <div className="sc-kpi-card__label"><Activity size={14} style={{ color: '#f59e0b' }} /> Monitoring Alerts</div>
          <div className="sc-kpi-card__value">{summary?.totalViolations ?? 0}</div>
          <div className="sc-kpi-card__sub">Flagged events for review</div>
        </div>
      </div>

      <div className="sc-grid-2">
        <div className="glass-card">
          <div className="sc-between" style={{ marginBottom: '1rem' }}>
            <h3 className="sc-section-title"><Video size={18} style={{ color: 'var(--color-cyan)' }} /> Recent Interviews</h3>
            <Link to="/interviews" style={{ color: 'var(--color-primary)', fontSize: '0.84rem', textDecoration: 'none' }}>Manage all</Link>
          </div>
          {interviews.length === 0 ? (
            <div className="sc-empty">No interviews created yet. Click Create Interview to start.</div>
          ) : (
            <div className="sc-stack">
              {interviews.slice(0, 6).map((iv) => (
                <div key={iv._id} className="stat-block sc-between">
                  <div>
                    <div style={{ fontWeight: 700 }}>{iv.title}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '3px' }}>
                      <span className="sc-chip" style={{ marginRight: '6px' }}>{iv.roomCode}</span>
                      <span>{iv.status}</span>
                      {iv.invitedCandidateEmail && <span> • {iv.invitedCandidateEmail}</span>}
                    </div>
                  </div>
                  <div className="sc-row">
                    <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate(`/interviews/${iv._id}`)}>Details</button>
                    {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(iv.status) && (
                      <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/room/${iv.roomCode}`)}>Enter Room</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-card">
          <div className="sc-between" style={{ marginBottom: '1rem' }}>
            <h3 className="sc-section-title"><FileText size={18} style={{ color: 'var(--color-accent)' }} /> Interview Pipeline Breakdown</h3>
          </div>
          {pipelineEmpty ? (
            <div className="sc-empty" style={{ padding: '2rem 1.25rem' }}>
              The pipeline chart appears once you create your first interview.
            </div>
          ) : (
          <div style={{ height: '240px' }}>
            <Bar
              data={statusChart}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                  y: { beginAtZero: true, grid: { color: 'rgba(148,163,184,0.18)' }, ticks: { color: '#8391a7', precision: 0 } },
                  x: { grid: { display: false }, ticks: { color: '#8391a7' } },
                },
              }}
            />
          </div>
          )}
          <div className="sc-row" style={{ marginTop: '1rem' }}>
            <Link to="/questions" className="btn btn-secondary sc-btn-sm" style={{ textDecoration: 'none' }}><Code2 size={14} /> Question Bank</Link>
            <Link to="/candidates" className="btn btn-secondary sc-btn-sm" style={{ textDecoration: 'none' }}><Users size={14} /> Candidates</Link>
            <Link to="/monitoring" className="btn btn-secondary sc-btn-sm" style={{ textDecoration: 'none' }}><Activity size={14} /> Live Monitor</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
