'use client';

/**
 * app/hifz/diagnostics/DiagnosticsClient.tsx — internal microphone
 * diagnostics for the recitation coach (route /hifz/diagnostics).
 *
 * WHY THIS EXISTS (2026-11-22 "no voice" bug): the coach's old "We didn't
 * hear anything" message conflated two different failures — the mic
 * capturing nothing, and the tracker following no word. This page tests
 * them SEPARATELY, with real measurements and no fake data:
 *
 *  1. MICROPHONE CAPTURE (getUserMedia + Web Audio, no recognition):
 *     permission, input devices, stream state, live dBFS level from an
 *     AnalyserNode, a live waveform from getFloatTimeDomainData, and the
 *     coach's adaptive VAD (app/hifz/lib/vad.ts) saying whether speech
 *     is present in the audio. The AudioContext is created synchronously
 *     in the tap, before any await — creating it after an await left it
 *     suspended on iOS Safari (Stage 3 fix).
 *  2. SPEECH RECOGNITION (the real Tilawa on-device engine, same adapter
 *     and same tap-time mic preparation as the coach): model load, live
 *     tracker state, and the per-word result of reciting Al-Fatihah 1:1.
 *
 * RULE: if audio is received but recognition cannot understand it, this
 * page NEVER says "No voice detected" — it says "Voice detected, but
 * Arabic recognition is unavailable" (or "...could not follow the words").
 * Everything is on-device. All tests are
 * user-initiated (no mic prompt on load); everything is stopped on
 * unmount. Quran text for the engine test is fetched at runtime from the
 * same /api/quran proxy the coach uses — no verse text is pasted in here.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../../quran/lib';
import { readEngineTierChoice } from '../lib/engine-tier';
import {
  AUDIBLE_DBFS,
  clearRecognitionCache,
  engineSupport,
  engineWarmupState,
  loadEngine,
  releaseEngine,
  SILENT_DBFS,
  stageLabel,
  warmupSession,
  warmWebModule,
  type EngineLoadProgress,
  type PreparedMicCapture,
  type RecitationEngine,
  type RecitationSession,
  type SessionResult,
} from '../lib/tilawa';
import { AdaptiveVad } from '../lib/vad';
import {
  CLIP_PEAK_DBFS,
  levelWarningCopy,
  LevelWarnings,
  type LevelWarning,
} from '../lib/mic-monitor';
import {
  micLoadError,
  micStartError,
  micErrorCopy,
  micErrorDetail,
  micProblemForError,
} from '../lib/mic-permission';
import {
  qualityChecks,
  type QualityCheck,
} from '../lib/recording-quality';
import { READER_POS_KEY } from '../lib/reader-position';
import { t as translate, useT } from '../lib/i18n';
import { loadSettings } from '../progress';
import {
  audioHealthLabel,
  deviceTier,
  isVerseKey,
  readLiveReports,
  recordDisputeLocally,
  restoreDisputeLocally,
  type AudioHealthLabel,
  type DeviceTier,
  type LiveReport,
} from '../lib/ai-feedback';

/* ------------------------------------------------------------------ */
/*  VAD — the coach's display VAD (app/hifz/lib/vad.ts), shared here  */
/*  so the diagnostics verdict matches what the coach itself shows.   */
/*  NOTE: Tilawa's own energy VAD is OFF in the coach (DEFAULTS.vad =  */
/*  false) — every frame reaches the model, so quiet speech is never   */
/*  dropped before recognition. This VAD is display-only: it says      */
/*  whether speech is present in the audio, it never gates anything.  */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type PermissionState = 'not-requested' | 'granted' | 'denied' | 'prompt' | 'unknown';
type EngineState = 'idle' | 'loading' | 'ready' | 'failed' | 'unsupported' | 'listening';

interface Capabilities {
  secureContext: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  hasAudioContext: boolean;
  hasEnumerateDevices: boolean;
}

function readCapabilities(): Capabilities {
  if (typeof window === 'undefined') {
    return {
      secureContext: false,
      hasMediaDevices: false,
      hasGetUserMedia: false,
      hasAudioContext: false,
      hasEnumerateDevices: false,
    };
  }
  const md = navigator.mediaDevices;
  return {
    secureContext: window.isSecureContext,
    hasMediaDevices: !!md,
    hasGetUserMedia: !!md?.getUserMedia,
    hasAudioContext: typeof window.AudioContext !== 'undefined' ||
      typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined',
    hasEnumerateDevices: typeof md?.enumerateDevices === 'function',
  };
}

