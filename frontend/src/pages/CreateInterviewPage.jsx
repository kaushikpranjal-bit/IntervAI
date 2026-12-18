import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, Calendar, ShieldCheck, Sparkles, BookOpen } from 'lucide-react';
import interviewApi from '../api/interviewApi';
import questionApi from '../api/questionApi';
import { toast } from '../context/ToastContext';

export default function CreateInterviewPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('Full-Stack Technical Interview');
  const [description, setDescription] = useState('Collaborative coding, technical discussion, and system design evaluation.');
  const [interviewType, setInterviewType] = useState('CODING');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [scheduledAt, setScheduledAt] = useState('');
  const [invitedCandidateEmail, setInvitedCandidateEmail] = useState('');
  const [instructions, setInstructions] = useState('Explain your approach and complexity trade-offs clearly.');

  const [settings, setSettings] = useState({
    enablePrimaryCamera: true,
    enableMicrophone: true,
    enableSecondaryCamera: true,
    enableCvProctoring: true,
    detectTabSwitch: true,
    requireFullscreen: true,
    allowCopyPaste: false,
  });

  const [questions, setQuestions] = useState([
    {
      title: 'Two Sum',
      type: 'CODING',
      difficulty: 'EASY',
      topic: 'Arrays & Hashing',
      prompt: 'Read N integers and a target, or return indices of two numbers adding to target.',
      testCases: [{ input: '2 7 11 15\n9', expectedOutput: '0 1' }],
    },
  ]);

  const [library, setLibrary] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    questionApi.listLibrary({ limit: 50 }).then((r) => setLibrary(r.data?.questions || [])).catch(() => {});
  }, []);

  const addBlankQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        title: `Question ${prev.length + 1}`,
        type: interviewType === 'SYSTEM_DESIGN' ? 'SYSTEM_DESIGN' : interviewType === 'HR' ? 'TEXT' : 'CODING',
        difficulty: 'MEDIUM',
        topic: 'General',
        prompt: '',
        testCases: [{ input: '', expectedOutput: '' }],
      },
    ]);
  };

  const addFromLibrary = (qId) => {
    const q = library.find((item) => String(item._id) === String(qId));
    if (!q) return;
    setQuestions((prev) => [
      ...prev,
      {
        title: q.title,
        type: q.type || 'CODING',
        difficulty: q.difficulty || 'MEDIUM',
        topic: q.topic || 'General',
        prompt: q.prompt,
        testCases: q.testCases?.length ? q.testCases : [],
        ...(q.type === 'MCQ' ? { options: q.options?.length ? q.options : ['', ''], correctOptionIndex: q.correctOptionIndex } : {}),
      },
    ]);
  };

  const updateQuestion = (index, changes) =>
    setQuestions((prev) => prev.map((item, i) => (i === index ? { ...item, ...changes } : item)));

  const removeOption = (index, optionIndex) => {
    const { options, correctOptionIndex: correct } = questions[index];
    updateQuestion(index, {
      options: options.filter((_, i) => i !== optionIndex),
      correctOptionIndex: correct === optionIndex ? undefined : correct > optionIndex ? correct - 1 : correct,
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const cleanQuestions = questions
        .filter((q) => q.prompt?.trim())
        .map((q) => ({
          ...q,
          testCases: (q.testCases || []).filter((tc) => tc.input !== '' || tc.expectedOutput !== ''),
        }));

      const res = await interviewApi.createInterview({
        title: title.trim(),
        description: description.trim(),
        interviewType,
        durationMinutes: Number(durationMinutes),
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
        invitedCandidateEmail: invitedCandidateEmail.trim() || undefined,
        instructions: instructions.trim(),
        settings,
        questions: cleanQuestions,
      });

      const created = res.data?.interview;
      toast.success(`Interview ${created?.roomCode || ''} created!`);
      navigate(`/interviews/${created._id}`);
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Failed to create interview');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Create &amp; Schedule Interview</h1>
          <p className="sc-subtitle">Configure interview type, questions, test cases, monitoring controls, and candidate invitation.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="sc-stack" style={{ gap: '1.5rem' }}>
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><Calendar size={18} style={{ color: 'var(--color-cyan)' }} /> Session Details</h3>
          <div className="sc-grid-2">
            <div className="form-group">
              <label>Interview Title</label>
              <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="form-group">
              <label>Interview Type</label>
              <select className="sc-select" value={interviewType} onChange={(e) => setInterviewType(e.target.value)}>
                <option value="CODING">Coding Interview</option>
                <option value="TECHNICAL">Technical Interview</option>
                <option value="RESUME">Resume-Based Interview</option>
                <option value="HR">HR / Behavioral Interview</option>
                <option value="SYSTEM_DESIGN">System Design Interview</option>
                <option value="MIXED">Mixed Interview</option>
              </select>
            </div>
          </div>

          <div className="sc-grid-3">
            <div className="form-group">
              <label>Duration (Minutes)</label>
              <input type="number" min="15" max="180" className="input-field" value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} required />
            </div>
            <div className="form-group">
              <label>Scheduled Time (Optional)</label>
              <input type="datetime-local" className="input-field" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
            </div>
            <div className="form-group">
              <label>Invite Candidate Email (Optional)</label>
              <input type="email" className="input-field" value={invitedCandidateEmail} onChange={(e) => setInvitedCandidateEmail(e.target.value)} placeholder="candidate@example.com" />
            </div>
          </div>

          <div className="form-group">
            <label>Description &amp; Candidate Instructions</label>
            <textarea className="sc-textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>

        {/* Monitoring Settings */}
        <div className="glass-card">
          <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}><ShieldCheck size={18} style={{ color: 'var(--color-accent)' }} /> Proctoring &amp; Monitoring Controls</h3>
          <div className="sc-grid-3" style={{ gap: '0.75rem' }}>
            {[
              ['enablePrimaryCamera', 'Primary Webcam Required'],
              ['enableMicrophone', 'Microphone Required'],
              ['enableSecondaryCamera', 'Dual-Camera Mobile QR'],
              ['enableCvProctoring', 'CV Face & Gaze Telemetry'],
              ['detectTabSwitch', 'Detect Tab Switching'],
              ['requireFullscreen', 'Require Fullscreen'],
              ['allowCopyPaste', 'Allow Copy / Paste'],
            ].map(([key, label]) => (
              <label key={key} className="stat-block" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', margin: 0 }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings[key])}
                  onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.checked }))}
                />
                <span style={{ fontSize: '0.85rem' }}>{label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Questions & Test Cases */}
        <div className="glass-card">
          <div className="sc-between" style={{ marginBottom: '1rem' }}>
            <h3 className="sc-section-title"><BookOpen size={18} style={{ color: 'var(--color-primary)' }} /> Questions &amp; Test Cases</h3>
            <div className="sc-row">
              {library.length > 0 && (
                <select className="proctor-sort" defaultValue="" onChange={(e) => { if (e.target.value) { addFromLibrary(e.target.value); e.target.value = ''; } }}>
                  <option value="">+ Import from Question Bank</option>
                  {library.map((q) => <option key={q._id} value={q._id}>{q.title} ({q.type})</option>)}
                </select>
              )}
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={addBlankQuestion}>
                <Plus size={14} /> Add Question
              </button>
            </div>
          </div>

          <div className="sc-stack">
            {questions.map((q, qIdx) => (
              <div key={qIdx} className="stat-block sc-stack" style={{ padding: '1rem' }}>
                <div className="sc-between">
                  <strong style={{ color: 'var(--tint-indigo)' }}>Question #{qIdx + 1}</strong>
                  <button
                    type="button"
                    className="btn btn-danger sc-btn-sm"
                    onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qIdx))}
                  >
                    <Trash2 size={13} /> Remove
                  </button>
                </div>
                <div className="sc-grid-3" style={{ gap: '0.75rem' }}>
                  <input
                    className="input-field"
                    placeholder="Title"
                    value={q.title}
                    onChange={(e) => setQuestions((prev) => prev.map((item, i) => (i === qIdx ? { ...item, title: e.target.value } : item)))}
                  />
                  <select
                    className="sc-select"
                    value={q.type}
                    onChange={(e) => updateQuestion(qIdx, { type: e.target.value, ...(e.target.value === 'MCQ' && !q.options ? { options: ['', '', '', ''] } : {}) })}
                  >
                    <option value="CODING">CODING</option>
                    <option value="TEXT">TEXT / TECHNICAL</option>
                    <option value="SYSTEM_DESIGN">SYSTEM_DESIGN</option>
                    <option value="MCQ">MCQ</option>
                  </select>
                  <select
                    className="sc-select"
                    value={q.difficulty}
                    onChange={(e) => setQuestions((prev) => prev.map((item, i) => (i === qIdx ? { ...item, difficulty: e.target.value } : item)))}
                  >
                    <option value="EASY">EASY</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HARD">HARD</option>
                  </select>
                </div>
                <textarea
                  className="sc-textarea"
                  rows={2}
                  placeholder="Enter question prompt..."
                  value={q.prompt}
                  onChange={(e) => setQuestions((prev) => prev.map((item, i) => (i === qIdx ? { ...item, prompt: e.target.value } : item)))}
                />
                {q.type === 'MCQ' && (
                  <div className="sc-stack">
                    <div className="sc-between">
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Options (select the correct one)</span>
                      <button
                        type="button"
                        className="btn btn-secondary sc-btn-sm"
                        disabled={q.options.length >= 6}
                        onClick={() => updateQuestion(qIdx, { options: [...q.options, ''] })}
                      >
                        + Option
                      </button>
                    </div>
                    {q.options.map((option, optIdx) => (
                      <div key={optIdx} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                        <input
                          type="radio"
                          name={`correct-option-${qIdx}`}
                          aria-label={`Option ${optIdx + 1} is correct`}
                          checked={q.correctOptionIndex === optIdx}
                          onChange={() => updateQuestion(qIdx, { correctOptionIndex: optIdx })}
                          required
                        />
                        <input
                          className="input-field"
                          style={{ flex: 1 }}
                          placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                          value={option}
                          onChange={(e) => updateQuestion(qIdx, { options: q.options.map((o, i) => (i === optIdx ? e.target.value : o)) })}
                          required
                        />
                        <button
                          type="button"
                          className="btn btn-secondary sc-btn-sm"
                          aria-label={`Remove option ${optIdx + 1}`}
                          disabled={q.options.length <= 2}
                          onClick={() => removeOption(qIdx, optIdx)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {q.type === 'CODING' && (
                  <div className="sc-stack">
                    <div className="sc-between">
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Test Cases ({(q.testCases || []).length})</span>
                      <button
                        type="button"
                        className="btn btn-secondary sc-btn-sm"
                        onClick={() =>
                          setQuestions((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, testCases: [...(item.testCases || []), { input: '', expectedOutput: '' }] } : item))
                          )
                        }
                      >
                        + Test Case
                      </button>
                    </div>
                    {(q.testCases || []).map((tc, tcIdx) => (
                      <div key={tcIdx} className="sc-grid-2" style={{ gap: '0.5rem' }}>
                        <input
                          className="input-field"
                          placeholder="stdin input"
                          value={tc.input}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item, i) =>
                                i === qIdx
                                  ? { ...item, testCases: item.testCases.map((t, ti) => (ti === tcIdx ? { ...t, input: e.target.value } : t)) }
                                  : item
                              )
                            )
                          }
                        />
                        <input
                          className="input-field"
                          placeholder="expected stdout"
                          value={tc.expectedOutput}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item, i) =>
                                i === qIdx
                                  ? { ...item, testCases: item.testCases.map((t, ti) => (ti === tcIdx ? { ...t, expectedOutput: e.target.value } : t)) }
                                  : item
                              )
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="sc-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={() => navigate('/interviews')}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <Sparkles size={15} /> {submitting ? 'Creating Interview...' : 'Create Interview Room'}
          </button>
        </div>
      </form>
    </div>
  );
}
