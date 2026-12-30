import React, { useEffect, useState } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import { FlaskConical, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import codingApi from '../../api/codingApi';
import { useTheme } from '../../utils/theme';

loader.config({ paths: { vs: '/vs' } });

const CODING_LANGUAGES = {
  javascript: { id: 63, name: 'JavaScript', monaco: 'javascript', template: "const input = require('fs').readFileSync(0, 'utf8').trim();\n// Your code here\n" },
  python: { id: 71, name: 'Python', monaco: 'python', template: 'import sys\n\ndata = sys.stdin.read().strip()\n# Your code here\n' },
  java: { id: 62, name: 'Java', monaco: 'java', template: 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Your code here\n    }\n}\n' },
  cpp: { id: 54, name: 'C++', monaco: 'cpp', template: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    // Your code here\n    return 0;\n}\n' },
  c: { id: 50, name: 'C', monaco: 'c', template: '#include <stdio.h>\n\nint main() {\n    // Your code here\n    return 0;\n}\n' }
};

/**
 * Code editor for coding questions. "Run tests" uses the existing interview submission endpoint, so the
 * result is measured by the judge and also appears in the standard report.
 */
export default function CodingAnswer({ interviewId, question, language, code, onCodeChange, disabled }) {
  const { theme } = useTheme();
  const [lang, setLang] = useState(CODING_LANGUAGES[language] ? language : 'javascript');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [runError, setRunError] = useState('');
  const meta = CODING_LANGUAGES[lang];

  useEffect(() => {
    setRunError('');
    setResult(null);
    if (!code) onCodeChange(question.coding?.starterCode || meta.template);
    // only when the question changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question.turnId]);

  const changeLanguage = (next) => {
    const isTemplate = !code || Object.values(CODING_LANGUAGES).some((l) => l.template === code);
    setLang(next);
    if (isTemplate) onCodeChange(CODING_LANGUAGES[next].template);
  };

  const runTests = async () => {
    setRunning(true);
    setRunError('');
    setResult(null);
    try {
      const res = await codingApi.submitCode({
        interviewId,
        questionId: question.questionId,
        question: question.prompt.slice(0, 10000),
        sourceCode: code,
        languageId: meta.id,
        languageName: meta.name
      });
      const tests = res.data?.testResults || [];
      setResult({ runner: res.data?.runner, passed: tests.filter((t) => t.passed).length, total: tests.length, status: res.data?.status, tests });
    } catch (err) {
      setRunError(err?.response?.status >= 500
        ? 'Test service unavailable. No score recorded. Retry before submitting your answer.'
        : err?.response?.data?.message || 'The code could not be run right now.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="vi-coding">
      {question.coding && (
        <div className="vi-coding-spec">
          {(question.coding.constraints || []).length > 0 && (
            <div><strong>Constraints</strong><ul>{question.coding.constraints.map((c) => <li key={c}><code>{c}</code></li>)}</ul></div>
          )}
          {(question.coding.examples || []).slice(0, 2).map((ex, i) => (
            <div key={i} className="vi-example">
              <strong>Example {i + 1}</strong>
              <pre>{`Input:  ${ex.input}\nOutput: ${ex.output}`}</pre>
            </div>
          ))}
        </div>
      )}
      <div className="vi-editor-bar">
        <select className="input-field vi-lang" value={lang} onChange={(e) => changeLanguage(e.target.value)} aria-label="Programming language" disabled={disabled}>
          {Object.entries(CODING_LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
        </select>
        <button type="button" className="btn btn-secondary sc-btn-sm" onClick={runTests} disabled={running || disabled || !code.trim() || !question.questionId}>
          {running ? <Loader2 size={14} className="spin" /> : <FlaskConical size={14} />} Run tests
        </button>
        {result && (
          <span className={result.total && result.passed === result.total ? 'vi-ok' : 'vi-err'}>
            {result.total && result.passed === result.total ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {result.passed}/{result.total} tests passed{result.runner ? ' · ' + result.runner : ''}
          </span>
        )}
        {runError && <span className="vi-err">{runError}</span>}
      </div>
      <div className="vi-editor">
        <Editor
          height="100%"
          language={meta.monaco}
          theme={theme === 'light' ? 'light' : 'vs-dark'}
          value={code}
          onChange={(v) => onCodeChange(v || '')}
          options={{ minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, readOnly: disabled, automaticLayout: true, tabSize: 2 }}
        />
      </div>
    </div>
  );
}
