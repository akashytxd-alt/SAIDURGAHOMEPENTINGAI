import { apiRequest } from './api';

/**
 * Dual-engine Hindi & Hinglish voice output + STT/MediaRecorder helpers.
 * Primary TTS: Server-side Gemini Hindi/Hinglish WAV voice (/api/jarvis/tts)
 * played through a gesture-unlocked HTMLAudioElement / AudioContext.
 * Fallback TTS: Hardened browser Web Speech API (window.speechSynthesis).
 */

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

// Valid 46-byte silent mono WAV so browsers treat the persistent Audio element as user-activated.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let sharedAudio: HTMLAudioElement | null = null;
let sharedAudioCtx: AudioContext | null = null;
let activeAudioSource: AudioBufferSourceNode | null = null;
let activeObjectUrl: string | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let speechKeepAliveTimer: number | null = null;
let pendingSpeakTimeout: number | null = null;
let playbackGeneration = 0;
let audioUnlocked = false;
let cachedVoices: SpeechSynthesisVoice[] = [];

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    cachedVoices = window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      cachedVoices = window.speechSynthesis.getVoices();
    });
  } catch {
    // noop
  }
}

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function getSharedAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
  }
  return sharedAudio;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Must be called SYNCHRONOUSLY inside user click/tap handlers before any `await`
 * so Android Chrome, iOS Safari, and embedded iframes permit async audio playback
 * after /api/jarvis/command and /api/jarvis/tts return.
 */
export function unlockAudioPlayback(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // noop
  }

  if (!audioUnlocked) {
    try {
      const audio = getSharedAudioElement();
      if (audio) {
        audio.muted = true;
        audio.src = SILENT_WAV_DATA_URI;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              audio.pause();
              audio.currentTime = 0;
              audio.muted = false;
              audioUnlocked = true;
            })
            .catch(() => {
              audio.muted = false;
            });
        } else {
          audio.muted = false;
          audioUnlocked = true;
        }
      }
    } catch {
      // noop
    }
  }

  if (isSpeechSynthesisSupported()) {
    try {
      cachedVoices = window.speechSynthesis.getVoices();
    } catch {
      // noop
    }
  }
}

function clearBrowserSpeechTimers() {
  if (speechKeepAliveTimer !== null) {
    window.clearInterval(speechKeepAliveTimer);
    speechKeepAliveTimer = null;
  }
  if (pendingSpeakTimeout !== null) {
    window.clearTimeout(pendingSpeakTimeout);
    pendingSpeakTimeout = null;
  }
}

function stopCurrentAudioOnly() {
  clearBrowserSpeechTimers();
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  if (sharedAudio) {
    try {
      sharedAudio.onended = null;
      sharedAudio.onerror = null;
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
      sharedAudio.removeAttribute('src');
    } catch {
      // noop
    }
  }
  if (activeAudioSource) {
    try {
      activeAudioSource.onended = null;
      activeAudioSource.stop();
      activeAudioSource.disconnect();
    } catch {
      // noop
    }
    activeAudioSource = null;
  }
  if (isSpeechSynthesisSupported()) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // noop
    }
  }
  activeUtterance = null;
}

export function stopSpeaking(): void {
  playbackGeneration += 1;
  stopCurrentAudioOnly();
}

