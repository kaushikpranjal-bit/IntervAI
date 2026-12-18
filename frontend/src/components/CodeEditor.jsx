import React, { useState, useEffect, useRef } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import { Play, Send, CheckCircle, XCircle, Loader2, Code2, RotateCcw, Terminal } from 'lucide-react';
import assessmentApi from '../api/assessmentApi';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';
import { useTheme } from '../utils/theme';

loader.config({ paths: { vs: '/vs' } });

const LANGUAGES = [
  { id: 62, name: 'Java', monacoLang: 'java' },
  { id: 71, name: 'Python', monacoLang: 'python' },
  { id: 54, name: 'C++', monacoLang: 'cpp' },
  { id: 50, name: 'C', monacoLang: 'c' },
  { id: 63, name: 'JavaScript', monacoLang: 'javascript' }
];

const DEFAULT_TEMPLATES = {
  62: `import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Your code here\n    }\n}`,
  71: `import sys\n\n# Read input from stdin\n# data = sys.stdin.read().strip()`,
  54: `#include <iostream>\nusing namespace std;\n\nint main() {\n    // Your code here\n    return 0;\n}`,
  50: `#include <stdio.h>\n\nint main() {\n    // Your code here\n    return 0;\n}`,
  63: `const fs = require('fs');\nconst input = fs.readFileSync(0, 'utf8').trim();\n// Your code here`
};

