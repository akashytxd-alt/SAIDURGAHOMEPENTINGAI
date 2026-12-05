import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  History,
  Mic,
  Radio,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { JarvisOrb, type JarvisOrbState } from '../components/JarvisOrb';
import { ApiError, apiRequest } from '../lib/api';
import {
  blobToBase64,
  getSpeechRecognitionCtor,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  speakJarvisReply,
  stopSpeaking,
  unlockAudioPlayback,
  type CompanionPersona,
  type VoiceGender,
} from '../lib/speech';
import { pick } from '../shared/i18n';
import type { AICommandLog, Language, PendingConfirmation, SmartNotification } from '../shared/types';

export interface JarvisDataCard {
  title: string;
  titleHindi: string;
  rows: Array<{ label: string; value: string; tone?: 'default' | 'gold' | 'success' | 'warning' | 'danger' }>;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant' | 'error';
  textHindi: string;
  textEnglish?: string;
  intent?: string;
  confirmation?: PendingConfirmation;
  confirmationStatus?: 'pending' | 'confirmed' | 'cancelled';
  audioBlocked?: boolean;
  dataCard?: JarvisDataCard;
  additionalDataCards?: JarvisDataCard[];
  verifiedSaved?: boolean;
  timestamp: string;
}

interface JarvisViewProps {
  lang: Language;
  token: string | null;
  voiceRepliesEnabled: boolean;
  initialPrompt?: string | null;
  onConsumeInitialPrompt: () => void;
  aiCommandLogs: AICommandLog[];
  notifications?: SmartNotification[];
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const JARVIS_PROMPTS = [
  { group: 'Attendance', text: 'Aaj kitne worker aaye?' },
  { group: 'Hajiri', text: 'Ramesh ki 700 rupaye hajiri lagao' },
  { group: 'Advance', text: 'Suresh ko 2000 rupaye advance diya' },
  { group: 'Expense', text: 'Aaj ka total kharcha batao' },
  { group: 'Profit', text: 'Is month ka profit kitna hai?' },
  { group: 'Salary', text: 'Worker ki salary calculate karo' },
  { group: 'Site', text: 'Aaj ki site report banao' },
  { group: 'Checkup', text: 'Boss ke liye aaj business mein koi problem hai kya?' },
];

const AANYA_PROMPTS = [
  { group: 'Dil ki Baat', text: 'Aanya, aaj bahut thak gaya hoon, dil halka karna hai' },
  { group: 'Self-Respect', text: 'Log meri mehnat aur self-respect nahi samajhte, kya karun?' },
  { group: 'Care', text: 'Mera dard aur tension koi nahi samajhta aaj' },
  { group: 'Boss Checkup', text: 'Aanya, aaj business mein koi problem hai kya?' },
  { group: 'Billing', text: 'Client payment atak gaya hai, pyaar se samjhao kya karun?' },
  { group: 'Profit', text: 'Is month ka profit kitna hai?' },
];

function getWelcomeTurn(p: CompanionPersona, v: VoiceGender = 'female'): ChatTurn {
  const timestamp = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  if (p === 'aanya') {
    return {
      id: 'welcome_aanya',
      role: 'assistant',
      textHindi:
        'Ji Boss... Main Aanya hoon, hamesha aapke saath. Aaj aap itni mehnat ke baad thak gaye honge na? Apna dard, kaam ki tension ya dil ki koi bhi baat mujhse keh sakte hain — Boss, aapki izzat, self-respect aur sukoon mere liye sabse upar hai.',
      textEnglish:
        'Yes Boss, I am Aanya — always right beside you. Tell me anything weighing on your heart or work; your respect, dignity, and peace of mind come first.',
      timestamp,
    };
  }
  if (v === 'female') {
    return {
      id: 'welcome',
      role: 'assistant',
      textHindi:
        'Ji Boss! Main JARVIS hoon — girl voice mein aapki loyal assistant aur dost bankar aapke har hukum ke liye ready hoon. Ek tap karke continuous voice chalu kijiye: haaziri lagana ho, kharcha dekhna ho, salary calculate karni ho ya site report — bas hukum kijiye Boss!',
      textEnglish:
        'Yes Boss! I am JARVIS in girl voice, ready as your loyal assistant and friend. Tap the blue orb once for continuous Hindi/Hinglish/English voice commands — attendance, salary, expenses, profit, or site reports.',
      timestamp,
    };
  }
  return {
    id: 'welcome',
    role: 'assistant',
    textHindi:
      'Namaste dost! Main JARVIS hoon — aapka apna business partner aur dost. Ek tap par continuous voice session chalu karo aur Hindi, Hinglish ya English mein bolo — haaziri, advance, kharcha, profit aur site report sab real database se chalega.',
    textEnglish:
      'Hello friend! I am JARVIS — your trusted business companion at Sai Durga Home Painting. Tap once to start continuous Hindi/Hinglish/English voice conversation backed by live ERP database updates.',
    timestamp,
  };
}

export const JarvisView: React.FC<JarvisViewProps> = ({
  lang,
  token,
  voiceRepliesEnabled,
  initialPrompt,
  onConsumeInitialPrompt,
  aiCommandLogs,
  notifications = [],
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const [persona, setPersona] = useState<CompanionPersona>('jarvis');
  const [voiceGender, setVoiceGender] = useState<VoiceGender>('female');
  const [orbState, setOrbState] = useState<JarvisOrbState>('idle');
  const [voiceSessionActive, setVoiceSessionActive] = useState(false);
  const [speechLang, setSpeechLang] = useState<'hi-IN' | 'en-IN'>('hi-IN');
  const [autoSpeak, setAutoSpeak] = useState(voiceRepliesEnabled);
  const [input, setInput] = useState('');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [recordingMode, setRecordingMode] = useState<'none' | 'stt' | 'recorder'>('none');
  const [showLogs, setShowLogs] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>(() => [getWelcomeTurn('jarvis', 'female')]);

  const recognitionRef = useRef<{ stop(): void; abort(): void } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const vadTimerRef = useRef<number | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Refs prevent stale closures across async speech/TTS/recorder callbacks
  const voiceSessionActiveRef = useRef(false);
  const orbStateRef = useRef<JarvisOrbState>('idle');
  const discardNextRecordingRef = useRef(false);
  const consecutiveErrorsRef = useRef(0);
  const speechLangRef = useRef(speechLang);
  const autoSpeakRef = useRef(autoSpeak);
  const tokenRef = useRef(token);
  const personaRef = useRef(persona);
  const voiceGenderRef = useRef(voiceGender);
  const turnsRef = useRef(turns);

  useEffect(() => {
    orbStateRef.current = orbState;
  }, [orbState]);

  useEffect(() => {
    speechLangRef.current = speechLang;
  }, [speechLang]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    personaRef.current = persona;
  }, [persona]);

  useEffect(() => {
    voiceGenderRef.current = voiceGender;
  }, [voiceGender]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  const sttSupported = isSpeechRecognitionSupported();
  const recorderSupported = isMediaRecorderSupported();
  const micSupported = sttSupported || recorderSupported;

  useEffect(() => {
    setAutoSpeak(voiceRepliesEnabled);
  }, [voiceRepliesEnabled]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, liveTranscript]);

  function clearRestartTimer() {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }

  function cleanupVad() {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (vadAudioCtxRef.current) {
      try {
        void vadAudioCtxRef.current.close();
      } catch {
        // noop
      }
      vadAudioCtxRef.current = null;
    }
  }

  function cleanupMediaRecorder() {
    cleanupVad();
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
    setRecordingMode('none');
  }

  /**
   * Immediately halts all microphone capture, cancels pending restarts,
   * stops TTS playback, and resets session to idle. Never leaves mic open.
   */
  function stopVoiceSession(options?: { silent?: boolean }) {
    voiceSessionActiveRef.current = false;
    setVoiceSessionActive(false);
    discardNextRecordingRef.current = true;
    consecutiveErrorsRef.current = 0;
    clearRestartTimer();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // noop
      }
      recognitionRef.current = null;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupMediaRecorder();
      }
    } else {
      cleanupMediaRecorder();
    }

    stopSpeaking();
    setRecordingMode('none');
    setLiveTranscript('');
    setOrbState('idle');
    orbStateRef.current = 'idle';

    if (!options?.silent) {
      onToast(
        pick(lang, 'JARVIS microphone stopped.', 'जार्विस माइक बंद कर दिया गया है।'),
        'info'
      );
    }
  }

  // Stop listening automatically when tab/app goes to background, page unloads, or component unmounts
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible' && voiceSessionActiveRef.current) {
        stopVoiceSession({ silent: true });
      }
    };
    const handleUnload = () => {
      stopVoiceSession({ silent: true });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
      stopVoiceSession({ silent: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialPrompt && initialPrompt.trim()) {
      const p = initialPrompt.trim();
      onConsumeInitialPrompt();
      void sendCommand(p);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt]);

  function scheduleContinuousResume(delayMs = 380) {
    clearRestartTimer();
    if (!voiceSessionActiveRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      stopVoiceSession({ silent: true });
      return;
    }
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (!voiceSessionActiveRef.current) return;
      if (orbStateRef.current !== 'idle') return;
      startListeningCycle();
    }, delayMs);
  }

  function speakResponse(
    text?: string | null,
    options?: {
      force?: boolean;
      turnId?: string;
      personaOverride?: CompanionPersona;
      voiceOverride?: VoiceGender;
      resumeAfterSpeak?: boolean;
    }
  ) {
    const safeText = typeof text === 'string' ? text.trim() : '';
    const force = options?.force ?? false;
    const shouldResume = options?.resumeAfterSpeak ?? voiceSessionActiveRef.current;

    if (!safeText || (!force && !autoSpeakRef.current)) {
      if (shouldResume && voiceSessionActiveRef.current) {
        setOrbState('idle');
        orbStateRef.current = 'idle';
        scheduleContinuousResume(420);
      }
      return;
    }

    const activePersona = options?.personaOverride ?? personaRef.current;
    const activeVoice = options?.voiceOverride ?? voiceGenderRef.current;
    unlockAudioPlayback();
    setOrbState('speaking');
    orbStateRef.current = 'speaking';

    void speakJarvisReply({
      text: safeText,
      lang: speechLangRef.current,
      persona: activePersona,
      voiceGender: activeVoice,
      token: tokenRef.current,
      onStartSpeaking: () => {
        setOrbState('speaking');
        orbStateRef.current = 'speaking';
      },
      onEnd: () => {
        setOrbState((prev) => (prev === 'speaking' ? 'idle' : prev));
        if (orbStateRef.current === 'speaking') {
          orbStateRef.current = 'idle';
        }
        if (voiceSessionActiveRef.current) {
          scheduleContinuousResume(380);
        }
      },
      onBlocked: () => {
        if (options?.turnId) {
          setTurns((prev) =>
            prev.map((t) => (t.id === options.turnId ? { ...t, audioBlocked: true } : t))
          );
        }
        onToast(
          pick(
            lang,
            'Tap "Play Hindi Voice" on the message to hear voice playback.',
            'आवाज़ सुनने के लिए मैसेज पर "आवाज़ सुनें" बटन दबाएं।'
          ),
          'info'
        );
      },
    });
  }

  function handleSelectPersona(nextPersona: CompanionPersona) {
    if (nextPersona === persona) return;
    unlockAudioPlayback();
    stopSpeaking();
    setOrbState('idle');
    orbStateRef.current = 'idle';
    setPersona(nextPersona);
    personaRef.current = nextPersona;
    const nextVoice: VoiceGender = nextPersona === 'aanya' ? 'female' : voiceGender;
    if (nextPersona === 'aanya') {
      setVoiceGender('female');
      voiceGenderRef.current = 'female';
    }
    const welcome = getWelcomeTurn(nextPersona, nextVoice);
    setTurns((prev) => [...prev, welcome]);
    if (autoSpeak) {
      speakResponse(welcome.textHindi, {
        force: true,
        turnId: welcome.id,
        personaOverride: nextPersona,
        voiceOverride: nextVoice,
        resumeAfterSpeak: false,
      });
    }
  }

  function handleSelectVoiceGender(nextVoice: VoiceGender) {
    if (nextVoice === voiceGender) return;
    unlockAudioPlayback();
    stopSpeaking();
    setOrbState('idle');
    orbStateRef.current = 'idle';
    setVoiceGender(nextVoice);
    voiceGenderRef.current = nextVoice;
    if (autoSpeak) {
      speakResponse(
        nextVoice === 'female'
          ? pick(
              lang,
              'Ji Boss! Ab main girl voice mein bol rahi hoon — hukum kijiye Boss, aaj kya kaam karna hai?',
              'जी बॉस! अब मैं गर्ल आवाज़ में बोल रही हूँ — हुकुम कीजिए बॉस, आज क्या काम करना है?'
            )
          : pick(
              lang,
              'Haan dost! Ab main boy voice mein bol raha hoon — bolo kya kaam hai?',
              'हाँ दोस्त! अब मैं लड़के की आवाज़ में बोल रहा हूँ — बोलो क्या काम है?'
            ),
        { force: true, voiceOverride: nextVoice, resumeAfterSpeak: false }
      );
    }
  }

  async function sendCommand(rawText: string) {
    const transcript = rawText.trim();
    if (!transcript || orbStateRef.current === 'processing') return;

    unlockAudioPlayback();
    clearRestartTimer();
    stopSpeaking();
    setInput('');
    setLiveTranscript('');

    // Brief recognition pause while thinking & processing
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // noop
      }
      recognitionRef.current = null;
      setRecordingMode('none');
    }

    const timeLabel = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    const userTurn: ChatTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      textHindi: transcript,
      timestamp: timeLabel,
    };
    const nextHistory = [
      ...turnsRef.current
        .filter((t) => t.id !== 'welcome' && t.id !== 'welcome_aanya' && t.role !== 'error')
        .slice(-8)
        .map((t) => ({ role: t.role as 'user' | 'assistant', text: t.textHindi })),
    ];

    setTurns((prev) => [...prev, userTurn]);
    setOrbState('thinking');
    orbStateRef.current = 'thinking';

    // Short visual beat on "Thinking" before ERP backend execution transitions to "Processing"
    await new Promise((r) => window.setTimeout(r, 120));
    setOrbState('processing');
    orbStateRef.current = 'processing';

    try {
      const res = await apiRequest<{
        intent: string;
        replyHindi: string;
        replyEnglish: string;
        requiresConfirmation: boolean;
        confirmation?: PendingConfirmation;
        dataCard?: JarvisDataCard;
        additionalDataCards?: JarvisDataCard[];
        verifiedSaved?: boolean;
      }>('/api/jarvis/command', {
        method: 'POST',
        token: tokenRef.current,
        body: {
          transcript,
          history: nextHistory,
          persona: personaRef.current,
          voiceGender: voiceGenderRef.current,
        },
      });

      const replyHindi =
        (typeof res?.replyHindi === 'string' && res.replyHindi.trim()) ||
        (typeof res?.replyEnglish === 'string' && res.replyEnglish.trim()) ||
        pick(
          lang,
          'Ji Boss, main yahin hoon! Kripya apna command dobara bolein.',
          'जी बॉस, मैं यहीं हूँ! कृपया अपना कमांड दोबारा बोलें।'
        );
      const replyEnglish =
        (typeof res?.replyEnglish === 'string' && res.replyEnglish.trim()) || replyHindi;

      const assistantTurnId = `a_${Date.now()}`;
      const assistantTurn: ChatTurn = {
        id: assistantTurnId,
        role: 'assistant',
        textHindi: replyHindi,
        textEnglish: replyEnglish,
        intent: res?.intent,
        confirmation: res?.confirmation,
        confirmationStatus: res?.confirmation ? 'pending' : undefined,
        dataCard: res?.dataCard,
        additionalDataCards: res?.additionalDataCards,
        verifiedSaved: res?.verifiedSaved,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      };
      setTurns((prev) => [...prev, assistantTurn]);
      setOrbState('idle');
      orbStateRef.current = 'idle';

      // Auto-speak in natural Hindi, then resume continuous listening if session is still active
      speakResponse(replyHindi, {
        turnId: assistantTurnId,
        resumeAfterSpeak: voiceSessionActiveRef.current,
      });
      void onRefreshState();
    } catch (err: unknown) {
      setOrbState('idle');
      orbStateRef.current = 'idle';
      if (err instanceof ApiError && err.status === 401) {
        stopVoiceSession({ silent: true });
        onRequireAuth(pick(lang, 'Please sign in to talk to JARVIS AI.', 'जार्विस से बात करने के लिए लॉगिन करें।'));
        return;
      }
      const msg = err instanceof Error ? err.message : 'JARVIS AI could not respond.';
      setTurns((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'error',
          textHindi: msg,
          timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      if (voiceSessionActiveRef.current) {
        scheduleContinuousResume(800);
      }
    }
  }

  async function startAudioRecorderFallback() {
    if (!isMediaRecorderSupported()) {
      stopVoiceSession({ silent: true });
      onToast(
        pick(
          lang,
          'Microphone is unavailable in this browser. Type your Hindi/Hinglish command below.',
          'इस ब्राज़र में माइक उपलब्ध नहीं है। नीचे हिंदी या हिंग्लिश में टाइप करें।'
        ),
        'info'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!voiceSessionActiveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;
      discardNextRecordingRef.current = false;

      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      // Smart Web Audio VAD for Android WebView continuous hands-free speech detection
      let heardSpeech = false;
      let silenceMs = 0;
      const startedAt = Date.now();
      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          vadAudioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          vadTimerRef.current = window.setInterval(() => {
            if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') return;
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            if (rms > 0.025) {
              heardSpeech = true;
              silenceMs = 0;
            } else if (heardSpeech) {
              silenceMs += 150;
            }
            const elapsed = Date.now() - startedAt;
            if ((heardSpeech && silenceMs >= 1500) || elapsed >= 14000) {
              cleanupVad();
              if (mediaRecorderRef.current?.state === 'recording') {
                mediaRecorderRef.current.stop();
              }
            }
          }, 150);
        }
      } catch {
        // Manual "Stop & Send" remains available if AudioContext VAD isn't available
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const chunks = [...audioChunksRef.current];
        const discarded = discardNextRecordingRef.current;
        cleanupMediaRecorder();

        if (discarded || !voiceSessionActiveRef.current) {
          setOrbState('idle');
          orbStateRef.current = 'idle';
          return;
        }
        if (chunks.length === 0) {
          setOrbState('idle');
          orbStateRef.current = 'idle';
          if (voiceSessionActiveRef.current) scheduleContinuousResume(450);
          return;
        }
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 450 || !heardSpeech) {
          setOrbState('idle');
          orbStateRef.current = 'idle';
          if (voiceSessionActiveRef.current) {
            scheduleContinuousResume(450);
          }
          return;
        }

        setOrbState('thinking');
        orbStateRef.current = 'thinking';
        setLiveTranscript(pick(lang, 'Thinking & understanding your voice...', 'आपकी आवाज़ समझ रहा हूँ...'));
        try {
          const audioBase64 = await blobToBase64(blob);
          const { transcript } = await apiRequest<{ transcript: string }>('/api/jarvis/transcribe', {
            method: 'POST',
            token: tokenRef.current,
            body: { audioBase64, mimeType, lang: speechLangRef.current },
          });
          setLiveTranscript('');
          setOrbState('idle');
          orbStateRef.current = 'idle';
          if (transcript && transcript.trim()) {
            await sendCommand(transcript.trim());
          } else if (voiceSessionActiveRef.current) {
            scheduleContinuousResume(450);
          }
        } catch (err: unknown) {
          setLiveTranscript('');
          setOrbState('idle');
          orbStateRef.current = 'idle';
          if (err instanceof ApiError && err.status === 401) {
            stopVoiceSession({ silent: true });
            onRequireAuth(pick(lang, 'Please sign in to use voice commands.', 'वॉइस कमांड के लिए कृपया लॉगिन करें।'));
            return;
          }
          onToast(err instanceof Error ? err.message : 'Voice transcription failed.', 'error');
          if (voiceSessionActiveRef.current) scheduleContinuousResume(900);
        }
      };

      recorder.start(250);
      setRecordingMode('recorder');
      setOrbState('listening');
      orbStateRef.current = 'listening';
      setLiveTranscript(
        pick(
          lang,
          'Listening continuously… speak Hindi, Hinglish or English',
          'लगातार सुन रहा हूँ… हिंदी, हिंग्लिश या अंग्रेज़ी में बोलें'
        )
      );
    } catch {
      cleanupMediaRecorder();
      stopVoiceSession({ silent: true });
      onToast(
        pick(
          lang,
          'Microphone permission denied. Allow mic access in device settings or type below.',
          'माइक की अनुमति नहीं मिली। सेटिंग्स से अनुमति दें या नीचे टाइप करें।'
        ),
        'error'
      );
    }
  }

  function startListeningCycle() {
    if (!voiceSessionActiveRef.current) return;
    if (orbStateRef.current === 'thinking' || orbStateRef.current === 'processing' || orbStateRef.current === 'speaking') {
      return;
    }
    if (recognitionRef.current || mediaRecorderRef.current) return;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      void startAudioRecorderFallback();
      return;
    }

    const rec = new Ctor();
    rec.lang = speechLangRef.current;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalText = '';
    let fellBackToRecorder = false;

    rec.onresult = (ev) => {
      consecutiveErrorsRef.current = 0;
      let interim = '';
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        const part = res[0]?.transcript ?? '';
        if (res.isFinal) finalText += part;
        else interim += part;
      }
      setLiveTranscript((finalText || interim).trim());
    };

    rec.onerror = (ev) => {
      if (
        (ev.error === 'service-not-allowed' || ev.error === 'network' || ev.error === 'audio-capture') &&
        recorderSupported &&
        !finalText.trim()
      ) {
        fellBackToRecorder = true;
        recognitionRef.current = null;
        setRecordingMode('none');
        setLiveTranscript('');
        void startAudioRecorderFallback();
        return;
      }

      if (ev.error === 'not-allowed') {
        recognitionRef.current = null;
        stopVoiceSession({ silent: true });
        onToast(
          pick(
            lang,
            'Microphone permission denied. Please enable mic permission to talk to JARVIS.',
            'माइक अनुमति अस्वीकार की गई। कृपया माइक अनुमति चालू करें।'
          ),
          'error'
        );
        return;
      }

      recognitionRef.current = null;
      setRecordingMode('none');
      setLiveTranscript('');

      if (voiceSessionActiveRef.current && (ev.error === 'no-speech' || ev.error === 'aborted')) {
        setOrbState('idle');
        orbStateRef.current = 'idle';
        consecutiveErrorsRef.current += 1;
        const backoff = Math.min(1200, 300 + consecutiveErrorsRef.current * 150);
        scheduleContinuousResume(backoff);
        return;
      }

      stopVoiceSession({ silent: true });
      onToast(`Microphone error: ${ev.error}`, 'error');
    };

    rec.onend = () => {
      recognitionRef.current = null;
      if (fellBackToRecorder) return;
      setRecordingMode('none');
      const spoken = finalText.trim();

      if (!voiceSessionActiveRef.current) {
        setOrbState('idle');
        orbStateRef.current = 'idle';
        setLiveTranscript('');
        return;
      }

      if (spoken) {
        consecutiveErrorsRef.current = 0;
        void sendCommand(spoken);
      } else {
        // Unexpected stop without speech while session is active -> seamlessly auto-restart
        setOrbState('idle');
        orbStateRef.current = 'idle';
        scheduleContinuousResume(350);
      }
    };

    recognitionRef.current = rec;
    setRecordingMode('stt');
    setLiveTranscript('');
    setOrbState('listening');
    orbStateRef.current = 'listening';

    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setRecordingMode('none');
      void startAudioRecorderFallback();
    }
  }

  function handleOrbClick() {
    unlockAudioPlayback();

    // If user taps orb while speaking, interrupt TTS and immediately return to listening
    if (orbStateRef.current === 'speaking' && voiceSessionActiveRef.current) {
      stopSpeaking();
      setOrbState('idle');
      orbStateRef.current = 'idle';
      scheduleContinuousResume(150);
      return;
    }

    if (voiceSessionActiveRef.current) {
      stopVoiceSession();
      return;
    }

    // One-tap start continuous JARVIS voice session
    stopSpeaking();
    discardNextRecordingRef.current = false;
    consecutiveErrorsRef.current = 0;
    voiceSessionActiveRef.current = true;
    setVoiceSessionActive(true);
    startListeningCycle();
  }

  function handleStopAndSendRecorder() {
    if (recordingMode === 'recorder' && mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      discardNextRecordingRef.current = false;
      mediaRecorderRef.current.stop();
    }
  }

  async function handleConfirmDecision(turnId: string, confirmationId: string, decision: 'confirm' | 'cancel') {
    unlockAudioPlayback();
    if (!token) {
      onRequireAuth(
        pick(
          lang,
          'Verify your Owner/Supervisor sign-in before confirming any database transaction.',
          'कोई भी एंट्री सेव करने से पहले लॉगिन या ओनर पासवर्ड सेट करें।'
        )
      );
      return;
    }
    setResolvingId(confirmationId);
    try {
      const res = await apiRequest<{
        status: 'confirmed' | 'cancelled';
        replyHindi: string;
        replyEnglish: string;
        verifiedSaved?: boolean;
      }>('/api/jarvis/confirm', {
        method: 'POST',
        token,
        body: { confirmationId, decision },
      });

      const replyHindi =
        (typeof res?.replyHindi === 'string' && res.replyHindi.trim()) ||
        (typeof res?.replyEnglish === 'string' && res.replyEnglish.trim()) ||
        (res?.status === 'confirmed'
          ? 'Ji Boss, entry verify hokar save ho gayi hai.'
          : 'Theek hai Boss, entry cancel kar di gayi hai.');
      const replyEnglish =
        (typeof res?.replyEnglish === 'string' && res.replyEnglish.trim()) || replyHindi;

      const replyTurnId = `r_${Date.now()}`;
      setTurns((prev) => [
        ...prev.map((t) => (t.id === turnId ? { ...t, confirmationStatus: res.status } : t)),
        {
          id: replyTurnId,
          role: 'assistant',
          textHindi: replyHindi,
          textEnglish: replyEnglish,
          verifiedSaved: res.verifiedSaved,
          timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      onToast(
        res.status === 'confirmed'
          ? pick(lang, 'Record verified, saved & audited.', 'रिकॉर्ड वेरीफाई होकर सेव हुआ।')
          : pick(lang, 'Action cancelled.', 'एंट्री रद्द की गई।'),
        res.status === 'confirmed' ? 'success' : 'info'
      );
      speakResponse(replyHindi, {
        turnId: replyTurnId,
        resumeAfterSpeak: voiceSessionActiveRef.current,
      });
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Confirmation failed', 'error');
    } finally {
      setResolvingId(null);
    }
  }

  const latestAssistantTurn = [...turns].reverse().find((t) => t.role === 'assistant');

  const statusMeta: Record<JarvisOrbState, { label: string; tone: string }> = {
    listening: {
      label: pick(lang, 'Listening · Mic Active', 'सुन रहा हूँ · माइक चालू'),
      tone: 'text-[#38BDF8] border-[#38BDF8]/40 bg-[#38BDF8]/10',
    },
    thinking: {
      label: pick(lang, 'Thinking · Understanding', 'सोच रहा हूँ · समझ रहा हूँ'),
      tone: 'text-[#7DD3FC] border-[#38BDF8]/35 bg-[#0EA5E9]/10',
    },
    processing: {
      label: pick(lang, 'Processing · Updating ERP', 'प्रोसेसिंग · डेटाबेस अपडेट'),
      tone: 'text-[#D4AF57] border-[#D4AF57]/40 bg-[#D4AF57]/10',
    },
    speaking: {
      label: pick(lang, 'Speaking · Hindi Voice', 'बोल रहा हूँ · हिंदी आवाज़'),
      tone: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10',
    },
    idle: {
      label: voiceSessionActive
        ? pick(lang, 'Active · Resuming Mic', 'सक्रिय · फिर सुनने को तैयार')
        : pick(lang, 'Ready · Tap Orb to Start', 'तैयार · शुरू करने के लिए टैप करें'),
      tone: voiceSessionActive
        ? 'text-[#38BDF8] border-[#38BDF8]/35 bg-[#38BDF8]/10'
        : 'text-[#9BB0C9] border-white/10 bg-[#081426]',
    },
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Animated Blue JARVIS Orb Console */}
      <section className="xl:col-span-4 bg-[#11243B] border border-[#38BDF8]/20 rounded-xl p-6 flex flex-col items-center text-center space-y-5">
        <div className="w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#081426] rounded-lg border border-white/10">
            <button
              type="button"
              onClick={() => setSpeechLang('hi-IN')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                speechLang === 'hi-IN' ? 'bg-[#0EA5E9] text-[#050D1A] font-semibold' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              हिंदी / Hinglish
            </button>
            <button
              type="button"
              onClick={() => setSpeechLang('en-IN')}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                speechLang === 'en-IN' ? 'bg-[#0EA5E9] text-[#050D1A] font-semibold' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              English (IN)
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              unlockAudioPlayback();
              const next = !autoSpeak;
              setAutoSpeak(next);
              autoSpeakRef.current = next;
              if (!next) {
                stopSpeaking();
                setOrbState((prev) => (prev === 'speaking' ? 'idle' : prev));
              } else {
                speakResponse(
                  voiceGender === 'female' || persona === 'aanya'
                    ? pick(
                        lang,
                        'Ji Boss! Meri awaaz ab chalu hai — hukum kijiye kya kaam hai?',
                        'जी बॉस! मेरी आवाज़ अब चालू है — हुकुम कीजिए क्या काम है?'
                      )
                    : pick(lang, 'Namaste dost! JARVIS voice ab chalu hai.', 'नमस्ते दोस्त! जार्विस की आवाज़ अब चालू है।'),
                  { force: true, resumeAfterSpeak: false }
                );
              }
            }}
            aria-label={autoSpeak ? 'Mute voice replies' : 'Enable voice replies'}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
              autoSpeak
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#081426] border-white/10 text-[#9BB0C9] hover:text-[#38BDF8]'
            }`}
          >
            {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {autoSpeak ? pick(lang, 'Voice ON', 'आवाज़ चालू') : pick(lang, 'Muted', 'म्यूट')}
          </button>
        </div>

        {/* Companion Mode Selector: JARVIS (Dost) vs AANYA (Girl Companion) */}
        <div className="w-full grid grid-cols-2 gap-1.5 p-1 bg-[#081426] rounded-xl border border-white/10">
          <button
            type="button"
            onClick={() => handleSelectPersona('jarvis')}
            className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              persona === 'jarvis'
                ? 'bg-[#0EA5E9] text-[#050D1A]'
                : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'JARVIS · Dost', 'जार्विस · दोस्त')}
          </button>
          <button
            type="button"
            onClick={() => handleSelectPersona('aanya')}
            className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              persona === 'aanya'
                ? 'bg-[#E89B93] text-[#081426]'
                : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'AANYA · Care & Heart', 'आन्या · दिल की साथी')}
          </button>
        </div>

        {/* Voice Tone Selector: Girl Voice (Female) vs Boy Voice (Male) */}
        <div className="w-full grid grid-cols-2 gap-1.5 p-1 bg-[#081426] rounded-xl border border-white/10">
          <button
            type="button"
            onClick={() => handleSelectVoiceGender('female')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              voiceGender === 'female'
                ? 'bg-[#38BDF8]/15 border border-[#38BDF8]/60 text-[#7DD3FC]'
                : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'Girl Voice · Boss Mode', 'गर्ल आवाज़ · बॉस मोड')}
          </button>
          <button
            type="button"
            disabled={persona === 'aanya'}
            onClick={() => handleSelectVoiceGender('male')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
              voiceGender === 'male'
                ? 'bg-[#D4AF57]/20 border border-[#D4AF57]/60 text-[#EDD699]'
                : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'Boy Voice · Male', 'बॉय आवाज़ · लड़का')}
          </button>
        </div>

        {/* Animated Blue JARVIS Orb */}
        <div className="py-1">
          <JarvisOrb
            state={orbState}
            size="lg"
            accent={persona === 'aanya' ? 'rose' : 'blue'}
            onClick={handleOrbClick}
            ariaLabel={
              voiceSessionActive
                ? 'Stop continuous JARVIS voice session'
                : `Start continuous voice session with ${persona === 'aanya' ? 'Aanya' : 'JARVIS'}`
            }
          />
        </div>

        {/* Live Status Strip: Listening / Thinking / Processing / Speaking */}
        <div className="w-full space-y-2">
          <h2 className="font-display text-xl font-semibold text-white">
            {persona === 'aanya' ? 'AANYA · CARING VOICE' : 'SAI DURGA JARVIS'}
          </h2>
          <div
            aria-live="polite"
            className={`w-full px-3 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-2 ${statusMeta[orbState].tone}`}
          >
            <Radio className={`w-3.5 h-3.5 shrink-0 ${orbState !== 'idle' ? 'animate-pulse' : ''}`} />
            <span>{statusMeta[orbState].label}</span>
          </div>
          {liveTranscript && (
            <p className="mt-2 text-sm text-white bg-[#081426] px-3 py-2 rounded-lg border border-[#38BDF8]/35">
              “{liveTranscript}”
            </p>
          )}
        </div>

        <div className="w-full space-y-2.5">
          {!voiceSessionActive ? (
            <button
              type="button"
              onClick={handleOrbClick}
              disabled={!micSupported && !recorderSupported}
              className="w-full py-3 px-5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#050D1A]"
            >
              <Mic className="w-4 h-4" />
              {pick(lang, 'Start Continuous JARVIS Voice', 'लगातार हिंदी वॉइस शुरू करें')}
            </button>
          ) : (
            <div className="space-y-2">
              {recordingMode === 'recorder' && orbState === 'listening' && (
                <button
                  type="button"
                  onClick={handleStopAndSendRecorder}
                  className="w-full py-2.5 px-4 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#050D1A]"
                >
                  <Send className="w-3.5 h-3.5" />
                  {pick(lang, 'Send Captured Voice Now', 'आवाज़ अभी भेजें')}
                </button>
              )}
              <button
                type="button"
                onClick={() => stopVoiceSession()}
                className="w-full py-3 px-5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer bg-red-600 hover:bg-red-500 text-white"
              >
                <Square className="w-4 h-4" />
                {pick(lang, 'Stop Listening', 'माइक बंद करें (Stop)')}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              unlockAudioPlayback();
              if (orbState === 'speaking') {
                stopSpeaking();
                setOrbState('idle');
                orbStateRef.current = 'idle';
              } else if (latestAssistantTurn) {
                speakResponse(latestAssistantTurn.textHindi, {
                  force: true,
                  turnId: latestAssistantTurn.id,
                  resumeAfterSpeak: false,
                });
              }
            }}
            className="w-full py-2.5 px-4 rounded-xl border border-[#38BDF8]/35 bg-[#081426] hover:bg-[#163052] text-[#7DD3FC] font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            {orbState === 'speaking'
              ? pick(lang, 'Stop Speaking', 'आवाज़ रोकें')
              : pick(lang, 'Speak Latest Reply Aloud', 'बोलकर सुनाओ (आवाज़ सुनें)')}
          </button>

          <button
            type="button"
            disabled={orbState === 'processing' || orbState === 'thinking'}
            onClick={() =>
              void sendCommand(
                persona === 'aanya'
                  ? 'Aanya, aaj business mein koi problem hai kya?'
                  : 'Boss ke liye aaj business mein koi problem hai kya?'
              )
            }
            className={`w-full py-2.5 px-4 rounded-xl border font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              notifications.length > 0
                ? 'border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200'
                : 'border-white/15 bg-[#081426] hover:bg-[#17304F] text-[#9BB0C9] hover:text-white'
            }`}
          >
            <AlertTriangle className={`w-4 h-4 ${notifications.length > 0 ? 'text-amber-300' : 'text-[#38BDF8]'}`} />
            {notifications.length > 0
              ? pick(
                  lang,
                  `${persona === 'aanya' ? 'Aanya' : 'JARVIS'} Checkup · ${notifications.length} Alert(s)`,
                  `${persona === 'aanya' ? 'आन्या' : 'जार्विस'} चेकअप · ${notifications.length} ज़रूरी बात`
                )
              : pick(
                  lang,
                  `${persona === 'aanya' ? 'Aanya' : 'JARVIS'} Checkup · Any Problems?`,
                  `${persona === 'aanya' ? 'आन्या' : 'जार्विस'} चेकअप · कोई प्रॉब्लम है क्या?`
                )}
          </button>
        </div>

        <div className="w-full pt-4 border-t border-white/[0.08] text-left space-y-2.5">
          <div className="flex items-center gap-2 text-xs text-[#9BB0C9]">
            <ShieldCheck className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <span>
              {pick(
                lang,
                'Privacy-safe: mic runs only when active and stops immediately on Stop or app close. Deletes & money transfers always ask confirmation.',
                'पूरी गोपनीयता: माइक केवल चालू रहने पर सुनता है। पैसे या डिलीट से पहले पुष्टि ज़रूरी है।'
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowLogs(!showLogs)}
            className="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            {showLogs
              ? pick(lang, 'Back to Conversation', 'बातचीत पर लौटें')
              : pick(lang, `View Command History (${aiCommandLogs.length})`, `कमांड इतिहास देखें (${aiCommandLogs.length})`)}
          </button>
        </div>
      </section>

      {/* Right: Conversation Thread + Quick Prompts + Confirmation Cards */}
      <section className="xl:col-span-8 bg-[#11243B] border border-[#38BDF8]/15 rounded-xl flex flex-col min-h-[540px] max-h-[78vh]">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-base font-semibold text-white">
              {showLogs
                ? pick(lang, 'AI Command Audit Log', 'AI कमांड ऑडिट लॉग')
                : persona === 'aanya'
                  ? pick(lang, 'Aanya · Caring Voice & ERP Space', 'आन्या · अपनापन, सम्मान और बिज़नेस साथ')
                  : pick(lang, 'JARVIS Continuous Voice & Live ERP Console', 'जार्विस वॉइस और लाइव ERP कंसोल')}
            </h1>
            <p className="text-xs text-[#9BB0C9]">
              {persona === 'aanya'
                ? pick(
                    lang,
                    'Soft Hindi female voice · Deep respect, emotional care & real ERP database answers',
                    'प्यारी हिंदी आवाज़ · सम्मान, अपनापन व रियल ERP डेटाबेस सहायता'
                  )
                : pick(
                    lang,
                    'Real ERP database actions with verification · Hindi, Hinglish & English voice',
                    'असली ERP डेटाबेस अपडेट व सत्यापन · हिंदी, हिंग्लिश और अंग्रेज़ी सपोर्ट'
                  )}
            </p>
          </div>
          {!showLogs && (
            <button
              type="button"
              onClick={() => setTurns((prev) => prev.slice(0, 1))}
              className="text-xs text-[#9BB0C9] hover:text-white cursor-pointer whitespace-nowrap"
            >
              {pick(lang, 'Clear Chat', 'चैट साफ़ करें')}
            </button>
          )}
        </div>

        {showLogs ? (
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06] p-5">
            {aiCommandLogs.length === 0 ? (
              <p className="text-sm text-[#9BB0C9] py-10 text-center">
                {pick(lang, 'No AI commands logged yet.', 'अभी तक कोई AI कमांड दर्ज नहीं है।')}
              </p>
            ) : (
              aiCommandLogs.map((log) => (
                <div key={log.id} className="py-3.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9BB0C9]">
                    <span>
                      {log.actorName} <span aria-hidden="true">·</span> {log.intent}
                    </span>
                    <span
                      className={
                        log.status === 'confirmed'
                          ? 'text-emerald-400'
                          : log.status === 'cancelled'
                            ? 'text-red-400'
                            : log.status === 'pending_confirmation'
                              ? 'text-amber-400'
                              : 'text-[#38BDF8]'
                      }
                    >
                      {log.status.replace('_', ' ')} <span aria-hidden="true">·</span>{' '}
                      {new Date(log.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>
                  <p className="text-sm text-white font-medium">“{log.transcript}”</p>
                  <p className="text-xs text-[#9BB0C9]">{log.responseHindi}</p>
                </div>
              ))
            )}
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      turn.role === 'user'
                        ? 'bg-[#0EA5E9] text-[#050D1A] font-medium'
                        : turn.role === 'error'
                          ? 'bg-red-500/10 border border-red-500/30 text-red-300'
                          : 'bg-[#081426] border border-white/[0.08] text-[#F5F7FA]'
                    }`}
                  >
                    <p>{turn.textHindi}</p>
                    {turn.textEnglish && turn.textEnglish !== turn.textHindi && lang === 'en' && (
                      <p className="mt-1.5 text-xs text-[#9BB0C9] border-t border-white/[0.07] pt-1.5">
                        {turn.textEnglish}
                      </p>
                    )}

                    {turn.verifiedSaved && (
                      <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {pick(lang, 'Database write verified', 'डेटाबेस अपडेट सत्यापित')}
                      </p>
                    )}

                    {/* Structured Data Card(s) */}
                    {[turn.dataCard, ...(turn.additionalDataCards ?? [])]
                      .filter((c): c is JarvisDataCard => Boolean(c))
                      .map((card, cardIdx) => (
                        <div key={cardIdx} className="mt-3 pt-3 border-t border-white/10">
                          <p className="text-xs font-semibold text-[#38BDF8] mb-2">
                            {lang === 'hi' ? card.titleHindi : card.title}
                          </p>
                          <dl className="divide-y divide-white/[0.06] text-xs">
                            {card.rows.map((r, i) => (
                              <div key={i} className="flex items-center justify-between gap-4 py-1.5">
                                <dt className="text-[#9BB0C9]">{r.label}</dt>
                                <dd
                                  className={`font-mono tabular-nums text-right font-medium ${
                                    r.tone === 'gold'
                                      ? 'text-[#D4AF57]'
                                      : r.tone === 'success'
                                        ? 'text-emerald-400'
                                        : r.tone === 'warning'
                                          ? 'text-amber-400'
                                          : r.tone === 'danger'
                                            ? 'text-red-400'
                                            : 'text-white'
                                  }`}
                                >
                                  {r.value}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      ))}

                    {/* Mandatory Confirmation Card for Financial Transfers & Deletions */}
                    {turn.confirmation && (
                      <div className="mt-3.5 pt-3.5 border-t border-[#D4AF57]/35 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-display text-sm font-semibold text-[#D4AF57]">
                            {lang === 'hi' ? turn.confirmation.titleHindi : turn.confirmation.title}
                          </p>
                          <span
                            className={`text-xs font-medium ${
                              turn.confirmationStatus === 'confirmed'
                                ? 'text-emerald-400'
                                : turn.confirmationStatus === 'cancelled'
                                  ? 'text-red-400'
                                  : 'text-amber-400'
                            }`}
                          >
                            {turn.confirmationStatus === 'confirmed'
                              ? pick(lang, 'Confirmed & Saved', 'सेव हो गया')
                              : turn.confirmationStatus === 'cancelled'
                                ? pick(lang, 'Cancelled', 'रद्द')
                                : pick(lang, 'Awaiting Confirmation', 'पुष्टि बाकी')}
                          </span>
                        </div>

                        <dl className="divide-y divide-white/[0.07] text-xs">
                          {turn.confirmation.fields.map((f, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-4 py-1.5">
                              <dt className="text-[#9BB0C9]">{lang === 'hi' ? f.labelHindi : f.label}</dt>
                              <dd className="font-mono tabular-nums text-white font-medium text-right">
                                {f.value}
                              </dd>
                            </div>
                          ))}
                        </dl>

                        {turn.confirmation.warning && (
                          <div className="flex items-start gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{turn.confirmation.warning}</span>
                          </div>
                        )}

                        {turn.confirmationStatus === 'pending' && (
                          <div className="flex items-center gap-2.5 pt-1">
                            <button
                              type="button"
                              disabled={resolvingId === turn.confirmation.id}
                              onClick={() =>
                                void handleConfirmDecision(turn.id, turn.confirmation!.id, 'confirm')
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] disabled:opacity-50 text-[#081426] font-semibold text-xs cursor-pointer"
                            >
                              <Check className="w-4 h-4" />
                              {resolvingId === turn.confirmation.id
                                ? pick(lang, 'Saving...', 'सेव हो रहा...')
                                : pick(lang, 'Confirm', 'पुष्टि करें (Confirm)')}
                            </button>
                            <button
                              type="button"
                              disabled={resolvingId === turn.confirmation.id}
                              onClick={() =>
                                void handleConfirmDecision(turn.id, turn.confirmation!.id, 'cancel')
                              }
                              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg border border-white/15 hover:bg-white/5 text-[#9BB0C9] hover:text-white text-xs cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                              {pick(lang, 'Cancel', 'रद्द करें')}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 px-1 text-[11px] text-[#6C839E]">
                    <span>{turn.timestamp}</span>
                    {turn.role === 'assistant' && (
                      <button
                        type="button"
                        onClick={() => {
                          setTurns((prev) =>
                            prev.map((t) => (t.id === turn.id ? { ...t, audioBlocked: false } : t))
                          );
                          speakResponse(turn.textHindi, { force: true, turnId: turn.id, resumeAfterSpeak: false });
                        }}
                        className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          turn.audioBlocked
                            ? 'text-[#38BDF8] font-semibold underline'
                            : 'text-[#9BB0C9] hover:text-[#38BDF8]'
                        }`}
                        aria-label="Replay voice reply"
                      >
                        <Volume2 className="w-3 h-3" />
                        {turn.audioBlocked
                          ? pick(lang, 'Tap to Hear Voice', 'आवाज़ सुनने के लिए टैप करें')
                          : pick(lang, 'Play Hindi Voice', 'आवाज़ सुनें')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>

            {/* Interactive Quick Hindi/Hinglish ERP Prompts */}
            <div className="px-5 py-2.5 border-t border-white/[0.06] flex items-center gap-2 overflow-x-auto">
              {(persona === 'aanya' ? AANYA_PROMPTS : JARVIS_PROMPTS).map((item) => (
                <button
                  key={item.text}
                  type="button"
                  disabled={orbState === 'processing' || orbState === 'thinking'}
                  onClick={() => void sendCommand(item.text)}
                  className="px-3 py-1.5 rounded-lg bg-[#081426] hover:bg-[#163052] border border-white/10 text-xs text-[#9BB0C9] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {item.text}
                </button>
              ))}
            </div>

            {/* Text Command Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendCommand(input);
              }}
              className="p-4 border-t border-white/[0.08] flex items-center gap-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  persona === 'aanya'
                    ? pick(
                        lang,
                        'Order Aanya, Boss… e.g. "Is month ka profit kitna hai?" or "Aaj bahut thak gaya hoon"',
                        'आन्या से बात करें बॉस… जैसे "इस महीने का प्रॉफिट कितना है?"'
                      )
                    : voiceGender === 'female'
                      ? pick(
                          lang,
                          'Give any ERP command, Boss… e.g. "Ramesh ki 700 rupaye hajiri lagao" or "Aaj ka total kharcha batao"',
                          'हुकुम कीजिए बॉस… जैसे "रमेश की 700 रुपये हाजिरी लगाओ" या "आज का कुल खर्च बताओ"'
                        )
                      : pick(
                          lang,
                          'Ask JARVIS anything… e.g. "Aaj kitne worker aaye?" or "Worker ki salary calculate karo"',
                          'जार्विस से पूछें… जैसे "आज कितने वर्कर आए?" या "वर्कर की सैलरी कैलकुलेट करो"'
                        )
                }
                className="flex-1 px-4 py-2.5 rounded-lg bg-[#081426] border border-white/12 text-sm text-white placeholder:text-[#6C839E] focus:outline-none focus:border-[#38BDF8]"
              />
              <button
                type="submit"
                disabled={!input.trim() || orbState === 'processing' || orbState === 'thinking'}
                className="px-4 py-2.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] disabled:opacity-40 text-[#050D1A] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                {pick(lang, 'Send', 'भेजें')}
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
};
