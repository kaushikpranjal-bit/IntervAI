import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Mic, MicOff, Volume2, VolumeX, RotateCcw, Send, SkipForward, LogOut, Clock, Loader2, AlertTriangle,
  Bot, CornerDownRight, FileText, Keyboard
} from 'lucide-react';
import voiceMockApi from '../api/voiceMockApi';
import useSpeechRecognition from '../hooks/useSpeechRecognition';
import useSpeechSynthesis from '../hooks/useSpeechSynthesis';
import { answerInputMode, appendTranscript, formatClock, speechSupport } from '../utils/speech';
import PreStartCheck from '../components/voice-interview/PreStartCheck';
import CodingAnswer from '../components/voice-interview/CodingAnswer';
import VoiceReport from '../components/voice-interview/VoiceReport';
import '../styles/voiceInterview.css';

const AUTOPLAY_KEY = 'intervai_voice_autoplay';
const draftKey = (turnId) => `intervai_voice_draft_${turnId}`;

const errorMessage = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const errorCode = (err) => err?.response?.data?.errors?.[0]?.code;

/** Live countdown from the server's end time, corrected for the browser clock. */
function useCountdown(session) {
  const serverNow = session?.serverNow;
  const endsAt = session?.expectedEndsAt;
  const [remaining, setRemaining] = useState(null);
  useEffect(() => {
    if (!endsAt) { setRemaining(null); return undefined; }
    const offset = serverNow ? new Date(serverNow).getTime() - Date.now() : 0;
    const tick = () => setRemaining(new Date(endsAt).getTime() - (Date.now() + offset));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [endsAt, serverNow]);
  return endsAt ? remaining : null;
}

export default function VoiceInterviewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(''); // '' | starting | submitting | skipping | finishing
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [answer, setAnswer] = useState('');
  const [spoken, setSpoken] = useState('');
  const [code, setCode] = useState('');
  const [autoplay, setAutoplay] = useState(() => localStorage.getItem(AUTOPLAY_KEY) !== 'off');
  const support = useMemo(() => speechSupport(), []);
  const lastReadRef = useRef(null);
  const finishingRef = useRef(false);

  const speech = useSpeechSynthesis();
  const recognition = useSpeechRecognition({
    onFinal: (segment) => {
      setAnswer((prev) => appendTranscript(prev, segment));
      setSpoken((prev) => appendTranscript(prev, segment));
    }
  });

  const question = session?.currentQuestion || null;
  const remaining = useCountdown(session?.sessionStatus === 'IN_PROGRESS' ? session : null);

  const load = useCallback(async () => {
    try {
      const res = await voiceMockApi.getSession(id);
      setSession(res.data.session);
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err, 'This interview could not be loaded.'));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Restore an unsent draft (for example after a page refresh) whenever the question changes
  useEffect(() => {
    if (!question) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey(question.turnId)) || 'null');
      setAnswer(saved?.answer || '');
      setSpoken(saved?.spoken || '');
      setCode(saved?.code || '');
    } catch {
      setAnswer(''); setSpoken(''); setCode('');
    }
    setActionError('');
  }, [question?.turnId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!question) return;
    try {
      sessionStorage.setItem(draftKey(question.turnId), JSON.stringify({ answer, spoken, code }));
    } catch { /* storage full or blocked */ }
  }, [answer, spoken, code, question?.turnId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read each new question aloud once (the candidate can replay it)
  useEffect(() => {
    if (!question || lastReadRef.current === question.turnId) return;
    lastReadRef.current = question.turnId;
    if (autoplay && speech.supported) {
      recognition.stop();
      speech.speak(question.prompt);
    }
  }, [question?.turnId]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = useCallback(async (reason) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    recognition.stop();
    speech.cancel();
    setBusy('finishing');
    try {
      const res = await voiceMockApi.finish(id, reason);
      setSession(res.data.session);
      if (res.data.session?.insights?.status === 'GENERATING') {
        // Another tab is generating the report: wait for it
        const poll = setInterval(async () => {
          const r = await voiceMockApi.getSession(id).catch(() => null);
          if (r?.data?.session?.insights && r.data.session.insights.status !== 'GENERATING') {
            clearInterval(poll);
            setSession(r.data.session);
          }
        }, 3000);
      }
    } catch (err) {
      finishingRef.current = false;
      setActionError(errorMessage(err, 'The interview could not be finished. Try again.'));
    } finally {
      setBusy('');
    }
  }, [id, recognition, speech]);

  // The last answer ended the interview, or the clock ran out: finish and show the report
  useEffect(() => {
    if (session?.sessionStatus !== 'IN_PROGRESS') return;
    if (session.pendingFinish) finish(session.pendingFinish);
  }, [session?.pendingFinish, session?.sessionStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (session?.sessionStatus === 'IN_PROGRESS' && remaining != null && remaining <= -2000 && !busy) {
      setNotice('Time is up.');
      finish('TIME_UP');
    }
  }, [remaining, session?.sessionStatus, busy, finish]);

  const start = async () => {
    setBusy('starting');
    setActionError('');
    try {
      const res = await voiceMockApi.start(id);
      setSession(res.data.session);
    } catch (err) {
      setActionError(errorMessage(err, 'The interview could not be started.'));
    } finally {
      setBusy('');
    }
  };

  const toggleMic = () => {
    if (recognition.listening) {
      recognition.stop();
      return;
    }
    speech.cancel();
    recognition.start();
  };

  const submit = async () => {
    if (!question) return;
    recognition.stop();
    speech.cancel();
    const text = answer.trim();
    if (!text && !(question.type === 'CODING' && code.trim())) {
      setActionError('Say or type an answer first, or skip the question.');
      return;
    }
    setBusy('submitting');
    setActionError('');
    setNotice('');
    try {
      const res = await voiceMockApi.answer(id, {
        turnId: question.turnId,
        answer: text,
        ...(question.type === 'CODING' ? { code } : {}),
        inputMode: answerInputMode({ spokenText: spoken, finalText: text })
      });
      sessionStorage.removeItem(draftKey(question.turnId));
      if (res.data.outcome && res.data.outcome.evaluated === false) setNotice(res.data.outcome.message || 'Your answer was saved, but it could not be evaluated right now.');
      setSession(res.data.session);
    } catch (err) {
      if (errorCode(err) === 'STALE_TURN') { await load(); return; }
      if (errorCode(err) === 'TIME_UP') { finish('TIME_UP'); return; }
      setActionError(errorMessage(err, 'Your answer could not be submitted. It is still here: try again.'));
    } finally {
      setBusy('');
    }
  };

  const skip = async () => {
    if (!question) return;
    recognition.stop();
    speech.cancel();
    setBusy('skipping');
    setActionError('');
    try {
      const res = await voiceMockApi.skip(id, question.turnId);
      sessionStorage.removeItem(draftKey(question.turnId));
      setSession(res.data.session);
    } catch (err) {
      if (errorCode(err) === 'STALE_TURN') { await load(); return; }
      setActionError(errorMessage(err, 'The question could not be skipped.'));
    } finally {
      setBusy('');
    }
  };

  const endEarly = () => {
    if (window.confirm('End the interview now? Unanswered questions will not be scored.')) finish('ENDED_EARLY');
  };

  const setAutoplayPref = (on) => {
    setAutoplay(on);
    localStorage.setItem(AUTOPLAY_KEY, on ? 'on' : 'off');
    if (!on) speech.cancel();
  };

  if (loadError) {
    return (
      <div className="sc-page"><div className="glass-card vi-center"><AlertTriangle size={22} /><p>{loadError}</p>
        <button className="btn btn-secondary" onClick={() => navigate('/practice')}>Back to mock interviews</button></div></div>
    );
  }
  if (!session) {
    return <div className="sc-page"><div className="glass-card vi-center"><Loader2 size={22} className="spin" /><p>Loading interview…</p></div></div>;
  }

  if (session.sessionStatus === 'READY') {
    return (
      <div className="sc-page vi-page">
        <PreStartCheck session={session} support={support} speech={speech} onStart={start} starting={busy === 'starting'} />
        {actionError && <div className="vi-banner vi-banner-error vi-narrow" role="alert"><AlertTriangle size={16} /><span>{actionError}</span></div>}
      </div>
    );
  }

  if (session.sessionStatus === 'FINISHED' || busy === 'finishing') {
    return (
      <div className="sc-page vi-page">
        {session.sessionStatus === 'FINISHED' ? <VoiceReport session={session} /> : (
          <div className="glass-card vi-center"><Loader2 size={22} className="spin" /><p>{notice || 'Interview complete.'} Preparing your report…</p></div>
        )}
        {actionError && <div className="vi-banner vi-banner-error" role="alert"><AlertTriangle size={16} /><span>{actionError}</span></div>}
        {session.sessionStatus === 'FINISHED' && (
          <div className="vi-actions">
            <button className="btn btn-primary" onClick={() => navigate('/practice')}>New interview</button>
            <button className="btn btn-secondary" onClick={() => navigate(`/reports/${session.id}`)}><FileText size={15} /> Full report</button>
          </div>
        )}
      </div>
    );
  }

  const isCoding = question?.type === 'CODING';
  const lowTime = remaining != null && remaining < 2 * 60 * 1000;
  const working = Boolean(busy);
  const p = session.progress;

  return (
    <div className={`vi-page vi-live ${isCoding ? 'vi-live-coding' : ''}`}>
      <header className="vi-topbar">
        <div className="vi-topbar-title">
          <Bot size={18} /> <span>{session.title}</span>
        </div>
        <div className="vi-progress" aria-label="Progress">
          <span>Question {Math.min(p.mainAsked, p.mainTotal)} of {p.mainTotal}</span>
          <div className="vi-progress-bar"><div style={{ width: `${(Math.min(p.mainAsked, p.mainTotal) / Math.max(1, p.mainTotal)) * 100}%` }} /></div>
        </div>
        <div className={`vi-timer ${lowTime ? 'vi-timer-low' : ''}`} role="timer" aria-live="off"><Clock size={15} /> {remaining == null ? '--:--' : formatClock(remaining)}</div>
        <button type="button" className="btn btn-secondary sc-btn-sm" onClick={endEarly} disabled={working}><LogOut size={14} /> End</button>
      </header>

      <main className="vi-stage">
        <section className="vi-question glass-card" aria-live="polite">
          {question ? (
            <>
              <div className="vi-question-meta">
                {question.kind === 'FOLLOW_UP' ? <span className="vi-tag vi-tag-follow"><CornerDownRight size={12} /> Follow-up</span> : <span className="vi-tag">{question.source === 'RESUME' ? 'From your resume' : question.type === 'CODING' ? 'Coding' : question.topic || 'Question'}</span>}
                <div className="vi-question-audio">
                  {speech.supported && (
                    speech.speaking ? (
                      <button type="button" className="vi-icon-btn" onClick={speech.cancel} aria-label="Stop reading"><VolumeX size={16} /></button>
                    ) : (
                      <button type="button" className="vi-icon-btn" onClick={() => { recognition.stop(); speech.speak(question.prompt); }} aria-label="Read the question again"><RotateCcw size={16} /></button>
                    )
                  )}
                  {speech.supported && (
                    <label className="vi-autoplay"><input type="checkbox" checked={autoplay} onChange={(e) => setAutoplayPref(e.target.checked)} /> Read aloud</label>
                  )}
                </div>
              </div>
              <div className="vi-interviewer">
                <div className={`vi-avatar ${speech.speaking ? 'vi-avatar-speaking' : ''}`} aria-hidden="true"><Bot size={22} /></div>
                <p className="vi-question-text">{question.prompt}</p>
              </div>
              {speech.error && <p className="vi-fine vi-err">{speech.error}</p>}
            </>
          ) : (
            <div className="vi-center"><Loader2 size={20} className="spin" /><p>Loading the next question…</p></div>
          )}
        </section>

        {question && isCoding && (
          <section className="vi-code-area glass-card">
            <CodingAnswer interviewId={session.id} question={question} language={session.config.language} code={code} onCodeChange={setCode} disabled={working} />
          </section>
        )}

        {question && (
          <section className="vi-answer glass-card">
            <div className="vi-answer-head">
              <h3>{isCoding ? 'Explain your approach' : 'Your answer'}</h3>
              {recognition.listening && <span className="vi-listening"><span className="vi-dot" /> Listening…</span>}
            </div>

            <div className="vi-mic-row">
              {support.recognition ? (
                <button
                  type="button"
                  className={`vi-mic ${recognition.listening ? 'vi-mic-on' : ''}`}
                  onClick={toggleMic}
                  disabled={working}
                  aria-pressed={recognition.listening}
                  aria-label={recognition.listening ? 'Stop recording' : 'Start recording your answer'}
                >
                  {recognition.listening ? <MicOff size={22} /> : <Mic size={22} />}
                </button>
              ) : null}
              <div className="vi-mic-help">
                {support.recognition
                  ? (recognition.listening ? 'Speak your answer. Press again to stop; you can edit the text before submitting.' : 'Press the microphone and answer out loud, or type below.')
                  : <><Keyboard size={14} /> Voice input is not available in this browser: type your answer below.</>}
                {recognition.error && <span className="vi-err"><AlertTriangle size={13} /> {recognition.error}</span>}
              </div>
            </div>

            <textarea
              className="input-field vi-transcript-box"
              value={answer + (recognition.interim ? `${answer ? ' ' : ''}${recognition.interim}` : '')}
              onChange={(e) => { if (!recognition.listening) setAnswer(e.target.value); }}
              readOnly={recognition.listening}
              placeholder={support.recognition ? 'Your spoken answer appears here. You can review and edit it before submitting.' : 'Type your answer here.'}
              rows={isCoding ? 4 : 7}
              aria-label="Answer transcript"
              maxLength={12000}
            />

            {notice && <div className="vi-banner vi-banner-warn" role="status"><AlertTriangle size={15} /><span>{notice}</span></div>}
            {actionError && <div className="vi-banner vi-banner-error" role="alert"><AlertTriangle size={15} /><span>{actionError}</span></div>}

            <div className="vi-answer-actions">
              <button type="button" className="btn btn-secondary" onClick={skip} disabled={working}>
                {busy === 'skipping' ? <Loader2 size={15} className="spin" /> : <SkipForward size={15} />} Skip
              </button>
              {answer && !recognition.listening && (
                <button type="button" className="btn btn-secondary" onClick={() => { setAnswer(''); setSpoken(''); }} disabled={working}>Clear</button>
              )}
              <button type="button" className="btn btn-primary" onClick={submit} disabled={working || recognition.listening}>
                {busy === 'submitting' ? <><Loader2 size={15} className="spin" /> Evaluating…</> : <><Send size={15} /> Submit answer</>}
              </button>
            </div>
            {recognition.listening && <p className="vi-fine">Stop recording to review and submit your answer.</p>}
            {!speech.supported && <p className="vi-fine"><Volume2 size={12} /> This browser cannot read questions aloud.</p>}
          </section>
        )}
      </main>
    </div>
  );
}