export function normalizeClientSpeechText(text: string | null | undefined, lang: 'hi-IN' | 'en-IN' = 'hi-IN'): string {
  const safe = typeof text === 'string' ? text : String(text ?? '');
  const currencyWord = lang === 'en-IN' ? ' rupees ' : ' rupaye ';
  return safe
    .replace(/₹\s*([0-9,]+(?:\.\d+)?)/g, (_m, amt) => `${amt}${currencyWord}`)
    .replace(/₹/g, currencyWord)
    .replace(/\bsq\.?\s*ft\b/gi, 'square feet')
    .replace(/[*_#`]/g, '')
    .replace(/[·|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type CompanionPersona = 'jarvis' | 'aanya';
export type VoiceGender = 'female' | 'male';

const FEMALE_VOICE_RE =
  /female|woman|girl|lekha|kalpana|swara|heera|neerja|veena|vani|aditi|raveena|kanya|priya|ananya|tara|shruti|sonali|meera|aria|jenny|zira|samantha|victoria|karen|moira|hi-in-x-hi[ace]|en-in-x-en[ac]|google हिन्दी/i;
const MALE_VOICE_RE = /male|man|boy|hemant|madhur|prabhat|rishi|daniel|david|mark|alex|hi-in-x-hid|en-in-x-end/i;

function pickPreferredVoice(
  lang: 'hi-IN' | 'en-IN',
  voiceGender: VoiceGender = 'female'
): { voice: SpeechSynthesisVoice | null; isExplicitFemale: boolean } {
  const voices =
    cachedVoices.length > 0
      ? cachedVoices
      : isSpeechSynthesisSupported()
        ? window.speechSynthesis.getVoices()
        : [];
  if (voices.length === 0) return { voice: null, isExplicitFemale: false };

  if (voiceGender === 'female') {
    const hiFemale =
      voices.find((v) => v.lang.toLowerCase().startsWith('hi') && FEMALE_VOICE_RE.test(v.name) && !MALE_VOICE_RE.test(v.name)) ??
      voices.find((v) => v.lang.toLowerCase() === 'hi-in' && !MALE_VOICE_RE.test(v.name)) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('hi') && !MALE_VOICE_RE.test(v.name));
    const inFemale =
      voices.find((v) => v.lang.toLowerCase() === 'en-in' && FEMALE_VOICE_RE.test(v.name)) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('en') && FEMALE_VOICE_RE.test(v.name));

    if (lang === 'hi-IN') {
      const picked = hiFemale ?? inFemale ?? voices.find((v) => v.lang.toLowerCase().startsWith('hi')) ?? null;
      return {
        voice: picked,
        isExplicitFemale: Boolean(picked && FEMALE_VOICE_RE.test(picked.name)),
      };
    }
    const picked = inFemale ?? hiFemale ?? voices.find((v) => v.lang.toLowerCase() === 'en-in') ?? null;
    return {
      voice: picked,
      isExplicitFemale: Boolean(picked && FEMALE_VOICE_RE.test(picked.name)),
    };
  }

  const hiMale =
    voices.find((v) => v.lang.toLowerCase().startsWith('hi') && MALE_VOICE_RE.test(v.name)) ??
    voices.find((v) => v.lang.toLowerCase() === 'hi-in') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('hi'));
  const enMale =
    voices.find((v) => v.lang.toLowerCase() === 'en-in' && MALE_VOICE_RE.test(v.name)) ??
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));

  return {
    voice: lang === 'hi-IN' ? hiMale ?? enMale ?? null : enMale ?? hiMale ?? null,
    isExplicitFemale: false,
  };
}

