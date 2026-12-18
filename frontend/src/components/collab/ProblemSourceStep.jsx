import React, { useEffect, useState } from 'react';
import { BookOpen, Sparkles, Hash, PenLine, MessagesSquare, Search, Plus, Trash2, Loader2, AlertTriangle } from 'lucide-react';
import collabRoomApi, { apiErrorMessage } from '../../api/collabRoomApi';
import ProblemPreview from './ProblemPreview';

export const PROBLEM_SOURCES = [
  { id: 'LIBRARY', label: 'Library', icon: BookOpen, hint: 'Pick a published problem from the IntervAI library.' },
  { id: 'AI', label: 'Generate with AI', icon: Sparkles, hint: 'Describe a topic and let AI draft a problem you can review and edit.' },
  { id: 'PROBLEM_ID', label: 'Problem ID', icon: Hash, hint: 'Already know the problem? Enter its ID from the Question Bank.' },
  { id: 'CUSTOM', label: 'Custom problem', icon: PenLine, hint: 'Paste a problem you want to solve or discuss with friends.' },
  { id: 'DISCUSSION', label: 'Discussion only', icon: MessagesSquare, hint: 'Explain an approach, debug code or clear a doubt. No test cases, no grading.' },
];

export const emptyCustomProblem = () => ({
  title: '',
  description: '',
  inputFormat: '',
  outputFormat: '',
  constraintsText: '',
  examples: [{ input: '', output: '' }],
  difficulty: 'MEDIUM',
  topic: '',
});

/** Custom/AI form state -> the API's custom problem shape (empty example rows dropped). */
export function toCustomPayload(form) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    inputFormat: form.inputFormat.trim(),
    outputFormat: form.outputFormat.trim(),
    constraints: form.constraintsText.split('\n').map((c) => c.trim()).filter(Boolean),
    examples: form.examples
      .filter((ex) => ex.input.trim() || ex.output.trim())
      .map((ex) => ({ input: ex.input, output: ex.output.trim() })),
    difficulty: form.difficulty,
    topic: form.topic.trim(),
  };
}

/** Mirrors the server's rules so mistakes show next to the field. Returns { field: message }. */
export function validateCustomForm(form) {
  const errors = {};
  if (form.title.trim().length < 3) errors.title = 'Give the problem a title (at least 3 characters).';
  if (form.title.trim().length > 120) errors.title = 'Keep the title under 120 characters.';
  if (form.description.trim().length < 10) errors.description = 'Describe the problem (at least 10 characters).';
  if (form.description.length > 10000) errors.description = 'The description is too long (10,000 characters max).';
  const lines = form.constraintsText.split('\n').map((c) => c.trim()).filter(Boolean);
  if (lines.length > 20) errors.constraints = 'At most 20 constraints.';
  if (lines.some((l) => l.length > 300)) errors.constraints = 'Each constraint must be under 300 characters.';
  if (form.examples.some((ex) => ex.input.trim() && !ex.output.trim())) errors.examples = 'Every example needs an output.';
  return errors;
}

export function draftToForm(draft) {
  return {
    title: draft.title || '',
    description: draft.description || '',
    inputFormat: draft.inputFormat || '',
    outputFormat: draft.outputFormat || '',
    constraintsText: (draft.constraints || []).join('\n'),
    examples: (draft.examples || []).length ? draft.examples.map((ex) => ({ input: ex.input || '', output: ex.output || '' })) : [{ input: '', output: '' }],
    difficulty: draft.difficulty || 'MEDIUM',
    topic: draft.topic || '',
  };
}

