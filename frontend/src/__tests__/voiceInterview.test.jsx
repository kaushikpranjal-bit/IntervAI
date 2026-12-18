import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act, renderHook } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  appendTranscript, answerInputMode, chunkForSpeech, formatClock, isFatalRecognitionError,
  pickVoice, recognitionErrorMessage, speechSupport, microphoneErrorMessage
} from '../utils/speech';
import useSpeechRecognition from '../hooks/useSpeechRecognition';

// ---------------------------------------------------------------- fakes
class FakeRecognition {
  static instances = [];
  constructor() { this.started = 0; this.stopped = false; FakeRecognition.instances.push(this); }
  start() { this.started += 1; }
  stop() { this.stopped = true; this.onend?.(); }
  abort() { this.stopped = true; }
  emitFinal(text) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
  emitInterim(text) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] }); }
}

const apiMock = vi.hoisted(() => ({
  getOptions: vi.fn(), create: vi.fn(), getSession: vi.fn(), start: vi.fn(), answer: vi.fn(), skip: vi.fn(), finish: vi.fn()
}));
vi.mock('../api/voiceMockApi', () => ({ default: apiMock }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }) => <textarea data-testid="code-editor" value={value} onChange={(e) => onChange(e.target.value)} />,
  loader: { config: () => {} }
}));
vi.mock('../api/codingApi', () => ({ default: { submitCode: vi.fn() } }));
vi.mock('../utils/theme', () => ({ useTheme: () => ({ theme: 'dark' }) }));

const baseSession = (over = {}) => ({
  id: 'iv1',
  title: 'AI Voice Interview: DBMS',
  status: 'ACTIVE',
  sessionStatus: 'IN_PROGRESS',
  config: { topics: ['DBMS'], difficulty: 'MEDIUM', durationMinutes: 20, questionCount: 3, codingQuestions: 0, language: 'javascript', usesResume: false },
  startedAt: new Date().toISOString(),
  expectedEndsAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  serverNow: new Date().toISOString(),
  progress: { mainAsked: 1, mainTotal: 3, turnNumber: 1, maxTurns: 6 },
  currentQuestion: { turnId: 't1', kind: 'MAIN', prompt: 'What is a deadlock?', type: 'TEXT', topic: 'OS', source: 'TOPIC', status: 'ASKED' },
  turns: [],
  insights: null,
  ...over
});

let VoiceInterviewPage;
const renderPage = async () => {
  VoiceInterviewPage = VoiceInterviewPage || (await import('../pages/VoiceInterviewPage')).default;
  return render(
    <MemoryRouter initialEntries={['/practice/interview/iv1']}>
      <Routes><Route path="/practice/interview/:id" element={<VoiceInterviewPage />} /></Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  FakeRecognition.instances = [];
  Object.values(apiMock).forEach((fn) => fn.mockReset());
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
});

// ---------------------------------------------------------------- pure helpers
describe('speech helpers', () => {
  it('detects support without throwing in browsers that lack the APIs', () => {
    expect(speechSupport({})).toEqual({ recognition: false, synthesis: false, microphone: false });
    expect(speechSupport({ webkitSpeechRecognition: FakeRecognition }).recognition).toBe(true);
  });

  it('maps recognition and microphone errors to clear messages; silence is not an error', () => {
    expect(recognitionErrorMessage('no-speech')).toBeNull();
    expect(recognitionErrorMessage('aborted')).toBeNull();
    expect(recognitionErrorMessage('not-allowed')).toMatch(/blocked/);
    expect(recognitionErrorMessage('network')).toMatch(/could not be reached/);
    expect(isFatalRecognitionError('not-allowed')).toBe(true);
    expect(isFatalRecognitionError('no-speech')).toBe(false);
    expect(microphoneErrorMessage({ name: 'NotFoundError' })).toMatch(/No microphone/);
  });

  it('builds a tidy transcript from speech segments', () => {
    let t = appendTranscript('', 'a deadlock happens');
    t = appendTranscript(t, '  when two processes wait ');
    expect(t).toBe('A deadlock happens when two processes wait');
    expect(appendTranscript('Done.', 'next point')).toBe('Done. Next point');
    expect(appendTranscript('x', '   ')).toBe('x');
  });

  it('splits long text for speech and keeps every word', () => {
    const long = `${'word '.repeat(120)}end.`;
    const chunks = chunkForSpeech(`Short one. ${long}`, 100);
    expect(chunks.every((c) => c.length <= 100)).toBe(true);
    expect(chunks.join(' ').split(/\s+/).length).toBe(`Short one. ${long}`.split(/\s+/).length);
    expect(chunkForSpeech('')).toEqual([]);
  });

  it('formats the clock and never shows negative time', () => {
    expect(formatClock(65000)).toBe('01:05');
    expect(formatClock(3725000)).toBe('1:02:05');
    expect(formatClock(-5000)).toBe('00:00');
  });

  it('records how the answer was given', () => {
    expect(answerInputMode({ spokenText: '', finalText: 'typed' })).toBe('TEXT');
    expect(answerInputMode({ spokenText: 'Said it', finalText: 'Said it' })).toBe('VOICE');
    expect(answerInputMode({ spokenText: 'Said it', finalText: 'Said it, then edited' })).toBe('MIXED');
  });

  it('prefers an English voice', () => {
    const v = pickVoice([{ name: 'Hindi', lang: 'hi-IN' }, { name: 'Google US English', lang: 'en-US' }], 'en-US');
    expect(v.name).toBe('Google US English');
    expect(pickVoice([])).toBeNull();
  });
});

