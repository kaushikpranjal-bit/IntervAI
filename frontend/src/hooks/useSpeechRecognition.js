import { useCallback, useEffect, useRef, useState } from 'react';
import { getRecognitionCtor, isFatalRecognitionError, recognitionErrorMessage } from '../utils/speech';

const MAX_RESTARTS = 6;
const RESTART_WINDOW_MS = 15000;

/**
 * Continuous speech-to-text with the browser's Web Speech API.
 * - Chrome ends recognition after a pause; while the candidate is still answering it is restarted.
 * - Finalised segments are passed to onFinal; the in-progress guess is exposed as `interim`.
 * - Permission, missing microphone and network failures stop listening with a clear message.
 */
export default function useSpeechRecognition({ lang = 'en-US', onFinal } = {}) {
  const Ctor = getRecognitionCtor();
  const supported = Boolean(Ctor);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const wantRef = useRef(false);
  const restartsRef = useRef([]);
  const onFinalRef = useRef(onFinal);
  useEffect(() => { onFinalRef.current = onFinal; }, [onFinal]);

  const cleanup = useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.abort(); } catch { /* already stopped */ }
    }
  }, []);

  const begin = useCallback(() => {
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let pending = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) {
          if (text.trim()) onFinalRef.current?.(text);
        } else {
          pending += text;
        }
      }
      setInterim(pending.trim());
    };

    rec.onerror = (event) => {
      const message = recognitionErrorMessage(event.error);
      if (message) setError(message);
      if (isFatalRecognitionError(event.error) || event.error === 'network') {
        wantRef.current = false;
      }
    };

    rec.onend = () => {
      setInterim('');
      if (!wantRef.current) {
        recRef.current = null;
        setListening(false);
        return;
      }
      // Restart after the browser's silence timeout, but never loop endlessly
      const now = Date.now();
      restartsRef.current = restartsRef.current.filter((t) => now - t < RESTART_WINDOW_MS);
      if (restartsRef.current.length >= MAX_RESTARTS) {
        wantRef.current = false;
        recRef.current = null;
        setListening(false);
        setError('Listening stopped because the speech service kept disconnecting. Press the microphone to try again, or type your answer.');
        return;
      }
      restartsRef.current.push(now);
      try {
        rec.start();
      } catch {
        wantRef.current = false;
        recRef.current = null;
        setListening(false);
      }
    };

    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      wantRef.current = false;
      recRef.current = null;
      setListening(false);
      setError('Speech recognition could not start. Try again, or type your answer instead.');
    }
  }, [Ctor, lang]);

  const start = useCallback(() => {
    if (!supported) {
      setError('This browser cannot convert speech to text. Use Chrome or Edge, or type your answer.');
      return;
    }
    if (wantRef.current) return;
    setError('');
    restartsRef.current = [];
    wantRef.current = true;
    begin();
  }, [supported, begin]);

  const stop = useCallback(() => {
    wantRef.current = false;
    const rec = recRef.current;
    if (rec) {
      try { rec.stop(); } catch { cleanup(); setListening(false); }
    } else {
      setListening(false);
    }
  }, [cleanup]);

  useEffect(() => () => {
    wantRef.current = false;
    cleanup();
  }, [cleanup]);

  return { supported, listening, interim, error, start, stop, clearError: () => setError('') };
}