export function speakText(
  text: string | null | undefined,
  lang: 'hi-IN' | 'en-IN' = 'hi-IN',
  onEnd?: () => void,
  gen?: number,
  voiceGender: VoiceGender = 'female'
): boolean {
  const myGen = gen ?? ++playbackGeneration;
  const safeText = typeof text === 'string' ? text.trim() : '';
  if (!isSpeechSynthesisSupported() || !safeText) {
    onEnd?.();
    return false;
  }

  const cleaned = normalizeClientSpeechText(safeText, lang);
  const wasActive = window.speechSynthesis.speaking || window.speechSynthesis.pending;
  if (wasActive) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // noop
    }
  }

  const startUtterance = () => {
    if (myGen !== playbackGeneration) return;
    try {
      const utter = new SpeechSynthesisUtterance(cleaned);
      const { voice: preferred, isExplicitFemale } = pickPreferredVoice(lang, voiceGender);
      if (preferred) utter.voice = preferred;
      utter.lang = preferred?.lang || lang;
      utter.rate = voiceGender === 'female' ? 0.96 : 0.96;
      utter.pitch = voiceGender === 'female' ? (isExplicitFemale ? 1.12 : 1.24) : 0.96;
      utter.volume = 1.0;

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearBrowserSpeechTimers();
        if (activeUtterance === utter) activeUtterance = null;
        onEnd?.();
      };

      utter.onend = finish;
      utter.onerror = finish;
      activeUtterance = utter;

      // Chromium workaround for utterances pausing after ~14 seconds
      speechKeepAliveTimer = window.setInterval(() => {
        if (!window.speechSynthesis.speaking) {
          clearBrowserSpeechTimers();
          return;
        }
        try {
          window.speechSynthesis.pause();
          window.speechSynthesis.resume();
        } catch {
          // noop
        }
      }, 10_000);

      window.speechSynthesis.speak(utter);

      // Watchdog if a headless/silent engine never fires onend
      window.setTimeout(() => {
        if (!finished && myGen === playbackGeneration && !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          finish();
        }
      }, 1800);
    } catch {
      onEnd?.();
    }
  };

  // Chromium drops utterances when speak() runs synchronously right after cancel()
  if (wasActive) {
    pendingSpeakTimeout = window.setTimeout(startUtterance, 75);
  } else {
    startUtterance();
  }
  return true;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function playAudioBase64(
  audioBase64: string,
  mimeType: string,
  myGen: number,
  onEnd: () => void
): Promise<'played' | 'blocked' | 'cancelled'> {
  if (myGen !== playbackGeneration) return 'cancelled';

  const bytes = base64ToUint8Array(audioBase64);
  const audioBufferCopy = bytes.slice().buffer;
  const blob = new Blob([audioBufferCopy], { type: mimeType || 'audio/wav' });
  const objectUrl = URL.createObjectURL(blob);
  activeObjectUrl = objectUrl;

  const audio = getSharedAudioElement();
  if (audio) {
    try {
      audio.muted = false;
      audio.volume = 1.0;
      audio.src = objectUrl;
      audio.onended = () => {
        if (activeObjectUrl === objectUrl) {
          URL.revokeObjectURL(objectUrl);
          activeObjectUrl = null;
        }
        if (myGen === playbackGeneration) onEnd();
      };
      audio.onerror = () => {
        if (activeObjectUrl === objectUrl) {
          URL.revokeObjectURL(objectUrl);
          activeObjectUrl = null;
        }
        if (myGen === playbackGeneration) onEnd();
      };
      await audio.play();
      audioUnlocked = true;
      return 'played';
    } catch {
      // Fall through to AudioContext playback before concluding blocked
      if (activeObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        activeObjectUrl = null;
      }
    }
  }

  // Fallback 1b: Web AudioContext buffer playback
  try {
    const ctx = getAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (myGen !== playbackGeneration) return 'cancelled';
      const decoded = await ctx.decodeAudioData(audioBufferCopy);
      if (myGen !== playbackGeneration) return 'cancelled';
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      activeAudioSource = src;
      src.onended = () => {
        if (activeAudioSource === src) activeAudioSource = null;
        if (myGen === playbackGeneration) onEnd();
      };
      src.start(0);
      return 'played';
    }
  } catch {
    // Autoplay blocked or decode issue
  }

  return 'blocked';
}

export interface SpeakJarvisOptions {
  text?: string | null;
  lang?: 'hi-IN' | 'en-IN';
  persona?: CompanionPersona;
  voiceGender?: VoiceGender;
  token?: string | null;
  onStartSpeaking?: () => void;
  onEnd?: () => void;
  onBlocked?: () => void;
}

/**
 * Speaks JARVIS / AANYA reply using Gemini Hindi/Hinglish TTS (/api/jarvis/tts) first,
 * falling back seamlessly to hardened browser Web Speech API if offline or unauthenticated.
 */
export async function speakJarvisReply(opts: SpeakJarvisOptions): Promise<'played' | 'fallback' | 'blocked' | 'cancelled'> {
  const {
    text,
    lang = 'hi-IN',
    persona = 'jarvis',
    voiceGender = 'female',
    token,
    onStartSpeaking,
    onEnd,
    onBlocked,
  } = opts ?? {};
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    onEnd?.();
    return 'cancelled';
  }

  stopCurrentAudioOnly();
  const myGen = ++playbackGeneration;
  onStartSpeaking?.();

  try {
    const res = await apiRequest<{ audioBase64: string; mimeType: string }>('/api/jarvis/tts', {
      method: 'POST',
      token,
      body: { text: trimmed, lang, persona, voiceGender },
    });

    if (myGen !== playbackGeneration) return 'cancelled';

    if (res.audioBase64) {
      const outcome = await playAudioBase64(res.audioBase64, res.mimeType, myGen, () => onEnd?.());
      if (outcome === 'played' || outcome === 'cancelled') return outcome;
      if (outcome === 'blocked') {
        onBlocked?.();
        onEnd?.();
        return 'blocked';
      }
    }
  } catch {
    if (myGen !== playbackGeneration) return 'cancelled';
    // Fallback to browser SpeechSynthesis (e.g., offline, unauthenticated welcome replay, or TTS quota)
  }

  if (myGen !== playbackGeneration) return 'cancelled';
  const started = speakText(trimmed, lang, () => onEnd?.(), myGen, voiceGender);
  return started ? 'fallback' : 'blocked';
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}
