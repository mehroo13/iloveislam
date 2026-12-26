'use client';

/**
 * app/hifz/components/RecitationCoach.tsx — the Hifz recitation coach,
 * rebuilt 2026-11-27 as ONE simple white screen, one ayah at a time.
 *
 * One job: Listen first, hide the words, recite with the mic, see which
 * words were right. No scope pickers, no reciter picker, no history
 * list, no teacher note, no green buttons — the only green left is a
 * word turning green when you say it right (red when you miss it).
 *
 * ENGINE: Tilawa (`@tilawa/core`, MIT, on-device) via
 * app/hifz/lib/tilawa.ts — reused exactly as-is. Audio is processed
 * on-device and never uploaded. The engine pre-warms in the background
 * after mount (mic round 2, Job 1 — it used to load only after the mic
 * was tapped); the model still downloads on first use.
 *
 * FEEDBACK HONESTY: word accuracy only, never tajweed, never a
 * percentage grade — the result is a count ("17 of 19 words right").
 * A word the tracker never observed is "not heard", never a confident
 * "wrong". Only a checker-CONFIRMED wrong word is labelled wrong.
 *
 * PERSISTENCE (kept): every finished take still calls recordCoachSession
 * and still saves its mistakes (the mistakes overview and My Progress
 * depend on them). Only the history LIST UI is gone. A peek still
 * counts as a mistake in scoring (markAttempt 'peek', allCorrect false)
 * — that rule is unchanged.
 *
 * Props keep the old shape so the surah page (SurahClient) keeps
 * compiling: it passes the whole surah's ayahs and the coach works
 * one ayah at a time from initialAyahIndex. Scope (range / whole
 * surah) no longer applies — a range is just tapping Next ayah.
 * The /hifz/recite screen passes a single-ayah array and drives Next
 * itself via onNextAyah.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AUDIO_BASE, RECITERS, TRANSLATIONS, groupByLanguage, reciterName, translationLangDir, translationLangTag, translationName } from '../../quran/lib';
import { playDroppedFeedback, playMistakeFeedback } from '../lib/sounds';
import {
  addMistake,
  loadMistakes,
  loadProgress,
  loadSettings,
  markAttempt,
  markMistakesCorrected,
  recordMinutes,
  recordTypeActivity,
  saveMistakes,
  saveProgress,
  saveSettings,
  type HifzSettings,
  type MistakeType,
} from '../progress';
import { readListenSpeed } from '../lib/listen-speed';
import { isNonSpokenToken, normalizeArabic, splitWords } from '../lib/alignment';
import {
  alignWordLists,
  isExactSegment,
  refAndDisplayLists,
  segmentForSpokenRank,
  type WordAlignment,
} from '../lib/word-numbering';
import { useT } from '../lib/i18n';
import { AdaptiveVad } from '../lib/vad';
import { MicMonitor } from '../lib/mic-monitor';
import { encodeWavPcm16 } from '../lib/pcm-wav';
import { micProblemForError, micStartError, micProblemMessage, startMicWithOneRetry } from '../lib/mic-permission';
import { saveSessionAudio } from '../lib/store';
import { recordCoachSession } from '../lib/session-records';
import { recordingFileName, type SharedRecording } from './ShareAudio';
import MicLiveFeedback from './MicLiveFeedback';
import { StudioBar, readStudioPrefs, readWeakBook, WEAK_BOOK_KEY } from './RecitationStudio';
import { rememberTake } from '../lib/recitation-studio';
import MicBannerPill, { IconChevronDown } from './MicBannerPill';
import { useModalFocus } from './SharedSheets';
import SileroVadIndicator, { useSileroVadTake } from './SileroVadIndicator';
import TakeReplay, { regionsForWords } from './TakeReplay';
import { isModelCached, readEngineTierChoice } from '../lib/engine-tier';
import {
  engineSupport,
  engineWarmupState,
  loadEngine,
  prepareMicrophoneStandalone,
  releaseEngine,
  SILENT_DBFS,
  stageLabel,
  warmWebModule,
  type PreparedMicCapture,
  type RecitationEngine,
  type RecitationSession,
  type SessionResult,
  type StartSessionOptions,
  type WordEvent,
} from '../lib/tilawa';
import {
  TakeGuard,
  broadcastMicLiveState,
  claimSessionId,
  createLoadProgressTracker,
  describeLoadError,
  clearLegacyMicFlags,
  stopStageLabel,
  type AggregatedLoadProgress,
  type StopStage, isCapacitorApp } from '../lib/mic-state';
import { setMicBackHandler, useModalBackHandler } from './HifzShared';
import { coachContextAyahs, filterCoachResult } from '../lib/coach-context';

/** One Quran.com audio segment: [wordIndex0, wordPosition1, startMs, endMs]. */
export type AudioSegment = [number, number, number, number];

/** One ayah the coach can work with. Text comes from the Quran.com API via the page — never pasted into the repo. */
export interface CoachAyah {
  surah: number;
  ayah: number;
  /** Display text (Indo-Pak — the coach's word alignment is built on it). */
  text: string;
  /**
   * Uthmani text of the same ayah — the REF side for the engine
   * (word-numbering fix, 2026-11-30). The adapter builds its word
   * list from this; when absent it falls back to `text`.
   */
  uthmaniText?: string;
  /** English translation shown under the Arabic. */
  translation?: string;
  /** Relative audio path from the Quran.com API, e.g. "Alafasy/mp3/001001.mp3". */
  audioUrl?: string;
  /** Per-word timings inside the ayah's MP3 (Quran.com segments) — for
   *  hearing one missed word on its own. Absent when the caller did not
   *  fetch them; word playback is then unavailable. */
  segments?: AudioSegment[];
  /** One display key per segment (audioSpokenKeys) — a segment's key
   *  is the engine's word number for the spoken word it sounds, so
   *  playWord can look a segment up by engine key. */
  segKeys?: string[];
}

export interface RecitationCoachProps {
  /** Surah number, e.g. 67. */
  surah: number;
  /** Display name, e.g. "Al-Mulk". */
  surahName: string;
  /** Ayahs available to practise, in order. The page supplies these. */
  ayahs: CoachAyah[];
  /** 0-based index of the ayah to start on. Default 0. */
  initialAyahIndex?: number;
  /** Reciter id from RECITERS (default 7, Mishary Alafasy). */
  initialReciterId?: number;
  /** Opening scope from the /hifz/recite picker — accepted for
   *  compatibility, no longer used: the coach is always one ayah. */
  initialScopeKind?: 'single' | 'range' | 'whole';
  /** 0-based index of the range start — accepted, no longer used. */
  initialRangeFrom?: number;
  /** 0-based index of the range end — accepted, no longer used. */
  initialRangeTo?: number;
  /** Called when the user moves to another ayah (so the page can update its URL/state). */
  onAyahChange?: (ayah: number) => void;
  /** When the parent owns ayah navigation (the /hifz/recite screen),
   *  Next ayah calls this instead of advancing internally. */
  onNextAyah?: () => void;
  /** Whether a next ayah exists, when the parent owns navigation. */
  hasNextAyah?: boolean;
  /** When the parent owns settings refetch (the /hifz/recite screen),
   *  the coach shows a Translation & voice picker and calls this
   *  after a pick is saved, so the ayah reloads with the new
   *  translation / reciter. Absent on the surah/ayah pages, where
   *  the picker stays hidden (their ayah data is fetched once by
   *  the parent). */
  onSettingsChange?: () => void;
  /** Practise landing (from /hifz/mistakes): the word to name and
   *  highlight on this ayah. `wordIndex0` is the 0-based SPOKEN rank
   *  when known; null means the coach finds the word by text match
   *  on `display`. Cleared when the user retries the ayah. */
  targetWord?: { display: string; wordIndex0: number | null };
  /** Weak-words drill: the "don't progress until fixed" hold is
   *  bypassed so the drill can move to the next word. */
  drillMode?: boolean;
  /** Label for the Next button (the drill says "Next word" /
   *  "Finish drill"). Default 'Next ayah'. */
  nextLabel?: string;
}

type EngineState = 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported';
/**
 * Mic states: idle → requesting (permission prompt is up) → recording
 * (mic connected; "Listening" until the VAD confirms a voice, then
 * "Voice detected") → checking (processing the recitation) → idle.
 * A denial returns to idle with the error shown (v1.8 items 1+5 —
 * never persisted, never terminal; the next tap asks again).
 * 'unavailable' is the non-denial failure state, also re-tappable.
 */
type MicState = 'idle' | 'requesting' | 'recording' | 'checking' | 'unavailable';

interface FeedbackWord {
  key: string;
  display: string;
  status: 'correct' | 'missed' | 'wrong' | 'extra' | 'not-reached' | 'uncertain' | 'self-corrected';
  /** True when the checker CONFIRMED this word (reliable); false when the tracker simply never observed it. */
  confirmed: boolean;
  /** REF (Uthmani spoken) 0-based ranks this display word realises — usually one; two on a merge, and the same rank as a sibling display word on a split. Persist the REF word, never the display word. */
  refRanks: number[];
  /** First REF rank (the chip-playback rank). */
  refRank: number;
}

function wordKey(surah: number, ayah: number, word: number): string {
  return `${surah}:${ayah}:${word}`;
}

/** Id for a coach session — also the key of its stored audio, when the
 *  recording is persisted (see lib/store.ts saveSessionAudio). */
function newSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the timestamp fallback */
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Map a Tilawa MicrophoneError (or a prepareMicrophone() failure, same
 * `.reason` shape) to the coach's mic state + user-facing message.
 * The state machine lives in lib/mic-permission.ts (Phase 2) so the
 * reader names the same failure the same way; the copy here is the
 * coach's own. `nextStep` is shown under the error.
 */
function micErrorFor(err: unknown): { denied: boolean; message: string; nextStep: string } {
  const { problem, nextStep, detail } = micProblemForError(err);
  // Phase 4: the message is the shared one-wording copy
  // (lib/mic-permission.ts) — the reader and the diagnostics engine
  // test name the same failure the same way.
  // v1.9: the technical name rides in parentheses at the end of the
  // next-step line (e.g. "(NotReadableError)") — a failure always
  // names itself, never a bare generic message.
  return {
    denied: problem === 'denied',
    message: micProblemMessage(problem),
    nextStep: detail.short ? `${nextStep} (${detail.short})` : nextStep,
  };
}

/** One word the coach shows, scores and plays — in the DISPLAY
 *  (Indo-Pak) spoken numbering. `engineIndex` is the 0-based display
 *  spoken rank; it is NOT Tilawa's word number where Uthmani and
 *  Indo-Pak word breaks differ (2:255, 2:282, 18:110) — the REF
 *  (Uthmani spoken) rank for a display word comes from the
 *  `alignment` memo below (lib/word-numbering.ts), and the engine's
 *  result is mapped through it, never by raw equality. A standalone
 *  pause mark (e.g. U+06D9 "ۙ" in 1:7) is NOT a word: the engine
 *  never observes it, so keeping it in the list shifted every later
 *  word by one — 1:7 scored out of 10 with a phantom "not heard"
 *  word, and the chip for a missed الْمَغْضُوبِ named غَيْرِ. The
 *  mark's display rides on the previous spoken word instead (the
 *  reader's merge discipline), so it stays visible without ever
 *  being counted. */
interface CoachWord {
  engineIndex: number;
  display: string;
}

