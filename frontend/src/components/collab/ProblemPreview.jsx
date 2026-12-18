import React from 'react';

const DIFFICULTY_BADGE = { EASY: 'badge-easy', MEDIUM: 'badge-medium', HARD: 'badge-hard' };

/**
 * Read-only view of a problem: title, difficulty, statement, constraints and examples.
 * Accepts a library preview ({ title, prompt, ... }) or a custom/AI draft ({ title, description, inputFormat, ... }).
 */
export default function ProblemPreview({ problem, footer = null }) {
  if (!problem) return null;
  const statement = problem.description ?? problem.prompt ?? '';
  const examples = problem.examples || [];
  const constraints = problem.constraints || [];

  return (
    <div className="cr-preview">
      <div className="sc-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: '0.98rem' }}>{problem.title}</strong>
        <div className="cr-badge-row">
          {problem.difficulty && <span className={`badge ${DIFFICULTY_BADGE[problem.difficulty] || 'badge-info'}`}>{problem.difficulty}</span>}
          {problem.topic && <span className="sc-chip">{problem.topic}</span>}
        </div>
      </div>
      <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.55, maxHeight: '220px', overflowY: 'auto' }}>
        {statement}
      </div>
      {problem.inputFormat && (
        <div>
          <div className="cr-option-meta" style={{ fontWeight: 700 }}>Input format</div>
          <div style={{ fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>{problem.inputFormat}</div>
        </div>
      )}
      {problem.outputFormat && (
        <div>
          <div className="cr-option-meta" style={{ fontWeight: 700 }}>Output format</div>
          <div style={{ fontSize: '0.82rem', whiteSpace: 'pre-wrap' }}>{problem.outputFormat}</div>
        </div>
      )}
      {constraints.length > 0 && (
        <div>
          <div className="cr-option-meta" style={{ fontWeight: 700 }}>Constraints</div>
          <ul style={{ margin: '0.2rem 0 0', paddingLeft: '1.1rem', fontSize: '0.8rem' }}>
            {constraints.map((c, i) => <li key={i}>{c}</li>)}
          </ul>
        </div>
      )}
      {examples.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          <div className="cr-option-meta" style={{ fontWeight: 700 }}>Examples</div>
          {examples.slice(0, 3).map((ex, i) => (
            <div key={i} className="sc-grid-2" style={{ gap: '0.4rem' }}>
              <pre className="cr-pre">Input:{'\n'}{ex.input || '(none)'}</pre>
              <pre className="cr-pre">Output:{'\n'}{ex.output}</pre>
            </div>
          ))}
        </div>
      )}
      {footer}
    </div>
  );
}
