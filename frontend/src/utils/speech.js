/**
 * Browser speech helpers for the voice interview. Pure functions, kept apart from React so they are testable.
 * Speech-to-text uses the Web Speech API (Chrome, Edge, Safari); text-to-speech uses speechSynthesis.
 */

export function getRecognitionCtor(win = typeof window !== 'undefined' ? window : undefined) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function speechSupport(win = typeof window !== 'undefined' ? window : undefined) {
  return {
    recognition: Boolean(getRecognitionCtor(win)),
    synthesis: Boolean(win && win.speechSynthesis && typeof win.SpeechSynthesisUtterance === 'function'),
    microphone: Boolean(win && win.navigator?.mediaDevices?.getUserMedia)
  };
}

const RECOGNITION_ERRORS = {
  'not-allowed': 'Microphone access is blocked. Allow the microphone for this site in your browser settings, or type your answer instead.',
  'service-not-allowed': 'Speech recognition is not allowed in this browser. Type your answer instead.',
  'audio-capture': 'No microphone was found. Connect a microphone, or type your answer instead.',
  network: 'The browser speech service could not be reached. Check your connection, or type your answer instead.',
  'language-not-supported': 'Speech recognition does not support this language in your browser. Type your answer instead.',
  'bad-grammar': 'Speech recognition failed. Try again, or type your answer instead.'
};

/** Errors that stop listening for good. 'no-speech' and 'aborted' are not errors for the candidate. */
export function recognitionErrorMessage(code) {
  if (code === 'no-speech' || code === 'aborted') return null;
  return RECOGNITION_ERRORS[code] || 'Speech recognition stopped unexpectedly. Try again, or type your answer instead.';
}

export function isFatalRecognitionError(code) {
  return ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(code);
}

const MEDIA_ERRORS = {
  NotAllowedError: 'Microphone access was denied. Allow it in your browser settings to answer by voice.',
  SecurityError: 'Microphone access was denied. Allow it in your browser settings to answer by voice.',
  NotFoundError: 'No microphone was found on this device.',
  NotReadableError: 'Your microphone is being used by another application.',
  OverconstrainedError: 'Your microphone could not be used.'
};

export function microphoneErrorMessage(err) {
  return MEDIA_ERRORS[err?.name] || 'The microphone could not be started.';
}

/** Appends a finalised speech segment to the transcript with tidy spacing and a capital letter. */
export function appendTranscript(current, segment) {
  const piece = String(segment || '').replace(/\s+/g, ' ').trim();
  if (!piece) return current || '';
  const base = String(current || '').replace(/\s+$/, '');
  const capitalised = !base || /[.!?]$/.test(base) ? piece.charAt(0).toUpperCase() + piece.slice(1) : piece;
  return base ? `${base} ${capitalised}` : capitalised;
}

/** Splits text into sentence-sized chunks: Chrome cuts long utterances off after about 15 seconds. */
export function chunkForSpeech(text, maxLen = 220) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?;:]+[.!?;:]*/g) || [clean];
  const chunks = [];
  let current = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length > maxLen) {
      if (current) { chunks.push(current); current = ''; }
      const words = s.split(' ');
      let part = '';
      for (const w of words) {
        if ((part + ' ' + w).trim().length > maxLen) { chunks.push(part.trim()); part = w; } else { part = `${part} ${w}`; }
      }
      if (part.trim()) chunks.push(part.trim());
      continue;
    }
    if ((current + ' ' + s).trim().length > maxLen) { chunks.push(current); current = s; } else { current = `${current} ${s}`.trim(); }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Prefers a natural-sounding local English voice. */
export function pickVoice(voices = [], lang = 'en-US') {
  if (!voices.length) return null;
  const prefix = lang.slice(0, 2).toLowerCase();
  const inLang = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith(prefix));
  const pool = inLang.length ? inLang : voices;
  const score = (v) =>
    (String(v.lang).toLowerCase() === lang.toLowerCase() ? 4 : 0) +
    (/natural|neural|google|samantha|aria|jenny|guy/i.test(v.name) ? 2 : 0) +
    (v.localService ? 1 : 0) +
    (v.default ? 0.5 : 0);
  return [...pool].sort((a, b) => score(b) - score(a))[0] || null;
}

/** mm:ss, or h:mm:ss above an hour; never negative. */
export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** How the answer was given: spoken, typed, or a spoken answer that was then edited or added to. */
export function answerInputMode({ spokenText = '', finalText = '' }) {
  const spoken = String(spokenText).trim();
  const final = String(finalText).trim();
  if (!spoken) return 'TEXT';
  return spoken === final ? 'VOICE' : 'MIXED';
}