export default function RecitationCoach({
  surah,
  surahName,
  ayahs,
  initialAyahIndex = 0,
  onAyahChange,
  onNextAyah,
  hasNextAyah,
  onSettingsChange,
  targetWord,
  drillMode,
  nextLabel,
}: RecitationCoachProps) {
  const t = useT();
  const [currentIndex, setCurrentIndex] = useState<number>(
    Math.max(0, Math.min(initialAyahIndex, Math.max(0, ayahs.length - 1))),
  );
  const current = ayahs[currentIndex];
  // Spoken words only, in engine numbering (see CoachWord): a
  // standalone pause mark is merged onto the previous word's display
  // and never becomes an entry of its own.
  const words = useMemo((): CoachWord[] => {
    if (!current) return [];
    const out: CoachWord[] = [];
    for (const w of splitWords(current.text)) {
      if (isNonSpokenToken(w.display)) {
        if (out.length > 0) out[out.length - 1].display += w.display;
        continue;
      }
      out.push({ engineIndex: out.length, display: w.display });
    }
    return out;
  }, [current]);

  // REF (Uthmani spoken) <-> display (Indo-Pak spoken) alignment for
  // this ayah — the ONE conversion point on the coach side
  // (word-numbering fix, 2026-11-30). The engine speaks REF; the
  // screen speaks display; every mapping between them goes through
  // here. Identity when uthmaniText is absent (or the scripts agree).
  const alignment = useMemo((): WordAlignment | null => {
    if (!current) return null;
    const { ref, display } = refAndDisplayLists(current.text, current.uthmaniText);
    return alignWordLists(ref, display);
  }, [current]);

  /** REF 0-based ranks a display spoken rank realises (partner set). */
  const refRanksForDisplay = useCallback(
    (displayRank: number): number[] => {
      const partners = alignment?.refPartners.get(displayRank);
      return partners && partners.length > 0 ? partners : [displayRank];
    },
    [alignment],
  );
  /** Display spoken ranks realising a REF 0-based rank (partner set). */
  const displayRanksForRef = useCallback(
    (refRank: number): number[] => {
      const partners = alignment?.displayPartners.get(refRank);
      return partners && partners.length > 0 ? partners : [refRank];
    },
    [alignment],
  );

  // Phase: ready (show the ayah, Listen / Hide / mic) or feedback
  // (the small result card). Recording is micState === 'recording'.
  const [phase, setPhase] = useState<'ready' | 'feedback'>('ready');

  // Practise landing (from /hifz/mistakes): the word to name +
  // highlight. Held in state so resetAttempt (Try again / next ayah)
  // can clear it — the feedback chips already name the missed words
  // after a take.
  const [activeTarget, setActiveTarget] = useState(targetWord);
  useEffect(() => {
    setActiveTarget(targetWord);
  }, [targetWord]);

  /** 0-based spoken rank of the target word: the index when known,
   *  else a normalised text match on the ayah's spoken words. Null
   *  when the target cannot be located on this ayah. */
  const targetEngineIndex = useMemo((): number | null => {
    if (!activeTarget) return null;
    if (
      activeTarget.wordIndex0 !== null &&
      activeTarget.wordIndex0 >= 0 &&
      activeTarget.wordIndex0 < words.length
    ) {
      return activeTarget.wordIndex0;
    }
    const norm = normalizeArabic(activeTarget.display);
    const idx = words.findIndex((w) => normalizeArabic(w.display) === norm);
    return idx >= 0 ? idx : null;
  }, [activeTarget, words]);

  /** REF rank of the Practise target (its display rank, mapped back through the alignment) — the rank playWord needs. */
  const targetRefRank = useMemo((): number | null => {
    if (targetEngineIndex === null) return null;
    return refRanksForDisplay(targetEngineIndex)[0] ?? null;
  }, [targetEngineIndex, refRanksForDisplay]);

  // Practise landing: scroll the highlighted word into view — on a
  // long ayah (2:282) it can sit far below the fold (word-numbering
  // fix 2c, 2026-11-30).
  const ayahTextRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (targetEngineIndex === null) return;
    const timer = window.setTimeout(() => {
      ayahTextRef.current?.querySelector('.target-word')?.scrollIntoView({ block: 'center' });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [targetEngineIndex, current]);

  // Arabic visibility + peek tracking. A peek counts as a mistake in
  // scoring (persistAttempt marks 'peek') — that rule is unchanged.
  const [arabicHidden, setArabicHidden] = useState(false);
  const [peeked, setPeeked] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const [peekCount, setPeekCount] = useState(0);

  // Engine + mic state.
  const [engineState, setEngineState] = useState<EngineState>('idle');
  // v1.7 (B-7/B-8): the aggregated load progress — per-stage
  // fractions combined into one overall fraction that never
  // decreases, plus the real tier size label and the lite-downgrade
  // flag from the loader contract (lib/mic-state.ts tracker).
  const [engineLoadProgress, setEngineLoadProgress] = useState<AggregatedLoadProgress | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The recovery action for the load failure (B-15): retry /
  // clear-cache / free-space / check-connection — rendered as the
  // button under the mapped copy.
  const [loadErrorAction, setLoadErrorAction] = useState<'retry' | 'clear-cache' | 'free-space' | 'check-connection' | 'retry-later' | null>(null);
  // Raw engine-load failure detail (stage + message) for diagnosis —
  // the user-facing copy in loadError stays generic; this is shown
  // verbatim in small text under it (2026-12-01).
  const [loadErrorDetail, setLoadErrorDetail] = useState<string | null>(null);
  const [micState, setMicState] = useState<MicState>('idle');
  /**
   * v1.7 (C1/C23): ONE shared take model. `micState` is the single
   * live state — `recording` below is derived from it, never a
   * second ref — and `takeGuardRef` stamps every take with a
   * generation id. Async continuations check isCurrent() before
   * touching state, so a stale start/stop/timer can never mutate a
   * newer take. `micStateRef` is the ref mirror for callbacks and
   * the Back handler (same pattern as the reader's setMic).
   */
  const micStateRef = useRef<MicState>('idle');
  const takeGuardRef = useRef(new TakeGuard());
  /** Which stop phase the UI is in while micState === 'checking':
   *  'flushing' (draining live inference) vs 'refining'
   *  (post-stop re-analysis) — D-03 split label + Cancel target. */
  const [stopStage, setStopStage] = useState<StopStage | null>(null);
  // D-03 (v1.7): the take's length at stop time, captured once in
  // state — the render label needs it to say "first minute" for
  // takes over 60 s, and reading Date.now()/refs during render is
  // an impure render (react-hooks lint).
  const [stopTakeMs, setStopTakeMs] = useState<number | null>(null);
  /** True when the LAST take attempt was denied (this session only,
   *  never persisted — v1.8 item 1). Chooses the Settings-path line
   *  under the error; cleared on the next tap and on success. */
  const [micDenied, setMicDenied] = useState(false);
  /**
   * True while startRecording is building the session (mic round 2,
   * Job 1): the synchronous ~6 s first-session construction on a
   * cold engine used to show as "Asking for the microphone…" — a
   * wait for permission that was not happening. Now the status reads
   * "Preparing recognition engine…" and a paint yield runs first so
   * it actually paints before the main thread blocks.
   */
  const [preparingSession, setPreparingSession] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  /** What to do next about the mic error (Phase 2 state machine). */
  const [micErrorNext, setMicErrorNext] = useState<string | null>(null);
  /** True while the take is paused (adapter context suspended). */
  const [takePaused, setTakePaused] = useState(false);
  /** Collapsed mic banner (default) vs the full live block. Reset to
   *  collapsed on every take start (startRecording) — never persisted. */
  const [micExpanded, setMicExpanded] = useState(false);
  /** Live monitor for this take (null when no take is live). */
  const [monitor, setMonitor] = useState<MicMonitor | null>(null);
  /**
   * Silero VAD silence hint for this take (Phase 3): the
   * "listening / paused" indicator + pause markers, fed the same
   * 16 kHz PCM Tilawa hears. Hint only — it never stops a take.
   */
  const silero = useSileroVadTake();
  /** Ref mirror of silero.detach, so clearLiveMonitor (deps []) can
   * end the hint with the take (same pattern as stopMicRef in the
   * reader). */
  const sileroDetachRef = useRef<() => void>(() => undefined);
  /** Ref mirror of silero.attach, so startRecording can start the
   * hint without taking the per-render hook object into its deps. */
  const sileroAttachRef = useRef<(capture: PreparedMicCapture) => void>(() => undefined);
  // Ref mirrors are assigned in an effect, not during render (the
  // react-hooks ref rule): the effect runs after every render, so
  // the mirrors are fresh before any tap can use them.
  useEffect(() => {
    sileroDetachRef.current = silero.detach;
    sileroAttachRef.current = silero.attach;
  });
  // v1.7 (C1/C23): keep the ref mirror of micState fresh every
  // render — callbacks and the Back handler read the ref, never a
  // stale closure, and never a second isRecording value.
  useEffect(() => {
    micStateRef.current = micState;
  });
  // v1.9: hide the AdMob banner while a take is live.
  useEffect(() => {
    broadcastMicLiveState(micState);
  }, [micState]);
  /** This take's recording as a replayable WAV blob (Phase 2), or
   * null when there is none — see takeAudioNote for why. */
  const [takeAudio, setTakeAudio] = useState<SharedRecording | null>(null);
  /** Honest reason when a finished take has no replay (recording off
   * in Settings, or the tap captured nothing). */
  const [takeAudioNote, setTakeAudioNote] = useState<string | null>(null);
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [vadSpeaking, setVadSpeaking] = useState(false);
  const [framesSeen, setFramesSeen] = useState(0);
  const [audioStalled, setAudioStalled] = useState(false);
  const [silentInput, setSilentInput] = useState(false);
  const [recordingSecs, setRecordingSecs] = useState(0);
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  // Feedback.
  const [liveWords, setLiveWords] = useState<Record<string, 'correct' | 'wrong' | 'missed' | 'extra' | 'uncertain' | 'self-corrected' | 'provisional' | 'tracking'>>({});
  const [result, setResult] = useState<SessionResult | null>(null);
  const studioHelpRef = useRef<Set<string>>(new Set());
  const detectMistakesCacheRef=useRef(true); const coachHintPosRef=useRef(0);
  const [feedbackWords, setFeedbackWords] = useState<FeedbackWord[]>([]);
  const [pendingFix, setPendingFix] = useState(false);
  // Word playback (tap a missed word to hear just that word).
  const [playingWordKey, setPlayingWordKey] = useState<string | null>(null);
  const [wordNote, setWordNote] = useState<string | null>(null);
  // Word sounding now during whole-ayah Listen (follow-along lighting,
  // like the reader): the engine key of the word in its segment, or
  // null between segments. Set from the audio timeupdate listener.
  const [listenWordKey, setListenWordKey] = useState<string | null>(null);
  const listenWordKeyRef = useRef<string | null>(null);
  // Listen (whole ayah) playback.
  const [playing, setPlaying] = useState(false);
  // Listen failure, shown under the controls instead of failing
  // silently (the old code swallowed play() rejections and the
  // <audio> element had no error listener at all).
  const [listenError, setListenError] = useState<string | null>(null);

  const [settings, setSettings] = useState<HifzSettings | null>(null);
  useEffect(() => {
    try {
      setSettings(loadSettings());
    } catch {
      /* defaults */
    }
  }, []);

  const engineRef = useRef<RecitationEngine | null>(null);
  const sessionRef = useRef<RecitationSession | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  /** Synchronous loading guard (loadEngineNow's engineState closure
   * can go stale between a background kick and a tap — the shared
   * loadEngine() is idempotent, but this keeps one AbortController
   * and one 'loading' transition). */
  const engineLoadingRef = useRef(false);
  /** Ref mirror of loadEngineNow, so the mount pre-warm kick can call
   * the latest callback (same pattern as the silero mirrors). */
  const loadEngineNowRef = useRef<() => Promise<void>>(async () => undefined);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** A mic tap that arrived while the engine was still loading: start
   *  the take as soon as the engine is ready. */
  const pendingStartRef = useRef(false);
  /**
   * Mic capture prepared SYNCHRONOUSLY inside the user's tap (H5
   * mirror, 2026-12-01 — see onMicTap). Held here while the engine
   * loads, then handed to startRecording() once the engine is ready.
   * Whoever takes it out of this ref owns it and must either pass it
   * to startMic() or release() it — never leave it held.
   */
  const preparedCaptureRef = useRef<PreparedMicCapture | null>(null);
  const recordingStartRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const startInFlightRef = useRef(false);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** D-10 (v1.7): the in-flight stop promise — a second stop (or a
   *  page change, or Back) awaits the same stop instead of running
   *  the whole post-block twice. Cleared in stopRecording's finally. */
  const stopInFlightRef = useRef<Promise<void> | null>(null);
  /** D-01/D-03 (v1.7): cancels the post-stop re-analysis (the Cancel
   *  button on "Checking…"). Aborting never touches the live drain
   *  — the live result is still returned. */
  const stopAbortRef = useRef<AbortController | null>(null);
  /** Per-load progress aggregator (B-7): one tracker per load, reset
   *  in loadEngineNow so a retry starts the bar at 0. */
  const loadProgressTrackerRef = useRef(createLoadProgressTracker());
  /** Recurring silent-input check (C9, v1.7): the 2.5 s stall timer
   *  only fires once near take start — this re-checks the live
   *  health every 2 s for the whole take. */
  const silenceIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** The live take's stream, for track.onended / devicechange
   *  handling (C9, v1.7). Set when the take starts, cleared on end. */
  const liveStreamRef = useRef<MediaStream | null>(null);
  /** True when the live mic track ended mid-take (C9). */
  const [micDeviceLost, setMicDeviceLost] = useState(false);
  const mistakeSoundKeysRef = useRef(new Set<string>());
  const voiceDetectedRef = useRef(false);
  const vadSpeakingRef = useRef(false);
  const vadRef = useRef<AdaptiveVad | null>(null);
  const levelCountRef = useRef(0);
  const abortRef = useRef<Promise<void> | null>(null);
  /**
   * Live level + waveform monitor (Phase 2): an AnalyserNode on a
   * COPY of the take's mic stream (lib/mic-monitor.ts). The state
   * copy renders the panel; the ref owns the destroy-on-abort path.
   */
  const monitorRef = useRef<MicMonitor | null>(null);
  /** Wall ms the current pause started at (0 when not paused) — the
   * timer subtracts it live and folds it into recordingStartRef on
   * resume, so paused time never counts. */
  const pauseStartRef = useRef<number>(0);
  /** AdaptiveVad noise floor, updated in onLevel for the meter's
   * "noisy background" warning (MicLiveFeedback reads it). */
  const floorDbRef = useRef<number>(-60);
  /** While set, the sounding clip is a single word — `endMs` is the
   *  word's segment end inside its ayah MP3; the timeupdate listener
   *  stops playback there instead of letting the clip run on into the
   *  rest of the ayah. */
  const wordStopRef = useRef<{ endMs: number } | null>(null);

  const ayahLabel = current ? `${surah}:${current.ayah}` : '';
  const rangeLabel = ayahLabel;

  /* ---------------- audio (Listen) ---------------- */

  /** Segments/segKeys of the current ayah for the timeupdate listener
   *  (attached once — it cannot close over `current`). */
  const audioMetaRef = useRef<{
    segments?: AudioSegment[];
    segKeys?: string[];
    surah: number;
    ayah: number;
    alignment?: WordAlignment | null;
  }>({ surah, ayah: 0 });
  useEffect(() => {
    audioMetaRef.current = {
      segments: current?.segments,
      segKeys: current?.segKeys,
      surah: current?.surah ?? surah,
      ayah: current?.ayah ?? 0,
      alignment,
    };
  }, [current, surah, alignment]);

  const stopAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    wordStopRef.current = null;
    setPlaying(false);
    setPlayingWordKey(null);
    setListenError(null);
    listenWordKeyRef.current = null;
    setListenWordKey(null);
  }, []);

  const playAyahAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!current?.audioUrl) {
      setListenError(t('coach.noListenAudio'));
      return;
    }
    stopAudio();
    // v1.6 FIX 5 — a bundled pack path is local; never prefix it.
    audio.src = current.audioUrl.startsWith('/') ? current.audioUrl : `${AUDIO_BASE}${current.audioUrl}`;
    // Reference audio plays at the Listen speed (Settings → Listening).
    audio.playbackRate = readListenSpeed();
    setPlaying(true);
    // preload="none" never fetches on a bare src assignment — mirror
    // playWord: force the fetch with load() so play() has bytes to
    // play (the old code relied on play() alone and could sit silent
    // with readyState 0).
    audio.load();
    audio.play().catch(() => {
      setPlaying(false);
      setListenError(t('coach.listenFailed'));
    });
  }, [current, stopAudio, t]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => {
      setPlaying(false);
      setPlayingWordKey(null);
      wordStopRef.current = null;
      listenWordKeyRef.current = null;
      setListenWordKey(null);
    };
    // Single-word playback: stop at the word's segment end.
    const onTimeUpdate = () => {
      const stop = wordStopRef.current;
      if (stop && audio.currentTime * 1000 >= stop.endMs) {
        wordStopRef.current = null;
        audio.pause();
        setPlaying(false);
        setPlayingWordKey(null);
      }
      // Listen follow-along: light the word sounding now. Whole-ayah
      // playback only — a single-word chip sets wordStopRef and lights
      // through playingWordKey instead. The key comes from segKeys
      // (Uthmani SPOKEN numbering), translated to the display list
      // through the alignment — a pause-mark token never lights, and
      // the word after it is the word actually sounding, even where
      // the scripts' word breaks differ (2:255, 2:282, 18:110).
      if (!wordStopRef.current && !audio.paused) {
        const meta = audioMetaRef.current;
        const tMs = audio.currentTime * 1000;
        let key: string | null = null;
        if (meta.segments && meta.segKeys) {
          const seg = meta.segments.find((s) => tMs >= s[2] && tMs < s[3]);
          const segKey = seg ? meta.segKeys[seg[1] - 1] : undefined;
          if (segKey) {
            const refRank = Number(segKey.split(':')[2]) - 1;
            const displayRank =
              meta.alignment?.refToSpoken.get(refRank) ??
              meta.alignment?.displayPartners.get(refRank)?.[0] ??
              refRank;
            if (Number.isFinite(displayRank)) {
              key = wordKey(meta.surah, meta.ayah, displayRank + 1);
            }
          }
        }
        if (listenWordKeyRef.current !== key) {
          listenWordKeyRef.current = key;
          setListenWordKey(key);
        }
      }
    };
    // A failed MP3 load (network error, 503, CDN stall) fires here —
    // previously nobody listened, so Listen failed silently.
    const onError = () => {
      // Ignore errors fired after stopAudio cleared the source.
      if (!audio.getAttribute('src')) return;
      setPlaying(false);
      setPlayingWordKey(null);
      wordStopRef.current = null;
      listenWordKeyRef.current = null;
      setListenWordKey(null);
      setListenError(t('coach.listenFailed'));
    };
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('error', onError);
    return () => {
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('error', onError);
    };
  }, [t]);

  /* ---------------- offline ---------------- */

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Dropped Connection feedback (Settings → Dropped Connection): when
  // the network goes away mid-take, a sound + vibration, if enabled.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOffline = () => {
      if (sessionRef.current) playDroppedFeedback();
    };
    window.addEventListener('offline', onOffline);
    return () => window.removeEventListener('offline', onOffline);
  }, []);

  /* ---------------- engine loading ---------------- */

  // H5 mirror (2026-12-01): warm just the `@tilawa/core/web` JS
  // module at mount (no model download — cheap) so the first mic tap
  // can prepare the mic synchronously BEFORE awaiting the model load.
  // The old order awaited the engine first, so a cold first tap
  // prepared outside the gesture and the AudioContext stayed
  // suspended with zero frames reaching the model.
  //
  // Mic round 2, Job 1: pre-warm the ENGINE on mount too, mirroring
  // the reader (first interaction, else idle callback, else 3 s) —
  // the coach used to load only after a mic tap, so every cold coach
  // tap paid the full download + ONNX init + session construction.
  // loadEngine() now warms the first session before resolving, so
  // 'ready' here means a take starts in ~0.16 s.
  useEffect(() => {
    void warmWebModule();
    let started = false;
    const kick = () => {
      if (started) return;
      started = true;
      // V6.1: website model downloads only on a mic request. This
      // mount/idle/pointer pre-warm may load bundled (in-app) or
      // already-cached assets only — never fetch 41.7 MB. A mic tap
      // (beginTake) loads unconditionally as before.
      void (async () => {
        const inApp =
          typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined' ||
          window.location.origin === 'https://localhost';
        if (!inApp && !(await isModelCached())) return;
        void loadEngineNowRef.current();
      })();
    };
    window.addEventListener('pointerdown', kick, { once: true });
    let idleId: number | undefined;
    let timer: number | undefined;
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(() => kick(), { timeout: 8000 });
    } else {
      timer = window.setTimeout(kick, 3000);
    }
    return () => {
      window.removeEventListener('pointerdown', kick);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  /** Take the tap-prepared capture out of its ref; the caller owns it. */
  const takePreparedCapture = useCallback((): PreparedMicCapture | null => {
    const capture = preparedCaptureRef.current;
    preparedCaptureRef.current = null;
    return capture;
  }, []);

  /** Release a tap-prepared capture that will never reach startMic(). */
  const releasePreparedCapture = useCallback(() => {
    preparedCaptureRef.current?.release();
    preparedCaptureRef.current = null;
  }, []);

  const loadEngineNow = useCallback(async () => {
    if (engineRef.current || engineLoadingRef.current) return;
    const support = engineSupport();
    if (!support.supported) {
      setEngineState('unsupported');
      return;
    }
    engineLoadingRef.current = true;
    const abort = new AbortController();
    loadAbortRef.current = abort;
    setEngineState('loading');
    setLoadError(null);
    setLoadErrorDetail(null);
    setLoadErrorAction(null);
    // B-7 (v1.7): one tracker per load — a retry restarts the bar.
    loadProgressTrackerRef.current.reset();
    setEngineLoadProgress(null);
    // Last load stage, for the failure log below. A per-invocation
    // local (not a ref): the onProgress closure writes it, so the
    // catch reads the stage the load actually died at.
    let lastStage: string | null = null;
    try {
      const engine = await loadEngine({
        // Lite by default (Mehran, 2026-12-14, reversing the
        // 2026-12-10 full default): bundled, offline at once, same
        // A/B scores. Full only when explicitly chosen in Settings.
        // 'auto' is never used.
        tier: readEngineTierChoice(),
        signal: abort.signal,
        onProgress: (p) => {
          lastStage = p.stage;
          // B-7/B-8 (v1.7): the loader contract already carries
          // stageFraction / overallFraction (never decreasing),
          // tier, tierLabel and downgraded — the tracker honours
          // those and only computes a fallback when they are absent.
          setEngineLoadProgress(loadProgressTrackerRef.current.update(p));
        },
      });
      // Cancelled while loading (the Cancel button): the shared
      // engine may still have loaded for another screen — this
      // screen simply does not adopt it.
      if (abort.signal.aborted) {
        engineLoadingRef.current = false;
        setEngineState('idle');
        setEngineLoadProgress(null);
        return;
      }
      engineRef.current = engine;
      // B-5 (v1.7): the engine reports its real tier — when a
      // user-chosen full download failed and bundled lite is serving, the
      // last progress event already carries downgraded: true; keep
      // it visible after 'ready' so the notice below can render.
      if (engine.downgraded) {
        setEngineLoadProgress((prev) =>
          prev ? { ...prev, downgraded: true, tier: engine.effectiveTier } : prev,
        );
      }
      // Mic round 2, Job 1: the warm-up race is gone — loadEngine()
      // chains warmupSession() BEFORE resolving, so 'ready' means
      // the first real session starts fast. No setTimeout race here
      // any more (the old code raced the throwaway warm-up against
      // the pending-tap effect).
      setEngineState('ready');
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || (err instanceof Error && err.name === 'AbortError')) {
        setEngineState('idle');
        setEngineLoadProgress(null);
        return;
      }
      // B-15 (v1.7): the loader classifies the failure (stage +
      // kind) — map it to the headline and the recovery action that
      // actually fixes it, instead of one generic "check your
      // connection" for every failure. The stage comes from the
      // error itself, never from the last progress event (B-7).
      const stage = (err as { stage?: unknown })?.stage ?? lastStage ?? 'unknown';
      const detail =
        err instanceof Error
          ? `${err.name}: ${err.message}`
          : `stage=${stage} ${String(err)}`;
      console.error('[RecitationCoach] engine load failed', { stage, error: err });
      setEngineState('failed');
      const mapped = describeLoadError(err);
      setLoadError(mapped.title);
      setLoadErrorAction(mapped.action);
      setLoadErrorDetail(t('mic.load.failedStage').replace('{stage}', String(stage)).replace('{detail}', detail));
      // The take this load was for is dead: drop its pending start
      // and release the capture its tap prepared (a retry tap
      // prepares fresh, in its own gesture).
      pendingStartRef.current = false;
      releasePreparedCapture();
    } finally {
      engineLoadingRef.current = false;
    }
  }, [releasePreparedCapture]);

  // Ref mirror of loadEngineNow for the mount pre-warm kick (the
  // effect runs after every render, so the mirror is fresh before
  // any kick can use it — same pattern as the silero mirrors).
  useEffect(() => {
    loadEngineNowRef.current = loadEngineNow;
  });

  const cancelLoad = useCallback(() => {
    loadAbortRef.current?.abort();
    pendingStartRef.current = false;
    releasePreparedCapture();
  }, [releasePreparedCapture]);

  /* ---------------- progress writes (spec §5.1) ---------------- */

  const persistAttempt = useCallback(
    (opts: {
      allCorrect: boolean;
      peeked: boolean;
      minutes: number;
      /**
       * Phase 1 (mic upgrade): the take had uncertain words and no
       * definite mistakes — the checker could not verify it either
       * way. Minutes still count (practice happened), but the attempt
       * records NEITHER as correct NOR as a miss: marking it 'miss'
       * would reset the ayah's correct streak on evidence the checker
       * itself doubted, and marking it 'correct' (or clearing earlier
       * mistakes) would claim a clean recitation that was never
       * verified. The take simply does not move the streak.
       */
      uncertainOnly?: boolean;
      /**
       * D-06 (v1.7): the take stopped before every word of the
       * passage was reached. Same treatment as uncertainOnly —
       * minutes still count and confirmed mistakes are still logged,
       * but the attempt records NEITHER as correct NOR as a miss:
       * the ayah's correct streak is untouched (neither advanced
       * nor reset) and earlier mistakes are NOT cleared on evidence
       * that never covered the whole ayah.
       */
      partial?: boolean;
      mistakes: {
        surah: number;
        ayah: number;
        word: string;
        expected: string;
        heard?: string;
        wordIndex?: number;
        type?: MistakeType;
        source?: 'engine';
      }[];
    }) => {
      if (!current) return;
      let progress = loadProgress();
      if (!opts.uncertainOnly && !opts.partial) {
        progress = markAttempt(
          progress,
          current.surah,
          current.ayah,
          opts.peeked ? 'peek' : opts.allCorrect ? 'correct' : 'miss',
        );
      }
      progress = recordMinutes(progress, opts.minutes);
      // Per-type goal (§15.8): a coach attempt is memorisation practice.
      progress = recordTypeActivity(progress, 'memorisation', 1);
      saveProgress(progress);
      if (opts.mistakes.length > 0) {
        // Direct audio path: the session id is known from the take
        // that just ended, so these rows can offer "hear my
        // recitation" without the same-day fallback. (A repeat of a
        // word already logged today bumps its attempts and keeps the
        // earlier take's session id — addMistake's existing rule.)
        const sessionId = sessionIdRef.current ?? undefined;
        let log = loadMistakes();
        for (const m of opts.mistakes) {
          log = addMistake(log, { ...m, date: new Date().toISOString(), ...(sessionId ? { sessionId } : {}) });
        }
        saveMistakes(log);
      }
      // Stage 5 (§11): a clean recitation marks this ayah's earlier
      // mistakes corrected (history kept, flagged fixed, no longer a
      // weak spot) — including the case where there are no new mistakes.
      // Never on an uncertain-only take: the words were never verified.
      // Never on a partial take either (D-06): a take that never
      // reached every word cannot certify the ayah's earlier mistakes
      // fixed. (allCorrect is already false on a partial take; the
      // explicit !opts.partial keeps the rule visible at this
      // recording point instead of implied.)
      if (opts.allCorrect && !opts.uncertainOnly && !opts.partial) {
        const log = markMistakesCorrected(loadMistakes(), current.surah, current.ayah);
        saveMistakes(log);
      }
    },
    [current],
  );

  /* ---------------- mic recording ---------------- */

  /**
   * End any live take WITHOUT producing a result — the user left
   * mid-take or a new take is about to start. Safe to call when
   * nothing is live. Does NOT touch micState: callers set it.
   */
  const clearLiveMonitor = useCallback(() => {
    try {
      monitorRef.current?.destroy();
    } catch {
      /* already destroyed */
    }
    monitorRef.current = null;
    setMonitor(null);
    // C24 (v1.7): the monitor, the silence re-check and the live
    // stream all end with the take, in the same teardown finally —
    // every exit path (success, error, cancel, unmount) runs this.
    if (silenceIntervalRef.current) {
      clearInterval(silenceIntervalRef.current);
      silenceIntervalRef.current = null;
    }
    liveStreamRef.current = null;
    setMicDeviceLost(false);
    // The silence hint ends with the take (stop / abort / retry).
    sileroDetachRef.current();
  }, []);

  const abortLiveSession = useCallback(async () => {
    if (abortRef.current) return abortRef.current;
    const session = sessionRef.current;
    sessionRef.current = null;
    clearLiveMonitor();
    setTakePaused(false);
    pauseStartRef.current = 0;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    setVoiceDetected(false);
    voiceDetectedRef.current = false;
    setVadSpeaking(false);
    vadSpeakingRef.current = false;
    vadRef.current = null;
    setAudioStalled(false);
    setSilentInput(false);
    setFramesSeen(0);
    levelCountRef.current = 0;
    if (!session) return;
    const p = session.abort();
    abortRef.current = p;
    try {
      await p;
    } finally {
      if (abortRef.current === p) abortRef.current = null;
    }
  }, [clearLiveMonitor]);

  const startRecording = useCallback(async (incoming?: PreparedMicCapture | null) => {
    const engine = engineRef.current;
    // A capture passed in here was prepared in the user's tap and is
    // owned by this call: release it on any early return, since
    // startMic() never takes ownership of it.
    if (!engine || !current) {
      incoming?.release();
      return;
    }
    // Never start a second session while one is starting.
    if (startInFlightRef.current) {
      incoming?.release();
      return;
    }
    // Never start the mic while ayah audio is playing through the
    // speaker — the reciter audio feeds straight back into the mic.
    stopAudio();
    setMicError(null);
    setMicErrorNext(null);
    setMicDenied(false);
    setMicDeviceLost(false);
    setAudioStalled(false);
    setSilentInput(false);
    setVoiceDetected(false);
    voiceDetectedRef.current = false;
    setVadSpeaking(false);
    vadSpeakingRef.current = false;
    setFramesSeen(0);
    levelCountRef.current = 0;
    vadRef.current = new AdaptiveVad();
    setTakePaused(false);
    pauseStartRef.current = 0;
    setTakeAudio(null);
    setTakeAudioNote(null);
    setMicState('requesting');
    // MIC PREPARE — MUST stay synchronous in this tap handler, before
    // any await (2026-11-22 root-cause fix). Tilawa documents that iOS
    // Safari only starts audio created/resumed during a user gesture.
    // Prefer a capture prepared in the tap itself (onMicTap, H5
    // mirror 2026-12-01): on a cold first tap the engine was not
    // ready, so this function runs seconds after the gesture, when
    // preparing here would create the AudioContext outside it and
    // leave it suspended with zero frames reaching the model. Only
    // when no tap capture was handed in (engine already warm) prepare
    // here — this call still runs synchronously inside the tap then.
    let prepared: PreparedMicCapture | null = incoming ?? null;
    if (!prepared) {
      try {
        prepared = engine.prepareMicrophone();
      } catch (err) {
        const mapped = micErrorFor(err);
        setMicDenied(mapped.denied);
        setMicState(mapped.denied ? 'idle' : 'unavailable');
        setMicError(mapped.message);
        setMicErrorNext(mapped.nextStep);
        return;
      }
    }
    startInFlightRef.current = true;
    // RESTART LIFECYCLE: if a previous take never reached stop(), its
    // capture is still live. The AudioContext for THIS take is already
    // created in the gesture above, so awaiting the old take's abort
    // here is safe.
    await abortLiveSession();
    // C1/C23 (v1.7): stamp this take's generation — every async
    // continuation below checks isCurrent() before touching state,
    // so a stale start can never install a monitor or light words
    // on a newer take.
    const generation = takeGuardRef.current.next();
    sessionIdRef.current = newSessionId();
    /* v6.2: declare following ayahs as context when the practised
     * ayah is too short to lock on its own (1-3 word ayahs never
     * lit at all). Scoring/display stay target-only: onWord drops
     * context events and filterCoachResult reduces the result. */
    const contextAyahs = coachContextAyahs(ayahs, currentIndex);
    const expected = contextAyahs.map((a) => ({
      surah: a.surah, ayah: a.ayah, text: a.text, uthmaniText: a.uthmaniText,
    }));
    // The options object is built first so the call itself can be
    // guarded on one line (see below).
    studioHelpRef.current = new Set(); coachHintPosRef.current=0; try{detectMistakesCacheRef.current=loadSettings().detectMistakes!==false;}catch{}
    const sessionOpts: StartSessionOptions = {
      coachMode: readStudioPrefs().mode,
      // Explicit start ayah (the ayah being practised) so the
      // scoring floor is anchored, never inferred.
      startAyah: { surah: current.surah, ayah: current.ayah },
      helpKeys: studioHelpRef.current,
      verifySecond: readStudioPrefs().verify,
      surah,
      fromAyah: current.ayah,
      toAyah: contextAyahs[contextAyahs.length - 1].ayah,
      expected,
      onWord: (e: WordEvent) => {
        if (e.surah !== current.surah || e.ayah !== current.ayah) return; // context ayah: evidence only, never displayed/scored
        if (e.status === 'not-reached') return; // live events are correct/wrong/missed/extra/uncertain/self-corrected/provisional/withdrawn
        // Detection off (Settings → Recitation): follow-along only —
        // the live red flags never appear; only confirmed correct
        // words light up green.
        if (e.status !== 'correct' && e.status !== 'self-corrected' && e.status !== 'withdrawn' && e.status !== 'tracking') {
          if (!detectMistakesCacheRef.current) return; // v1.30 cached, no parse in hot path
        }
        if(e.status==='correct'||e.status==='self-corrected') coachHintPosRef.current=e.word;
        // Phase 1: an 'uncertain' word (checker flagged, then doubted)
        // lights amber live — never red, never a mistake sound.
        const liveStatus: 'correct' | 'wrong' | 'missed' | 'extra' | 'uncertain' | 'self-corrected' | 'provisional' | 'tracking' =
          e.status === 'correct' || e.status === 'self-corrected' || e.status === 'wrong' || e.status === 'missed' || e.status === 'extra' || e.status === 'uncertain' || e.status === 'provisional' || e.status === 'tracking'
            ? e.status
            : 'missed';
        // Live keys are DISPLAY ranks: the engine speaks REF, so
        // translate through the adapter's displayIndex (or, on a
        // split/merge with no 1:1 partner, the whole partner set) —
        // never by raw REF equality, which names a neighbour wherever
        // the scripts' word breaks differ (word-numbering fix 2a).
        const displayRanks =
          e.displayIndex !== null && e.displayIndex !== undefined
            ? [e.displayIndex]
            : displayRanksForRef(e.word - 1);
        setLiveWords((prev) => {
          // v1.17: withdrawn un-lights; identical repeats keep the
          // same object so React does not re-render the ayah.
          if (e.status === 'withdrawn') {
            if (!displayRanks.some((d) => prev[wordKey(e.surah, e.ayah, d + 1)] !== undefined)) return prev;
            const next = { ...prev };
            for (const d of displayRanks) delete next[wordKey(e.surah, e.ayah, d + 1)];
            return next;
          }
          if (displayRanks.every((d) => prev[wordKey(e.surah, e.ayah, d + 1)] === liveStatus)) return prev;
          const next = { ...prev };
          for (const d of displayRanks) next[wordKey(e.surah, e.ayah, d + 1)] = liveStatus;
          return next;
        });
        // Mistake Feedback (Settings → Mistake Feedback): one sound +
        // vibration per newly flagged word, not per re-emitted event.
        // Uncertain words are never definite mistakes: no sound.
        if (e.status === 'wrong' || e.status === 'missed' || e.status === 'extra') {
          const k = e.feedbackGroup ?? wordKey(e.surah, e.ayah, displayRanks[0] + 1);
          if (!mistakeSoundKeysRef.current.has(k)) {
            mistakeSoundKeysRef.current.add(k);
            playMistakeFeedback();
          }
        }
      },
      onLevel: (db: number) => {
        levelCountRef.current++;
        // Any real level clears the silent-input warning.
        if (db > SILENT_DBFS) setSilentInput((prev) => (prev ? false : prev));
        // Adaptive VAD (lib/vad.ts): sustained speech above the room's
        // noise floor — quiet recitation counts, a single loud transient
        // does not, and pauses between words do not flick it off.
        const reading = vadRef.current?.push(db, 20);
        if (reading) {
          // Noise floor for the live meter's "noisy background"
          // warning (MicLiveFeedback reads this ref).
          floorDbRef.current = reading.floorDb;
          if (reading.voiceDetected && !voiceDetectedRef.current) {
            voiceDetectedRef.current = true;
            setVoiceDetected(true);
          }
          if (reading.speaking !== vadSpeakingRef.current) {
            vadSpeakingRef.current = reading.speaking;
            setVadSpeaking(reading.speaking);
          }
        }
      },
    };
    // startSession() builds the tracker/checker synchronously (~6 s
    // of JIT on the first session of the page): a throw here used to
    // reject unhandled, stick micState, and leave startInFlightRef
    // true forever so every later tap returned early at the guard
    // above with no error shown (2026-12-01). Guard it: release the
    // in-flight flag and the still-owned capture, and say so honestly
    // (a session-construction failure is not a missing microphone,
    // so micErrorFor's copy would be wrong here).
    //
    // Mic round 2, Job 1: name the wait honestly — this is session
    // construction, not microphone permission — and yield a paint
    // first so the status actually shows before the main thread
    // blocks. Job 0: log which warm-up path this take used.
    console.log('[RecitationCoach] take-start:', JSON.stringify({ warmup: engineWarmupState() }));
    setPreparingSession(true);
    await new Promise((r) => setTimeout(r, 0));
    let session: RecitationSession;
    try {
      session = engine.startSession(sessionOpts);
    } catch (err) {
      setPreparingSession(false);
      startInFlightRef.current = false;
      // listen() was never called, so this take still owns the
      // capture — release it rather than leaking a live mic stream.
      prepared.release();
      console.error('[RecitationCoach] startSession failed', err);
      setMicState('unavailable');
      setMicError(micStartError());
      return;
    }
    setPreparingSession(false);
    sessionRef.current = session;
    try {
      // listen() takes ownership of `prepared` — on failure it releases
      // the capture itself, so the coach must NOT release it here.
      // v1.9: a transient capture-open failure (NotReadableError /
      // AbortError) retries ONCE with a fresh prepare before any
      // error is shown; `prepared` is re-pointed at whichever
      // capture actually started. Denied / not-found never retry.
      prepared = await startMicWithOneRetry(
        (capture) => session.startMic(capture),
        prepared,
        () => engine.prepareMicrophone(),
      );
    } catch (err) {
      startInFlightRef.current = false;
      sessionRef.current = null;
      session.dispose();
      const mapped = micErrorFor(err);
      // v1.8 (items 1+5): denial is shown once, never persisted, and
      // the mic returns to idle — the next tap asks again.
      setMicDenied(mapped.denied);
      setMicState(mapped.denied ? 'idle' : 'unavailable');
      setMicError(mapped.message);
      setMicErrorNext(mapped.nextStep);
      return;
    }
    // C1 (v1.7): a newer take started while this one was starting —
    // abandon this one without touching the newer take's state.
    if (!takeGuardRef.current.isCurrent(generation)) {
      startInFlightRef.current = false;
      sessionRef.current = null;
      void session.abort().catch(() => undefined);
      return;
    }
    // The mic opened: a past denial no longer applies, and any
    // legacy v1.7 flag is cleared for good.
    setMicDenied(false);
    clearLegacyMicFlags();
    startInFlightRef.current = false;
    setMicState('recording');
    setLiveWords({});
    // Live level + waveform (Phase 2): an AnalyserNode on a COPY of
    // the same stream Tilawa is listening to — the recognition stream
    // is untouched. Best effort: if the monitor cannot be built, the
    // take still works, just without the live panel.
    try {
      const stream = await prepared.stream;
      // C12 (v1.7): the monitor is built after an await — if the
      // take moved on meanwhile, destroy the just-built monitor
      // instead of installing a never-destroyed one.
      if (!takeGuardRef.current.isCurrent(generation)) {
        void session.abort().catch(() => undefined);
        return;
      }
      const live = new MicMonitor(stream, prepared.context);
      monitorRef.current = live;
      setMonitor(live);
      // C9 (v1.7): device loss mid-take — the track ending (headset
      // unplugged) flags the take instead of recording silence.
      liveStreamRef.current = stream;
      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (takeGuardRef.current.isCurrent(generation)) setMicDeviceLost(true);
        };
      }
    } catch {
      monitorRef.current = null;
      setMonitor(null);
    }
    // Silence hint (Phase 3): same 16 kHz PCM Tilawa hears, via the
    // worklet tap — no second capture, and a VAD failure can never
    // break this take (the hint just hides itself).
    sileroAttachRef.current(prepared);
    recordingStartRef.current = Date.now();
    setRecordingSecs(0);
    // The banner starts collapsed on every take.
    setMicExpanded(false);
    timerRef.current = setInterval(() => {
      // Paused time never counts: subtract the live pause so far.
      const pausedFor = pauseStartRef.current > 0 ? Date.now() - pauseStartRef.current : 0;
      setRecordingSecs(Math.max(0, Math.floor((Date.now() - recordingStartRef.current - pausedFor) / 1000)));
      setFramesSeen((prev) => (prev === levelCountRef.current ? prev : levelCountRef.current));
    }, 500);
    // Stall watch: if NO level callback arrives within 2.5 s, the
    // worklet is delivering no frames — capture is dead even though the
    // mic was granted. If frames ARE flowing but the level never rises
    // above digital silence, the input itself is silent. A paused
    // take delivers no frames by design — never flag it stalled.
    if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    stallTimerRef.current = setTimeout(() => {
      const health = sessionRef.current?.getAudioHealth();
      if (!sessionRef.current || !health) return;
      if (sessionRef.current.paused) return;
      if (health.levelCallbacks === 0) {
        setAudioStalled(true);
      } else if (health.silentInput) {
        setSilentInput(true);
      }
    }, 2500);
    // C9 (v1.7): the stall timer above fires once, near take start —
    // re-check the live health every 2 s for the whole take, so a
    // headset unplugged (or a mic muted) mid-take warns instead of
    // recording silence to the end. Paused takes are skipped, and a
    // live track ending is reported by track.onended above.
    if (silenceIntervalRef.current) clearInterval(silenceIntervalRef.current);
    silenceIntervalRef.current = setInterval(() => {
      if (!takeGuardRef.current.isCurrent(generation)) return;
      const s = sessionRef.current;
      if (!s || s.paused) return;
      const health = s.getAudioHealth();
      if (health.silentInput) setSilentInput(true);
      const tracks = liveStreamRef.current?.getAudioTracks() ?? [];
      if (tracks.length > 0 && tracks.every((t) => t.readyState === 'ended')) {
        setMicDeviceLost(true);
      }
    }, 2000);
  }, [current, ayahs, currentIndex, surah, settings, stopAudio, abortLiveSession, displayRanksForRef]);

  const stopRecording = useCallback(async () => {
    // D-10 (v1.7): one stop per take — a second stop (double-tap,
    // page change, Back) awaits the in-flight stop instead of
    // running the whole post-block (and save) twice.
    if (stopInFlightRef.current) {
      await stopInFlightRef.current;
      return;
    }
    let releaseStopGate!: () => void;
    const stopGate = new Promise<void>((resolve) => {
      releaseStopGate = resolve;
    });
    stopInFlightRef.current = stopGate;
    // The generation stamped at take start (C1): a stop that
    // finishes after the user moved on must not write its result,
    // feedback or session onto the new screen.
    const generation = takeGuardRef.current.current;
    try {
    const session = sessionRef.current;
    if (!session || !current) return;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    // The live panel ends with the take; the adapter's stop() drains
    // the take recording from the worklet tap below.
    clearLiveMonitor();
    setTakePaused(false);
    pauseStartRef.current = 0;
    // The take's replay blob, built from the adapter's PCM recording
    // after session.stop() (Phase 2).
    let pendingRecording: SharedRecording | null = null;
    setMicState('checking');
    setStopTakeMs(Date.now() - recordingStartRef.current);
    // D-02/C6 (v1.7): the stop is guarded — a rejecting
    // session.stop() used to strand micState at 'checking' forever
    // with no error and no retry. On failure the take ends in
    // 'unavailable' with honest copy instead.
    // D-01/D-03 (v1.7): the stop reports its two stages and the
    // re-analysis is cancellable via stopAbortRef (Cancel button).
    const stopAbort = new AbortController();
    stopAbortRef.current = stopAbort;
    let res: SessionResult;
    try {
      res = filterCoachResult(await session.stop({
        signal: stopAbort.signal,
        onStage: (stage) => {
          setStopStage(stage);
        },
      }), current);
    } catch (err) {
      console.error('[RecitationCoach] stop failed', err);
      if (sessionRef.current === session) sessionRef.current = null;
      setStopStage(null);
      if (takeGuardRef.current.isCurrent(generation)) {
        setMicState('unavailable');
        setMicError('The check could not finish. Your recitation was not scored — try the mic again.');
        setMicErrorNext(null);
      }
      return;
    } finally {
      if (stopAbortRef.current === stopAbort) stopAbortRef.current = null;
    }
    // D-10 (v1.7): only the current take may clear the session ref
    // or reset the mic state — a newer take owns them now.
    const stillCurrent = takeGuardRef.current.isCurrent(generation);
    if (sessionRef.current === session) sessionRef.current = null;
    if (!stillCurrent) return;
    setStopStage(null);
    setMicState('idle');
    setVoiceDetected(false);
    voiceDetectedRef.current = false;
    setVadSpeaking(false);
    vadSpeakingRef.current = false;
    vadRef.current = null;
    setAudioStalled(false);
    setSilentInput(false);
    setFramesSeen(0);
    levelCountRef.current = 0;
    setResult(res);
    // v1.29 weak-ayah spaced revision (follow/unclear excluded inside).
    try {
      if (loadSettings().detectMistakes !== false) {
        localStorage.setItem(WEAK_BOOK_KEY, JSON.stringify(rememberTake(readWeakBook(), {
          words: res.words as never, peeked, followOnly: res.followOnly,
          unclear: res.unclear, reachedCount: res.reachedCount,
        }, Date.now())));
      }
    } catch { /* best-effort */ }

    // Take replay (Phase 2): the adapter recorded the take as PCM
    // via the worklet tap — the old MediaRecorder path emitted zero
    // chunks on cold first takes, so it is gone. Encode it as WAV
    // for replay; persist it ONLY when saveAudio is on (the
    // saveSessionAudio writer is unchanged). When the user opted out
    // of recording, or the tap captured nothing, say so honestly
    // instead of showing a broken player.
    try {
      const saveAudio = loadSettings().saveAudio;
      if (res.takeRecording) {
        if (saveAudio !== false) {
          const blob = encodeWavPcm16(res.takeRecording.samples, res.takeRecording.sampleRate);
          pendingRecording = {
            blob,
            fileName: recordingFileName(surah, current.ayah, current.ayah, 'wav'),
          };
          setTakeAudio(pendingRecording);
          setTakeAudioNote(null);
        } else {
          setTakeAudio(null);
          setTakeAudioNote('Recording is off — turn on “Save session audio on this device” in Settings to replay your takes.');
        }
      } else {
        setTakeAudio(null);
        setTakeAudioNote(t('coach.noAudioTake'));
      }
    } catch {
      /* recording unavailable — reciting still counts */
      setTakeAudio(null);
      setTakeAudioNote(t('coach.noAudioTake'));
    }

    const resWordsByRef = new Map(res.words.map((rw) => [rw.word, rw]));
    // Confirmed mistakes, mapped to DISPLAY keys through the
    // alignment — a checker location is a REF number, never a display
    // rank (word-numbering fix 2a). Phase 1: a word the result calls
    // 'uncertain' is NOT confirmed — the engine's raw mistake list can
    // still carry a flag the checker later doubted (resolved), so
    // only words whose final status is wrong/missed count as confirmed.
    const confirmedKeys = new Set<string>();
    for (const m of res.mistakes) {
      const finalStatus = resWordsByRef.get(m.location.word)?.status;
      if (finalStatus === 'uncertain' || finalStatus === 'self-corrected') continue;
      for (const d of displayRanksForRef(m.location.word - 1)) {
        confirmedKeys.add(wordKey(m.location.surah, m.location.ayah, d + 1));
      }
    }
    // Map the result onto the DISPLAY spoken words through the REF
    // alignment: a display word takes the worst status among its REF
    // partners (a split shares one REF word; a merge's display word
    // is missed when any of its REF words was missed). Never match
    // by `rw.word === engineIndex + 1` — that raw equality names a
    // neighbour wherever Uthmani and Indo-Pak word breaks differ
    // (2:255, 2:282, 18:110). A result entry past the last spoken
    // word has no display word and is dropped.
    // Phase 1: 'uncertain' ranks between 'correct' and 'missed' — a
    // word the checker doubted is not definitely right, but it is not
    // a definite mistake either.
    const statusRank = (s: FeedbackWord['status'] | 'provisional' | 'withdrawn'): number =>
      s === 'wrong' ? 4 : s === 'missed' ? 3 : s === 'uncertain' ? 2 : s === 'correct' || s === 'self-corrected' ? 1 : 0;
    const feedback: FeedbackWord[] = [];
    for (const w of words) {
      const refRanks = refRanksForDisplay(w.engineIndex);
      let status: FeedbackWord['status'] = 'not-reached';
      for (const r of refRanks) {
        const found = resWordsByRef.get(r + 1);
        if (found && found.status !== 'provisional' && found.status !== 'withdrawn' && found.status !== 'tracking' && statusRank(found.status) > statusRank(status)) status = found.status;
      }
      feedback.push({
        key: wordKey(current.surah, current.ayah, w.engineIndex + 1),
        display: w.display,
        status,
        confirmed: confirmedKeys.has(wordKey(current.surah, current.ayah, w.engineIndex + 1)),
        refRanks,
        refRank: refRanks[0] ?? w.engineIndex,
      });
    }
    setFeedbackWords(feedback);
    setPhase('feedback');

    const missedWords = feedback.filter((w) => w.status === 'missed' || w.status === 'wrong' || w.status === 'extra');
    const uncertainWords = feedback.filter((w) => w.status === 'uncertain');
    // D-06 (v1.7) — THE SCORING RULE: a take counts as clean ONLY
    // when EVERY word of the passage was reached. 'not-reached' words
    // are words the take never got to (early stop) — the reached
    // words may all be correct, but the ayah was never fully
    // recited, so the take is partial, not clean. An uncertain word
    // still counts as reached (the tracker observed it, the checker
    // doubted it) — uncertainty is handled by uncertainOnly below,
    // not by this predicate.
    const complete =
      feedback.length > 0 && feedback.every((w) => w.status !== 'not-reached');
    // Phase 1: an uncertain word is not a mistake, so it does not
    // block allCorrect by itself — but the take is not recorded as a
    // clean 'correct' either (see persistAttempt's uncertainOnly: the
    // streak does not move on evidence the checker doubted).
    const allCorrect =
      complete && !peeked && !res.unclear && missedWords.length === 0 && res.reachedCount > 0 &&
      feedback.every((w) => w.status === 'correct' || w.status === 'self-corrected' || w.status === 'uncertain');
    const minutes = Math.max(res.durationMs / 60000, 0.1);
    // Mistake detection, read fresh (Settings → Recitation): off means
    // the take is follow-along only, whatever the engine flagged.
    let detectMistakes = true;
    try {
      detectMistakes = loadSettings().detectMistakes !== false;
    } catch {
      /* settings unreadable — judge as usual */
    }
    if (!detectMistakes || res.followOnly || res.words.some((w) => w.helped)) {
      // Follow-along: highlight only, no judgement — count the minutes,
      // never log a mistake or touch the streak.
      let p = loadProgress();
      p = recordMinutes(p, minutes);
      saveProgress(p);
      setPendingFix(false);
      return;
    }
    if (settings?.dontProgress) {
      // "Don't progress until mistake is fixed": hold on this ayah until
      // a later attempt comes back clean.
      setPendingFix(missedWords.length > 0);
    }
    persistAttempt({
      allCorrect,
      peeked,
      minutes,
      // Phase 1: uncertain words and no definite mistakes — the take
      // counts its minutes but moves neither the streak nor the
      // corrected-mistakes list (see persistAttempt).
      uncertainOnly: uncertainWords.length > 0 && missedWords.length === 0 && !peeked,
      // D-06: an early-stop take is partial — its minutes count and
      // its confirmed mistakes are logged, but it moves neither the
      // streak nor the corrected-mistakes list (see persistAttempt).
      partial: !complete,
      // Stage 5 (§10/§11): each mistake carries its word position and
      // the checker's own class. Recognition uncertainty is never logged
      // as a mistake: only CONFIRMED checker events reach here (Phase 1:
      // the old "observed miss" inference is gone — an unobserved word
      // without a confirmed flag is 'not-reached', never logged).
      // Stored word = the REF (Uthmani) word and wordIndex = REF - 1
      // (word-numbering fix 2a) — the documented "word as stored
      // (Uthmani)" contract. A split's two display words share one REF
      // word (deduped here, so one mistake is not logged twice); a
      // merge's one display word is two REF words, both logged.
      mistakes: (() => {
        const byRef = new Map<
          number,
          {
            surah: number;
            ayah: number;
            word: string;
            expected: string;
            heard?: string;
            wordIndex: number;
            type: MistakeType;
            source: 'engine';
          }
        >();
        for (const w of missedWords) {
          for (const refRank of w.refRanks) {
            if (byRef.has(refRank)) continue;
            const rw = resWordsByRef.get(refRank + 1);
            // REF (Uthmani) word from the result; fall back to the
            // display word only when the result has no such entry.
            const display = rw?.display ?? w.display;
            const heard = rw?.heard;
            const eventClass = res.mistakes.find(
              (m) => m.location.surah === current.surah && m.location.ayah === current.ayah && m.location.word === refRank + 1,
            )?.errorClass;
            const type: MistakeType =
              eventClass === 'wrong_word'
                ? 'incorrect'
                : eventClass === 'added_word'
                  ? 'extra'
                  : eventClass === 'skipped_passage'
                    ? 'skipped'
                    : 'missed';
            byRef.set(refRank, {
              surah: current.surah,
              ayah: current.ayah,
              word: display,
              expected: display,
              ...(heard ? { heard } : {}),
              wordIndex: refRank,
              type,
              source: 'engine' as const,
            });
          }
        }
        return [...byRef.values()];
      })(),
    });

    // Session record + persisted audio. Accuracy is the REAL measured
    // accuracy from this session's result (correct / reached words),
    // never a formula derived from the mistake log.
    // D-04/D-10 (v1.7): one record per take id — a re-entered stop
    // claims the id once; the repeat saves neither audio nor record.
    const sessionId = sessionIdRef.current ?? newSessionId();
    const firstSave = claimSessionId(sessionId);
    let audioId: string | undefined;
    if (firstSave && pendingRecording && settings?.saveAudio === true) {
      const saved = await saveSessionAudio(sessionId, pendingRecording.blob, {
        date: new Date().toISOString(),
        rangeLabel,
        durationSec: Math.round(res.durationMs / 1000),
        mistakes: missedWords.length,
      });
      if (saved) {
        audioId = sessionId;
      }
    }
    if (firstSave) {
      recordCoachSession({
        id: sessionId,
        date: new Date().toISOString(),
        range: rangeLabel,
        surah: surahName,
        durationSec: Math.round(res.durationMs / 1000),
        accuracy: res.reachedCount > 0 ? (res.correctCount / res.reachedCount) * 100 : 0,
        mistakes: missedWords.length,
        // D-06: coverage — a partial take records how far it got, so
        // history never presents "1 of 7 words, all correct" as a
        // clean take. reached = words whose status is not 'not-reached'.
        reachedWords: feedback.filter((w) => w.status !== 'not-reached').length,
        totalWords: feedback.length,
        complete,
        ...(audioId ? { audioId } : {}),
      });
    }
    } finally {
      // D-10 (v1.7): the stop gate always clears — even on a failed
      // stop or an early return — so the next stop is never stuck
      // behind a settled gate.
      if (stopInFlightRef.current === stopGate) stopInFlightRef.current = null;
      releaseStopGate();
    }
  }, [current, words, surah, surahName, rangeLabel, peeked, persistAttempt, settings, refRanksForDisplay, displayRanksForRef, clearLiveMonitor]);

  /** Pause the live take (Phase 2): suspends the adapter's
   *  AudioContext, so no audio reaches the tracker and the session
   *  clock stops — the take keeps its place, word position, timer
   *  and live lights. Resume continues the same take. */
  const pauseTake = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || micState !== 'recording' || takePaused) return;
    pauseStartRef.current = Date.now();
    setTakePaused(true);
    await session.pause();
  }, [micState, takePaused]);

  /** Resume a paused take (same take, same ayah, same word position). */
  const resumeTake = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || micState !== 'recording' || !takePaused) return;
    if (pauseStartRef.current > 0) {
      recordingStartRef.current += Date.now() - pauseStartRef.current;
      pauseStartRef.current = 0;
    }
    await session.resume();
    setTakePaused(false);
  }, [micState, takePaused]);

  /**
   * Begin a take: prepare the mic in this tap, then start once the
   * engine is ready (factored out of onMicTap so Retry can reuse
   * the same path). The capture prepared here rides in
   * preparedCaptureRef until the engine is ready.
   */
  const beginTake = useCallback(async () => {
    if (engineState === 'unsupported') {
      setMicError(micProblemMessage('unsupported'));
      return;
    }
    // MIC PREPARE — H5 mirror (2026-12-01): prepare SYNCHRONOUSLY in
    // this tap, BEFORE any await. `prepareMicrophoneStandalone()`
    // needs only the web module (warmed at mount — no model
    // download), so the AudioContext is created + resumed and
    // getUserMedia starts while the gesture is fresh, even on a cold
    // first tap while the model is still loading. The old
    // order awaited the engine load first and prepared in the
    // pending-start effect seconds later, outside the gesture — the
    // context stayed suspended and zero frames reached the model
    // (the installed PWA hit this on every cold launch, both
    // platforms). A capture already held from an earlier tap is
    // reused, never prepared twice.
    // COLD-TAP HOLE (Phase 1, mic upgrade): when the module is not
    // warm yet the prepare throws and the take used to fall back to
    // preparing after the engine load, outside the gesture. Instead,
    // warm JUST the web module now — the small JS chunk, never the
    // model — and prepare again immediately, still inside this tap's
    // async continuation while transient activation is alive. The H5
    // rule stands: the model load is never awaited before the prepare.
    if (!preparedCaptureRef.current) {
      try {
        preparedCaptureRef.current = prepareMicrophoneStandalone();
      } catch {
        preparedCaptureRef.current = null;
        await warmWebModule();
        try {
          preparedCaptureRef.current = prepareMicrophoneStandalone();
        } catch {
          preparedCaptureRef.current = null;
        }
      }
    }
    if (engineRef.current) {
      void startRecording(takePreparedCapture());
      return;
    }
    if (engineState === 'failed') {
      // Retry the download — one tap, not two.
      pendingStartRef.current = true;
      void loadEngineNow();
      return;
    }
    // Engine still loading (or idle): start the download and begin the
    // take the moment it is ready — one tap, not two. The capture
    // prepared above rides in preparedCaptureRef until then.
    pendingStartRef.current = true;
    void loadEngineNow();
  }, [engineState, startRecording, loadEngineNow, takePreparedCapture]);

  /** The big round mic button: tap to recite, tap again to stop. */
  const onMicTap = useCallback(async () => {
    if (micState === 'recording') {
      void stopRecording();
      return;
    }
    if (micState === 'requesting' || micState === 'checking') return;
    // A new take starts with the words hidden (the point is reciting
    // from memory). The peek state belongs to this attempt — it is
    // cleared by Try again / Next ayah, not here.
    setArabicHidden(true);
    setResult(null);
    setFeedbackWords([]);
    setLiveWords({});
    mistakeSoundKeysRef.current.clear();
    setMicError(null);
    setMicErrorNext(null);
    setPhase('ready');
    void beginTake();
  }, [micState, stopRecording, beginTake]);

  // A mic tap that arrived while the engine was loading starts the take
  // as soon as the engine is ready — with the capture its tap prepared,
  // so the AudioContext is still the one created inside the gesture.
  useEffect(() => {
    if (pendingStartRef.current && engineState === 'ready') {
      pendingStartRef.current = false;
      void startRecording(takePreparedCapture());
    }
  }, [engineState, startRecording, takePreparedCapture]);

  // Cleanup on unmount: stop any live session; the engine stays cached.
  // Mic round 2, Job 1: the shared engine is refcounted, not unloaded
  // — releaseEngine() drops this screen's ref; the engine itself
  // lives until pagehide so the next screen starts warm.
  // C4/C24 (v1.7): the teardown runs in one place — invalidate the
  // take generation (an in-flight startMic aborts itself on its next
  // generation check instead of starting a take on an unmounted
  // screen), cancel the load and any in-flight re-analysis, release
  // the prepared capture, destroy the monitor, and dispose the
  // session. Nothing live survives the screen.
  useEffect(() => {
    // Capture the guard object (not its .current) for the cleanup —
    // reading takeGuardRef.current inside the cleanup is a stale-ref
    // lint warning and the guard itself never changes identity.
    const guard = takeGuardRef.current;
    return () => {
      guard.invalidate();
      if (timerRef.current) clearInterval(timerRef.current);
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
      if (silenceIntervalRef.current) clearInterval(silenceIntervalRef.current);
      startInFlightRef.current = false;
      pendingStartRef.current = false;
      loadAbortRef.current?.abort();
      stopAbortRef.current?.abort();
      preparedCaptureRef.current?.release();
      preparedCaptureRef.current = null;
      try {
        monitorRef.current?.destroy();
      } catch {
        /* already destroyed */
      }
      monitorRef.current = null;
      const s = sessionRef.current;
      sessionRef.current = null;
      if (s) {
        void s.abort().catch(() => undefined);
        s.dispose();
      }
      engineRef.current = null;
      releaseEngine();
      stopAudio();
    };
  }, [stopAudio]);

  // C4/C10 (v1.7): system Back during a live take stops the take
  // first and stays — it never exits the app or navigates away with
  // a live mic and no UI. During 'checking' Back cancels the
  // re-check (the live result stands). While the engine is still
  // loading with a prepared capture, Back cancels the load and
  // releases the capture. Otherwise Back behaves as normal.
  const stopRecordingRef = useRef<() => Promise<void>>(async () => undefined);
  const cancelLoadRef = useRef<() => void>(() => undefined);
  const micBackHandlerRef = useRef<() => boolean>(() => false);
  // v1.8 (item 6): state the previous Back already acted on (watchdog).
  const micBackWatchRef = useRef<string | null>(null);
  // Ref mirrors are assigned in an effect, not during render (the
  // react-hooks ref rule): the effect runs after every render, so
  // the mirrors are fresh before any Back press can use them.
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
    cancelLoadRef.current = cancelLoad;
    micBackHandlerRef.current = () => {
      const state = micStateRef.current;
      if (state !== 'recording' && state !== 'checking' && state !== 'requesting') {
        micBackWatchRef.current = null;
        return false;
      }
      // v1.8 (item 6) stuck-state watchdog: a second Back in the
      // SAME state means the first action never landed — force
      // idle instead of consuming every Back forever.
      if (micBackWatchRef.current === state) {
        micBackWatchRef.current = null;
        takeGuardRef.current.invalidate();
        loadAbortRef.current?.abort();
        stopAbortRef.current?.abort();
        pendingStartRef.current = false;
        const session = sessionRef.current;
        sessionRef.current = null;
        if (session) {
          void session.abort().catch(() => undefined);
          session.dispose();
        } else {
          preparedCaptureRef.current?.release();
        }
        preparedCaptureRef.current = null;
        setMicState('idle');
        return true;
      }
      // True ONLY when an action was actually taken.
      if (state === 'recording') {
        micBackWatchRef.current = state;
        void stopRecordingRef.current();
        return true;
      }
      if (state === 'checking' && stopAbortRef.current) {
        micBackWatchRef.current = state;
        stopAbortRef.current.abort();
        return true;
      }
      if (state === 'requesting') {
        micBackWatchRef.current = state;
        cancelLoadRef.current();
        return true;
      }
      return false;
    };
  });
  useEffect(() => {
    const owner = {};
    setMicBackHandler(owner, () => micBackHandlerRef.current());
    return () => setMicBackHandler(owner, null);
  }, []);
  /* Mic lifecycle (v1.17): backgrounding ends a live take (saved as
   * a normal stop); a lost device (call/headset/track ended) stops
   * instead of recording silence. */
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && micStateRef.current === 'recording') {
        void stopRecordingRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useEffect(() => {
    if (micDeviceLost && micStateRef.current === 'recording') {
      void stopRecordingRef.current();
    }
  }, [micDeviceLost]);

  // C9 (v1.7): the mic device list changing mid-take (headset
  // unplugged/plugged) — re-check the live track and warn instead
  // of recording silence. The track.onended handler in
  // startRecording catches the track itself ending; this catches
  // the device disappearing from the system list.
  useEffect(() => {
    if (micState !== 'recording') return;
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onChange = () => {
      const tracks = liveStreamRef.current?.getAudioTracks() ?? [];
      if (tracks.length > 0 && tracks.every((t) => t.readyState === 'ended')) {
        setMicDeviceLost(true);
      }
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [micState]);

  /* ---------------- word playback (tap a missed word) ---------------- */

  /**
   * Hear JUST one word: the ayah's MP3, seeked to the word's segment
   * start (Quran.com timings) and stopped at its segment end. The
   * queue is left empty, so nothing follows the word. A hold during a
   * mic take is ignored silently. The sounding word lights green while
   * it sounds, even when it is a red mistake word — green means
   * "sounding now", red means "mistake".
   */
  const playWord = useCallback(
    (refRank: number) => {
      if (micState !== 'idle') return;
      const audio = audioRef.current;
      if (!current?.audioUrl || !audio) return;
      // `refRank` is the Uthmani SPOKEN rank (REF - 1): segments and
      // segKeys are Uthmani-spoken, so the lookup key is the REF key.
      // The blind positional fallback is gone (word-numbering fix
      // 1b): segmentForSpokenRank plays the containing segment when
      // the word has none of its own, and never a later word.
      const key = wordKey(current.surah, current.ayah, refRank + 1);
      let seg: AudioSegment | undefined;
      if (current.segments && current.segKeys) {
        seg = segmentForSpokenRank(current.segments, current.segKeys, key);
      }
      if (!seg) {
        setWordNote(t('mistakes.noWordAudio'));
        return;
      }
      const startMs = seg[2];
      const endMs = Math.max(seg[3], startMs + 200);
      // A containing segment plays the passage around the word, not
      // just the word — say so honestly.
      setWordNote(
        current.segments && current.segKeys && !isExactSegment(current.segments, current.segKeys, key, seg)
          ? t('mistakes.wordAudioPassage')
          : null,
      );
      stopAudio();
      wordStopRef.current = { endMs };
      // Light the display word(s) sounding: the first display partner
      // of the REF word.
      setPlayingWordKey(wordKey(current.surah, current.ayah, displayRanksForRef(refRank)[0] + 1));
      audio.src = current.audioUrl.startsWith('/') ? current.audioUrl : `${AUDIO_BASE}${current.audioUrl}`;
      try {
        audio.playbackRate = readListenSpeed();
      } catch {
        /* playbackRate unsupported — the word still plays at 1x */
      }
      // preload="none" never fetches on a bare src assignment, so the
      // old code waited for `loadedmetadata` that never fired — the
      // chip turned green, readyState stayed 0, no request went out
      // and no sound played. Force the fetch with load(), then seek
      // once metadata lands, with a timeout that plays anyway rather
      // than leaving the chip green and silent forever.
      audio.load();
      // The seek is async: play only once it lands ('seeked'), with a
      // timeout that plays anyway rather than leaving silence.
      const attemptPlay = () => {
        audio.play().catch(() => {
          setPlayingWordKey(null);
          wordStopRef.current = null;
        });
      };
      const doSeek = () => {
        try {
          audio.currentTime = Math.max(0, startMs / 1000);
        } catch {
          attemptPlay();
          return;
        }
        if (!audio.seeking) {
          attemptPlay();
          return;
        }
        let done = false;
        const onSeeked = () => {
          if (done) return;
          done = true;
          audio.removeEventListener('seeked', onSeeked);
          attemptPlay();
        };
        audio.addEventListener('seeked', onSeeked);
        window.setTimeout(() => {
          if (!done) {
            done = true;
            audio.removeEventListener('seeked', onSeeked);
            if (audio.paused) attemptPlay();
          }
        }, 1500);
      };
      if (audio.readyState >= 1) doSeek();
      else {
        // Seek needs metadata; if it never arrives (hung fetch), play
        // anyway after a bounded wait instead of hanging silent.
        let metaDone = false;
        const onMeta = () => {
          if (metaDone) return;
          metaDone = true;
          window.clearTimeout(metaTimer);
          doSeek();
        };
        const metaTimer = window.setTimeout(() => {
          if (metaDone) return;
          metaDone = true;
          audio.removeEventListener('loadedmetadata', onMeta);
          doSeek();
        }, 4000);
        audio.addEventListener('loadedmetadata', onMeta, { once: true });
      }
    },
    [current, micState, stopAudio, t, displayRanksForRef],
  );

  /* v1.6 FIX 1 — preload the ayah MP3 when feedback renders, so
   *  tapping a missed word plays at once instead of waiting on a cold
   *  MP3 load (up to a 4 s metadata wait in playWord). Only while the
   *  mic is idle and nothing is playing; the element is the same one
   *  playWord seeks on, so the metadata is already warm on tap. */
  useEffect(() => {
    if (phase !== 'feedback' || !current?.audioUrl) return;
    if (micState !== 'idle') return;
    const audio = audioRef.current;
    if (!audio) return;
    const src = current.audioUrl.startsWith('/') ? current.audioUrl : `${AUDIO_BASE}${current.audioUrl}`;
    if (audio.src !== src) {
      audio.src = src;
      audio.load();
    }
  }, [phase, current?.audioUrl, micState]);

  /* ---------------- navigation ---------------- */

  const resetAttempt = useCallback(() => {
    stopAudio();
    setResult(null);
    setFeedbackWords([]);
    setLiveWords({});
    setPeeked(false);
    setRevealedCount(0);
    setPeekCount(0);
    setPendingFix(false);
    setPlayingWordKey(null);
    setWordNote(null);
    setMicError(null);
    setMicErrorNext(null);
    setTakeAudio(null);
    setTakeAudioNote(null);
    setActiveTarget(undefined);
    mistakeSoundKeysRef.current.clear();
    setPhase('ready');
  }, [stopAudio]);

  /** v1.6 FIX 3 — "Recite again": clear the colours/result and start
   *  a fresh take in the same tap, so the gesture stays fresh for the
   *  mic prepare (beginTake prepares synchronously in the tap).
   *  C2 (v1.7): guarded against the stop window — while a stop is
   *  still checking, a reset here would race the stop's post-block
   *  (and its persist) onto the new take. The button only renders
   *  in feedback, but the guard makes the race impossible even if
   *  the phase flips early. */
  const reciteAgain = useCallback(() => {
    if (micStateRef.current === 'checking' || stopInFlightRef.current) return;
    resetAttempt();
    setArabicHidden(true);
    void beginTake();
  }, [resetAttempt, beginTake]);

  /**
   * Retry the take (Phase 2): abandon the live take cleanly and start
   * the same ayah again, without leaving the screen. The abort runs
   * first; beginTake then prepares fresh inside this tap's gesture.
   */
  const retryTake = useCallback(async () => {
    if (micState !== 'recording') return;
    await abortLiveSession();
    setMicState('idle');
    resetAttempt();
    setArabicHidden(true);
    setPhase('ready');
    await beginTake();
  }, [micState, abortLiveSession, resetAttempt, beginTake]);

  const internalHasNext = currentIndex < ayahs.length - 1;
  const canGoNext = onNextAyah ? (hasNextAyah ?? true) : internalHasNext;
  // Drill mode bypasses the "don't progress until fixed" hold — the
  // drill's Next is owned by the parent, and stranding the user on a
  // drilled word would break the queue.
  const nextBlockedByFix = !drillMode && pendingFix && feedbackWords.some((w) => w.status === 'missed' || w.status === 'wrong' || w.status === 'extra');
  const nextAyah = useCallback(() => {
    // D-10 (v1.7): never navigate while a stop is being checked —
    // the in-flight stop's post-block would land on the new ayah.
    // The Next button is disabled while checking; this guards the
    // parent-owned path too.
    if (micStateRef.current === 'checking' || stopInFlightRef.current) return;
    // Leaving mid-take (the main-row Next ayah is always visible):
    // end the live session first so no invisible mic session survives
    // the move. The parent-owned path remounts the coach anyway; the
    // internal path (surah-page memorise coach) needs this abort.
    if (sessionRef.current) {
      void abortLiveSession();
      setMicState('idle');
    }
    if (onNextAyah) {
      onNextAyah();
      return;
    }
    if (currentIndex >= ayahs.length - 1) return;
    const next = currentIndex + 1;
    resetAttempt();
    // The next ayah starts shown, like a fresh visit — the hide
    // belongs to the take that just ended, not the new ayah.
    setArabicHidden(false);
    setCurrentIndex(next);
    onAyahChange?.(ayahs[next]?.ayah ?? 0);
  }, [onNextAyah, currentIndex, ayahs, resetAttempt, onAyahChange, abortLiveSession]);

  const peekNext = useCallback(() => {
    setRevealedCount((c) => c + 1);
    setPeekCount((c) => c + 1);
    setPeeked(true);
  }, []);

  const peekRest = useCallback(() => {
    setRevealedCount(10000);
    setPeekCount((c) => c + 1);
    setPeeked(true);
  }, []);

  /* ---------------- translation & voice picker ----------------
     One small sheet with two picks — Translation (the real
     105-translation catalogue, grouped by language) and Voice (the
     real 12 reciters). Picks persist in the same settings store
     Settings uses (reciterId / translationId), so they stick across
     visits and stay in sync; the parent refetches the ayah with the
     new translation/reciter (onSettingsChange). Only rendered when
     the parent owns that refetch (the /hifz/recite screen). */
  const [pickerOpen, setPickerOpen] = useState(false);
  /* G10 (v1.7 repair): the Translation & voice sheet traps focus
     (initial focus inside, Tab stays inside, focus returns to the
     trigger on close) via the shared hook; Escape closes it. */
  const pickerPanelRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(pickerPanelRef, pickerOpen);
  // v1.8 (item 6): system Back closes the picker sheet first.
  useModalBackHandler(pickerOpen, () => {
    setPickerOpen(false);
    return true;
  });
  useEffect(() => {
    if (!pickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pickerOpen]);
  const [pickerTranslationId, setPickerTranslationId] = useState<number | null>(null);
  const [pickerReciterId, setPickerReciterId] = useState<number | null>(null);
  const openPicker = useCallback(() => {
    try {
      const st = loadSettings();
      setPickerTranslationId(st.translationId);
      setPickerReciterId(st.reciterId);
    } catch {
      /* defaults shown until a pick is made */
    }
    setPickerOpen(true);
  }, []);
  const changeTranslation = useCallback(
    (id: number) => {
      setPickerTranslationId(id);
      try {
        const next = { ...loadSettings(), translationId: id };
        saveSettings(next);
        setSettings(next);
      } catch {
        /* the pick still shows; the refetch below still runs */
      }
      onSettingsChange?.();
    },
    [onSettingsChange],
  );
  const changeReciter = useCallback(
    (id: number) => {
      setPickerReciterId(id);
      try {
        const next = { ...loadSettings(), reciterId: id };
        saveSettings(next);
        setSettings(next);
      } catch {
        /* the pick still shows; the refetch below still runs */
      }
      onSettingsChange?.();
    },
    [onSettingsChange],
  );

  /* ---------------- derived render state ---------------- */

  const recording = micState === 'recording';
  const correctCount = Object.values(liveWords).filter((v) => v === 'correct' || v === 'self-corrected').length;
  const progress = words.length > 0 ? correctCount / words.length : 0;
  const missedWords = feedbackWords.filter((w) => w.status === 'missed' || w.status === 'wrong' || w.status === 'extra');
  const uncertainWords = feedbackWords.filter((w) => w.status === 'uncertain');
  const notHeardCount = feedbackWords.filter((w) => w.status === 'not-reached').length;
  const rightCount = feedbackWords.filter((w) => w.status === 'correct' || w.status === 'self-corrected').length;
  const unclear = !!result && (result.unclear || result.noSpeech || result.reachedCount === 0);
  const timer = `${Math.floor(recordingSecs / 60)}:${String(recordingSecs % 60).padStart(2, '0')}`;
  const statusText = recording
    ? takePaused
      ? `${t('mic.paused')} · ${timer}`
      : vadSpeaking
        ? `${t('coach.statusVoiceDetected')} · ${timer}`
        : voiceDetected
          ? `${t('coach.statusPausedKeep')} · ${timer}`
          : framesSeen === 0
            ? `${t('coach.statusMicConnected')} · ${timer}`
            : `${t('coach.statusListening')} · ${timer}`
    : micState === 'requesting'
      ? preparingSession
        ? t('coach.statusPreparing')
        : t('coach.statusAskingMic')
      : micState === 'checking'
        ? stopStage
          // D-03 (v1.7): the two stop stages are labelled separately
          // — finishing the last second of audio vs re-checking the
          // recording — so the wait reads honestly.
          ? stopStageLabel(stopStage, stopTakeMs ?? undefined)
          : t('coach.statusChecking')
        : null;

  /** Class for one word in the ayah line: live colours while reciting,
   *  feedback colours after, plain otherwise. While a missed word is
   *  sounding (tap to hear it), it lights green — green means
   *  "sounding now", red means "mistake". */
  const wordClass = (key: string): string | undefined => {
    if (playingWordKey === key) return 'live-word-correct';
    // Listen follow-along: the word sounding now lights green, like
    // the reader — green means "sounding now", red means "mistake".
    if (listenWordKey === key) return 'live-word-correct';
    if (phase === 'feedback') {
      const fw = feedbackWords.find((f) => f.key === key);
      if (fw?.status === 'correct' || fw?.status === 'self-corrected') return 'live-word-correct';
      if (fw?.status === 'missed' || fw?.status === 'wrong' || fw?.status === 'extra') return 'live-word-wrong';
      if (fw?.status === 'uncertain') return 'live-word-uncertain';
      return undefined;
    }
    const live = liveWords[key];
    if (live === 'correct' || live === 'self-corrected') return 'live-word-correct';
    if (live === 'wrong' || live === 'missed' || live === 'extra') return 'live-word-wrong';
    if (live === 'uncertain' || live === 'provisional') return 'live-word-uncertain';
    if (live === 'tracking') return 'live-word-tracking';
    // Practise target: amber — never green/red, which mean
    // "sounding now" / "mistake". Live + feedback colours win.
    if (
      targetEngineIndex !== null &&
      key === wordKey(surah, current?.ayah ?? 0, targetEngineIndex + 1)
    ) {
      return 'target-word';
    }
    return undefined;
  };

  return (
    <section aria-label={t('coach.reciteNamed').replace('{name}', surahName)} className="mint-tint rounded-2xl p-5 shadow-card">
      <audio ref={audioRef} preload="none" className="hidden" />

      {!online && (
        <p role="status" className="mb-3 text-sm text-[#5b6b62]">
          {t('coach.offlineNote')}
        </p>
      )}

      {/* Practise landing — name the missed word, highlight it in the
          ayah below, and offer to hear just that word. The word is
          split out of the sentence so the Arabic renders RTL inside
          the English line. */}
      {activeTarget && (
        <div className="mb-3 rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-4 py-3">
          <p className="text-sm font-semibold text-[#1C2420]">
            {(() => {
              const parts = t('coach.missedWordHere').split('{word}');
              return (
                <>
                  {parts[0]}
                  <span dir="rtl" lang="ar" className="font-quran text-lg">
                    {activeTarget.display}
                  </span>
                  {parts[1] ?? ''}
                </>
              );
            })()}
          </p>
          {targetEngineIndex !== null && targetRefRank !== null && (
            <button
              type="button"
              onClick={() => playWord(targetRefRank)}
              className="mt-2 min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {t('mistakes.hearCorrectWord')}
            </button>
          )}
          {targetEngineIndex === null && (
            <p role="status" className="mt-2 text-sm text-[#5b6b62]">
              {t('coach.wordNotFound')}
            </p>
          )}
          {wordNote && (
            <p role="status" className="mt-2 text-sm text-[#5b6b62]">
              {wordNote}
            </p>
          )}
        </div>
      )}

      {/* The ayah — big Arabic, translation small underneath in grey. */}
      <div className="px-1 py-2">
        <p ref={ayahTextRef} dir="rtl" lang="ar" translate="no" className="font-quran text-right text-3xl leading-loose text-[#1C2420]">
          {words.map((w) => {
            const key = wordKey(current?.surah ?? surah, current?.ayah ?? 0, w.engineIndex + 1);
            const live = liveWords[key];
            const shown =
              !arabicHidden ||
              phase === 'feedback' ||
              live === 'correct' ||
              live === 'self-corrected' ||
              live === 'wrong' ||
              live === 'missed' ||
              w.engineIndex < revealedCount ||
              // The target word is always visible, or the banner
              // would name a word the user cannot see.
              (targetEngineIndex !== null && w.engineIndex === targetEngineIndex);
            if (!shown) {
              // Hidden words render as invisible text — the same
              // glyphs, so a peek changes nothing geometrically. The
              // old width-estimated blank rules reflowed the ayah on
              // every peek and pushed the mic button down under the
              // user's finger (the "peek stops the mic" mis-tap).
              return (
                <span key={key} aria-hidden="true" className="invisible">
                  {w.display}{' '}
                </span>
              );
            }
            return (
              <span key={key} className={wordClass(key)}>
                {w.display}{' '}
              </span>
            );
          })}
          <span className="mx-1 inline-flex h-8 w-8 items-center justify-center align-middle text-muted" aria-hidden="true">
            <svg viewBox="0 0 40 40" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="20" cy="20" r="14.5" />
              <rect x="9.5" y="9.5" width="21" height="21" />
              <rect x="9.5" y="9.5" width="21" height="21" transform="rotate(45 20 20)" />
            </svg>
          </span>
        </p>
        {current?.translation && (
          <p
            lang={translationLangTag(settings?.translationId ?? 20)}
            dir={translationLangDir(settings?.translationId ?? 20)}
            translate="no"
            className="mt-4 border-t border-hairline pt-3 text-[15px] leading-relaxed text-muted"
          >
            {current.translation}
          </p>
        )}
      </div>

      {/* Peek — only while the words are hidden and before the result. */}
      {arabicHidden && phase !== 'feedback' && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={peekNext}
            className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {t('coach.peekNext')}
          </button>
          <button
            type="button"
            onClick={peekRest}
            className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {t('coach.showAllWords')}
          </button>
          {peeked && (
            <p role="status" className="text-xs text-[#5b6b62]">
              {peekCount > 1 ? t('coach.peekedTimes').replace('{n}', String(peekCount)) : t('coach.peekedOnce')}
            </p>
          )}
        </div>
      )}

      {/* Thin progress line while reciting: how far through the ayah. */}
      {recording && (
        <div className="mt-4">
          <div className="h-1 overflow-hidden rounded-full bg-[#E5E7EB]" aria-hidden="true">
            <div className="h-full bg-[#1C2420] transition-[width] duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          {statusText && (
            <p role="status" className="mt-2 text-center text-sm font-semibold text-[#1C2420]">
              {statusText}
            </p>
          )}
          {audioStalled && (
            <p role="alert" className="mx-auto mt-2 max-w-md rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm">
              {t('coach.audioStalled')}{' '}
              <Link href="/hifz/diagnostics" className="font-semibold text-[#1C2420] underline">
                {t('coach.micCheck')}
              </Link>
              .
            </p>
          )}
          {silentInput && !audioStalled && (
            <p role="alert" className="mx-auto mt-2 max-w-md rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm">
              {t('coach.micSilent')}
            </p>
          )}
          {micDeviceLost && (
            <p role="alert" className="mx-auto mt-2 max-w-md rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm">
              {t('coach.micDisconnected')}
            </p>
          )}
          {/* Live waveform + level (Phase 2): real mic data, drawn
              from the take's AnalyserNode copy — never an animation.
              Pause/Resume keep the same take; Retry starts the ayah
              again without leaving the screen. The banner is collapsed
              by default (a 40px pill) so it never blocks the ayah;
              expanding shows the full live block. */}
          <div className="mt-2 flex flex-col items-center">
            {micExpanded ? (
              <>
                <MicLiveFeedback
                  monitor={monitor}
                  paused={takePaused}
                  active={recording}
                  floorDbRef={floorDbRef}
                  voiceDetectedRef={voiceDetectedRef}
                />
                {/* Silence hint (Phase 3): "listening / paused" from
                    Silero VAD on the same audio Tilawa hears. Hint only —
                    it never stops the take; Stop is still the user's. */}
                <SileroVadIndicator state={silero.uiState} pauseCount={silero.pauseCount} />
                <StudioBar active paused={takePaused} result={result}
                  currentKey={`${current.surah}:${current.ayah}`}
                  hintWords={words.map((w) => w.display)}
                  hintPos={coachHintPosRef.current}
                  onHint={(level)=>{ const pos=coachHintPosRef.current; const n=level>=5?words.length:level===4?3:1; const start=level>=5?0:pos; for(let d=0;d<n;d++){const w=words[start+d]; if(w) studioHelpRef.current.add(`${current.surah}:${current.ayah}:${w.engineIndex+1}`);} return words.slice(start,start+n).map(w=>w.display).join(' '); }}
                  onPause={pauseTake} onResume={resumeTake} />
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void (takePaused ? resumeTake() : pauseTake())}
                    aria-label={takePaused ? t('mic.resumeReciting') : t('mic.pauseReciting')}
                    className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
                  >
                    {takePaused ? t('mic.resume') : t('mic.pause')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void retryTake()}
                    aria-label={t('coach.retryAyah')}
                    className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
                  >
                    {t('common.retry')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMicExpanded(false)}
                    aria-label={t('mic.hideDetails')}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-2 py-2 text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
                  >
                    <IconChevronDown />
                  </button>
                </div>
              </>
            ) : (
              <MicBannerPill
                monitor={monitor}
                paused={takePaused}
                active={recording}
                floorDbRef={floorDbRef}
                voiceDetectedRef={voiceDetectedRef}
                timerText={timer}
                speaking={silero.uiState === 'speaking'}
                onPauseResume={() => void (takePaused ? resumeTake() : pauseTake())}
                onRetry={() => void retryTake()}
                onExpand={() => setMicExpanded(true)}
              />
            )}
          </div>
        </div>
      )}

      {/* Engine loading — lite loads from the bundle; a chosen full
          model downloads on its first use. */}
      {engineState === 'loading' && engineLoadProgress && !recording && (
        <div className="mt-4">
          <p role="status" className="text-sm font-semibold text-[#1C2420]">
            {/* B-7/B-8 (v1.7): per-stage progress — the stage's own %
                plus the overall bar (never decreases) and the real
                download size from the tier label. */}
            {stageLabel(engineLoadProgress.stage)}… {Math.round(engineLoadProgress.stageFraction * 100)}%
            {engineLoadProgress.tierLabel ? ` (${engineLoadProgress.tierLabel})` : ''}
            {engineLoadProgress.fromCache ? ` — ${t('coach.loadedFromDevice')}` : ''}
          </p>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#E5E7EB]" aria-hidden="true">
            <div className="h-full bg-[#1C2420]" style={{ width: `${Math.round(engineLoadProgress.overallFraction * 100)}%` }} />
          </div>
          <button
            type="button"
            onClick={cancelLoad}
            className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {t('common.cancel')}
          </button>
        </div>
      )}
      {/* B-5 (v1.7): only a user who chose Full in Settings can see
          this — its download failed, so Lite is serving. One line,
          never silent; default (lite) users never see a downgrade. */}
      {engineState === 'ready' && engineLoadProgress?.downgraded && (
        <p role="status" className="mt-4 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420]">
          {t('coach.liteChecker')}
        </p>
      )}
      {micState === 'requesting' && statusText && !recording && (
        <p role="status" className="mt-4 text-center text-sm font-semibold text-[#1C2420]">{statusText}</p>
      )}
      {micState === 'checking' && statusText && (
        <div className="mt-4 flex flex-col items-center gap-2">
          <p role="status" className="text-center text-sm font-semibold text-[#1C2420]">{statusText}</p>
          {/* D-01/D-03 (v1.7): Cancel the re-check — the live result
              stands and the take is not saved as re-checked. Shown
              once the stop reaches the refining stage; during the
              flush the drain itself is seconds. */}
          {stopStage === 'refining' && (
            <button
              type="button"
              onClick={() => stopAbortRef.current?.abort()}
              className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {t('coach.cancelRecheck')}
            </button>
          )}
        </div>
      )}
      {micError && (
        <div role="alert" className="mt-4 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420]">
          <p>{micError}</p>
          {micErrorNext && <p className="mt-1 text-[#5b6b62]">{micErrorNext}</p>}
          {/* v1.8 (item 1): after a genuine denial in this tap, the
              next step names the Android system Settings path. */}
          {micDenied && (
            <p className="mt-1 text-[#5b6b62]">{t(isCapacitorApp() ? 'coach.permsPath' : 'feat.micWebPath')}</p>
          )}
        </div>
      )}
      {engineState === 'failed' && loadError && !micError && (
        <div role="alert" className="mt-4 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420]">
          <p>{loadError}</p>
          {/* B-15 (v1.7): the recovery action for this failure —
              retry, or clear the recognition cache (Diagnostics) for
              a damaged download, or free space for a storage failure. */}
          <button
            type="button"
            onClick={() => void loadEngineNow()}
            className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {loadErrorAction === 'clear-cache' ? t('coach.retryDownload') : loadErrorAction === 'free-space' ? t('coach.tryAfterSpace') : t('coach.tryAgain')}
          </button>
          {loadErrorAction === 'clear-cache' && (
            <p className="mt-1 text-[#5b6b62]">{t('set.diagnosticsLink')} · {t('diag.clearCache')}</p>
          )}
        </div>
      )}
      {engineState === 'failed' && loadErrorDetail && !micError && (
        <p className="mt-2 px-1 text-xs text-[#6B7280]">{loadErrorDetail}</p>
      )}

      {/* Controls: Listen, Hide, Next ayah, and the big round mic. */}
      {phase !== 'feedback' && (
        <div className="mt-5 flex flex-col items-center">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={playing ? stopAudio : playAyahAudio}
              disabled={!current?.audioUrl}
              className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {playing ? t('coach.stop') : t('coach.listen')}
            </button>
            <button
              type="button"
              onClick={() => setArabicHidden((h) => !h)}
              aria-pressed={arabicHidden}
              className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {arabicHidden ? t('coach.show') : t('coach.hide')}
            </button>
            <button
              type="button"
              onClick={nextAyah}
              disabled={!canGoNext || nextBlockedByFix || micState === 'requesting' || micState === 'checking'}
              className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {nextLabel ?? t('coach.nextAyah')}
            </button>
          </div>
          {!current?.audioUrl && (
            <p role="status" className="mt-3 max-w-md text-center text-sm text-[#5b6b62]">
              {t('coach.noListenAudio')}
            </p>
          )}
          {current?.audioUrl && listenError && (
            <p role="alert" className="mt-3 max-w-md text-center text-sm text-[#1C2420]">
              {listenError}
            </p>
          )}
          <button
            type="button"
            onClick={onMicTap}
            disabled={micState === 'requesting' || micState === 'checking' || engineState === 'loading'}
            aria-label={recording ? t('coach.stopReciting') : t('coach.reciteMic')}
            className={`mt-5 flex h-20 w-20 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] focus-visible:ring-offset-2 ${recording ? 'animate-pulse bg-[#DC2626] text-white' : 'mic-btn'} ${engineState === 'loading' ? 'animate-pulse' : ''}`}
          >
            {recording ? (
              <span aria-hidden="true" className="block h-6 w-6 rounded-[4px] bg-white" />
            ) : (
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-8 w-8">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 19v3" />
              </svg>
            )}
          </button>
          <p className="mt-3 text-[15px] font-semibold text-ink">
            {recording ? t('coach.tapToStop') : engineState === 'loading' ? t('common.loading') : t('coach.tapMic')}
          </p>
          <p className="mt-1 text-center text-xs text-[#5b6b62]">
            {t('coach.wordAccuracyOnly')}
          </p>
          {onSettingsChange && (
            <button
              type="button"
              onClick={openPicker}
              aria-label={t('coach.changeTranslation')}
              className="mt-3 min-h-11 max-w-full rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              <span className="block max-w-full truncate">
                {settings ? translationName(settings.translationId).split(',')[0] : t('coach.translationFallback')} ·{' '}
                {settings ? reciterName(settings.reciterId) : t('coach.voiceFallback')} ⌄
              </span>
            </button>
          )}
        </div>
      )}

      {/* ---------- RESULT ---------- */}
      {phase === 'feedback' && result && (
        <div className="mt-4 rounded-xl border border-[#E5E7EB] bg-white p-4">
          {unclear ? (
            <>
              {/* One wording for the "could not follow" verdict, shared
                  with the reader (i18n `coach.unclear`, Phase 1). */}
              <p role="status" className="text-sm leading-relaxed text-[#1C2420]">{t('coach.unclear')}</p>
              {(result.noSpeech || result.reachedCount === 0) && (
                <p className="mt-2 text-sm text-[#5b6b62]">{t('coach.noWordsHeard')}</p>
              )}
            </>
          ) : (
            <>
              <p className="text-base font-bold text-[#1C2420]">
                {t('coach.scoreLine').replace('{right}', String(rightCount)).replace('{total}', String(feedbackWords.length))}
              </p>
              {/* Post-stop re-analysis (mic fix, 2026-12-07): when the
                  second listen of the recording recovered words the
                  live pass had missed, say so honestly — the score
                  above already includes them. */}
              {result.reanalysis?.ran && result.reanalysis.upgradedKeys.length > 0 && (
                <p className="mt-2 text-sm text-[#5b6b62]">
                  {t('deep.upgrade').replace('{n}',String(result.reanalysis.upgradedKeys.length))}
                  {/* D-01 (v1.7): honest coverage — the re-check feeds
                      at most the first minute, so a longer take says
                      so instead of implying the whole take was
                      re-verified. */}
                  {typeof result.reanalysis.totalMs === 'number' &&
                    typeof result.reanalysis.coverageMs === 'number' &&
                    result.reanalysis.totalMs > result.reanalysis.coverageMs &&
                    ` (First minute of a ${Math.round(result.reanalysis.totalMs / 1000)}-second take.)`}
                </p>
              )}
              {missedWords.length > 0 && (
                <>
                  <p className="mt-3 text-sm font-semibold text-[#1C2420]">{t('coach.wordsToCheck')}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {missedWords.map((w) => {
                      const sounding = playingWordKey === w.key;
                      return (
                        <button
                          key={w.key}
                          type="button"
                          onClick={() => playWord(w.refRank)}
                          aria-label={`Hear the word ${w.display}`}
                          className={`min-h-11 rounded-full border px-3 py-2 font-quran text-xl leading-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420] ${
                            sounding ? 'live-word-correct border-[#E5E7EB] bg-white' : 'live-word-wrong border-[#E5E7EB] bg-white'
                          }`}
                        >
                          {w.display}
                        </button>
                      );
                    })}
                  </div>
                  {wordNote && (
                    <p role="status" className="mt-2 text-sm text-[#5b6b62]">{wordNote}</p>
                  )}
                </>
              )}
              {uncertainWords.length > 0 && (
                <>
                  <p className="mt-3 text-sm font-semibold text-[#1C2420]">{t('coach.uncertainWords')}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {uncertainWords.map((w) => {
                      const sounding = playingWordKey === w.key;
                      return (
                        <button
                          key={w.key}
                          type="button"
                          onClick={() => playWord(w.refRank)}
                          aria-label={`${t('coach.wordUncertain')} — ${w.display}`}
                          className={`min-h-11 rounded-full border px-3 py-2 font-quran text-xl leading-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420] ${
                            sounding ? 'live-word-correct border-[#E5E7EB] bg-white' : 'live-word-uncertain border-[#E5E7EB] bg-white'
                          }`}
                        >
                          {w.display}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-sm text-[#5b6b62]">{t('coach.wordUncertain')}</p>
                </>
              )}
              {missedWords.length === 0 && uncertainWords.length === 0 && !peeked && (
                <p className="mt-2 text-sm text-[#5b6b62]">{t('coach.allRight')}</p>
              )}
              {peeked && (
                <p className="mt-2 text-sm text-[#5b6b62]">{t('coach.peekedNote')}</p>
              )}
              {notHeardCount > 0 && (
                <p className="mt-2 text-sm text-[#5b6b62]">
                  {notHeardCount === 1 ? t('coach.notHeardOne') : t('coach.notHeard').replace('{n}', String(notHeardCount))}
                </p>
              )}
              {notHeardCount > 0 && (
                <p className="mt-2 text-sm text-[#5b6b62]">{t('coach.graceNote')}</p>
              )}
            </>
          )}
          {/* Replay your take (Phase 2): the saved WAV with Regions
              on the words to check (red) and the uncertain words
              (amber). When there is no recording, an honest note
              replaces the player. */}
          <TakeReplay
            blob={takeAudio?.blob ?? null}
            fileName={takeAudio?.fileName ?? recordingFileName(surah, current.ayah, current.ayah, 'wav')}
            regions={result ? regionsForWords(feedbackWords, result.durationMs / 1000) : []}
            noRecordingReason={takeAudioNote ?? undefined}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={reciteAgain}
              data-testid="coach-recite-again"
              className="min-h-11 rounded-full bg-[#15803D] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#166534] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              ↻ {t('coach.reciteAgain')}
            </button>
            <button
              type="button"
              onClick={nextAyah}
              disabled={!canGoNext || nextBlockedByFix}
              className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {nextLabel ?? t('coach.nextAyah')}
            </button>
          </div>
          {nextBlockedByFix && (
            <p className="mt-2 text-sm text-[#5b6b62]">
              {t('coach.holdNote')}
            </p>
          )}
        </div>
      )}

      {/* Translation & voice sheet (only on the /hifz/recite screen). */}
      {pickerOpen && onSettingsChange && (
        <div
          role="dialog"
          aria-label={t('coach.translationVoice')}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          onClick={() => setPickerOpen(false)}
        >
          <div
            ref={pickerPanelRef}
            className="safe-pb-8 max-h-[80vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-[#E5E7EB] bg-white p-4 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="text-base font-bold text-[#1C2420]">{t('coach.translationVoice')}</p>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label={t('common.close')}
                className="hit-48-36 flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E7EB] text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
              >
                ✕
              </button>
            </div>
            <label className="mt-4 block text-sm font-semibold text-[#1C2420]">
              {t('coach.translationFallback')}
              <select
                value={pickerTranslationId ?? ''}
                onChange={(e) => changeTranslation(Number(e.target.value))}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm"
              >
                {groupByLanguage(TRANSLATIONS).map((g) => (
                  <optgroup key={g.lang} label={g.lang}>
                    {g.items.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="mt-4 block text-sm font-semibold text-[#1C2420]">
              {t('coach.voiceFallback')}
              <select
                value={pickerReciterId ?? ''}
                onChange={(e) => changeReciter(Number(e.target.value))}
                className="mt-1 min-h-11 w-full rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm"
              >
                {RECITERS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-3 text-xs leading-relaxed text-[#5b6b62]">
              {t('coach.savedAtOnce')}
            </p>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="mt-3 min-h-11 w-full rounded-full border border-[#1C2420] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {t('common.done')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
