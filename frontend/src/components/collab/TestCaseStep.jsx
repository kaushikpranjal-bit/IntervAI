import React from 'react';
import { ListChecks, Sparkles, PenLine, Ban, Plus, Trash2, Loader2, EyeOff, Eye, AlertTriangle } from 'lucide-react';

export const MAX_TEST_CASES = 30;
let caseKey = 0;
export const newCase = (patch = {}) => ({ key: `case-${caseKey++}`, input: '', expectedOutput: '', hidden: false, ...patch });

/** Mirrors the server: every case needs an expected output; at most 30; size limits. */
export function validateCases(cases) {
  if (cases.length === 0) return 'Add at least one test case, or choose "No test cases".';
  if (cases.length > MAX_TEST_CASES) return `At most ${MAX_TEST_CASES} test cases.`;
  const missing = cases.findIndex((c) => !c.expectedOutput.trim());
  if (missing >= 0) return `Test case ${missing + 1} needs an expected output.`;
  if (cases.some((c) => c.input.length > 10000 || c.expectedOutput.length > 10000)) return 'Test cases are limited to 10,000 characters each.';
  return '';
}

function CaseEditor({ cases, setCases, origin }) {
  const update = (key, patch) => setCases(cases.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  return (
    <div className="sc-stack" style={{ gap: '0.55rem' }}>
      {cases.map((c, i) => (
        <div key={c.key} className="cr-case">
          <div>
            <label className="cr-option-meta" htmlFor={`${c.key}-in`}>
              Case {i + 1} input {c.category ? `· ${c.category.toLowerCase()}` : ''}
            </label>
            <textarea id={`${c.key}-in`} className="form-input" style={{ width: '100%' }} value={c.input} maxLength={10000} onChange={(e) => update(c.key, { input: e.target.value })} placeholder="stdin (may be empty)" />
          </div>
          <div>
            <label className="cr-option-meta" htmlFor={`${c.key}-out`}>Expected output</label>
            <textarea id={`${c.key}-out`} className="form-input" style={{ width: '100%' }} value={c.expectedOutput} maxLength={10000} onChange={(e) => update(c.key, { expectedOutput: e.target.value })} placeholder="Exact expected output" />
          </div>
          <div className="cr-case-actions">
            <button type="button" className="btn btn-secondary sc-btn-sm" title={c.hidden ? 'Hidden: participants see only pass/fail' : 'Visible to participants'} aria-label={c.hidden ? `Make case ${i + 1} visible` : `Hide case ${i + 1}`} onClick={() => update(c.key, { hidden: !c.hidden })}>
              {c.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            <button type="button" className="btn btn-secondary sc-btn-sm" aria-label={`Remove case ${i + 1}`} onClick={() => setCases(cases.filter((x) => x.key !== c.key))}>
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-secondary sc-btn-sm" disabled={cases.length >= MAX_TEST_CASES} onClick={() => setCases([...cases, newCase({ origin })])}>
          <Plus size={13} /> Add test case
        </button>
      </div>
    </div>
  );
}

export default function TestCaseStep({ mode, setMode, cases, setCases, ownTestCount, aiState, onGenerateAi, error }) {
  const options = [
    ...(ownTestCount > 0
      ? [{ id: 'PROBLEM', icon: ListChecks, title: "Use the problem's test cases", desc: `${ownTestCount} test case${ownTestCount === 1 ? '' : 's'} published with this problem.` }]
      : []),
    { id: 'AI', icon: Sparkles, title: 'Generate with AI', desc: 'Basic, edge, boundary and larger cases. You review every expected output.' },
    { id: 'MANUAL', icon: PenLine, title: 'Write them myself', desc: 'Add inputs and expected outputs by hand.' },
    { id: 'NONE', icon: Ban, title: 'No test cases', desc: 'Code can still be run, but nothing is graded.' },
  ];

  return (
    <div className="sc-stack" style={{ gap: '1rem' }}>
      <div className="cr-option-grid" role="radiogroup" aria-label="Test cases">
        {options.map(({ id, icon: Icon, title, desc }) => (
          <button key={id} type="button" role="radio" aria-checked={mode === id} className={`cr-option ${mode === id ? 'cr-option--selected' : ''}`} onClick={() => setMode(id)}>
            <span className="cr-option-title"><Icon size={16} /> {title}</span>
            <span className="cr-option-desc">{desc}</span>
          </button>
        ))}
      </div>

      {mode === 'AI' && (
        <div className="sc-stack" style={{ gap: '0.75rem' }}>
          <div className="sc-row" style={{ gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={onGenerateAi} disabled={aiState.loading}>
              {aiState.loading ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {cases.length ? 'Generate again' : 'Generate test cases'}
            </button>
            {aiState.rejectedCount > 0 && <span className="cr-hint">{aiState.rejectedCount} unusable case(s) from the AI were dropped.</span>}
          </div>
          {aiState.error && (
            <div className="sc-error-banner" role="alert">
              <AlertTriangle size={14} /> {aiState.error}{' '}
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => setMode('MANUAL')}>Write them myself</button>{' '}
              <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => setMode('NONE')}>Continue without tests</button>
            </div>
          )}
          {cases.length > 0 && (
            <>
              <div className="sc-warn-banner">
                AI-generated expected outputs are not checked by running a solution. Read each one before creating the room.
              </div>
              <CaseEditor cases={cases} setCases={setCases} origin="AI" />
            </>
          )}
        </div>
      )}

      {mode === 'MANUAL' && <CaseEditor cases={cases} setCases={setCases} origin="MANUAL" />}

      {mode === 'NONE' && (
        <div className="cr-hint">Participants can write and run code together. There is no Submit button and no pass/fail results.</div>
      )}

      {error && <div className="cr-field-error" role="alert">{error}</div>}
    </div>
  );
}