export default function CodeEditor({ problemId, contestId, sampleInput = '', onSubmissionComplete }) {
  const { theme } = useTheme();
  const editorTheme = theme === 'light' ? 'light' : 'vs-dark';
  const { user } = useAuth();
  const [languageId, setLanguageId] = useState(71);
  const [sourceCode, setSourceCode] = useState(DEFAULT_TEMPLATES[71]);
  const [customInput, setCustomInput] = useState(sampleInput || '');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [running, setRunning] = useState(false);
  const [runOutput, setRunOutput] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [judgingStatus, setJudgingStatus] = useState(null);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [selectedTestCaseIdx, setSelectedTestCaseIdx] = useState(null);

  const pollTimerRef = useRef(null);

  const currentLang = LANGUAGES.find((l) => l.id === languageId) || LANGUAGES[0];
  const getStorageKey = (pId, lId) => `intervai_${user?.id || 'anon'}_${contestId || 'active'}_problem_${pId}_lang_${lId}`;

  useEffect(() => {
    setCustomInput(sampleInput || '');
  }, [sampleInput, problemId]);

  useEffect(() => () => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
  }, []);

  useEffect(() => {
    if (!problemId) return;
    const key = getStorageKey(problemId, languageId);
    const cached = localStorage.getItem(key);
    setSourceCode(cached !== null ? cached : DEFAULT_TEMPLATES[languageId] || '');
  }, [problemId, languageId, contestId]);

  useEffect(() => {
    setResults(null);
    setRunOutput(null);
    setJudgingStatus(null);
    setSelectedTestCaseIdx(null);
    setError('');
  }, [problemId]);

  const handleCodeChange = (newVal) => {
    const val = newVal ?? '';
    setSourceCode(val);

    if (problemId) {
      try {
        localStorage.setItem(getStorageKey(problemId, languageId), val);
      } catch {}
    }
  };

  const handleResetTemplate = async () => {
    const confirmed = await toast.confirm({
      title: 'Reset Starter Code',
      message: 'Reset code to the default starter template? Any unsaved edits will be cleared.',
      confirmText: 'Reset Code',
      isDestructive: true
    });
    if (confirmed) {
      const defaultCode = DEFAULT_TEMPLATES[languageId] || '';
      setSourceCode(defaultCode);
      if (problemId) {
        try {
          localStorage.setItem(getStorageKey(problemId, languageId), defaultCode);
        } catch {}
      }
      toast.info('Starter code template reset');
    }
  };

  const handleRunCustom = async () => {
    if (!sourceCode.trim()) {
      toast.warning('Source code cannot be empty');
      return;
    }
    setRunning(true);
    setError('');
    setRunOutput(null);
    setResults(null);
    try {
      const res = await assessmentApi.runCode({
        sourceCode,
        languageId,
        stdin: customInput
      });
      setRunOutput(res.data);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Code execution failed';
      setError(msg);
      toast.error(msg);
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = async () => {
    if (!sourceCode.trim()) {
      toast.warning('Source code cannot be empty');
      return;
    }
    setSubmitting(true);
    setJudgingStatus('QUEUED');
    setResults(null);
    setRunOutput(null);
    setError('');
    setSelectedTestCaseIdx(null);

    try {
      const res = await assessmentApi.submitCode({
        problemId,
        sourceCode,
        languageId,
        contestId
      });
      const subId = res.data.submissionId;
      pollSubmission(subId);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to submit code';
      setError(msg);
      toast.error(msg);
      setSubmitting(false);
      setJudgingStatus(null);
    }
  };

  const pollSubmission = (subId) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    pollTimerRef.current = setInterval(async () => {
      try {
        const res = await assessmentApi.getSubmission(subId);
        const status = res.data.status;
        setJudgingStatus(status);

        if (status !== 'QUEUED' && status !== 'JUDGING') {
          setResults(res.data);
          setSubmitting(false);
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          if (onSubmissionComplete) onSubmissionComplete(res.data);
          if (status === 'ACCEPTED') {
            toast.success('Accepted! All test cases passed.');
          } else {
            toast.error(`Verdict: ${status.replace(/_/g, ' ')}`);
          }
        }
      } catch (err) {
        setError('Error polling submission results.');
        toast.error('Error polling submission results.');
        setSubmitting(false);
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    }, 1200);
  };

  const getStatusColor = (status) => {
    switch (status?.toUpperCase()) {
      case 'ACCEPTED': return 'var(--color-success)';
      case 'WRONG_ANSWER': return 'var(--color-danger)';
      case 'COMPILATION_ERROR': return 'var(--color-warning)';
      case 'RUNTIME_ERROR': return 'var(--color-danger)';
      case 'TIME_LIMIT_EXCEEDED': return 'var(--color-warning)';
      default: return 'var(--text-secondary)';
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Editor Options Bar */}
      <div style={{ padding: '0.5rem 1rem', background: 'var(--well)', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Code2 size={16} style={{ color: 'var(--color-primary)' }} />
            <select
              value={languageId}
              onChange={(e) => setLanguageId(Number(e.target.value))}
              style={{ background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', color: 'var(--text-strong)', padding: '0.3rem 0.6rem', borderRadius: '4px', fontSize: '0.85rem', cursor: 'pointer' }}
            >
              {LANGUAGES.map((lang) => <option key={lang.id} value={lang.id}>{lang.name}</option>)}
            </select>
          </div>

          <button
            type="button"
            onClick={handleResetTemplate}
            title="Reset code to standard boilerplate"
            style={{ background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-secondary)', padding: '0.3rem 0.6rem', borderRadius: '4px', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            <RotateCcw size={12} /> Reset
          </button>

          <button
            type="button"
            onClick={() => setShowCustomInput((v) => !v)}
            style={{ background: showCustomInput ? 'rgba(6, 182, 212, 0.14)' : 'transparent', border: '1px solid var(--border-color)', color: showCustomInput ? 'var(--tint-cyan)' : 'var(--text-secondary)', padding: '0.3rem 0.6rem', borderRadius: '4px', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            <Terminal size={12} /> Custom Input
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={handleRunCustom} disabled={running || submitting} style={{ padding: '0.4rem 0.9rem', fontSize: '0.84rem' }}>
            {running ? <Loader2 size={14} className="spinning" /> : <Play size={14} />} Run Code
          </button>

          <button className="btn btn-primary" onClick={handleSubmit} disabled={submitting || running} style={{ padding: '0.4rem 1.2rem', fontSize: '0.85rem' }}>
            {submitting ? (
              <>
                <Loader2 size={14} className="spinning" /> Judging ({judgingStatus})
              </>
            ) : (
              <>
                <Send size={14} /> Submit Code
              </>
            )}
          </button>
        </div>
      </div>

      {showCustomInput && (
        <div style={{ padding: '0.6rem 1rem', background: 'rgba(var(--panel), 0.9)', borderBottom: '1px solid var(--border-color)' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.35rem', fontWeight: 600 }}>Custom Standard Input (stdin)</div>
          <textarea
            className="sc-textarea"
            rows={2}
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder="Enter custom input for Run Code..."
            style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem', padding: '0.45rem 0.7rem' }}
          />
        </div>
      )}

      <div style={{ flex: 1, position: 'relative', minHeight: '280px' }}>
        <Editor
          height="100%"
          language={currentLang.monacoLang}
          theme={editorTheme}
          value={sourceCode}
          onChange={handleCodeChange}
          loading={
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              Loading Code Editor...
            </div>
          }
          options={{
            fontSize: 14,
            fontFamily: "'JetBrains Mono', Consolas, Monaco, monospace",
            minimap: { enabled: false },
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            wordWrap: 'on',
            readOnly: submitting,
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            autoClosingBrackets: 'always',
            autoClosingQuotes: 'always',
            formatOnType: true
          }}
        />
      </div>

      {(judgingStatus || results || runOutput || error) && (
        <div style={{ background: 'var(--bg-primary)', borderTop: '1px solid var(--border-color)', padding: '1rem 1.25rem', maxHeight: '240px', overflowY: 'auto' }}>
          {error && <div style={{ color: 'var(--color-danger)', fontSize: '0.9rem' }}>{error}</div>}

          {runOutput && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                <h4 style={{ fontSize: '0.95rem', margin: 0 }}>
                  Custom Run: <span style={{ color: getStatusColor(runOutput.outcome) }}>{runOutput.outcome}</span>
                </h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Time: {runOutput.time || '0'}s | Memory: {runOutput.memory || 0} KB
                </span>
              </div>
              {runOutput.stdout && (
                <pre style={{ margin: '0 0 0.5rem 0', padding: '0.6rem', background: 'var(--bg-secondary)', borderRadius: '4px', fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>
                  {runOutput.stdout}
                </pre>
              )}
              {(runOutput.compileOutput || runOutput.stderr) && (
                <pre style={{ margin: 0, padding: '0.6rem', background: 'rgba(239, 68, 68, 0.08)', color: 'var(--tint-red)', borderRadius: '4px', fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>
                  {runOutput.compileOutput || runOutput.stderr}
                </pre>
              )}
            </div>
          )}

          {submitting && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
              <Loader2 className="spinning" size={16} />
              <span>Compiling and running against test cases... Status: <strong style={{ color: 'var(--color-warning)' }}>{judgingStatus}</strong></span>
            </div>
          )}

          {results && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
                <h4 style={{ fontSize: '1rem', margin: 0 }}>
                  Result: <span style={{ color: getStatusColor(results.status) }}>{results.status}</span>
                </h4>
                <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                  Passed: <strong>{results.passed} / {results.total}</strong> | Score: <strong style={{ color: 'var(--color-accent)' }}>{results.score}</strong>
                </div>
              </div>

              {results.error && (
                <pre style={{ background: 'rgba(239, 68, 68, 0.05)', color: 'var(--color-danger)', padding: '0.75rem', borderRadius: '4px', fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem', marginBottom: '0.85rem', whiteSpace: 'pre-wrap' }}>
                  {results.error}
                </pre>
              )}

              {results.testCaseResults?.length > 0 && (
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    {results.testCaseResults.map((tc, idx) => {
                      const isPassed = tc.status?.toUpperCase() === 'ACCEPTED';
                      const isSelected = selectedTestCaseIdx === idx;
                      return (
                        <button
                          key={tc.id || idx}
                          onClick={() => setSelectedTestCaseIdx(idx)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            background: isSelected ? (isPassed ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)') : (isPassed ? 'rgba(16, 185, 129, 0.05)' : 'rgba(239, 68, 68, 0.05)'),
                            border: '1px solid',
                            borderColor: isSelected ? (isPassed ? 'var(--color-success)' : 'var(--color-danger)') : (isPassed ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)'),
                            padding: '0.35rem 0.7rem',
                            borderRadius: '4px',
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                            color: 'var(--text-primary)'
                          }}
                        >
                          {isPassed ? <CheckCircle size={14} style={{ color: 'var(--color-success)' }} /> : <XCircle size={14} style={{ color: 'var(--color-danger)' }} />}
                          <span>TC #{idx + 1}</span>
                          <span style={{ color: 'var(--text-secondary)', fontSize: '0.74rem' }}>({isPassed ? 'Passed' : tc.status})</span>
                          {tc.time !== null && tc.time !== undefined && (
                            <span style={{ color: 'var(--text-secondary)', fontSize: '0.74rem' }}>| {(Number(tc.time) * 1000).toFixed(0)}ms</span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {selectedTestCaseIdx !== null && results.testCaseResults[selectedTestCaseIdx] && (() => {
                    const tc = results.testCaseResults[selectedTestCaseIdx];
                    return (
                      <div style={{ background: 'rgba(var(--ink), 0.02)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.85rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                          <strong style={{ fontSize: '0.86rem' }}>Test Case #{selectedTestCaseIdx + 1} Execution Details</strong>
                          <span style={{ fontSize: '0.8rem', color: tc.status?.toUpperCase() === 'ACCEPTED' ? 'var(--color-success)' : 'var(--color-danger)', fontWeight: 600 }}>
                            {tc.status}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          {tc.stdout !== undefined ? tc.stdout : 'Hidden test case — inputs and outputs are protected on the server.'}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
