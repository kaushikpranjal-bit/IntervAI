import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, Clock, BookOpen, FileText, Upload, Loader2, Check, AlertTriangle, Code2, MessageSquareText } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import authApi from '../api/authApi';
import voiceMockApi from '../api/voiceMockApi';
import { toast } from '../context/ToastContext';
import { speechSupport } from '../utils/speech';
import '../styles/voiceInterview.css';
import { uniqueItems } from '../utils/uniqueItems';

const FALLBACK_TOPICS = ['Data Structures & Algorithms', 'DBMS', 'Operating Systems', 'Computer Networks', 'OOP', 'System Design Basics', 'SQL', 'Web Development', 'JavaScript', 'React', 'Node.js', 'Java', 'Python', 'Cloud & DevOps', 'Machine Learning', 'Behavioral'];
const DURATIONS = [10, 15, 20, 30, 45, 60, 90];
const LANGUAGE_LABELS = { javascript: 'JavaScript', python: 'Python', java: 'Java', cpp: 'C++', c: 'C' };
const FOLLOW_UPS = [
  { value: 'NONE', label: 'None', hint: 'Only the planned questions' },
  { value: 'MODERATE', label: 'Moderate', hint: 'Up to 1 follow-up per question' },
  { value: 'DEEP', label: 'Deep', hint: 'Up to 2 follow-ups per question' }
];

const isVoiceInterview = (iv) => iv?.aiMockConfiguration?.format === 'VOICE';