// ---------------------------------------------------------------- recognition hook
describe('useSpeechRecognition', () => {
  it('passes final segments on, shows interim text, and restarts after the browser stops on silence', () => {
    window.webkitSpeechRecognition = FakeRecognition;
    const finals = [];
    const { result } = renderHook(() => useSpeechRecognition({ onFinal: (s) => finals.push(s) }));
    act(() => result.current.start());
    const rec = FakeRecognition.instances[0];
    expect(rec.continuous).toBe(true);
    expect(result.current.listening).toBe(true);
    act(() => rec.emitInterim('a dead'));
    expect(result.current.interim).toBe('a dead');
    act(() => rec.emitFinal('a deadlock'));
    expect(finals).toEqual(['a deadlock']);
    // Browser ends after a pause while the candidate is still answering: it is restarted
    act(() => rec.onend());
    expect(rec.started).toBe(2);
    expect(result.current.listening).toBe(true);
    act(() => result.current.stop());
    expect(result.current.listening).toBe(false);
  });

  it('stops with a clear message when the microphone is blocked', () => {
    window.webkitSpeechRecognition = FakeRecognition;
    const { result } = renderHook(() => useSpeechRecognition({ onFinal: () => {} }));
    act(() => result.current.start());
    const rec = FakeRecognition.instances[0];
    act(() => { rec.onerror({ error: 'not-allowed' }); rec.onend(); });
    expect(result.current.listening).toBe(false);
    expect(result.current.error).toMatch(/blocked/);
    expect(rec.started).toBe(1);
  });

  it('gives up after repeated disconnects instead of looping', () => {
    window.webkitSpeechRecognition = FakeRecognition;
    const { result } = renderHook(() => useSpeechRecognition({ onFinal: () => {} }));
    act(() => result.current.start());
    const rec = FakeRecognition.instances[0];
    for (let i = 0; i < 10; i += 1) act(() => rec.onend());
    expect(result.current.listening).toBe(false);
    expect(result.current.error).toMatch(/kept disconnecting/);
  });

  it('reports that the browser is unsupported', () => {
    const { result } = renderHook(() => useSpeechRecognition({ onFinal: () => {} }));
    expect(result.current.supported).toBe(false);
    act(() => result.current.start());
    expect(result.current.error).toMatch(/cannot convert speech/);
  });
});

