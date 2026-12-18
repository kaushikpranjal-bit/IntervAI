import React, { useState, useEffect, useCallback } from 'react';
import {
  Upload,
  FileText,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Loader2,
  Code,
  Briefcase,
  GraduationCap,
  FolderGit2,
  Download,
  RefreshCw,
  Paperclip,
  Eye,
  Lock,
} from 'lucide-react';
import interviewApi from '../../api/interviewApi';
import authApi from '../../api/authApi';
import { useSocket } from '../../context/SocketContext';
import { toast } from '../../context/ToastContext';
import { uniqueItems } from '../../utils/uniqueItems';

export default function ResumeUploadPanel({
  interviewId = null,
  mode = 'interview', // 'interview' | 'profile'
  isCompany = false,
  active = true,
  onQuestionsGenerated,
  onResumeUpdated,
}) {
  const { socket } = useSocket();
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [aiConsent, setAiConsent] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [resumeData, setResumeData] = useState(null);
  const [hasProfileResume, setHasProfileResume] = useState(false);
  const [checked, setChecked] = useState(false);
  const [showUploader, setShowUploader] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const loadResume = useCallback(async () => {
    if (!active) return;
    try {
      if (mode === 'profile') {
        const res = await authApi.getProfileResume();
        const r = res.data?.resume || null;
        setResumeData(r);
        if (onResumeUpdated && r) onResumeUpdated(r);
      } else if (interviewId) {
        const res = await interviewApi.getResumeProfile(interviewId);
        const profile = res.data?.resume;
        const valid = profile?.uploadedAt || profile?.fileName || profile?.text ? profile : null;
        setResumeData(valid);
        if (onResumeUpdated && valid) onResumeUpdated(valid);
      }
      setChecked(true);
    } catch {
      setChecked(true);
    }
  }, [active, mode, interviewId]);

  useEffect(() => {
    loadResume();
    if (mode === 'interview' && !isCompany) {
      authApi.getProfileResume()
        .then((res) => setHasProfileResume(Boolean(res.data?.resume)))
        .catch(() => {});
    }
  }, [loadResume, mode, isCompany]);

  // Real-time socket push when candidate uploads/attaches resume + periodic sync fallback for interviewer
  useEffect(() => {
    if (!active || mode !== 'interview' || !interviewId) return undefined;
    const handleSocketResume = (payload) => {
      if (String(payload?.interviewId) === String(interviewId) && payload?.resume) {
        setResumeData(payload.resume);
        if (onResumeUpdated) onResumeUpdated(payload.resume);
      }
    };
    socket?.on('resume:updated', handleSocketResume);
    const timer = isCompany ? setInterval(loadResume, 6000) : null;
    return () => {
      socket?.off('resume:updated', handleSocketResume);
      if (timer) clearInterval(timer);
    };
  }, [active, mode, interviewId, isCompany, socket, loadResume]);

  const selectFile = (selected) => {
    if (!selected) return;
    setError('');
    setSuccessMsg('');
    const ext = selected.name.split('.').pop().toLowerCase();
    if (!['pdf', 'docx', 'txt', 'md', 'text'].includes(ext)) {
      setError('Invalid file format. Only PDF, DOCX, TXT, and MD files are permitted.');
      setFile(null);
      return;
    }
    if (selected.size > 10 * 1024 * 1024) {
      setError('File size exceeds the 10 MB maximum limit.');
      setFile(null);
      return;
    }
    setFile(selected);
  };

  const handleFileChange = (e) => {
    selectFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (uploading) return;
    selectFile(e.dataTransfer?.files?.[0]);
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    setError('');
    setSuccessMsg('');
    try {
      const formData = new FormData();
      formData.append('resume', file);
      formData.append('consent', String(aiConsent));

      const res =
        mode === 'profile'
          ? await authApi.uploadProfileResume(formData)
          : await interviewApi.uploadResumeFile(interviewId, formData);

      if (res.data?.resume) {
        setResumeData(res.data.resume);
        if (onResumeUpdated) onResumeUpdated(res.data.resume);
        const msg =
          res.data.aiParsingStatus === 'COMPLETED'
            ? 'Resume uploaded, stored persistently, and parsed!'
            : res.data.aiParsingMessage || 'Resume uploaded and stored.';
        setSuccessMsg(msg);
        toast.success('Resume saved!');
        setFile(null);
        setShowUploader(false);
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err.message || 'Failed to upload resume';
      setError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const handleAttachProfile = async () => {
    if (!interviewId) return;
    setAttaching(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await interviewApi.attachProfileResume(interviewId);
      if (res.data?.resume) {
        setResumeData(res.data.resume);
        if (onResumeUpdated) onResumeUpdated(res.data.resume);
        setSuccessMsg('Attached your saved profile resume to this interview.');
        toast.success('Profile resume attached!');
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err.message || 'Could not attach profile resume';
      setError(msg);
      toast.error(msg);
    } finally {
      setAttaching(false);
    }
  };

  const handleDownload = async (inline = false) => {
    setDownloading(true);
    try {
      const res =
        mode === 'profile'
          ? await authApi.downloadProfileResume(inline)
          : await interviewApi.downloadResumeFile(interviewId, inline);
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: resumeData?.mimeType || 'application/pdf' });
      const url = URL.createObjectURL(blob);
      if (inline) {
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = resumeData?.fileName || 'resume.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Original file unavailable for download');
    } finally {
      setDownloading(false);
    }
  };

  const handleGenerateQuestions = async () => {
    if (!interviewId) return;
    setGenerating(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await interviewApi.generateResumeQuestions(interviewId);
      if (Array.isArray(res.data?.questions)) {
        setSuccessMsg(`Added ${res.data.questions.length} question(s) from the candidate's resume. Use Next problem to open them.`);
        toast.success('Resume-based questions added to interview!');
        if (onQuestionsGenerated) onQuestionsGenerated(res.data.questions);
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err.message || 'Failed to generate questions from resume';
      setError(msg);
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
  };

  const skills = uniqueItems([...(resumeData?.skills || []), ...(resumeData?.technologies || [])]);
  const projects = uniqueItems(resumeData?.projects || []);
  const experience = uniqueItems(resumeData?.experience || []);
  const education = uniqueItems(resumeData?.education || []);
  const hasInsights = skills.length > 0 || projects.length > 0 || experience.length > 0 || education.length > 0;
  const inputId = `resume-file-input-${mode}-${interviewId || 'self'}`;
  const uploaderVisible = !isCompany && (!resumeData || showUploader || Boolean(file));
  const parsing = parsingBadge(resumeData?.aiParsingStatus);
  const uploadedOn = formatDate(resumeData?.uploadedAt);
  const meta = [resumeData?.fileType, formatBytes(resumeData?.fileSize), uploadedOn ? `Uploaded ${uploadedOn}` : null].filter(Boolean);

  const title = isCompany ? 'Candidate resume' : mode === 'profile' ? 'Your resume' : 'Resume';
  const subtitle = isCompany
    ? 'Synced from the candidate. Download the original or generate follow-up questions.'
    : mode === 'profile'
      ? 'Saved to your profile and reusable across interviews and AI mock interviews.'
      : 'Shared with your interviewer for this interview.';

  return (
    <section className="glass-card resume-panel" aria-label={title}>
      <header className="resume-panel__head">
        <div className="resume-panel__heading">
          <span className="resume-panel__icon" aria-hidden="true">
            <FileText size={18} />
          </span>
          <div>
            <h3 className="resume-panel__title">{title}</h3>
            <p className="resume-panel__subtitle">{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary sc-btn-sm resume-panel__refresh"
          onClick={loadResume}
          disabled={uploading}
          title="Refresh"
          aria-label="Refresh resume"
        >
          <RefreshCw size={14} />
        </button>
      </header>

      {error && (
        <div className="sc-error-banner" role="alert">
          <AlertCircle size={16} /> <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="sc-success-banner" role="status">
          <CheckCircle2 size={16} /> <span>{successMsg}</span>
        </div>
      )}

      {!checked ? (
        <div className="resume-file resume-file--loading" aria-busy="true">
          <span className="sc-skeleton resume-skeleton resume-skeleton--badge" />
          <div className="resume-file__meta">
            <span className="sc-skeleton resume-skeleton" />
            <span className="sc-skeleton resume-skeleton resume-skeleton--short" />
          </div>
        </div>
      ) : resumeData ? (
        <div className="resume-file">
          <span className="resume-file__badge" aria-hidden="true">
            <FileText size={18} />
          </span>
          <div className="resume-file__meta">
            <div className="resume-file__name" title={resumeData.fileName || undefined}>
              {resumeData.fileName || 'Resume'}
            </div>
            <div className="resume-file__sub">
              {meta.length > 0 && <span>{meta.join(' · ')}</span>}
              {parsing && (
                <span className={`resume-pill resume-pill--${parsing.tone}`} title={resumeData.aiParsingMessage || undefined}>
                  {parsing.label}
                </span>
              )}
            </div>
            {isCompany && resumeData.name && <div className="resume-file__sub">Name on resume: {resumeData.name}</div>}
          </div>
          <div className="resume-file__actions">
            {resumeData.fileId && (
              <>
                <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => handleDownload(true)} disabled={downloading}>
                  <Eye size={14} /> Preview
                </button>
                <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => handleDownload(false)} disabled={downloading}>
                  <Download size={14} /> Download
                </button>
              </>
            )}
            {!isCompany && !uploaderVisible && (
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => setShowUploader(true)}>
                <Upload size={14} /> Replace
              </button>
            )}
          </div>
        </div>
      ) : isCompany ? (
        <div className="sc-empty resume-panel__empty">Candidate has not uploaded a resume for this interview yet.</div>
      ) : null}

      {uploaderVisible && (
        <div className="resume-upload">
          <input
            type="file"
            id={inputId}
            className="resume-upload__input"
            accept=".pdf,.docx,.txt,.md,.text,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            onChange={handleFileChange}
          />
          <label
            htmlFor={inputId}
            className={`resume-dropzone ${dragOver ? 'is-dragover' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
          >
            <span className="resume-dropzone__icon" aria-hidden="true">
              <Upload size={20} />
            </span>
            <span className="resume-dropzone__title">
              {resumeData ? 'Choose a new resume' : 'Upload your resume'}
            </span>
            <span className="resume-dropzone__hint">Drag a file here or click to browse · PDF, DOCX or TXT · up to 10 MB</span>
          </label>

          {file && (
            <div className="resume-upload__selected">
              <FileText size={15} aria-hidden="true" />
              <span className="resume-upload__filename" title={file.name}>{file.name}</span>
              <span className="resume-upload__size">{formatBytes(file.size)}</span>
              <button type="button" className="btn btn-primary sc-btn-sm" onClick={handleUpload} disabled={uploading}>
                {uploading ? <><Loader2 size={13} className="spinning" /> Uploading...</> : 'Upload & Parse'}
              </button>
            </div>
          )}

          <div className="resume-upload__footer">
            <label className="resume-upload__consent">
              <input type="checkbox" checked={aiConsent} onChange={(e) => setAiConsent(e.target.checked)} />
              <span>Allow AI extraction of skills, projects, and personalized interview questions</span>
            </label>
            {resumeData && showUploader && !file && (
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => setShowUploader(false)}>
                Cancel
              </button>
            )}
          </div>
          <p className="resume-upload__privacy">
            <Lock size={12} aria-hidden="true" /> Stored securely in encrypted private storage.
          </p>

          {mode === 'interview' && hasProfileResume && !file && (
            <button type="button" className="btn btn-secondary sc-btn-sm resume-upload__attach" onClick={handleAttachProfile} disabled={attaching}>
              <Paperclip size={13} /> {attaching ? 'Attaching...' : 'Use My Saved Profile Resume'}
            </button>
          )}
        </div>
      )}

      {checked && resumeData && (
        <div className="resume-insights">
          {skills.length > 0 && (
            <div className="resume-section">
              <h4 className="resume-section__title">
                <Code size={14} className="resume-section__icon resume-section__icon--cyan" /> Skills &amp; technologies
                <span className="resume-section__count">{skills.length}</span>
              </h4>
              <div className="resume-chips">
                {skills.slice(0, 24).map((s) => (
                  <span key={s} className="sc-chip">{s}</span>
                ))}
                {skills.length > 24 && <span className="sc-chip resume-chip--more">+{skills.length - 24} more</span>}
              </div>
            </div>
          )}

          {projects.length > 0 && (
            <div className="resume-section">
              <h4 className="resume-section__title">
                <FolderGit2 size={14} className="resume-section__icon resume-section__icon--green" /> Projects
              </h4>
              <ul className="resume-list">
                {projects.slice(0, 5).map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          )}

          {experience.length > 0 && (
            <div className="resume-section">
              <h4 className="resume-section__title">
                <Briefcase size={14} className="resume-section__icon resume-section__icon--amber" /> Experience
              </h4>
              <ul className="resume-list">
                {experience.slice(0, 4).map((e) => <li key={e}>{e}</li>)}
              </ul>
            </div>
          )}

          {education.length > 0 && (
            <div className="resume-section">
              <h4 className="resume-section__title">
                <GraduationCap size={14} className="resume-section__icon resume-section__icon--indigo" /> Education
              </h4>
              <ul className="resume-list">
                {education.slice(0, 3).map((ed) => <li key={ed}>{ed}</li>)}
              </ul>
            </div>
          )}

          {!hasInsights && (
            <p className="resume-panel__note">
              No skills or projects were extracted from this file.
              {resumeData.aiParsingMessage ? ` ${resumeData.aiParsingMessage}` : ''}
            </p>
          )}

          {resumeData.text?.trim() && (
            <details className="resume-text">
              <summary>Extracted text</summary>
              <div className="resume-text__body">{resumeData.text}</div>
            </details>
          )}

          {isCompany && mode === 'interview' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGenerateQuestions}
              disabled={generating || (!skills.length && !projects.length && !resumeData.text?.trim())}
            >
              {generating ? <><Loader2 size={15} className="spinning" /> Generating Questions...</> : <><Sparkles size={15} /> Generate Resume-Based Questions</>}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function parsingBadge(status) {
  if (status === 'COMPLETED') return { label: 'AI parsed', tone: 'ok' };
  if (status === 'FAILED') return { label: 'AI parsing failed', tone: 'warn' };
  if (status === 'NOT_RUN') return { label: 'AI parsing off', tone: 'muted' };
  return null;
}

