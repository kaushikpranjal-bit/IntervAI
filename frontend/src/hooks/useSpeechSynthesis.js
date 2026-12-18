import { useCallback, useEffect, useRef, useState } from 'react';
import { chunkForSpeech, pickVoice } from '../utils/speech';

/** Reads text aloud with the browser's speechSynthesis, sentence by sentence. */
export default function useSpeechSynthesis({ lang = 'en-US', rate = 1 } = {}) {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  const supported = Boolean(synth && typeof window.SpeechSynthesisUtterance === 'function');
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');
  const voiceRef = useRef(null);
  const tokenRef = useRef(0);

  useEffect(() => {
    if (!supported) return undefined;
    const load = () => { voiceRef.current = pickVoice(synth.getVoices(), lang); };
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => synth.removeEventListener?.('voiceschanged', load);
  }, [supported, synth, lang]);

  const cancel = useCallback(() => {
    tokenRef.current += 1;
    if (supported) synth.cancel();
    setSpeaking(false);
  }, [supported, synth]);

  const speak = useCallback((text, { onEnd } = {}) => {
    if (!supported) {
      onEnd?.();
      return;
    }
    const chunks = chunkForSpeech(text);
    synth.cancel();
    const token = ++tokenRef.current;
    if (!chunks.length) { setSpeaking(false); onEnd?.(); return; }
    setError('');
    setSpeaking(true);
    let index = 0;
    const next = () => {
      if (token !== tokenRef.current) return;
      if (index >= chunks.length) {
        setSpeaking(false);
        onEnd?.();
        return;
      }
      const utterance = new window.SpeechSynthesisUtterance(chunks[index]);
      index += 1;
      utterance.lang = lang;
      utterance.rate = rate;
      if (voiceRef.current) utterance.voice = voiceRef.current;
      utterance.onend = next;
      utterance.onerror = (event) => {
        if (token !== tokenRef.current) return;
        // 'interrupted'/'canceled' happen when the candidate stops or replays: not failures
        if (event?.error && !['interrupted', 'canceled'].includes(event.error)) {
          setError('The question could not be read aloud. You can read it on screen.');
        }
        setSpeaking(false);
        onEnd?.();
      };
      synth.speak(utterance);
    };
    next();
  }, [supported, synth, lang, rate]);

  useEffect(() => () => {
    tokenRef.current += 1;
    if (supported) synth.cancel();
  }, [supported, synth]);

  return { supported, speaking, error, speak, cancel };
}