function audioContextCtor(): typeof AudioContext | null {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Same constraints Tilawa listens with: raw mic, no processing. */
const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

function dbfs(rms: number): number {
  return 10 * Math.log10(rms * rms + 1e-12);
}

/**
 * One wording for an engine-test mic failure (Phase 4): the same
 * shared copy the coach and the reader use for the same failure
 * (lib/mic-permission.ts). The capture test above keeps its own
 * localised diag.* copy — a raw getUserMedia test with its own
 * "run the test again" next step.
 */
function engineMicError(err: unknown): string {
  // Mic round 2, capture job: always show the next step with the
  // message — the old code showed it only for 'unknown'.
  // v1.9: Diagnostics shows the FULL technical detail (error name,
  // Tilawa reason, cause name + message) after the plain copy, so a
  // phone report from this page identifies the failure exactly.
  // No automatic retry here on purpose: this test must show the raw
  // first failure, not mask it (reader/coach takes retry once).
  return `${micErrorCopy(err)} ${translate('diag.details').replace('{detail}', micProblemForError(err).detail.technical)}`;
}

/**
 * AudioWorklet probe (v1.9): can this device load a worklet module
 * from a blob: URL — exactly what Tilawa's listen() does with its
 * tap processor? Capture-pass + engine-fail + probe-fail points at
 * the worklet path; probe-pass rules it out. Runs on the capture
 * test's own context, before the mic is opened, so its result is
 * shown even when getUserMedia itself fails. Never throws.
 */
async function probeAudioWorklet(ctx: AudioContext): Promise<string> {
  if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') {
    return translate('diag.workletFail');
  }
  const code =
    "class IliDiagProbe extends AudioWorkletProcessor { process() { return false; } } " +
    "registerProcessor('ili-diag-probe', IliDiagProbe);";
  const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    return translate('diag.pass');
  } catch (err) {
    return translate('diag.failDetail').replace('{detail}', micErrorDetail(err).technical);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function fmtDb(db: number | null): string {
  return db === null ? '—' : `${db.toFixed(1)} dBFS`;
}

function Pill({ ok, warn, children }: { ok?: boolean; warn?: boolean; children: React.ReactNode }) {
  const cls = ok
    ? 'bg-[#E4FFF2] text-[#102E26] border-[#15803D]/40'
    : warn
      ? 'bg-[#FFFBF2] text-[#102E26] border-[#FFB800]'
      : 'bg-[#FDECEC] text-[#7A1F1F] border-[#DC2626]/40';
  return (
    <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${cls}`}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export default function DiagnosticsClient() {
  const t = useT();
  /* Capabilities are read AFTER mount: readCapabilities() returns
     different values on the server (no window) and the client, so
     rendering them during SSR produced a React hydration error (#418)
     on this page. Start with the SSR-safe all-false set, then fill in
     the real values once mounted — first paint matches the server. */
  const [caps, setCaps] = useState<Capabilities>({
    secureContext: false,
    hasMediaDevices: false,
    hasGetUserMedia: false,
    hasAudioContext: false,
    hasEnumerateDevices: false,
  });
  /* ---- stored reader position (read-only) ---- */
  const [readerPosRaw, setReaderPosRaw] = useState<string | null>(null);
  const readerPosParsed = (() => {
    if (readerPosRaw === null) return null;
    try {
      const p = JSON.parse(readerPosRaw) as { page?: unknown; ayah?: unknown };
      return {
        page: typeof p.page === 'number' ? p.page : null,
        ayah: typeof p.ayah === 'string' ? p.ayah : null,
      };
    } catch {
      return { page: null, ayah: null };
    }
  })();

  useEffect(() => {
    // Intentional post-mount sync: reading browser capabilities during
    // render would differ between server and client (hydration error
    // #418). The effect runs once after hydration, when it is safe.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCaps(readCapabilities());
    // Stored reader position (read-only, same SSR reason as caps):
    // the value the home reader restores from on reopen, so a phone
    // stuck on the wrong Juz can be diagnosed from the stored value
    // itself instead of inferred from behaviour. Never written here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReaderPosRaw(window.localStorage.getItem(READER_POS_KEY));
  }, []);

  /* ---- v1.34 recognition check & report (lib/ai-feedback.ts) ----
     Read-only device/model/lag labels from data this page and the
     coach already measured, plus the local "Report recognition
     issue" action. Outside the mic controls on purpose: reporting
     never starts the mic, never re-grades, never uploads. The
     original score/history are untouched. v1.35 scope: a WORD
     report excludes only that word from weak practice (the ayah
     stays in revision); a WHOLE-AYAH report excludes the ayah.
     Both are undoable from the live-reports list below (restore
     appends a confirm event; history is never deleted). */
  const [devTier, setDevTier] = useState<DeviceTier>('unknown');
  const [modelTier, setModelTier] = useState<string>('—');
  const [bench, setBench] = useState<{ median: number; p95: number } | null>(null);
  const [liveReports, setLiveReports] = useState<LiveReport[]>([]);
  const [reportKey, setReportKey] = useState('');
  const [reportScope, setReportScope] = useState<'ayah' | 'word'>('ayah');
  const [reportWord, setReportWord] = useState<{ pos: number; text?: string } | null>(null);
  // Words of the ayah in the report box, fetched for the picker
  // (position = 1-based word number, matching wordKey). Keyed by
  // verse key so a stale fetch for another ayah never shows.
  const [reportWords, setReportWords] = useState<{ key: string; words: { pos: number; text?: string }[] } | null>(null);
  const [reportWordsState, setReportWordsState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [reportMsg, setReportMsg] = useState<string | null>(null);
  useEffect(() => {
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    setDevTier(deviceTier({
      deviceMemoryGb: nav.deviceMemory,
      hardwareConcurrency: nav.hardwareConcurrency,
      saveData: nav.connection?.saveData,
    }));
    try {
      setModelTier(readEngineTierChoice());
      const b = loadSettings().mic31?.bench;
      if (b && Number.isFinite(b.median) && Number.isFinite(b.p95)) {
        setBench({ median: b.median, p95: b.p95 });
      }
    } catch { /* labels stay at their honest defaults */ }
    try { setLiveReports(readLiveReports()); } catch { setLiveReports([]); }
  }, []);
  // Word picker data: when a valid ayah is in the box and word scope
  // is chosen, fetch that ayah's words (same /api/quran proxy as the
  // engine test; word_fields carries each word's own Indo-Pak text
  // and 1-based position). A failed fetch only empties the picker —
  // the whole-ayah report below keeps working offline.
  useEffect(() => {
    const key = reportKey.trim();
    if (reportScope !== 'word' || !isVerseKey(key)) return;
    if (reportWords?.key === key) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReportWordsState('loading');
    fetch(`${API}/verses/by_key/${key}?fields=text_indopak&words=true&word_fields=text_indopak,position,char_type_name`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: { verse?: { words?: Record<string, unknown>[] } }) => {
        if (cancelled) return;
        const words = (data.verse?.words ?? [])
          .filter((w) => w.char_type_name === 'word' && Number.isInteger(Number(w.position)) && Number(w.position) >= 1)
          .map((w) => ({
            pos: Number(w.position),
            text: typeof w.text_indopak === 'string' && w.text_indopak.trim() ? w.text_indopak.trim() : undefined,
          }))
          .sort((a, b) => a.pos - b.pos);
        if (!words.length) throw new Error('no words');
        setReportWords({ key, words });
        setReportWordsState('idle');
      })
      .catch(() => {
        if (!cancelled) setReportWordsState('failed');
      });
    return () => { cancelled = true; };
  }, [reportKey, reportScope, reportWords]);
  // Prefill the report box with the stored reader ayah once known.
  useEffect(() => {
    if (readerPosParsed?.ayah && isVerseKey(readerPosParsed.ayah)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReportKey((prev) => prev || readerPosParsed.ayah!);
    }
    // readerPosParsed is derived from readerPosRaw each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readerPosRaw]);

  /* ---- microphone capture test ---- */
  const [permission, setPermission] = useState<PermissionState>('not-requested');
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const [deviceLabels, setDeviceLabels] = useState<string[]>([]);
  const [streamActive, setStreamActive] = useState(false);
  const [trackInfo, setTrackInfo] = useState<string>('—');
  const [ctxState, setCtxState] = useState<string>('—');
  const [sampleRate, setSampleRate] = useState<number | null>(null);
  const [levelDb, setLevelDb] = useState<number | null>(null);
  const [peakDb, setPeakDb] = useState<number>(-120);
  const [spreadDb, setSpreadDb] = useState<number>(0);
  const [voiceDetected, setVoiceDetected] = useState(false);
  const [vadSpeaking, setVadSpeaking] = useState(false);
  const [micRunning, setMicRunning] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [framesSeen, setFramesSeen] = useState(0);
  // Track liveness: a track that ends or mutes itself mid-test (iOS
  // route change, another app taking the mic, OS mute) is a capture
  // failure the level meter alone cannot show — a muted track still
  // delivers frames, all at digital silence.
  const [trackMuted, setTrackMuted] = useState(false);
  const [trackEnded, setTrackEnded] = useState(false);
  // True when the AudioContext is still suspended after resume() — on
  // iOS Safari this is the signature of a context created outside the
  // user gesture. The analyser then delivers nothing, whatever the mic
  // does, and the test must say so instead of reporting flat levels.
  const [ctxSuspended, setCtxSuspended] = useState(false);
  // v1.9 AudioWorklet blob-module probe result ('Pass' / 'Fail (…)'),
  // set by the capture test; null = not tested yet.
  const [workletProbe, setWorkletProbe] = useState<string | null>(null);
  /* ---- recording quality test (Phase 3, mic upgrade §4.4 row 5) ----
     The capture test below already measures level / peak / VAD; the
     quality checklist turns those measurements into pass / check
     rows (lib/recording-quality.ts — pure, tested in Node). Live
     warnings reuse the SAME LevelWarnings logic the coach and reader
     show mid-take, so this page and the coach agree on what "too
     loud" means. Nothing here is a score — see recording-quality.ts. */
  const [clipFrames, setClipFrames] = useState(0);
  const [noiseFloorDb, setNoiseFloorDb] = useState<number | null>(null);
  const [trackSampleRate, setTrackSampleRate] = useState<number | null>(null);
  const [liveWarnings, setLiveWarnings] = useState<LevelWarning[]>([]);
  const warningsRef = useRef(new LevelWarnings());
  const warningsKeyRef = useRef('');

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vadRef = useRef<AdaptiveVad | null>(null);
  const statsRef = useRef({ min: Infinity, max: -Infinity, peak: -120, frames: 0, lastUiAt: 0, clipFrames: 0, floorDb: null as number | null });

  /* ---- recognition engine test ---- */
  const [engineState, setEngineState] = useState<EngineState>('idle');
  const [engineProgress, setEngineProgress] = useState<EngineLoadProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engineInfo, setEngineInfo] = useState<string | null>(null);
  const [engineLive, setEngineLive] = useState<string | null>(null);
  const [engineResult, setEngineResult] = useState<SessionResult | null>(null);
  /**
   * fromCache per load stage (mic round 2, Job 0): the last reported
   * fromCache value for each stage — the final one is the truthful
   * one (during a download the engine reports fromCache: false).
   */
  const [engineFromCache, setEngineFromCache] = useState<Record<string, boolean>>({});
  /** ONNX backend + provider fallbacks (mic round 2, Job 0). */
  const [engineBackend, setEngineBackend] = useState<string | null>(null);
  const [engineFallbacks, setEngineFallbacks] = useState<string[]>([]);
  /**
   * Recognition-cache clear (B-4, v1.7): deleting the `tilawa-models`
   * Cache API cache is the recovery for a corrupt cached model or
   * reference. The next mic use reloads the model — lite from the
   * bundle, or a re-download (about 68 MB) if Full was chosen in
   * Settings. An engine already loaded in this page keeps working
   * until the page reloads.
   */
  const [cacheClearMsg, setCacheClearMsg] = useState<string | null>(null);
  const [cacheClearing, setCacheClearing] = useState(false);
  const clearEngineCache = useCallback(async () => {
    if (cacheClearing || engineState === 'loading') return;
    setCacheClearing(true);
    setCacheClearMsg(null);
    try {
      const cleared = await clearRecognitionCache();
      setCacheClearMsg(
        cleared
          ? t('diag.cacheCleared')
          : t('diag.cacheClearFail'),
      );
    } finally {
      setCacheClearing(false);
    }
  }, [cacheClearing, engineState]);
  const engineRef = useRef<RecitationEngine | null>(null);
  const engineSessionRef = useRef<RecitationSession | null>(null);
  const engineTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Whether the tracker is holding (re-acquiring) right now. */
  const engineHoldingRef = useRef(false);

  /* ---- stop everything (shared by Stop buttons + unmount) ---- */
  const stopMicTest = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => undefined);
      ctxRef.current = null;
    }
    setStreamActive(false);
    setMicRunning(false);
    setVadSpeaking(false);
    setTrackMuted(false);
    setTrackEnded(false);
    setCtxSuspended(false);
    // The live warnings belong to the running test — a stopped test
    // shows none (same as the coach's panel unmounting on stop).
    setLiveWarnings([]);
    warningsKeyRef.current = '';
  }, []);

  const stopEngineTest = useCallback(async () => {
    if (engineTimerRef.current) {
      clearInterval(engineTimerRef.current);
      engineTimerRef.current = null;
    }
    const session = engineSessionRef.current;
    engineSessionRef.current = null;
    if (session) {
      try {
        const res = await session.stop();
        setEngineResult(res);
      } catch {
        /* session already ended — keep whatever result we have */
      }
    }
    setEngineState(engineRef.current ? 'ready' : 'idle');
    setEngineLive(null);
  }, []);

  useEffect(
    () => () => {
      stopMicTest();
      if (engineTimerRef.current) clearInterval(engineTimerRef.current);
      engineSessionRef.current?.dispose();
      engineSessionRef.current = null;
      // Mic round 2, Job 1: refcounted release, not unload — the
      // shared engine lives until pagehide.
      engineRef.current = null;
      releaseEngine();
    },
    [stopMicTest],
  );

  /* While the mic test runs, refresh the input list when devices change
     (headset plugged in, Bluetooth mic connected, mic unplugged) so a
     route change mid-test is visible instead of silently killing the
     input. */
  useEffect(() => {
    if (!micRunning) return;
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onChange = async () => {
      try {
        const devices = await md.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === 'audioinput');
        setDeviceCount(inputs.length);
        setDeviceLabels(inputs.map((d, i) => d.label || t('diag.microphoneN').replace('{n}', String(i + 1))));
      } catch {
        /* keep the last list */
      }
    };
    md.addEventListener('devicechange', onChange);
    return () => md.removeEventListener('devicechange', onChange);
  }, [micRunning]);

  /* ---------------- microphone capture test ---------------- */

  const runMicTest = useCallback(async () => {
    if (micRunning) return;
    setMicError(null);
    setVoiceDetected(false);
    setVadSpeaking(false);
    setTrackMuted(false);
    setTrackEnded(false);
    setCtxSuspended(false);
    setWorkletProbe(null);
    setLevelDb(null);
    setPeakDb(-120);
    setSpreadDb(0);
    setFramesSeen(0);
    setClipFrames(0);
    setNoiseFloorDb(null);
    setTrackSampleRate(null);
    setLiveWarnings([]);
    warningsRef.current = new LevelWarnings();
    warningsKeyRef.current = '';
    statsRef.current = { min: Infinity, max: -Infinity, peak: -120, frames: 0, lastUiAt: 0, clipFrames: 0, floorDb: null };
    vadRef.current = new AdaptiveVad();

    // 0. Create the AudioContext SYNCHRONOUSLY in this tap, BEFORE any
    // await. The old code awaited the Permissions API query first and
    // only then created the context — outside the user gesture — so on
    // iOS Safari the context could start (and stay) `suspended` and the
    // analyser delivered nothing: the test reported a flat mic on a
    // working phone. This is the same bug class the coach fix (commit
    // 27e0ca6) addressed; the diagnostics page still had it.
    const Ctor = audioContextCtor();
    if (!navigator.mediaDevices?.getUserMedia || !Ctor) {
      setMicError(t('diag.micNoApi'));
      return;
    }
    const ctx = new Ctor();
    void ctx.resume().catch(() => undefined);

    // v1.9: probe AudioWorklet blob-module loading on this context
    // BEFORE opening the mic, so the result is on screen even if
    // getUserMedia fails — that pairing (capture result + worklet
    // result) is what separates a capture-start failure from a
    // worklet failure in a phone report.
    setWorkletProbe(await probeAudioWorklet(ctx));

    // 1. Permission state (best effort — the Permissions API is absent
    // in some browsers, and Safari reports 'prompt' until asked).
    try {
      const perms = navigator.permissions;
      if (perms?.query) {
        const status = await perms.query({ name: 'microphone' as PermissionName });
        setPermission(status.state as PermissionState);
      } else {
        setPermission('unknown');
      }
    } catch {
      setPermission('unknown');
    }

    // 2. Open the mic with the coach's constraints and OS routing
    //    (v1.8 item 3: no picker, no pinned device — the phone mic,
    //    or a connected handsfree/headset, as the system decides).
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    } catch (err) {
      // The context created above is no longer needed — close it so a
      // denied test does not leave a live AudioContext behind.
      void ctx.close().catch(() => undefined);
      const name = (err as { name?: string })?.name ?? '';
      setPermission(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unknown');
      // v1.9: full technical detail after the plain copy (error name
      // + message) — this raw test is the one-tap observation that
      // identifies a capture-start failure on a real phone.
      const plain =
        name === 'NotAllowedError'
          ? t('diag.micDenied')
          : name === 'NotFoundError'
            ? t('diag.micNotFound')
            : t('diag.micOpenFail').replace('{err}', name || t('diag.unknownError'));
      setMicError(`${plain} ${t('diag.details').replace('{detail}', micErrorDetail(err).technical)}`);
      return;
    }
    setPermission('granted');
    const track = stream.getAudioTracks()[0];
    if (track) {
      const settings = track.getSettings();
      setTrackSampleRate(typeof settings.sampleRate === 'number' ? settings.sampleRate : null);
      setTrackInfo(
        `readyState=${track.readyState} · muted=${track.muted ? 'yes' : 'no'} · enabled=${track.enabled ? 'yes' : 'no'}` +
          (settings.deviceId ? ` · device=${settings.deviceId.slice(0, 8)}…` : '') +
          (settings.sampleRate ? ` · ${settings.sampleRate} Hz` : ''),
      );
      // A track that mutes or ends itself mid-test (iOS route change,
      // another app taking the mic) kills capture without any error —
      // surface it instead of letting the meter go flat unexplained.
      setTrackMuted(track.muted);
      track.onmute = () => setTrackMuted(true);
      track.onunmute = () => setTrackMuted(false);
      track.onended = () => setTrackEnded(true);
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      setDeviceCount(inputs.length);
      setDeviceLabels(inputs.map((d, i) => d.label || t('diag.microphoneN').replace('{n}', String(i + 1))));
    } catch {
      setDeviceCount(null);
    }

    // The context was created in the tap; if it is STILL suspended after
    // resume(), the browser refused to start it (gesture / interruption)
    // and the analyser will deliver nothing. Say so explicitly.
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    setCtxState(ctx.state);
    setCtxSuspended(ctx.state === 'suspended');
    setSampleRate(ctx.sampleRate);
    streamRef.current = stream;
    ctxRef.current = ctx;
    setStreamActive(true);
    setMicRunning(true);

    // 3. Live level + waveform from a real AnalyserNode. Nothing here is
    // simulated: every number and every bar comes from the mic.
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let lastAt = performance.now();
    const loop = () => {
      const now = performance.now();
      const dtMs = Math.max(1, now - lastAt);
      lastAt = now;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      let framePeak = 0;
      for (let i = 0; i < buf.length; i++) {
        sum += buf[i] * buf[i];
        const a = Math.abs(buf[i]);
        if (a > framePeak) framePeak = a;
      }
      const rms = Math.sqrt(sum / buf.length);
      const db = dbfs(rms);
      // Peak of THIS frame, dBFS — the clipping check (Phase 3):
      // a frame at/above -1 dBFS is clipping (same line as the live
      // meter in the coach/reader, lib/mic-monitor.ts).
      const framePeakDb = framePeak <= 0 ? -120 : Math.max(-120, 20 * Math.log10(framePeak));
      const s = statsRef.current;
      s.frames++;
      if (db > s.peak) s.peak = db;
      if (db < s.min) s.min = db;
      if (db > s.max) s.max = db;
      if (framePeakDb >= CLIP_PEAK_DBFS) s.clipFrames++;
      const vadReading = vadRef.current?.push(db, dtMs);
      const speaking = vadReading?.speaking ?? false;
      if (vadReading) s.floorDb = vadReading.floorDb;
      if (speaking) setVoiceDetected(true);
      // Live warnings — the SAME LevelWarnings logic the coach and
      // reader show mid-take, fed the same way (MicLiveFeedback).
      const live = warningsRef.current.update({
        rmsDb: db,
        peakDb: framePeakDb,
        floorDb: vadReading?.floorDb ?? -60,
        voiceDetected: vadReading?.voiceDetected ?? false,
      });
      const warningsKey = live.join(',');
      if (warningsKey !== warningsKeyRef.current) {
        warningsKeyRef.current = warningsKey;
        setLiveWarnings(live);
      }
      // Draw the real waveform.
      const canvas = canvasRef.current;
      const c2d = canvas?.getContext('2d');
      if (canvas && c2d) {
        const w = canvas.width;
        const h = canvas.height;
        c2d.clearRect(0, 0, w, h);
        c2d.strokeStyle = '#15803D';
        c2d.lineWidth = 1.5;
        c2d.beginPath();
        const step = Math.max(1, Math.floor(buf.length / w));
        for (let x = 0; x < w; x++) {
          const v = buf[x * step] ?? 0;
          const y = h / 2 - v * (h / 2) * 0.95;
          if (x === 0) c2d.moveTo(x, y);
          else c2d.lineTo(x, y);
        }
        c2d.stroke();
      }
      // Throttle React state (numbers ~7x/sec); the canvas stays live.
      if (now - s.lastUiAt > 150) {
        s.lastUiAt = now;
        setLevelDb(db);
        setPeakDb(s.peak);
        setSpreadDb(s.max === -Infinity ? 0 : s.max - s.min);
        setFramesSeen(s.frames);
        setClipFrames(s.clipFrames);
        setNoiseFloorDb(s.floorDb);
        setVadSpeaking(speaking);
        setCtxState(ctx.state);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [micRunning]);

  /* ---------------- recognition engine test ---------------- */

  const loadEngineTest = useCallback(async () => {
    if (engineRef.current || engineState === 'loading') return;
    const support = engineSupport();
    if (!support.supported) {
      setEngineState('unsupported');
      setEngineError(
        support.reason === 'insecure-context'
          ? t('diag.engineInsecure')
          : support.reason === 'no-cache-api'
            ? t('diag.engineNoCache')
            : t('diag.engineNoWasm'),
      );
      return;
    }
    setEngineState('loading');
    setEngineError(null);
    setEngineProgress(null);
    setEngineFromCache({});
    // Last load stage, for the failure log below (same pattern as the
    // coach, 2026-12-01; Phase 1: the old code discarded the error).
    let lastStage: string | null = null;
    try {
      const engine = await loadEngine({
        // Same tier the coach uses: lite by default (Mehran,
        // 2026-12-14), full only when chosen in Settings. Not 'auto'.
        tier: readEngineTierChoice(),
        onProgress: (p) => {
          lastStage = p.stage;
          setEngineProgress(p);
          setEngineFromCache((prev) => ({ ...prev, [p.stage]: p.fromCache }));
        },
      });
      engineRef.current = engine;
      setEngineInfo(t('diag.modelInfo').replace('{model}', engine.modelId).replace('{tier}', engine.tier));
      setEngineBackend(engine.backend);
      setEngineFallbacks(engine.fallbacks);
      // Mic round 2, Job 1: warm the first session after load (the
      // shared loadEngine() already warms before resolving, so this
      // is an idempotent no-op — kept explicit so Diagnostics does
      // not depend on that implicitly).
      warmupSession(engine);
      setEngineState('ready');
    } catch (err) {
      const stage = lastStage ?? 'unknown';
      const detail =
        err instanceof Error
          ? `${err.name}: ${err.message}`
          : `stage=${stage} ${String(err)}`;
      console.error('[Diagnostics] engine load failed', { stage, error: err });
      setEngineState('failed');
      setEngineError(`${micLoadError()} (${t('mic.load.failedStage').replace('{stage}', String(stage)).replace('{detail}', detail)})`);
    }
  }, [engineState]);

  const startEngineTest = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || engineSessionRef.current) return;
    setEngineError(null);
    setEngineResult(null);
    setEngineLive(null);
    // Prepare the mic FIRST, synchronously in this tap, exactly like
    // the coach. The old code fetched the verse text first and only
    // then prepared the mic — the fetch await left the user gesture,
    // so on iOS Safari the context could be created outside it and stay
    // suspended: the engine test failed on a phone where the coach
    // worked. The prepared capture stays live while the verse loads.
    let prepared: PreparedMicCapture | null = null;
    try {
      prepared = engine.prepareMicrophone();
    } catch (err) {
      // COLD-TAP HOLE (Phase 1, mic upgrade): the web module was not
      // warm yet, so the prepare threw before any mic work — warm
      // just the module (small JS chunk, never the model) and prepare
      // again immediately, still inside this tap. A real mic failure
      // (denied / no mic) is not retried: it throws the same reason
      // and lands in the error below.
      if (err instanceof Error && err.message.includes('not loaded yet')) {
        await warmWebModule();
        try {
          prepared = engine.prepareMicrophone();
        } catch (retryErr) {
          setEngineError(engineMicError(retryErr));
          return;
        }
      } else {
        setEngineError(engineMicError(err));
        return;
      }
    }
    // Fetch the verse text at runtime (same proxy as the coach) — no
    // Quran text is pasted into this file.
    let text = '';
    try {
      const res = await fetch(`${API}/verses/by_key/1:1?fields=text_indopak`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: { verse?: { text_indopak?: string } } = await res.json();
      text = data.verse?.text_indopak ?? '';
      if (!text) throw new Error('empty verse text');
    } catch {
      // The prepared mic is no longer needed — release it so the test
      // does not leave a live AudioContext and mic stream behind.
      prepared.release();
      setEngineError(t('diag.testVerseFail'));
      return;
    }
    // startSession() builds the tracker/checker synchronously (~6 s of
    // JIT on the first session of the page): a throw here used to
    // reject unhandled and leak the prepared capture — the exact crash
    // the coach was guarded against on 2026-12-01. Guard it the same
    // way (Phase 1).
    //
    // Mic round 2, Job 1: name the wait + yield a paint first, so
    // "Preparing recognition engine…" actually shows before the main
    // thread blocks. Job 0: log which warm-up path this test used.
    console.log('[Diagnostics] test-start:', JSON.stringify({ warmup: engineWarmupState() }));
    setEngineLive(t('diag.preparingEngine'));
    await new Promise((r) => setTimeout(r, 0));
    let session: RecitationSession;
    try {
      session = engine.startSession({
        surah: 1,
        fromAyah: 1,
        toAyah: 1,
        expected: [{ surah: 1, ayah: 1, text }],
        onTrackerState: (s) => setEngineLive((prev) => (prev?.startsWith(t('diag.trackerState').split('{state}')[0]) ? prev : t('diag.trackerState').replace('{state}', s))),
        onTrackerHold: (holding) => {
          engineHoldingRef.current = holding;
        },
      });
    } catch (err) {
      // listen() was never called, so this test still owns the capture
      // — release it rather than leaking a live mic stream.
      prepared.release();
      console.error('[Diagnostics] startSession failed', err);
      setEngineError(micStartError());
      return;
    }
    engineSessionRef.current = session;
    try {
      await session.startMic(prepared);
    } catch (err) {
      engineSessionRef.current = null;
      session.dispose();
      setEngineError(engineMicError(err));
      return;
    }
    setEngineState('listening');
    setEngineLive(t('diag.engineListening'));
    engineTimerRef.current = setInterval(() => {
      const h = engineSessionRef.current?.getAudioHealth();
      if (!h) return;
      setEngineLive(
        t('diag.engineLive')
          .replace('{cb}', String(h.levelCallbacks))
          .replace('{db}', h.maxLevelDb.toFixed(0))
          .replace('{ev}', String(h.positionEvents))
          .replace('{locked}', h.everLocked ? t('diag.locked') : t('diag.notLockedYet'))
          .replace('{heard}', h.everAudible ? t('diag.voiceHeard') : t('diag.noVoiceYet'))
          // Mic round 2, Job 0: surface a tracker hold ("Finding your
          // place…", not an error) instead of a frozen "Listening".
          + (engineHoldingRef.current ? t('diag.findingPlace') : ''),
      );
    }, 500);
  }, []);

  /* ---------------- verdicts ---------------- */

  const micHeardSound = peakDb > AUDIBLE_DBFS;
  const audioProcessing: 'Working' | 'Failed' | 'Not tested yet' =
    framesSeen === 0 ? 'Not tested yet' : trackEnded ? 'Failed' : streamActive || peakDb > SILENT_DBFS ? 'Working' : 'Failed';
  const engineVerdict: string =
    engineState === 'ready' || engineState === 'listening'
      ? 'Available'
      : engineState === 'failed' || engineState === 'unsupported'
        ? 'Unsupported'
        : 'Not tested yet';

  /* Recording quality test (Phase 3, mic upgrade §4.4 row 5): the
     capture measurements above + the engine lock test, as one pass /
     check list — no score, no grade (lib/recording-quality.ts). */
  const quality: QualityCheck[] = qualityChecks({
    framesSeen,
    peakDb,
    clipFrames,
    floorDb: noiseFloorDb,
    sampleRate,
    trackSampleRate,
    engineTested: engineResult !== null,
    engineLocked: engineResult?.audioHealth.everLocked ?? false,
    engineWordsFollowed: engineResult?.reachedCount ?? 0,
  });
  const qualityPassed = quality.filter((q) => q.status === 'pass').length;
  const qualityToCheck = quality.filter((q) => q.status === 'check').length;
  const qualityNotTested = quality.filter((q) => q.status === 'not-tested').length;

  const submitReport = useCallback(() => {
    const key = reportKey.trim();
    if (!isVerseKey(key)) {
      setReportMsg(translate('ai.reportInvalid'));
      return;
    }
    if (reportScope === 'word' && !reportWord) {
      setReportMsg(translate('ai.reportPickWord'));
      return;
    }
    recordDisputeLocally({
      createdAt: Date.now(),
      source: 'diagnostics',
      verseKey: key,
      scope: reportScope,
      ...(reportScope === 'word' && reportWord
        ? { wordKey: `${key}:${reportWord.pos}`, wordText: reportWord.text }
        : {}),
      engineTier: modelTier === 'full' ? 'full' : modelTier === 'lite' ? 'lite' : 'unknown',
      lagP50Ms: engineResult?.diagnostics?.p50 ?? bench?.median ?? null,
      lagP95Ms: engineResult?.diagnostics?.p95 ?? bench?.p95 ?? null,
      peakDb: peakDb === -120 ? null : peakDb,
      noiseFloorDb,
    });
    try { setLiveReports(readLiveReports()); } catch { /* list refreshes next visit */ }
    setReportMsg(translate(reportScope === 'word' ? 'ai.reportWordSaved' : 'ai.reportSaved'));
  }, [reportKey, reportScope, reportWord, modelTier, engineResult, bench, peakDb, noiseFloorDb]);
  const restoreReport = useCallback((r: LiveReport) => {
    restoreDisputeLocally(r.verseKey, undefined, {
      wordKey: r.wordKey, wordText: r.wordText, source: 'diagnostics',
    });
    try { setLiveReports(readLiveReports()); } catch { setLiveReports([]); }
    setReportMsg(translate('ai.reportRestored'));
  }, []);

  return (
    <div className="space-y-6">
      {/* ---------- summary ---------- */}
      <section aria-label={t('diag.resultsSummary')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.results')}</h2>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.micPermission')}</dt>
            <dd>
              {permission === 'granted' ? <Pill ok>{t('diag.granted')}</Pill>
                : permission === 'denied' ? <Pill>{t('diag.denied')}</Pill>
                : permission === 'prompt' ? <Pill warn>{t('diag.prompt')}</Pill>
                : permission === 'unknown' ? <Pill warn>{t('diag.unknown')}</Pill>
                : <Pill warn>{t('diag.notRequested')}</Pill>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.audioInput')}</dt>
            <dd>
              {deviceCount === null ? <Pill warn>{t('diag.notChecked')}</Pill>
                : deviceCount > 0 ? <Pill ok>{t('deep.inputs').replace('{n}',String(deviceCount))}</Pill>
                : <Pill>{t('diag.notConnected')}</Pill>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.audioStream')}</dt>
            <dd>{streamActive ? <Pill ok>{t('diag.active')}</Pill> : <Pill warn>{t('diag.inactive')}</Pill>}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.audioLevel')}</dt>
            <dd className="font-mono font-bold">{fmtDb(levelDb)}{levelDb !== null ? ` (${t('diag.peakLabel').replace('{db}', fmtDb(peakDb))})` : ''}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.voiceDetection')}</dt>
            <dd>{voiceDetected ? <Pill ok>{t('diag.detected')}</Pill> : <Pill warn>{t('diag.notDetected')}</Pill>}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.levelsChanging')}</dt>
            <dd>
              {framesSeen === 0 ? <Pill warn>{t('diag.notChecked')}</Pill>
                : spreadDb > 10 ? <Pill ok>{t('diag.levelsYes')}</Pill>
                : <Pill warn>{t('diag.levelsNo')}</Pill>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.silentInput')}</dt>
            <dd>
              {framesSeen === 0 ? <Pill warn>{t('diag.notChecked')}</Pill>
                : framesSeen > 50 && peakDb <= -110 ? <Pill>{t('diag.silentYes')}</Pill>
                : <Pill ok>{t('diag.silentNo')}</Pill>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.recognitionEngine')}</dt>
            <dd>
              {engineVerdict === 'Available' ? <Pill ok>{t('diag.available')}</Pill>
                : engineVerdict === 'Unsupported' ? <Pill>{t('diag.unsupported')}</Pill>
                : <Pill warn>{t('diag.notChecked')}</Pill>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-semibold">{t('diag.audioProcessing')}</dt>
            <dd>
              {audioProcessing === 'Working' ? <Pill ok>{t('diag.working')}</Pill>
                : audioProcessing === 'Failed' ? <Pill>{t('diag.failed')}</Pill>
                : <Pill warn>{t('diag.notChecked')}</Pill>}
            </dd>
          </div>
        </dl>
        {micHeardSound && (engineState === 'failed' || engineState === 'unsupported') && (
          <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm font-semibold">
            {t('diag.voiceNoRecog')}
          </p>
        )}
        {ctxSuspended && (
          <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm font-semibold">
            {t('diag.ctxSuspended')}
          </p>
        )}
        {trackEnded && (
          <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm font-semibold">
            {t('diag.trackEnded')}
          </p>
        )}
        {trackMuted && !trackEnded && (
          <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm font-semibold">
            {t('diag.trackMuted')}
          </p>
        )}
        {micRunning && !voiceDetected && framesSeen > 100 && (
          <p className="mt-3 text-sm text-[#5b6b62]">
            {t('diag.micOpenNoVoice')}
          </p>
        )}
      </section>

      {/* ---------- stored reader position (read-only) ---------- */}
      <section data-testid="reader-position" aria-label={t('diag.storedPos')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.storedPos')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">
          {t('diag.storedPosNote')}
        </p>
        <dl className="mt-3 space-y-1 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.key')}</dt><dd className="font-mono break-all">{READER_POS_KEY}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.storedValue')}</dt><dd data-testid="reader-position-raw" className="font-mono break-all">{readerPosRaw === null ? t('diag.noneStored') : readerPosRaw}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.page')}</dt><dd data-testid="reader-position-page" className="font-mono font-bold">{readerPosParsed?.page ?? '—'}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.ayah')}</dt><dd data-testid="reader-position-ayah" className="font-mono font-bold">{readerPosParsed?.ayah ?? '—'}</dd></div>
        </dl>
      </section>

      {/* ---------- browser capabilities ---------- */}
      <section aria-label={t('diag.capabilities')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.capabilities')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">{t('diag.capabilitiesNote')}</p>
        <ul className="mt-3 space-y-1 text-sm">
          <li>{t('diag.secureContext')}: {caps.secureContext ? <Pill ok>{t('diag.yes')}</Pill> : <Pill>{t('diag.noMicBlocked')}</Pill>}</li>
          <li>{t('diag.micApi')}: {caps.hasGetUserMedia ? <Pill ok>{t('diag.yes')}</Pill> : <Pill>{t('diag.no')}</Pill>}</li>
          <li>{t('diag.audioContext')}: {caps.hasAudioContext ? <Pill ok>{t('diag.yes')}</Pill> : <Pill>{t('diag.no')}</Pill>}</li>
          <li>{t('diag.deviceList')}: {caps.hasEnumerateDevices ? <Pill ok>{t('diag.yes')}</Pill> : <Pill warn>{t('diag.no')}</Pill>}</li>
        </ul>
      </section>

      {/* ---------- microphone capture test ---------- */}
      <section aria-label={t('diag.micTest')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.micTestTitle')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">
          {t('diag.micTestIntro')}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {!micRunning ? (
            <button
              type="button"
              onClick={() => void runMicTest()}
              className="rounded-full bg-[#102E26] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
            >
              {t('diag.runMicTest')}
            </button>
          ) : (
            <button
              type="button"
              onClick={stopMicTest}
              className="rounded-full bg-[#B42318] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B42318]"
            >
              {t('diag.stopTest')}
            </button>
          )}
        </div>
        {micError && <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm">{micError}</p>}
        <canvas
          ref={canvasRef}
          width={600}
          height={96}
          aria-label={t('diag.waveformAria')}
          className="mt-4 h-24 w-full rounded-lg bg-[#FFFBF2] border border-[#E5E7EB]"
        />
        {/* Live level meter (Phase 3): the same RMS bar the coach
            shows mid-take, driven by the real mic level — never an
            animation. Red at the clipping line, amber when loud. */}
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#E5E7EB]" aria-hidden="true">
          <div
            className="h-full rounded-full"
            style={{
              width: `${levelDb === null ? 0 : Math.max(0, Math.min(100, ((levelDb + 60) / 60) * 100))}%`,
              backgroundColor: peakDb >= CLIP_PEAK_DBFS ? '#DC2626' : (levelDb ?? -120) > -12 ? '#D97706' : '#1C2420',
            }}
          />
        </div>
        {liveWarnings.map((w) => (
          <p key={w} role="alert" className="mt-1 text-center text-sm font-semibold text-[#1C2420]">
            {levelWarningCopy(w)}
          </p>
        ))}
        <dl className="mt-3 space-y-1 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.levelLive')}</dt><dd className="font-mono font-bold">{fmtDb(levelDb)}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.peakLevel')}</dt><dd className="font-mono">{fmtDb(peakDb === -120 ? null : peakDb)}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.levelRange')}</dt><dd className="font-mono">{spreadDb > 0 ? `${spreadDb.toFixed(1)} dB — ${spreadDb > 10 ? t('diag.levelsChangingSpeech') : t('diag.levelsBarely')}` : '—'}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.clipping')}</dt><dd className="font-mono">{framesSeen === 0 ? '—' : clipFrames === 0 ? t('diag.noClipping') : t('diag.clippedFrames').replace('{n}', String(clipFrames))}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.noiseFloor')}</dt><dd className="font-mono">{fmtDb(noiseFloorDb)}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.sampleRate')}</dt><dd className="font-mono">{sampleRate === null ? '—' : `${sampleRate} Hz${trackSampleRate !== null && trackSampleRate !== sampleRate ? ` (mic: ${trackSampleRate} Hz)` : ''}`}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.vad')}</dt><dd>{vadSpeaking ? <Pill ok>{t('diag.speakingNow')}</Pill> : voiceDetected ? <Pill ok>{t('diag.heardSpeech')}</Pill> : <Pill warn>{t('diag.notDetected')}</Pill>}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.audioContext')}</dt><dd className="font-mono">{ctxState}{sampleRate ? ` · ${sampleRate} Hz` : ''}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.workletModule')}</dt><dd className="font-mono">{workletProbe ?? t('diag.notTestedRunMic')}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.micTrack')}</dt><dd className="font-mono">{trackInfo}</dd></div>
          {(trackMuted || trackEnded) && (
            <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.trackStatus')}</dt><dd>{trackEnded ? <Pill>{t('diag.endedMidTest')}</Pill> : <Pill warn>{t('diag.mutedItself')}</Pill>}</dd></div>
          )}
          {deviceLabels.length > 0 && (
            <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.inputsFound')}</dt><dd>{deviceLabels.map((l) => (l.length > 24 ? `${l.slice(0, 24)}…` : l)).join(', ')}</dd></div>
          )}
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-semibold">{t('diag.framesAnalysed')}</dt><dd className="font-mono">{framesSeen}</dd></div>
        </dl>
      </section>

      {/* ---------- recognition engine test ---------- */}
      <section aria-label={t('diag.engineTest')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.engineTitle')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">
          {t('diag.engineIntro')}
        </p>
        {engineState === 'idle' && (
          <button
            type="button"
            onClick={() => void loadEngineTest()}
            className="mt-4 rounded-full bg-[#102E26] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
          >
            {t('diag.loadEngine')}
          </button>
        )}
        {engineState === 'loading' && engineProgress && (
          <p role="status" className="mt-4 text-sm font-semibold">
            {stageLabel(engineProgress.stage)}… {Math.round(engineProgress.fraction * 100)}%
            {engineProgress.fromCache ? ` ${t('diag.fromCache')}` : ''}
          </p>
        )}
        {engineError && <p role="alert" className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm">{engineError}</p>}
        {engineInfo && <p className="mt-3 text-sm text-[#5b6b62]">{engineInfo}</p>}
        {/* Mic round 2, Job 0: backend + fallbacks were never displayed
            anywhere; fromCache per stage is the honest load record.
            E-01 (v1.7): the label now names the resolved ONNX provider
            outright — "webgpu" means WebGPU engaged on this phone,
            "wasm" means it fell back to single-thread WASM (the
            fallbacks say why). The full backend string stays in
            parentheses for precision; the same value is also in the
            '[tilawa] model-info' console log. */}
        {engineBackend && (
          <p className="mt-1 text-sm text-[#5b6b62]">
            {t('diag.onnxProvider').replace('{provider}', engineBackend.split('/').pop() ?? '').replace('{backend}', engineBackend)}
            {engineFallbacks.length > 0 ? t('diag.fallbacks').replace('{list}', engineFallbacks.join('; ')) : t('diag.noFallbacks')}
            {Object.keys(engineFromCache).length > 0
              ? t('diag.fromDevice').replace('{list}', Object.entries(engineFromCache).filter(([, v]) => v).map(([k]) => k).join(', ') || t('diag.none'))
              : ''}
          </p>
        )}
        {/* B-4 (v1.7): clear the recognition cache — the recovery when
            a cached model/reference is corrupt. Disabled while the
            engine is loading, so the clear cannot race a download. */}
        <div className="mt-4">
          <button
            type="button"
            onClick={() => void clearEngineCache()}
            disabled={cacheClearing || engineState === 'loading'}
            className="rounded-full border border-[#E5E7EB] bg-white min-h-11 px-5 py-2.5 text-sm font-semibold text-[#102E26] hover:bg-[#FFFBF2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] disabled:opacity-50"
          >
            {cacheClearing ? t('diag.clearing') : t('diag.clearCache')}
          </button>
          {cacheClearMsg && <p role="status" className="mt-2 text-sm text-[#5b6b62]">{cacheClearMsg}</p>}
        </div>
        {(engineState === 'ready' || engineState === 'listening') && (
          <div className="mt-4 flex flex-wrap gap-2">
            {engineState === 'ready' ? (
              <button
                type="button"
                onClick={() => void startEngineTest()}
                className="rounded-full bg-[#15803D] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#102E26] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
              >
                {t('diag.startEngineTest')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void stopEngineTest()}
                className="rounded-full bg-[#B42318] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B42318]"
              >
                {t('diag.stopEngineTest')}
              </button>
            )}
          </div>
        )}
        {engineLive && <p role="status" className="mt-3 text-sm font-semibold">{engineLive}</p>}
        {engineResult && (
          <div className="mt-3 rounded-lg bg-[#FFFBF2] border border-[#E5E7EB] px-3 py-2 text-sm">
            <p className="font-semibold">{t('diag.engineResult')}</p>
            <p className="mt-1">
              {t('diag.wordsFollowed').replace('{n}', String(engineResult.reachedCount))} · {t('diag.trackerEvents').replace('{n}', String(engineResult.audioHealth.positionEvents))} ·{' '}
              {engineResult.audioHealth.everLocked ? t('diag.trackerLocked') : t('diag.trackerNeverLocked')} ·{' '}
              {t('diag.micHeardAudio').replace('{v}', engineResult.micHeardAudio ? t('diag.yes') : t('diag.no'))} ·{' '}
              {t('diag.loudestLevel').replace('{db}', engineResult.audioHealth.maxLevelDb.toFixed(0))} ·{' '}
              {(engineResult.durationMs / 1000).toFixed(1)}s
            </p>
            {/* Mic round 2, Jobs 0/3: first-lock detail + latency splits
                + anchor, in the UI instead of console-only. */}
            <p className="mt-1 font-mono text-xs">
              {t('diag.firstLock').replace('{value}', engineResult.firstLock
                ? `${engineResult.firstLock.span ?? '—'} · per ${engineResult.firstLock.spanPer ?? '—'} · conf ${engineResult.firstLock.spanConf ?? '—'} · ${t('diag.wordsBefore').replace('{n}', String(engineResult.firstLock.wordsBefore ?? '—'))}`
                : t('diag.neverLocked'))}
              {' · '}{t('diag.anchor').replace('{key}', engineResult.anchorKey ?? '—').replace('{index}', String(engineResult.anchorIndex ?? '—'))}
              {' · '}{t('diag.tapFirstSample').replace('{n}', String(engineResult.latency?.tapToFirstSampleMs ?? '—'))}
              {' · '}{t('diag.firstSampleLock').replace('{n}', String(engineResult.latency?.firstSampleToFirstLockMs ?? '—'))}
              {' · '}{t('diag.tapListen').replace('{n}', String(engineResult.latency?.tapToListenMs ?? '—'))}
              {' · '}{t('deep.timing')} <bdi dir="ltr">{engineResult.stopTiming?.firstResultMs ?? '—'} ms / {engineResult.stopTiming?.finalMs ?? '—'} ms</bdi>
              {engineResult.gradingFallback ? ' · grading-fallback' : ''}
              {(engineResult.captureLossKeys?.length ?? 0) > 0 ? ` · capture-loss ${engineResult.captureLossKeys!.length}` : ''}
            </p>
            {engineResult.noSpeech && engineResult.micHeardAudio ? (
              <p role="alert" className="mt-2 font-semibold">
                {t('diag.engineNoSpeechHeard')}
              </p>
            ) : engineResult.noSpeech ? (
              <p role="alert" className="mt-2 font-semibold">
                {t('diag.engineNoSound')}
              </p>
            ) : (
              <p className="mt-2 font-semibold">{t('diag.engineWorking')}</p>
            )}
          </div>
        )}
      </section>

      {/* ---------- recording quality test ---------- */}
      <section aria-label={t('diag.qualityTitle')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('diag.qualityTitle')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">
          {t('diag.qualityIntro')}
        </p>
        <p role="status" className="mt-3 text-sm font-semibold text-[#102E26]">
          {t('diag.qualitySummary')
            .replace('{passed}', String(qualityPassed))
            .replace('{total}', String(quality.length))
            .replace('{check}', String(qualityToCheck))
            .replace('{untested}', String(qualityNotTested))}
        </p>
        <ul className="mt-3 space-y-3">
          {quality.map((q) => (
            <li key={q.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-[#E5E7EB] pt-3 first:border-t-0 first:pt-0">
              <div>
                <p className="text-sm font-semibold text-[#102E26]">{q.label}</p>
                <p className="mt-0.5 text-sm text-[#5b6b62]">{q.detail}</p>
              </div>
              {q.status === 'pass' ? <Pill ok>{t('diag.checkPass')}</Pill>
                : q.status === 'check' ? <Pill warn>{t('diag.checkNeeded')}</Pill>
                : <Pill warn>{t('diag.checkNotTested')}</Pill>}
            </li>
          ))}
        </ul>
      </section>

      {/* ---------- v1.34 recognition check & report ---------- */}
      <section aria-label={t('ai.diagTitle')} className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-6 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('ai.diagTitle')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">{t('ai.diagIntro')}</p>
        <dl className="mt-3 space-y-1 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="font-semibold">{t('ai.deviceTier')}</dt>
            <dd>{t(devTier === 'low' ? 'ai.tierLow' : devTier === 'mid' ? 'ai.tierMid' : devTier === 'high' ? 'ai.tierHigh' : 'ai.tierUnknown')}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="font-semibold">{t('ai.modelTier')}</dt>
            <dd className="font-mono">{modelTier}</dd>
          </div>
          {(() => {
            const lag = engineResult?.diagnostics?.p50 != null && engineResult?.diagnostics?.p95 != null
              ? { median: engineResult.diagnostics.p50, p95: engineResult.diagnostics.p95, source: t('ai.lagFromTest') }
              : bench
                ? { median: bench.median, p95: bench.p95, source: t('ai.lagFromRecitation') }
                : null;
            return lag ? (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="font-semibold">{t('ai.lagMedian')}</dt>
                  <dd className="font-mono">{Math.round(lag.median)} ms</dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="font-semibold">{t('ai.lagP95')}</dt>
                  <dd className="font-mono">{Math.round(lag.p95)} ms · {lag.source}</dd>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="font-semibold">{t('ai.lagMedian')} / {t('ai.lagP95')}</dt>
                <dd>{t('ai.lagNone')}</dd>
              </div>
            );
          })()}
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="font-semibold">{t('ai.audioHealth')}</dt>
            <dd>{(() => {
              const h: AudioHealthLabel = audioHealthLabel({
                framesSeen,
                peakDb: peakDb === -120 ? null : peakDb,
                noiseFloorDb,
                clipFrames,
              });
              return h === 'good' ? <Pill ok>{t('ai.healthGood')}</Pill>
                : h === 'quiet' ? <Pill warn>{t('ai.healthQuiet')}</Pill>
                : h === 'clipping' ? <Pill>{t('ai.healthClipping')}</Pill>
                : h === 'noisy' ? <Pill warn>{t('ai.healthNoisy')}</Pill>
                : <Pill warn>{t('ai.healthNotTested')}</Pill>;
            })()}</dd>
          </div>
        </dl>
        <div className="mt-4 border-t border-[#E5E7EB] pt-4">
          <p className="text-sm text-[#5b6b62]">{t('ai.reportIntro')}</p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm font-semibold">
              {t('ai.verseKeyLabel')}
              <input
                value={reportKey}
                onChange={(e) => { setReportKey(e.target.value); setReportWord(null); }}
                inputMode="numeric"
                placeholder="2:255"
                className="min-h-11 w-32 rounded-lg border border-[#E5E7EB] px-3 py-2 font-mono text-sm"
              />
            </label>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('ai.reportIssue')}>
              {(['ayah', 'word'] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={reportScope === scope}
                  onClick={() => setReportScope(scope)}
                  className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] ${reportScope === scope ? 'border-[#15803D] bg-[#E4FFF2] text-[#102E26]' : 'border-[#E5E7EB] hover:bg-[#FFFBF2]'}`}
                >
                  {t(scope === 'word' ? 'ai.reportScopeWord' : 'ai.reportScopeAyah')}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={submitReport}
              className="rounded-full bg-[#102E26] min-h-11 px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
            >
              {t('ai.reportIssue')}
            </button>
          </div>
          {reportScope === 'word' && (
            <div className="mt-3 grid gap-2" data-testid="diagnostics-report-picker">
              <p className="text-sm font-semibold">{t('ai.reportPickWord')}</p>
              {!isVerseKey(reportKey.trim()) ? (
                <p className="text-sm text-[#5b6b62]">{t('ai.reportInvalid')}</p>
              ) : reportWordsState === 'loading' && reportWords?.key !== reportKey.trim() ? (
                <p role="status" className="text-sm text-[#5b6b62]">{t('wbw.loading')}</p>
              ) : reportWords?.key !== reportKey.trim() ? (
                <p className="text-sm text-[#5b6b62]">{t('wbw.unavailable')}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {reportWords.words.map((w) => {
                    const wordKey = `${reportKey.trim()}:${w.pos}`;
                    const already = liveReports.some((r) => r.wordKey === wordKey);
                    const selected = reportWord?.pos === w.pos;
                    return (
                      <button
                        key={wordKey}
                        type="button"
                        disabled={already}
                        aria-pressed={selected || already}
                        onClick={() => setReportWord(w)}
                        className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] disabled:opacity-50 ${selected ? 'border-[#15803D] bg-[#E4FFF2] text-[#102E26]' : 'border-[#E5E7EB] hover:bg-[#FFFBF2]'}`}
                      >
                        {w.text
                          ? <span dir="rtl" lang="ar" className="font-quran text-lg leading-[1.9]">{w.text}</span>
                          : t('ai.reportWordLabel').replace('{n}', String(w.pos))}
                        {' · '}{t('ai.reportWordLabel').replace('{n}', String(w.pos))}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {reportMsg && <p role="status" className="mt-2 text-sm font-semibold">{reportMsg}</p>}
          <p className="mt-3 text-sm font-semibold">{t('ai.reportedTitle')}</p>
          <p className="mt-1 text-sm text-[#5b6b62]">{t('ai.reportedIntro')}</p>
          {liveReports.length === 0 ? (
            <p className="mt-1 text-sm text-[#5b6b62]">{t('ai.reportNone')}</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm">
              {liveReports.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-mono">{r.verseKey}</span>
                    {' · '}{t(r.scope === 'word' ? 'ai.reportScopeWord' : 'ai.reportScopeAyah')}
                    {r.scope === 'word' && r.wordKey
                      ? ` · ${t('ai.reportWordLabel').replace('{n}', r.wordKey.split(':')[2] ?? '')}`
                      : ''}
                    {r.wordText ? (
                      <>{' '}<span dir="rtl" lang="ar" className="font-quran text-lg leading-[1.9]">{r.wordText}</span></>
                    ) : null}
                    {' · '}{t(r.source === 'diagnostics' ? 'ai.reportSourceDiagnostics'
                      : r.source === 'reader' ? 'ai.reportSourceReader'
                      : r.source === 'earlier' ? 'ai.reportSourceEarlier'
                      : 'ai.reportSourceStudio')}
                  </span>
                  <button
                    type="button"
                    onClick={() => restoreReport(r)}
                    data-testid={`diagnostics-restore-report-${r.id}`}
                    className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:bg-[#FFFBF2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
                  >
                    {t('ai.restoreReport')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <p className="text-xs text-[#5b6b62]">
        {t('diag.footer')}
      </p>
    </div>
  );
}