// ---------------------------------------------------------------- interview page
describe('Voice interview page', () => {
  it('shows the pre-start check before the timer starts', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession({ sessionStatus: 'READY', status: 'CREATED', currentQuestion: null, expectedEndsAt: null }) } });
    apiMock.start.mockResolvedValue({ data: { session: baseSession() } });
    await renderPage();
    expect(await screen.findByText('Before we start')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Start interview/ }));
    await screen.findByText('What is a deadlock?');
    expect(apiMock.start).toHaveBeenCalledWith('iv1');
  });

  it('is a focused screen: question, timer, progress, answer box; no video, chat or room controls', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession() } });
    await renderPage();
    await screen.findByText('What is a deadlock?');
    expect(screen.getByRole('timer')).toBeTruthy();
    expect(screen.getByText(/Question 1 of 3/)).toBeTruthy();
    expect(screen.getByLabelText('Answer transcript')).toBeTruthy();
    expect(document.querySelector('video')).toBeNull();
    expect(screen.queryByText(/Chat/i)).toBeNull();
    expect(screen.queryByTestId('code-editor')).toBeNull();
  });

  it('falls back to typing when speech recognition is unsupported and submits the typed answer', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession() } });
    apiMock.answer.mockResolvedValue({ data: { session: baseSession({ currentQuestion: { turnId: 't2', kind: 'FOLLOW_UP', prompt: 'How would you detect it?', type: 'TEXT', status: 'ASKED' } }), outcome: { evaluated: true, next: 'FOLLOW_UP' } } });
    await renderPage();
    await screen.findByText(/Voice input is not available in this browser/);
    expect(screen.queryByRole('button', { name: /Start recording/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Answer transcript'), { target: { value: 'Circular wait on locks.' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit answer/ }));
    await screen.findByText('How would you detect it?');
    expect(apiMock.answer).toHaveBeenCalledWith('iv1', { turnId: 't1', answer: 'Circular wait on locks.', inputMode: 'TEXT' });
    expect(screen.getByText('Follow-up')).toBeTruthy();
  });

  it('records a spoken answer, lets it be edited, and reports MIXED input', async () => {
    window.webkitSpeechRecognition = FakeRecognition;
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession() } });
    apiMock.answer.mockResolvedValue({ data: { session: baseSession({ currentQuestion: null, pendingFinish: null }), outcome: { evaluated: true } } });
    await renderPage();
    await screen.findByText('What is a deadlock?');
    fireEvent.click(screen.getByRole('button', { name: /Start recording/ }));
    const rec = FakeRecognition.instances[0];
    act(() => rec.emitFinal('two processes wait for each other'));
    fireEvent.click(screen.getByRole('button', { name: /Stop recording/ }));
    const box = screen.getByLabelText('Answer transcript');
    expect(box.value).toBe('Two processes wait for each other');
    fireEvent.change(box, { target: { value: 'Two processes wait for each other forever.' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit answer/ }));
    await waitFor(() => expect(apiMock.answer).toHaveBeenCalled());
    expect(apiMock.answer.mock.calls[0][1].inputMode).toBe('MIXED');
  });

  it('keeps the answer and shows an error when submitting fails', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession() } });
    apiMock.answer.mockRejectedValue({ response: { data: { message: 'Network down' } } });
    await renderPage();
    await screen.findByText('What is a deadlock?');
    fireEvent.change(screen.getByLabelText('Answer transcript'), { target: { value: 'My answer' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit answer/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByLabelText('Answer transcript').value).toBe('My answer');
  });

  it('shows the code editor only for coding questions', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession({ currentQuestion: { turnId: 'c1', kind: 'MAIN', prompt: 'Sum two numbers.', type: 'CODING', questionId: 'q1', status: 'ASKED', coding: { examples: [{ input: '1 2', output: '3' }], constraints: [] } } }) } });
    await renderPage();
    await screen.findByText('Sum two numbers.');
    expect(screen.getByTestId('code-editor')).toBeTruthy();
    expect(screen.getByText('Explain your approach')).toBeTruthy();
  });

  it('finishes automatically after the last answer and shows the report', async () => {
    apiMock.getSession.mockResolvedValue({ data: { session: baseSession({ currentQuestion: null, pendingFinish: 'COMPLETED' }) } });
    apiMock.finish.mockResolvedValue({
      data: {
        session: baseSession({
          sessionStatus: 'FINISHED', status: 'COMPLETED', finishReason: 'COMPLETED', currentQuestion: null,
          turns: [{ turnId: 't1', kind: 'MAIN', prompt: 'What is a deadlock?', status: 'ANSWERED', answer: 'Circular wait.', inputMode: 'VOICE', evaluationStatus: 'COMPLETED', technicalScore: 72, relevanceScore: 90, communicationScore: 65, summary: 'Correct.' }],
          insights: { status: 'COMPLETED', scores: { technical: 72, relevance: 90, communication: 65, answered: 1, skipped: 0, followUps: 0, notEvaluated: 0 }, summary: 'Good basics.', strengths: ['Clear definition'], weaknesses: ['No prevention strategies'], suggestions: ['Practise lock ordering examples'] }
        })
      }
    });
    await renderPage();
    expect(await screen.findByText('Interview report')).toBeTruthy();
    expect(apiMock.finish).toHaveBeenCalledWith('iv1', 'COMPLETED');
    expect(screen.getByText('Technical accuracy')).toBeTruthy();
    expect(screen.getByText('Answer relevance')).toBeTruthy();
    expect(screen.getByText('Practise lock ordering examples')).toBeTruthy();
    expect(screen.getByText('No prevention strategies')).toBeTruthy();
  });

  it('shows honest AI-unavailable feedback without invented suggestions', async () => {
    apiMock.getSession.mockResolvedValue({
      data: {
        session: baseSession({
          sessionStatus: 'FINISHED', status: 'COMPLETED', finishReason: 'ENDED_EARLY', currentQuestion: null, turns: [],
          insights: { status: 'UNAVAILABLE', reason: 'AI report unavailable', scores: { technical: 60, relevance: null, communication: null }, summary: '', strengths: [], weaknesses: [], suggestions: [] }
        })
      }
    });
    await renderPage();
    expect(await screen.findByText(/written AI feedback could not be generated/i)).toBeTruthy();
    expect(screen.getByText('Suggestions are unavailable for this interview.')).toBeTruthy();
  });
});
