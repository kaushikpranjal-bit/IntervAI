import React, { useMemo, useState } from 'react';
import { Users, UsersRound, ArrowLeft, ArrowRight, Check, Loader2, X } from 'lucide-react';
import collabRoomApi, { apiErrorMessage } from '../../api/collabRoomApi';
import ProblemSourceStep, { emptyCustomProblem, toCustomPayload, validateCustomForm } from './ProblemSourceStep';
import TestCaseStep, { newCase, validateCases } from './TestCaseStep';
import ProblemPreview from './ProblemPreview';
import { SESSION_LABELS, SOURCE_LABELS } from '../../utils/collabRoom';

const initialSourceStates = () => ({
  LIBRARY: { selected: null },
  PROBLEM_ID: { input: '', loading: false, error: '', problem: null },
  AI: { topic: '', difficulty: 'MEDIUM', category: '', description: '', loading: false, error: '', form: null, suggestedTestCases: [] },
  CUSTOM: emptyCustomProblem(),
  DISCUSSION: { topic: '', notes: '' },
});

const TEST_MODE_LABELS = { PROBLEM: "Problem's own test cases", AI: 'AI-generated (reviewed)', MANUAL: 'Written by you', NONE: 'No test cases' };

export default function CreateRoomWizard({ limits, onCreated, onCancel }) {
  const [step, setStep] = useState(0);
  const [sessionType, setSessionType] = useState(null);
  const [source, setSource] = useState('LIBRARY');
  const [sources, setSources] = useState(initialSourceStates);
  const [problemErrors, setProblemErrors] = useState({});
  const [testMode, setTestMode] = useState('NONE');
  const [cases, setCases] = useState([]);
  const [aiCases, setAiCases] = useState({ loading: false, error: '', rejectedCount: 0 });
  const [testError, setTestError] = useState('');
  const [settings, setSettings] = useState({ title: '', durationMinutes: 60, visibility: 'PRIVATE', creatorRole: 'INTERVIEWER' });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [stepError, setStepError] = useState('');

  const isDiscussion = source === 'DISCUSSION';
  const steps = ['Session type', 'Problem', ...(isDiscussion ? [] : ['Test cases']), 'Review'];
  const stepName = steps[step];

  const setSourceState = (id, value) => setSources((prev) => ({ ...prev, [id]: value }));

  /** The chosen problem for previews and AI test-case generation, or null if none is ready yet. */
  const chosenProblem = useMemo(() => {
    if (source === 'LIBRARY') return sources.LIBRARY.selected;
    if (source === 'PROBLEM_ID') return sources.PROBLEM_ID.problem;
    if (source === 'AI') return sources.AI.form ? toCustomPayload(sources.AI.form) : null;
    if (source === 'CUSTOM') return toCustomPayload(sources.CUSTOM);
    return null;
  }, [source, sources]);

  const ownTestCount =
    (source === 'LIBRARY' || source === 'PROBLEM_ID') && chosenProblem ? (chosenProblem.testCaseCount || 0) + (chosenProblem.hiddenTestCount || 0) : 0;

  const changeSource = (next) => {
    setSource(next);
    setProblemErrors({});
    setStepError('');
  };

  function validateProblemStep() {
    setProblemErrors({});
    if (source === 'LIBRARY' && !sources.LIBRARY.selected) return 'Choose a problem from the list.';
    if (source === 'PROBLEM_ID' && !sources.PROBLEM_ID.problem) return 'Look up a valid problem ID first.';
    if (source === 'AI' && !sources.AI.form) return 'Generate a problem first, or choose another problem source.';
    if (source === 'AI' || source === 'CUSTOM') {
      const errors = validateCustomForm(source === 'AI' ? sources.AI.form : sources.CUSTOM);
      if (Object.keys(errors).length) {
        setProblemErrors(errors);
        return 'Fix the highlighted fields.';
      }
    }
    if (source === 'DISCUSSION' && sources.DISCUSSION.topic.trim().length < 3) {
      setProblemErrors({ topic: 'Enter a topic (at least 3 characters).' });
      return 'Fix the highlighted fields.';
    }
    return '';
  }

  function enterTestStep() {
    // Sensible starting choice; the user can change it
    if (ownTestCount > 0) {
      setTestMode('PROBLEM');
      setCases([]);
    } else if (source === 'AI' && sources.AI.suggestedTestCases.length) {
      setTestMode('AI');
      setCases(sources.AI.suggestedTestCases.map((tc) => newCase({ ...tc, origin: 'AI' })));
    } else if (testMode === 'PROBLEM') {
      setTestMode('NONE');
    }
  }

  function next() {
    setStepError('');
    if (stepName === 'Session type' && !sessionType) return setStepError('Choose a session type.');
    if (stepName === 'Problem') {
      const err = validateProblemStep();
      if (err) return setStepError(err);
      if (isDiscussion) {
        setTestMode('NONE');
        setCases([]);
      } else {
        enterTestStep();
      }
    }
    if (stepName === 'Test cases' && (testMode === 'AI' || testMode === 'MANUAL')) {
      const err = validateCases(cases);
      setTestError(err);
      if (err) return undefined;
    }
    setStep((s) => Math.min(s + 1, steps.length - 1));
    return undefined;
  }

  const back = () => {
    setStepError('');
    setStep((s) => Math.max(0, s - 1));
  };

  const changeTestMode = (mode) => {
    setTestError('');
    let nextCases = cases;
    if (mode !== testMode) {
      // Keep reviewed cases when switching between AI and manual; drop them otherwise
      if (!((mode === 'AI' || mode === 'MANUAL') && (testMode === 'AI' || testMode === 'MANUAL'))) nextCases = [];
    }
    // Writing cases by hand starts with one empty case to fill in
    if (mode === 'MANUAL' && nextCases.length === 0) nextCases = [newCase({ origin: 'MANUAL' })];
    if (nextCases !== cases) setCases(nextCases);
    setTestMode(mode);
  };

  async function generateAiCases() {
    if (!chosenProblem) return;
    setAiCases({ loading: true, error: '', rejectedCount: 0 });
    try {
      const problem = {
        title: chosenProblem.title,
        description: chosenProblem.description ?? chosenProblem.prompt ?? '',
        inputFormat: chosenProblem.inputFormat || '',
        outputFormat: chosenProblem.outputFormat || '',
        constraints: chosenProblem.constraints || [],
        examples: (chosenProblem.examples || []).map((ex) => ({ input: ex.input || '', output: ex.output || '' })),
      };
      const r = await collabRoomApi.generateTestCases({ problem, count: 6 });
      setCases((r.data?.testCases || []).map((tc) => newCase({ ...tc, origin: 'AI' })));
      setAiCases({ loading: false, error: '', rejectedCount: r.data?.rejectedCount || 0 });
    } catch (err) {
      setAiCases({ loading: false, error: apiErrorMessage(err, 'AI generation failed.'), rejectedCount: 0 });
    }
  }

  function buildPayload() {
    let problem;
    if (source === 'LIBRARY') problem = { source, questionId: sources.LIBRARY.selected._id };
    else if (source === 'PROBLEM_ID') problem = { source, problemId: sources.PROBLEM_ID.input.trim() };
    else if (source === 'AI') problem = { source, custom: toCustomPayload(sources.AI.form) };
    else if (source === 'CUSTOM') problem = { source, custom: toCustomPayload(sources.CUSTOM) };
    else problem = { source, topic: sources.DISCUSSION.topic.trim(), notes: sources.DISCUSSION.notes.trim() };

    const mode = isDiscussion ? 'NONE' : testMode;
    return {
      sessionType,
      ...(settings.title.trim() ? { title: settings.title.trim() } : {}),
      durationMinutes: Number(settings.durationMinutes),
      visibility: sessionType === 'GROUP_CODING' ? settings.visibility : 'PRIVATE',
      ...(sessionType === 'PEER_INTERVIEW' ? { creatorRole: settings.creatorRole } : {}),
      problem,
      testCases: {
        mode,
        ...(mode === 'AI' || mode === 'MANUAL'
          ? { cases: cases.map(({ input, expectedOutput, hidden, category }) => ({ input, expectedOutput, hidden, ...(category ? { category } : {}) })) }
          : {}),
      },
    };
  }

  async function create() {
    setSubmitError('');
    if (settings.title.trim() && settings.title.trim().length < 3) return setSubmitError('Room title must be at least 3 characters, or leave it empty.');
    setSubmitting(true);
    try {
      const r = await collabRoomApi.createRoom(buildPayload());
      onCreated(r.data?.interview);
    } catch (err) {
      setSubmitError(apiErrorMessage(err, 'The room could not be created.'));
      setSubmitting(false);
    }
    return undefined;
  }

  const sessionOptions = [
    {
      id: 'PEER_INTERVIEW',
      icon: Users,
      title: 'Peer Interview',
      desc: 'Mock technical interview with one other person. One of you interviews, the other is the candidate.',
      meta: `Exactly ${limits?.peer || 2} people · fixed roles · timed`,
    },
    {
      id: 'GROUP_CODING',
      icon: UsersRound,
      title: 'Group Coding',
      desc: 'A shared workspace to solve problems, debug together and clear doubts with friends. No roles.',
      meta: `Up to ${limits?.group || 6} people at a time`,
    },
  ];

  return (
    <div className="glass-card">
      <div className="sc-between" style={{ marginBottom: '1rem' }}>
        <h3 className="sc-section-title">Create a room</h3>
        <button type="button" className="btn btn-secondary sc-btn-sm" onClick={onCancel} aria-label="Cancel room creation">
          <X size={14} /> Cancel
        </button>
      </div>

      <ol className="cr-steps" aria-label="Steps">
        {steps.map((name, i) => (
          <li key={name} className={`cr-step ${i === step ? 'cr-step--active' : i < step ? 'cr-step--done' : ''}`} aria-current={i === step ? 'step' : undefined}>
            <span className="cr-step-num">{i < step ? <Check size={11} /> : i + 1}</span> {name}
          </li>
        ))}
      </ol>

      {stepName === 'Session type' && (
        <div className="cr-option-grid" role="radiogroup" aria-label="Session type">
          {sessionOptions.map(({ id, icon: Icon, title, desc, meta }) => (
            <button key={id} type="button" role="radio" aria-checked={sessionType === id} className={`cr-option ${sessionType === id ? 'cr-option--selected' : ''}`} onClick={() => setSessionType(id)}>
              <span className="cr-option-title"><Icon size={18} /> {title}</span>
              <span className="cr-option-desc">{desc}</span>
              <span className="cr-option-meta">{meta}</span>
            </button>
          ))}
        </div>
      )}

      {stepName === 'Problem' && (
        <ProblemSourceStep source={source} onSourceChange={changeSource} states={sources} setSourceState={setSourceState} errors={problemErrors} />
      )}

      {stepName === 'Test cases' && (
        <TestCaseStep
          mode={testMode}
          setMode={changeTestMode}
          cases={cases}
          setCases={(next) => {
            setCases(next);
            setTestError('');
          }}
          ownTestCount={ownTestCount}
          aiState={aiCases}
          onGenerateAi={generateAiCases}
          error={testError}
        />
      )}

      {stepName === 'Review' && (
        <div className="sc-stack" style={{ gap: '1rem' }}>
          <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="room-title">Room title (optional)</label>
              <input id="room-title" className="input-field" maxLength={120} value={settings.title} onChange={(e) => setSettings({ ...settings, title: e.target.value })} placeholder="Named after the problem if left empty" />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="room-duration">Duration</label>
              <select id="room-duration" className="sc-select" value={settings.durationMinutes} onChange={(e) => setSettings({ ...settings, durationMinutes: Number(e.target.value) })}>
                {[30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </select>
            </div>
            {sessionType === 'GROUP_CODING' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="room-visibility">Who can find it</label>
                <select id="room-visibility" className="sc-select" value={settings.visibility} onChange={(e) => setSettings({ ...settings, visibility: e.target.value })}>
                  <option value="PRIVATE">Private: invite by room code only</option>
                  <option value="PUBLIC">Public: listed for all students</option>
                </select>
              </div>
            )}
            {sessionType === 'PEER_INTERVIEW' && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="room-role">Your role</label>
                <select id="room-role" className="sc-select" value={settings.creatorRole} onChange={(e) => setSettings({ ...settings, creatorRole: e.target.value })}>
                  <option value="INTERVIEWER">I will interview</option>
                  <option value="CANDIDATE">I will be the candidate</option>
                </select>
              </div>
            )}
          </div>

          <div className="cr-badge-row">
            <span className="sc-chip">{SESSION_LABELS[sessionType]}</span>
            <span className="badge badge-info">{SOURCE_LABELS[source]}</span>
            <span className={`badge ${isDiscussion || testMode === 'NONE' ? 'badge-ended' : 'badge-easy'}`}>
              {isDiscussion ? 'No grading' : `${TEST_MODE_LABELS[testMode]}${cases.length ? ` · ${cases.length}` : ''}`}
            </span>
          </div>

          {isDiscussion ? (
            <div className="cr-preview">
              <strong>{sources.DISCUSSION.topic}</strong>
              {sources.DISCUSSION.notes && <div style={{ fontSize: '0.84rem', whiteSpace: 'pre-wrap', color: 'var(--text-secondary)' }}>{sources.DISCUSSION.notes}</div>}
            </div>
          ) : (
            <ProblemPreview problem={chosenProblem} />
          )}
          {submitError && <div className="sc-error-banner" role="alert">{submitError}</div>}
        </div>
      )}

      {stepError && <div className="cr-field-error" role="alert" style={{ marginTop: '0.75rem' }}>{stepError}</div>}

      <div className="cr-footer">
        <button type="button" className="btn btn-secondary" onClick={back} disabled={step === 0 || submitting}>
          <ArrowLeft size={14} /> Back
        </button>
        {stepName === 'Review' ? (
          <button type="button" className="btn btn-primary" onClick={create} disabled={submitting}>
            {submitting ? <Loader2 size={14} className="spin" /> : <Check size={14} />} Create room
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={next}>
            Next <ArrowRight size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
