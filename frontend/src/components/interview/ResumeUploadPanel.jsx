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
} from 'lucide-react';
import interviewApi from '../../api/interviewApi';
import authApi from '../../api/authApi';
import { useSocket } from '../../context/SocketContext';
import { toast } from '../../context/ToastContext';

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

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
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

  const skills = [...(resumeData?.skills || []), ...(resumeData?.technologies || [])].filter(Boolean);

  return (
    <div className="glass-card sc-stack" style={{ padding: '1.25rem' }}>
      <div className="sc-between">
        <div className="sc-row">
          <div style={{ padding: '0.6rem', borderRadius: '10px', background: 'rgba(99, 102, 241, 0.14)', color: 'var(--color-primary)' }}>
            <FileText size={20} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.05rem', margin: 0 }}>Candidate Resume</h3>
            <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 }}>
              {isCompany
                ? 'Synced persistently from candidate upload. Download original or generate follow-ups.'
                : 'Upload PDF or DOCX (max 10 MB). Available in waiting room & live interview.'}
            </p>
          </div>
        </div>
        <button type="button" className="btn btn-secondary sc-btn-sm" onClick={loadResume} disabled={uploading}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error && (
        <div className="sc-error-banner">
          <AlertCircle size={16} /> <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="sc-success-banner">
          <CheckCircle2 size={16} /> <span>{successMsg}</span>
        </div>
      )}

      {!isCompany && (
        <div style={{ border: '2px dashed rgba(99, 102, 241, 0.35)', borderRadius: '12px', padding: '1.15rem', textAlign: 'center', background: 'rgba(var(--ink), 0.02)' }}>
          <input
            type="file"
            id={`resume-file-input-${mode}-${interviewId || 'self'}`}
            accept=".pdf,.docx,.txt,.md,.text,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <label
            htmlFor={`resume-file-input-${mode}-${interviewId || 'self'}`}
            style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.45rem' }}
          >
            <Upload size={26} style={{ color: 'var(--color-cyan)' }} />
            <div style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>
              <strong style={{ color: 'var(--color-cyan)' }}>Choose PDF, DOCX, or TXT</strong>
            </div>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Stored securely in encrypted private database storage (max 10 MB)</span>
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '0.75rem', fontSize: '0.78rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={aiConsent} onChange={(e) => setAiConsent(e.target.checked)} />
            Allow AI extraction of skills, projects, and personalized interview questions
          </label>

          {file && (
            <div style={{ marginTop: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.85rem', borderRadius: '8px', background: 'rgba(var(--panel), 0.9)', border: '1px solid var(--border-color)' }}>
              <span style={{ fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
              <button type="button" className="btn btn-primary sc-btn-sm" onClick={handleUpload} disabled={uploading}>
                {uploading ? <><Loader2 size={13} className="spinning" /> Uploading...</> : 'Upload & Parse'}
              </button>
            </div>
          )}

          {mode === 'interview' && hasProfileResume && !file && (
            <div style={{ marginTop: '0.85rem' }}>
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={handleAttachProfile} disabled={attaching}>
                <Paperclip size={13} /> {attaching ? 'Attaching...' : 'Use My Saved Profile Resume'}
              </button>
            </div>
          )}
        </div>
      )}

      {!checked ? (
        <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>Checking stored resume...</div>
      ) : !resumeData ? (
        <div className="sc-empty" style={{ padding: '1.5rem' }}>
          {isCompany ? 'Candidate has not uploaded a resume for this interview yet.' : 'No resume uploaded yet.'}
        </div>
      ) : (
        <div className="sc-stack" style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
          <div className="sc-between">
            <div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>{resumeData.name || 'Candidate Resume'}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                File: <strong>{resumeData.fileName}</strong> {resumeData.fileType ? `(${resumeData.fileType})` : ''}
              </div>
            </div>
            <div className="sc-row">
              {resumeData.fileId && (
                <>
                  <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => handleDownload(true)} disabled={downloading}>
                    Preview File
                  </button>
                  <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => handleDownload(false)} disabled={downloading}>
                    <Download size={13} /> Download
                  </button>
                </>
              )}
            </div>
          </div>

          {skills.length > 0 && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.45rem', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Code size={13} style={{ color: 'var(--color-cyan)' }} /> Extracted Skills &amp; Stack
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {skills.slice(0, 18).map((s, idx) => (
                  <span key={idx} className="sc-chip">{s}</span>
                ))}
              </div>
            </div>
          )}

          {resumeData.projects?.length > 0 && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <FolderGit2 size={13} style={{ color: 'var(--color-success)' }} /> Projects
              </div>
              <ul style={{ paddingLeft: '1.15rem', fontSize: '0.84rem', color: 'var(--text-primary)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {resumeData.projects.slice(0, 5).map((p, i) => <li key={i}>{p}</li>)}
              </ul>
            </div>
          )}

          {resumeData.experience?.length > 0 && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <Briefcase size={13} style={{ color: 'var(--color-warning)' }} /> Experience
              </div>
              <ul style={{ paddingLeft: '1.15rem', fontSize: '0.84rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {resumeData.experience.slice(0, 4).map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          )}

          {resumeData.education?.length > 0 && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '5px' }}>
                <GraduationCap size={13} style={{ color: 'var(--color-primary)' }} /> Education
              </div>
              <ul style={{ paddingLeft: '1.15rem', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                {resumeData.education.slice(0, 3).map((ed, i) => <li key={i}>{ed}</li>)}
              </ul>
            </div>
          )}

          {resumeData.text?.trim() && (
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.35rem' }}>
                Extracted Resume Text
              </div>
              <div style={{ maxHeight: '220px', overflowY: 'auto', whiteSpace: 'pre-wrap', fontSize: '0.8rem', lineHeight: 1.5, background: 'rgba(0,0,0,0.28)', padding: '0.8rem', borderRadius: '8px', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                {resumeData.text}
              </div>
            </div>
          )}

          {isCompany && mode === 'interview' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGenerateQuestions}
              disabled={generating || (!skills.length && !resumeData.projects?.length && !resumeData.text?.trim())}
            >
              {generating ? <><Loader2 size={15} className="spinning" /> Generating Questions...</> : <><Sparkles size={15} /> Generate Resume-Based Questions</>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
