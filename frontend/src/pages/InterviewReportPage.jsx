import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Bar } from 'react-chartjs-2';
import { jsPDF } from 'jspdf';
import {
  ArrowLeft,
  Download,
  RefreshCw,
  Sparkles,
  CheckCircle2,
  ShieldAlert,
  Star,
  MessageSquareText,
} from 'lucide-react';
import reportApi from '../api/reportApi';
import interviewApi from '../api/interviewApi';
import monitoringApi from '../api/monitoringApi';
import CandidateAnswers from '../components/interview/CandidateAnswers';
import VoiceInsightsCard from '../components/voice-interview/VoiceInsightsCard';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function InterviewReportPage() {
  const { id } = useParams();
  const { isCompany, isAdmin, isStudent } = useAuth();
  const canEvaluate = isCompany || isAdmin;
  const [report, setReport] = useState(null);
  const [interview, setInterview] = useState(null);
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);

  const [adjScore, setAdjScore] = useState('');
  const [adjFeedback, setAdjFeedback] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  const [rating, setRating] = useState(5);
  const [comments, setComments] = useState('');

  const load = async () => {
    try {
      const [repRes, vioRes] = await Promise.allSettled([
        reportApi.getReport(id),
        monitoringApi.getInterviewViolations(id),
      ]);
      if (repRes.status === 'fulfilled') {
        const rep = repRes.value.data?.report || null;
        setReport(rep);
        setInterview(repRes.value.data?.interview || null);
        if (rep?.overallScore !== null && rep?.overallScore !== undefined) setAdjScore(String(rep.overallScore));
        if (rep?.interviewerFeedback) setAdjFeedback(rep.interviewerFeedback);
      }
      if (vioRes.status === 'fulfilled') {
        setViolations(vioRes.value.data?.violations || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  const handleGenerate = async () => {
    setRegenerating(true);
    try {
      const res = await reportApi.generateReport(id, { regenerate: Boolean(report) });
      setReport(res.data?.report || null);
      toast.success('Report generated and saved!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Report generation failed');
    } finally {
      setRegenerating(false);
    }
  };

  const handleAdjust = async (e) => {
    e.preventDefault();
    setSavingAdj(true);
    try {
      const res = await reportApi.adjustReport(id, {
        overallScore: adjScore !== '' ? Number(adjScore) : undefined,
        interviewerFeedback: adjFeedback,
        reason: adjReason,
      });
      setReport(res.data?.report || report);
      setAdjReason('');
      toast.success('Manual evaluation saved!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save adjustment');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSubmitCandidateFeedback = async (e) => {
    e.preventDefault();
    try {
      await reportApi.submitFeedback(id, { rating: Number(rating), comments });
      toast.success('Feedback submitted!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not submit feedback');
    }
  };

  const handleDownloadPdf = async () => {
    if (!report) return;
    let answers = [];
    try {
      answers = (await interviewApi.getAnswers(id)).data?.answers || [];
    } catch {
      toast.error('Written answers could not be loaded, so the PDF does not include them.');
    }
    const doc = new jsPDF();
    let y = 18;
    const addLine = (text, size = 11, bold = false) => {
      doc.setFontSize(size);
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      const lines = doc.splitTextToSize(String(text || ''), 175);
      for (const line of lines) {
        if (y > 275) { doc.addPage(); y = 18; }
        doc.text(line, 16, y);
        y += size * 0.5 + 2;
      }
    };

    addLine('IntervAI — Technical Interview Report', 18, true);
    y += 4;
    addLine(`Interview: ${interview?.title || id}`, 12, true);
    addLine(`Status: ${report.reportStatus || 'COMPLETED'}   |   Generated: ${new Date(report.generatedAt || Date.now()).toLocaleString()}`, 10);
    y += 4;
    addLine(`Overall Score: ${report.overallScore ?? 'N/A'} / 100`, 13, true);
    addLine(`Coding: ${report.codingScore ?? 'N/A'} | Technical: ${report.technicalScore ?? 'N/A'} | Communication: ${report.communicationScore ?? 'N/A'} | System Design: ${report.systemDesignScore ?? 'N/A'} | Integrity: ${report.integrityScore ?? 'N/A'}`, 10);
    y += 4;
    addLine('AI & Evaluation Summary:', 12, true);
    addLine(report.aiSummary || 'No summary generated.', 10);
    if (report.interviewerFeedback) {
      y += 3;
      addLine('Interviewer Feedback:', 12, true);
      addLine(report.interviewerFeedback, 10);
    }
    if (report.strengths?.length) {
      y += 3;
      addLine('Strengths:', 12, true);
      report.strengths.forEach((s) => addLine(`• ${s}`, 10));
    }
    if (report.improvements?.length) {
      y += 3;
      addLine('Improvement Areas:', 12, true);
      report.improvements.forEach((im) => addLine(`• ${im}`, 10));
    }
    if (answers.length) {
      y += 3;
      addLine('Written Answers:', 12, true);
      answers.forEach((a) => {
        addLine(`Q: ${a.question?.prompt || 'Interview question'}`, 10, true);
        addLine(`A: ${a.answer}`, 10);
        addLine(`Score: ${a.evaluationStatus === 'COMPLETED' ? `${a.technicalScore}/100` : 'Not marked automatically'}`, 10);
        y += 2;
      });
    }
    doc.save(`IntervAI-Report-${interview?.roomCode || id}.pdf`);
    toast.success('PDF report downloaded!');
  };

  if (loading) return <LoadingSpinner fullScreen label="Loading interview report..." />;

  const scoreChart = report
    ? {
        labels: ['Coding', 'Technical', 'Communication', 'System Design', 'Integrity', 'Overall'],
        datasets: [
          {
            label: 'Score (/100)',
            data: [
              report.codingScore ?? 0,
              report.technicalScore ?? 0,
              report.communicationScore ?? 0,
              report.systemDesignScore ?? 0,
              report.integrityScore ?? 0,
              report.overallScore ?? 0,
            ],
            backgroundColor: ['rgba(99,102,241,0.7)', 'rgba(6,182,212,0.7)', 'rgba(16,185,129,0.7)', 'rgba(168,85,247,0.7)', 'rgba(245,158,11,0.7)', 'rgba(56,189,248,0.85)'],
          },
        ],
      }
    : null;

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <Link to="/reports" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', marginBottom: '0.4rem' }}>
            <ArrowLeft size={14} /> All Reports
          </Link>
          <h1 className="sc-title">{interview?.title || 'Interview Report'}</h1>
          <p className="sc-subtitle">Comprehensive deterministic scoring, test-case breakdown, AI insights, and monitoring review.</p>
        </div>
        <div className="sc-row">
          <button className="btn btn-secondary" onClick={handleGenerate} disabled={regenerating}>
            <RefreshCw size={14} className={regenerating ? 'spinning' : ''} /> {report ? 'Regenerate Report' : 'Generate Report'}
          </button>
          {report && (
            <button className="btn btn-primary" onClick={handleDownloadPdf}>
              <Download size={15} /> Download PDF
            </button>
          )}
        </div>
      </div>

      {!report ? (
        <div className="glass-card sc-empty">
          <p style={{ marginBottom: '1rem' }}>Report has not been generated for this session yet.</p>
          <button className="btn btn-primary" onClick={handleGenerate} disabled={regenerating}>
            Generate Interview Report
          </button>
        </div>
      ) : (
        <div className="sc-stack" style={{ gap: '1.5rem' }}>
          {/* Score Cards */}
          <div className="sc-grid-4">
            <div className="score-card score-card--effective">
              <div className="score-card__label">Overall Score</div>
              <div className="score-card__value">{report.overallScore ?? 'N/A'}<span>/100</span></div>
              <div className="score-card__footer">Status: {report.reportStatus}</div>
            </div>
            <div className="score-card score-card--contest">
              <div className="score-card__label">Coding Score</div>
              <div className="score-card__value">{report.codingScore ?? 'N/A'}<span>/100</span></div>
              <div className="score-card__footer">Tests passed: {report.testsPassed ?? 0} / {report.testsTotal ?? 0}</div>
            </div>
            <div className="score-card score-card--contest">
              <div className="score-card__label">Technical &amp; Comm</div>
              <div className="score-card__value">{report.technicalScore ?? 'N/A'}<span>/100</span></div>
              <div className="score-card__footer">Communication: {report.communicationScore ?? 'N/A'}/100</div>
            </div>
            <div className="score-card score-card--risk">
              <div className="score-card__label">Integrity Signal</div>
              <div className="score-card__value">{report.integrityScore ?? 'N/A'}<span>/100</span></div>
              <div className="score-card__footer">{violations.length} logged event(s)</div>
            </div>
          </div>

          {report.voiceInsights && <VoiceInsightsCard insights={report.voiceInsights} interviewId={id} />}

          <div className="sc-grid-2">
            <div className="glass-card">
              <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Sparkles size={18} style={{ color: 'var(--color-accent)' }} /> AI &amp; Performance Summary</h3>
              <p style={{ fontSize: '0.92rem', lineHeight: 1.65, color: 'var(--text-primary)', marginBottom: '1rem' }}>{report.aiSummary}</p>
              {report.strengths?.length > 0 && (
                <div style={{ marginBottom: '0.85rem' }}>
                  <strong style={{ fontSize: '0.82rem', color: 'var(--color-success)', textTransform: 'uppercase' }}>Strengths</strong>
                  <ul style={{ paddingLeft: '1.15rem', fontSize: '0.86rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                    {report.strengths.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
              )}
              {report.improvements?.length > 0 && (
                <div>
                  <strong style={{ fontSize: '0.82rem', color: 'var(--color-warning)', textTransform: 'uppercase' }}>Improvement Areas</strong>
                  <ul style={{ paddingLeft: '1.15rem', fontSize: '0.86rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                    {report.improvements.map((im, i) => <li key={i}>{im}</li>)}
                  </ul>
                </div>
              )}
            </div>

            {scoreChart && (
              <div className="glass-card">
                <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>Score Breakdown</h3>
                <div style={{ height: '240px' }}>
                  <Bar
                    data={scoreChart}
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
              </div>
            )}
          </div>

          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><MessageSquareText size={18} style={{ color: 'var(--color-cyan)' }} /> Written Answers</h3>
            <CandidateAnswers interviewId={id} />
          </div>

          {/* Manual Interviewer Evaluation */}
          {canEvaluate && (
            <div className="glass-card">
              <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><CheckCircle2 size={18} style={{ color: 'var(--color-cyan)' }} /> Human Interviewer Evaluation &amp; Adjustment</h3>
              <form onSubmit={handleAdjust} className="sc-stack">
                <div className="sc-grid-2">
                  <div className="form-group">
                    <label>Final Overall Score (0–100)</label>
                    <input type="number" min="0" max="100" className="input-field" value={adjScore} onChange={(e) => setAdjScore(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label>Adjustment Reason (Audit Trail)</label>
                    <input className="input-field" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Strong system design reasoning during verbal Q&A" required />
                  </div>
                </div>
                <div className="form-group">
                  <label>Interviewer Feedback</label>
                  <textarea className="sc-textarea" rows={3} value={adjFeedback} onChange={(e) => setAdjFeedback(e.target.value)} placeholder="Provide detailed human evaluation feedback..." />
                </div>
                <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={savingAdj}>
                  {savingAdj ? 'Saving...' : 'Save Human Evaluation'}
                </button>
              </form>
            </div>
          )}

          {/* Monitoring Events Review */}
          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><ShieldAlert size={18} style={{ color: 'var(--color-warning)' }} /> Monitoring Events for Human Review ({violations.length})</h3>
            {violations.length === 0 ? (
              <div className="sc-empty" style={{ padding: '1.25rem' }}>No monitoring events recorded.</div>
            ) : (
              <div className="sc-stack">
                {violations.map((v) => (
                  <div key={v._id} className="stat-block sc-between">
                    <div>
                      <div style={{ fontWeight: 700 }}>{String(v.violationType).replaceAll('_', ' ')}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        {new Date(v.timestamp || v.createdAt).toLocaleString()} • {v.severity} • {v.reviewStatus}
                      </div>
                    </div>
                    {canEvaluate && (
                      <div className="sc-row">
                        <button
                          className="btn btn-secondary sc-btn-sm"
                          onClick={async () => {
                            await monitoringApi.reviewViolation(v._id, { reviewStatus: 'DISMISSED' });
                            load();
                          }}
                        >
                          Dismiss False Positive
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Candidate Session Feedback */}
          {isStudent && (
            <div className="glass-card">
              <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Star size={18} style={{ color: 'var(--tint-amber)' }} /> Share Interview Feedback</h3>
              <form onSubmit={handleSubmitCandidateFeedback} className="sc-stack">
                <div className="form-group" style={{ maxWidth: '220px' }}>
                  <label>Rating (1–5)</label>
                  <select className="sc-select" value={rating} onChange={(e) => setRating(e.target.value)}>
                    {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} Stars</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Comments</label>
                  <textarea className="sc-textarea" rows={2} value={comments} onChange={(e) => setComments(e.target.value)} placeholder="How was the interview experience?" />
                </div>
                <button type="submit" className="btn btn-secondary" style={{ alignSelf: 'flex-start' }}>Submit Feedback</button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