export default function MockInterviewsPage() {
  const navigate = useNavigate();
  const [options, setOptions] = useState({ topics: FALLBACK_TOPICS, languages: Object.keys(LANGUAGE_LABELS), limits: { maxTopics: 6, minQuestions: 3, maxQuestions: 10, maxCodingQuestions: 2 } });
  const [topics, setTopics] = useState(['DBMS', 'Operating Systems']);
  const [difficulty, setDifficulty] = useState('MEDIUM');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [questionCount, setQuestionCount] = useState(5);
  const [codingQuestions, setCodingQuestions] = useState(0);
  const [language, setLanguage] = useState('javascript');
  const [followUpDepth, setFollowUpDepth] = useState('MODERATE');
  const [useResume, setUseResume] = useState(false);
  const [resume, setResume] = useState(null);
  const [resumeChecked, setResumeChecked] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [history, setHistory] = useState([]);
  const fileRef = useRef(null);
  const support = useMemo(() => speechSupport(), []);

  useEffect(() => {
    voiceMockApi.getOptions().then((res) => { if (res.data?.topics?.length) setOptions(res.data); }).catch(() => {});
    authApi.getProfileResume()
      .then((res) => {
        const r = res.data?.resume || null;
        setResume(r);
        if (r && ((r.skills || []).length || (r.projects || []).length)) setUseResume(true);
      })
      .catch(() => {})
      .finally(() => setResumeChecked(true));
    interviewApi.getInterviews({ limit: 20 })
      .then((res) => setHistory((res.data?.interviews || []).filter((iv) => iv.mockMode)))
      .catch(() => {});
  }, []);

  const toggleTopic = (t) => {
    setTopics((prev) => {
      if (prev.includes(t)) return prev.filter((x) => x !== t);
      if (prev.length >= (options.limits?.maxTopics || 6)) {
        toast.info(`Choose up to ${options.limits?.maxTopics || 6} topics.`);
        return prev;
      }
      return [...prev, t];
    });
  };

  const resumeUsable = Boolean(resume && ((resume.skills || []).length || (resume.technologies || []).length || (resume.projects || []).length || (resume.experience || []).length));

  const handleUpload = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('resume', file);
      formData.append('consent', 'true');
      const res = await authApi.uploadProfileResume(formData);
      const r = res.data?.resume || null;
      setResume(r);
      if (r && ((r.skills || []).length || (r.projects || []).length)) {
        setUseResume(true);
        toast.success('Resume uploaded and read.');
      } else {
        toast.warning(res.data?.aiParsingMessage || 'Resume saved, but no skills or projects could be read from it.');
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Resume upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!topics.length) { setCreateError('Choose at least one topic.'); return; }
    setCreating(true);
    setCreateError('');
    try {
      const res = await voiceMockApi.create({
        topics,
        difficulty,
        durationMinutes: Number(durationMinutes),
        questionCount: Number(questionCount),
        codingQuestions: Number(codingQuestions),
        language,
        followUpDepth,
        useResume: Boolean(useResume && resumeUsable),
        ...(useResume && resume?._id ? { resumeId: resume._id } : {})
      });
      const id = res.data?.session?.id;
      if (!id) throw new Error('The interview was created without an id.');
      navigate(`/practice/interview/${id}`);
    } catch (err) {
      setCreateError(err?.response?.data?.message || err.message || 'Could not create the interview.');
    } finally {
      setCreating(false);
    }
  };

  const openHistory = (iv) => {
    if (isVoiceInterview(iv)) {
      navigate(iv.status === 'COMPLETED' || iv.status === 'EXPIRED' ? `/reports/${iv._id}` : `/practice/interview/${iv._id}`);
      return;
    }
    navigate(iv.status === 'COMPLETED' ? `/reports/${iv._id}` : `/room/${iv.roomCode}`);
  };

  const maxCoding = Math.min(options.limits?.maxCodingQuestions ?? 2, Number(questionCount) - 1);

  return (
    <div className="sc-page vi-setup-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">AI Mock Interview</h1>
          <p className="sc-subtitle">A spoken interview with an AI interviewer: questions are read aloud, you answer by voice, and you get a detailed report.</p>
        </div>
        <button className="btn btn-secondary" onClick={() => navigate('/questions')}>
          <BookOpen size={15} /> Question Bank
        </button>
      </div>

      {!support.recognition && (
        <div className="vi-banner vi-banner-warn" role="status">
          <AlertTriangle size={16} />
          <span>This browser cannot convert speech to text. You can still take the interview by typing; for voice answers use Chrome or Edge.</span>
        </div>
      )}

      <form className="vi-setup-grid" onSubmit={handleCreate}>
        <section className="glass-card vi-setup-card">
          <h3 className="vi-card-title"><FileText size={17} /> Resume</h3>
          {!resumeChecked ? (
            <p className="vi-muted"><Loader2 size={14} className="spin" /> Checking for your resume…</p>
          ) : resume ? (
            <div className="vi-resume">
              <div className="vi-resume-name">{resume.fileName || 'Profile resume'}</div>
              {resumeUsable ? (
                <div className="vi-chip-row">
                  {uniqueItems([...(resume.skills || []), ...(resume.technologies || [])]).slice(0, 10).map((s) => <span key={s} className="vi-chip vi-chip-static">{s}</span>)}
                </div>
              ) : (
                <p className="vi-muted">No skills or projects could be read from this resume.</p>
              )}
            </div>
          ) : (
            <p className="vi-muted">No resume yet. Upload one to get questions about your own projects and experience.</p>
          )}
          <div className="vi-row">
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt,.md" hidden onChange={(e) => handleUpload(e.target.files?.[0])} />
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />} {resume ? 'Replace resume' : 'Upload resume'}
            </button>
          </div>
          <label className={`vi-toggle ${!resumeUsable ? 'vi-disabled' : ''}`}>
            <input type="checkbox" checked={useResume && resumeUsable} disabled={!resumeUsable} onChange={(e) => setUseResume(e.target.checked)} />
            <span>Ask questions and follow-ups about my resume</span>
          </label>
          {resume && <p className="vi-fine">Only skills, technologies, projects and experience are used; your name and contact details are not sent to the AI.</p>}
        </section>

        <section className="glass-card vi-setup-card vi-span-2">
          <h3 className="vi-card-title"><MessageSquareText size={17} /> Topics <span className="vi-count">{topics.length}/{options.limits?.maxTopics || 6}</span></h3>
          <div className="vi-chip-row" role="group" aria-label="Interview topics">
            {options.topics.map((t) => (
              <button
                type="button"
                key={t}
                className={`vi-chip ${topics.includes(t) ? 'vi-chip-on' : ''}`}
                aria-pressed={topics.includes(t)}
                onClick={() => toggleTopic(t)}
              >
                {topics.includes(t) && <Check size={12} />} {t}
              </button>
            ))}
          </div>
        </section>

        <section className="glass-card vi-setup-card vi-span-3">
          <h3 className="vi-card-title"><Clock size={17} /> Format</h3>
          <div className="vi-fields">
            <div className="form-group">
              <label htmlFor="vi-difficulty">Difficulty</label>
              <div className="vi-segment" id="vi-difficulty" role="radiogroup" aria-label="Difficulty">
                {['EASY', 'MEDIUM', 'HARD'].map((d) => (
                  <button type="button" key={d} role="radio" aria-checked={difficulty === d} className={difficulty === d ? 'on' : ''} onClick={() => setDifficulty(d)}>
                    {d.charAt(0) + d.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="form-group">
              <label htmlFor="vi-duration">Duration</label>
              <select id="vi-duration" className="input-field" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))}>
                {DURATIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="vi-count">Questions</label>
              <select id="vi-count" className="input-field" value={questionCount} onChange={(e) => { const n = Number(e.target.value); setQuestionCount(n); if (codingQuestions > n - 1) setCodingQuestions(Math.max(0, n - 1)); }}>
                {Array.from({ length: (options.limits?.maxQuestions || 10) - (options.limits?.minQuestions || 3) + 1 }, (_, i) => i + (options.limits?.minQuestions || 3)).map((n) => <option key={n} value={n}>{n} questions</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="vi-coding"><Code2 size={13} /> Coding questions</label>
              <select id="vi-coding" className="input-field" value={codingQuestions} onChange={(e) => setCodingQuestions(Number(e.target.value))}>
                {Array.from({ length: maxCoding + 1 }, (_, i) => i).map((n) => <option key={n} value={n}>{n === 0 ? 'None (talk only)' : `${n} with code editor`}</option>)}
              </select>
            </div>
            {codingQuestions > 0 && (
              <div className="form-group">
                <label htmlFor="vi-language">Programming language</label>
                <select id="vi-language" className="input-field" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {options.languages.map((l) => <option key={l} value={l}>{LANGUAGE_LABELS[l] || l}</option>)}
                </select>
              </div>
            )}
            <div className="form-group">
              <label htmlFor="vi-followups">Follow-up questions</label>
              <div className="vi-segment" id="vi-followups" role="radiogroup" aria-label="Follow-up questions">
                {FOLLOW_UPS.map((f) => (
                  <button type="button" key={f.value} role="radio" aria-checked={followUpDepth === f.value} title={f.hint} className={followUpDepth === f.value ? 'on' : ''} onClick={() => setFollowUpDepth(f.value)}>
                    {f.label}
                  </button>
                ))}
              </div>
              <p className="vi-fine">{FOLLOW_UPS.find((f) => f.value === followUpDepth)?.hint}. Follow-ups never push the interview past its time or question limit.</p>
            </div>
          </div>
          {createError && <div className="vi-banner vi-banner-error" role="alert"><AlertTriangle size={16} /><span>{createError}</span></div>}
          <div className="vi-actions">
            <button type="submit" className="btn btn-primary vi-start-btn" disabled={creating || !topics.length}>
              {creating ? <><Loader2 size={16} className="spin" /> Preparing your questions…</> : <><Mic size={16} /> Prepare interview</>}
            </button>
            <span className="vi-fine">You will check your microphone and speakers before the timer starts.</span>
          </div>
        </section>
      </form>

      <section className="glass-card">
        <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
          <Clock size={18} style={{ color: 'var(--color-primary)' }} /> Your mock interviews
        </h3>
        {history.length === 0 ? (
          <div className="sc-empty">No mock interviews yet.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr><th>Interview</th><th>Type</th><th>Status</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {history.map((iv) => {
                  const voice = isVoiceInterview(iv);
                  const done = iv.status === 'COMPLETED' || (voice && iv.status === 'EXPIRED');
                  return (
                    <tr key={iv._id}>
                      <td style={{ fontWeight: 600 }}>{iv.title}</td>
                      <td>{voice ? 'Voice interview' : `Room (${iv.mockMode})`}</td>
                      <td><span className={`badge ${iv.status === 'ACTIVE' ? 'badge-live' : 'badge-ended'}`}>{iv.status}</span></td>
                      <td style={{ textAlign: 'right' }}>
                        <button className={`btn ${done ? 'btn-secondary' : 'btn-primary'} sc-btn-sm`} onClick={() => openHistory(iv)}>
                          {done ? 'View report' : voice ? 'Continue' : 'Open room'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