function CustomProblemForm({ value, onChange, errors = {}, idPrefix }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const setExample = (i, patch) => set({ examples: value.examples.map((ex, j) => (j === i ? { ...ex, ...patch } : ex)) });
  return (
    <div className="sc-stack" style={{ gap: '0.85rem' }}>
      <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor={`${idPrefix}-title`}>Problem title</label>
          <input id={`${idPrefix}-title`} className="input-field" value={value.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Longest increasing subsequence" />
          {errors.title && <div className="cr-field-error">{errors.title}</div>}
        </div>
        <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={`${idPrefix}-difficulty`}>Difficulty</label>
            <select id={`${idPrefix}-difficulty`} className="sc-select" value={value.difficulty} onChange={(e) => set({ difficulty: e.target.value })}>
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={`${idPrefix}-topic`}>Topic (optional)</label>
            <input id={`${idPrefix}-topic`} className="input-field" value={value.topic} maxLength={80} onChange={(e) => set({ topic: e.target.value })} placeholder="e.g. Dynamic programming" />
          </div>
        </div>
      </div>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor={`${idPrefix}-description`}>Problem description</label>
        <textarea id={`${idPrefix}-description`} className="sc-textarea input-field" rows={6} value={value.description} maxLength={10000} onChange={(e) => set({ description: e.target.value })} placeholder="Paste or write the problem statement." />
        {errors.description && <div className="cr-field-error">{errors.description}</div>}
      </div>
      <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor={`${idPrefix}-input`}>Input format (optional)</label>
          <textarea id={`${idPrefix}-input`} className="sc-textarea input-field" rows={3} value={value.inputFormat} maxLength={2000} onChange={(e) => set({ inputFormat: e.target.value })} placeholder="e.g. First line: n. Second line: n integers." />
        </div>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor={`${idPrefix}-output`}>Output format (optional)</label>
          <textarea id={`${idPrefix}-output`} className="sc-textarea input-field" rows={3} value={value.outputFormat} maxLength={2000} onChange={(e) => set({ outputFormat: e.target.value })} placeholder="e.g. A single integer." />
        </div>
      </div>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor={`${idPrefix}-constraints`}>Constraints (optional, one per line)</label>
        <textarea id={`${idPrefix}-constraints`} className="sc-textarea input-field" rows={3} value={value.constraintsText} onChange={(e) => set({ constraintsText: e.target.value })} placeholder={'1 <= n <= 10^5\n-10^9 <= a[i] <= 10^9'} />
        {errors.constraints && <div className="cr-field-error">{errors.constraints}</div>}
      </div>
      <div className="sc-stack" style={{ gap: '0.5rem' }}>
        <div className="sc-between">
          <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>Examples (optional)</label>
          <button type="button" className="btn btn-secondary sc-btn-sm" disabled={value.examples.length >= 10} onClick={() => set({ examples: [...value.examples, { input: '', output: '' }] })}>
            <Plus size={13} /> Add example
          </button>
        </div>
        {value.examples.map((ex, i) => (
          <div key={i} className="cr-case">
            <textarea aria-label={`Example ${i + 1} input`} className="form-input" placeholder="Input" value={ex.input} maxLength={2000} onChange={(e) => setExample(i, { input: e.target.value })} />
            <textarea aria-label={`Example ${i + 1} output`} className="form-input" placeholder="Output" value={ex.output} maxLength={2000} onChange={(e) => setExample(i, { output: e.target.value })} />
            <div className="cr-case-actions">
              <button type="button" className="btn btn-secondary sc-btn-sm" aria-label={`Remove example ${i + 1}`} onClick={() => set({ examples: value.examples.filter((_, j) => j !== i) })}>
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
        {errors.examples && <div className="cr-field-error">{errors.examples}</div>}
      </div>
    </div>
  );
}

function LibraryPicker({ state, setState }) {
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState([]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      collabRoomApi
        .listProblems({ search: search.trim() || undefined, difficulty, limit: 30 })
        .then((r) => !cancelled && (setProblems(r.data?.problems || []), setError('')))
        .catch((e) => !cancelled && setError(apiErrorMessage(e, 'Problems could not be loaded.')))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search, difficulty]);

  return (
    <div className="sc-stack" style={{ gap: '0.75rem' }}>
      <div className="sc-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 220px' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="input-field" style={{ paddingLeft: 30 }} aria-label="Search problems" placeholder="Search by title, topic or tag" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="sc-select" aria-label="Difficulty" style={{ flex: '0 0 150px' }} value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
          <option value="ALL">All difficulties</option>
          <option value="EASY">Easy</option>
          <option value="MEDIUM">Medium</option>
          <option value="HARD">Hard</option>
        </select>
      </div>
      {error && <div className="sc-error-banner">{error}</div>}
      {loading ? (
        <div className="cr-hint"><Loader2 size={14} className="spin" /> Loading problems…</div>
      ) : problems.length === 0 ? (
        <div className="sc-empty">
          No published problems match{search ? ` "${search}"` : ''}. The library only contains problems published by companies and admins. Try a custom problem or AI generation instead.
        </div>
      ) : (
        <div className="cr-problem-list" role="listbox" aria-label="Library problems">
          {problems.map((p) => (
            <button
              key={p._id}
              type="button"
              role="option"
              aria-selected={state.selected?._id === p._id}
              className={`cr-problem-item ${state.selected?._id === p._id ? 'cr-problem-item--selected' : ''}`}
              onClick={() => setState({ selected: p })}
            >
              <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>{p.title}</span>
              <span className="cr-badge-row">
                <span className={`badge badge-${(p.difficulty || 'medium').toLowerCase()}`}>{p.difficulty}</span>
                <span className="cr-option-meta">{p.testCaseCount + p.hiddenTestCount} tests</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {state.selected && <ProblemPreview problem={state.selected} />}
    </div>
  );
}

function ProblemIdLookup({ state, setState }) {
  const lookup = async (e) => {
    e.preventDefault();
    const id = state.input.trim();
    if (!id) return;
    setState({ ...state, loading: true, error: '', problem: null });
    try {
      const r = await collabRoomApi.getProblem(id);
      setState({ ...state, loading: false, error: '', problem: r.data?.problem || null });
    } catch (err) {
      setState({ ...state, loading: false, problem: null, error: apiErrorMessage(err, 'That problem could not be loaded.') });
    }
  };
  return (
    <div className="sc-stack" style={{ gap: '0.75rem' }}>
      <form onSubmit={lookup} className="sc-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <input
          className="input-field"
          style={{ flex: '1 1 240px', fontFamily: 'var(--font-mono)' }}
          aria-label="Problem ID"
          placeholder="Problem ID (from the Question Bank URL) or external ID"
          value={state.input}
          maxLength={64}
          onChange={(e) => setState({ ...state, input: e.target.value, problem: null, error: '' })}
        />
        <button type="submit" className="btn btn-primary" disabled={!state.input.trim() || state.loading}>
          {state.loading ? <Loader2 size={14} className="spin" /> : <Search size={14} />} Look up
        </button>
      </form>
      {state.error && <div className="sc-error-banner" role="alert">{state.error}</div>}
      {state.problem && <ProblemPreview problem={state.problem} />}
    </div>
  );
}

function AiProblemForm({ state, setState, errors }) {
  const set = (patch) => setState({ ...state, ...patch });
  const generate = async () => {
    if (state.topic.trim().length < 2) {
      set({ error: 'Enter a topic or data structure first.' });
      return;
    }
    set({ loading: true, error: '' });
    try {
      const r = await collabRoomApi.generateProblem({
        topic: state.topic.trim(),
        difficulty: state.difficulty,
        category: state.category.trim(),
        description: state.description.trim(),
      });
      const draft = r.data?.draft;
      setState({ ...state, loading: false, error: '', form: draftToForm(draft), suggestedTestCases: draft?.suggestedTestCases || [] });
    } catch (err) {
      setState({ ...state, loading: false, error: apiErrorMessage(err, 'AI generation failed. Choose another problem source.') });
    }
  };

  return (
    <div className="sc-stack" style={{ gap: '0.85rem' }}>
      <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="ai-topic">Topic or data structure</label>
          <input id="ai-topic" className="input-field" value={state.topic} maxLength={80} onChange={(e) => set({ topic: e.target.value })} placeholder="e.g. Binary search on answers" />
        </div>
        <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="ai-difficulty">Difficulty</label>
            <select id="ai-difficulty" className="sc-select" value={state.difficulty} onChange={(e) => set({ difficulty: e.target.value })}>
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="ai-category">Category (optional)</label>
            <input id="ai-category" className="input-field" value={state.category} maxLength={80} onChange={(e) => set({ category: e.target.value })} placeholder="e.g. Greedy" />
          </div>
        </div>
      </div>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor="ai-description">What should it focus on? (optional)</label>
        <textarea id="ai-description" className="sc-textarea input-field" rows={2} value={state.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. Something that needs a monotonic stack" />
      </div>
      <div>
        <button type="button" className="btn btn-primary" onClick={generate} disabled={state.loading}>
          {state.loading ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {state.form ? 'Generate another' : 'Generate problem'}
        </button>
      </div>
      {state.error && (
        <div className="sc-error-banner" role="alert">
          <AlertTriangle size={14} /> {state.error}
        </div>
      )}
      {state.form && (
        <>
          <div className="sc-warn-banner">AI draft: read it through and fix anything that is wrong before creating the room.</div>
          <CustomProblemForm idPrefix="ai-draft" value={state.form} onChange={(form) => set({ form })} errors={errors} />
        </>
      )}
    </div>
  );
}

function DiscussionForm({ state, setState, errors }) {
  return (
    <div className="sc-stack" style={{ gap: '0.85rem' }}>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor="discussion-topic">What do you want to discuss?</label>
        <input id="discussion-topic" className="input-field" value={state.topic} maxLength={200} onChange={(e) => setState({ ...state, topic: e.target.value })} placeholder="e.g. Why does my BFS time out?" />
        {errors.topic && <div className="cr-field-error">{errors.topic}</div>}
      </div>
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label htmlFor="discussion-notes">Notes for the others (optional)</label>
        <textarea id="discussion-notes" className="sc-textarea input-field" rows={5} value={state.notes} maxLength={4000} onChange={(e) => setState({ ...state, notes: e.target.value })} placeholder="Paste the problem, your approach or the code you are stuck on." />
      </div>
      <div className="cr-hint">Discussion rooms have the shared editor, whiteboard, chat and video. Nothing is graded, and you can still run code.</div>
    </div>
  );
}

export default function ProblemSourceStep({ source, onSourceChange, states, setSourceState, errors }) {
  const current = PROBLEM_SOURCES.find((s) => s.id === source);
  return (
    <div>
      <div className="cr-tabs" role="tablist" aria-label="Problem source">
        {PROBLEM_SOURCES.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={source === id} className={`cr-tab ${source === id ? 'cr-tab--active' : ''}`} onClick={() => onSourceChange(id)}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>
      {current && <p className="cr-hint" style={{ margin: '0 0 0.85rem' }}>{current.hint}</p>}
      {source === 'LIBRARY' && <LibraryPicker state={states.LIBRARY} setState={(s) => setSourceState('LIBRARY', s)} />}
      {source === 'AI' && <AiProblemForm state={states.AI} setState={(s) => setSourceState('AI', s)} errors={errors} />}
      {source === 'PROBLEM_ID' && <ProblemIdLookup state={states.PROBLEM_ID} setState={(s) => setSourceState('PROBLEM_ID', s)} />}
      {source === 'CUSTOM' && <CustomProblemForm idPrefix="custom" value={states.CUSTOM} onChange={(s) => setSourceState('CUSTOM', s)} errors={errors} />}
      {source === 'DISCUSSION' && <DiscussionForm state={states.DISCUSSION} setState={(s) => setSourceState('DISCUSSION', s)} errors={errors} />}
    </div>
  );
}
