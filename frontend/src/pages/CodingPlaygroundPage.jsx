import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import Editor, { loader } from '@monaco-editor/react';
import { Play, Send, ArrowLeft, Sparkles, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import questionApi from '../api/questionApi';
import { toast } from '../context/ToastContext';
import { useTheme } from '../utils/theme';

loader.config({ paths: { vs: '/vs' } });

const PRACTICE_LANGUAGES = [
  { id: 71, name: 'Python', monaco: 'python', starter: 'import sys\n# Write your solution\n' },
  { id: 63, name: 'JavaScript', monaco: 'javascript', starter: 'const fs = require("fs");\n// Write your solution\n' },
  { id: 54, name: 'C++', monaco: 'cpp', starter: '#include <iostream>\nusing namespace std;\nint main() {\n  return 0;\n}' },
  { id: 50, name: 'C', monaco: 'c', starter: '#include <stdio.h>\nint main() {\n  return 0;\n}' },
  { id: 62, name: 'Java', monaco: 'java', starter: 'public class Main {\n  public static void main(String[] args) {}\n}' },
];

export default function CodingPlaygroundPage() {
  const { theme } = useTheme();
  const editorTheme = theme === 'light' ? 'light' : 'vs-dark';
  const { id } = useParams();
  const navigate = useNavigate();
  const [question, setQuestion] = useState(null);
  const [langId, setLangId] = useState(71);
  const [code, setCode] = useState(PRACTICE_LANGUAGES[0].starter);
  const [stdin, setStdin] = useState('');
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [submitResult, setSubmitResult] = useState(null);
  const [aiHint, setAiHint] = useState('');
  const [loadingHint, setLoadingHint] = useState(false);

  useEffect(() => {
    questionApi.getById(id)
      .then((res) => {
        const q = res.data?.question || res.data;
        setQuestion(q);
        if (q?.starterCode) setCode(q.starterCode);
        if (q?.examples?.[0]?.input) setStdin(q.examples[0].input);
      })
      .catch(() => toast.error('Could not load problem'));
  }, [id]);

  const currentLang = PRACTICE_LANGUAGES.find((l) => l.id === langId) || PRACTICE_LANGUAGES[0];

  const handleRun = async () => {
    setRunning(true);
    setRunResult(null);
    try {
      const res = await questionApi.runPracticeCode({ questionId: id, sourceCode: code, languageId: langId, stdin });
      setRunResult(res.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Execution failed');
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setSubmitResult(null);
    try {
      const res = await questionApi.submitPracticeCode({ questionId: id, sourceCode: code, languageId: langId });
      setSubmitResult(res.data?.submission || res.data);
      toast.success(`Verdict: ${res.data?.submission?.status || res.data?.status || 'Evaluated'}`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleHint = async () => {
    setLoadingHint(true);
    try {
      const res = await questionApi.getAiAssist(id, { mode: 'hint', sourceCode: code, language: currentLang.monaco });
      setAiHint(res.data?.hint || res.data?.response || JSON.stringify(res.data));
    } catch (err) {
      toast.error(err.response?.data?.message || 'AI hint unavailable');
    } finally {
      setLoadingHint(false);
    }
  };

  return (
    <div className="sc-workspace">
      <div className="sc-workspace-hud">
        <div className="sc-row">
          <button className="btn btn-secondary sc-btn-sm" onClick={() => navigate('/questions')}>
            <ArrowLeft size={14} /> Back to Bank
          </button>
          <strong style={{ fontSize: '1.05rem' }}>{question?.title || 'Coding Practice'}</strong>
          {question?.difficulty && <span className="badge badge-upcoming">{question.difficulty}</span>}
        </div>
        <div className="sc-row">
          <select
            className="proctor-sort"
            value={langId}
            onChange={(e) => {
              const next = Number(e.target.value);
              setLangId(next);
              const found = PRACTICE_LANGUAGES.find((l) => l.id === next);
              if (found) setCode(found.starter);
            }}
          >
            {PRACTICE_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button className="btn btn-secondary sc-btn-sm" onClick={handleHint} disabled={loadingHint}>
            {loadingHint ? <Loader2 size={13} className="spinning" /> : <Sparkles size={13} />} AI Hint
          </button>
          <button className="btn btn-secondary sc-btn-sm" onClick={handleRun} disabled={running}>
            <Play size={13} /> {running ? 'Running...' : 'Run Code'}
          </button>
          <button className="btn btn-primary sc-btn-sm" onClick={handleSubmit} disabled={submitting}>
            <Send size={13} /> {submitting ? 'Submitting...' : 'Submit'}
          </button>
        </div>
      </div>

      <div className="sc-workspace-body">
        <div className="sc-pane-left" style={{ width: '40%', maxWidth: '520px', overflowY: 'auto', padding: '1.25rem' }}>
          <h3 style={{ marginBottom: '0.75rem' }}>{question?.title}</h3>
          <p style={{ fontSize: '0.92rem', lineHeight: 1.6, whiteSpace: 'pre-line', color: 'var(--text-primary)' }}>
            {question?.prompt}
          </p>
          {question?.examples?.length > 0 && (
            <div style={{ marginTop: '1.25rem' }}>
              <h4 style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Examples</h4>
              {question.examples.map((ex, i) => (
                <div key={i} className="stat-block" style={{ marginTop: '0.5rem' }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Input:</div>
                  <pre style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem' }}>{ex.input}</pre>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>Output:</div>
                  <pre style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem' }}>{ex.output}</pre>
                </div>
              ))}
            </div>
          )}
          {aiHint && (
            <div className="stat-block" style={{ marginTop: '1.25rem', borderColor: 'rgba(168,85,247,0.35)' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--tint-purple)', marginBottom: '0.35rem' }}>AI Hint</div>
              <div style={{ fontSize: '0.84rem', whiteSpace: 'pre-wrap' }}>{aiHint}</div>
            </div>
          )}
        </div>

        <div className="sc-pane-center">
          <div style={{ flex: 1, minHeight: '280px' }}>
            <Editor
              height="100%"
              theme={editorTheme}
              language={currentLang.monaco}
              value={code}
              onChange={(v) => setCode(v ?? '')}
              options={{ fontSize: 14, fontFamily: "'JetBrains Mono', monospace", minimap: { enabled: false }, automaticLayout: true }}
            />
          </div>
          <div style={{ borderTop: '1px solid var(--border-color)', padding: '0.85rem 1rem', background: 'var(--bg-primary)', maxHeight: '220px', overflowY: 'auto' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>Custom Input (stdin)</div>
                <textarea className="sc-textarea" rows={3} value={stdin} onChange={(e) => setStdin(e.target.value)} style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem' }} />
              </div>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>Execution Output</div>
                {runResult && (
                  <pre style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', whiteSpace: 'pre-wrap' }}>
                    [{runResult.outcome}] {runResult.stdout || runResult.stderr || runResult.compileOutput || '(empty)'}
                  </pre>
                )}
                {submitResult && (
                  <div className="stat-block">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: submitResult.status === 'ACCEPTED' ? 'var(--color-success)' : 'var(--color-danger)' }}>
                      {submitResult.status === 'ACCEPTED' ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                      {submitResult.status} (Score: {submitResult.score ?? 0})
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
