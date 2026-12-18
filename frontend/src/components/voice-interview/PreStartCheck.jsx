import React, { useEffect, useRef, useState } from 'react';
import { Mic, Volume2, Play, Loader2, CheckCircle2, AlertTriangle, Keyboard } from 'lucide-react';
import { microphoneErrorMessage } from '../../utils/speech';

/** Microphone and speaker check before the timer starts. Nothing is recorded or uploaded. */
export default function PreStartCheck({ session, support, speech, onStart, starting }) {
  const [micState, setMicState] = useState('idle'); // idle | testing | ok | error
  const [micError, setMicError] = useState('');
  const [level, setLevel] = useState(0);
  const [heardSpeaker, setHeardSpeaker] = useState(false);
  const cleanupRef = useRef(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const testMic = async () => {
    cleanupRef.current?.();
    setMicError('');
    setMicState('testing');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setMicState('error');
      setMicError(microphoneErrorMessage(err));
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx = null;
    let raf = 0;
    let peak = 0;
    const stopAll = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      cleanupRef.current = null;
    };
    cleanupRef.current = stopAll;
    if (!AudioCtx) {
      setTimeout(() => { stopAll(); setMicState('ok'); }, 800);
      return;
    }
    ctx = new AudioCtx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const startedAt = performance.now();
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      peak = Math.max(peak, rms);
      setLevel(Math.min(1, rms * 4));
      if (performance.now() - startedAt < 4000) {
        raf = requestAnimationFrame(tick);
      } else {
        stopAll();
        setLevel(0);
        if (peak < 0.02) {
          setMicState('error');
          setMicError('We could not hear anything. Check that the right microphone is selected and not muted.');
        } else {
          setMicState('ok');
        }
      }
    };
    tick();
  };

  const testSpeaker = () => {
    speech.speak('Hello. I will be your interviewer today. If you can hear me clearly, you are ready.', { onEnd: () => setHeardSpeaker(true) });
  };

  const cfg = session.config;
  return (
    <div className="vi-prestart glass-card">
      <h2 className="vi-prestart-title">Before we start</h2>
      <p className="vi-muted">
        {cfg.questionCount} questions · {cfg.durationMinutes} minutes · {cfg.difficulty?.toLowerCase()} · {cfg.topics.join(', ')}
        {cfg.usesResume ? ' · includes questions about your resume' : ''}
        {cfg.codingQuestions ? ` · ${cfg.codingQuestions} coding` : ''}
      </p>

      <ul className="vi-checklist">
        <li>
          <Mic size={18} />
          <div className="vi-check-body">
            <strong>Microphone</strong>
            {!support.recognition ? (
              <span className="vi-muted"><Keyboard size={13} /> Voice answers are not supported in this browser. You will type your answers.</span>
            ) : (
              <>
                <span className="vi-muted">Say a few words while the test runs.</span>
                {micState === 'testing' && <div className="vi-level" aria-label="Microphone level"><div style={{ width: `${Math.round(level * 100)}%` }} /></div>}
                {micState === 'ok' && <span className="vi-ok"><CheckCircle2 size={14} /> Microphone works.</span>}
                {micState === 'error' && <span className="vi-err"><AlertTriangle size={14} /> {micError} You can still type your answers.</span>}
              </>
            )}
          </div>
          {support.recognition && support.microphone && (
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={testMic} disabled={micState === 'testing'}>
              {micState === 'testing' ? <Loader2 size={14} className="spin" /> : <Mic size={14} />} Test
            </button>
          )}
        </li>
        <li>
          <Volume2 size={18} />
          <div className="vi-check-body">
            <strong>Speakers</strong>
            {speech.supported ? (
              <>
                <span className="vi-muted">Each question is read aloud. You can replay it or read it on screen.</span>
                {heardSpeaker && <span className="vi-ok"><CheckCircle2 size={14} /> Sample played.</span>}
                {speech.error && <span className="vi-err"><AlertTriangle size={14} /> {speech.error}</span>}
              </>
            ) : (
              <span className="vi-muted">This browser cannot read text aloud: questions will be shown on screen only.</span>
            )}
          </div>
          {speech.supported && (
            <button type="button" className="btn btn-secondary sc-btn-sm" onClick={testSpeaker} disabled={speech.speaking}>
              <Play size={14} /> Play
            </button>
          )}
        </li>
      </ul>

      <p className="vi-fine">
        Speech is converted to text by your browser&apos;s speech service (in Chrome this is sent to Google&apos;s speech servers). No audio is stored by IntervAI; only the transcript you submit is saved.
      </p>
      <button type="button" className="btn btn-primary vi-start-btn" onClick={onStart} disabled={starting}>
        {starting ? <Loader2 size={16} className="spin" /> : <Play size={16} />} Start interview · timer starts now
      </button>
    </div>
  );
}
