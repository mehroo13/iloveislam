'use client';
// app/hifz/components/RecitationStudio.tsx — v1.29 Studio sheet.
// Reimplemented from the Labs v1.31 evaluation: coach modes
// (Memorisation default / Follow / Pronunciation beta), model
// Automatic/Lite/Full, hidden-mushaf options, mic test/calibration,
// weak-ayah spaced revision, similar verses, result review with
// approximate clips, diagnostics. All strings via i18n (13 langs).
// Hints are offered only while paused and mark words assisted.
import {LessonDesk} from './LessonDesk';
import {focusToday} from '../lib/lessons';
import {V150} from '../lib/study150';
import * as R150 from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSettings, saveSettings, loadMistakes } from '../progress';
import { formatDate, formatNumber, tPlural, useT, useUiLocale } from '../lib/i18n';
import { ALL_SURAHS, getSurahById } from '../surahs';
import { JUZ_PAGES } from '../juz';
import { setModalBackHandler } from './HifzShared';
import {
  resolveStudioPrefs, revisionQueue, calibrationFloor, lagStats,
  firstLetter, hintSpan, PRONUNCIATION_RULES, MISTAKE_STATE_META,
  type StudioPrefs, type CoachMode, type HideOption, type HintLevel, type WeakBook,
} from '../lib/recitation-studio';
import type { SessionResult } from '../lib/tilawa';
import { dailyPlan, pageConnectionDrills, surpriseTest, recallMap, makeLists, shareList, activitySummary, profileKey, resumablePlan, resolvePlannerPrefs, sequentialAyahChain, juzForKey, juzKeyRange, pageAyahRange, parseSavedPlan, resumeNext, surpriseExam, namedLists, activityShareText, recallBand, calendarGrid, backupDue, pinToggle, reportWordingKey, type PlannerPrefs, type SavedPlan } from '../lib/practice-planner';
import { readDisplayPrefs, saveDisplayPrefs } from '../lib/display-apply';
import { DisplayButton } from './DisplaySheet';
import { calibrationQuantiles, SKIN_NAMES, type PerfMode, type SkinName } from '../lib/v130-core';
import { excludeDisputed, readDisputedAyahKeys, readDisputedWordKeys, recordDisputeLocally, restoreDisputeLocally } from '../lib/ai-feedback';
import {
  FSRS_STORAGE_KEY, LEARNING_PROFILE_KEY, RATINGS, applyLegacyRating, applyReview,
  cardCounters, dueQueue, effectiveScheduler, legacyCounters, migrateWeakBook, newCard, parseFsrsBook,
  previewReviews, resolveLearningPrefs, revisionSummary, undoLastReview,
  type FsrsBook, type LearningPrefs, type Rating,
} from '../lib/fsrs';
import { editionPageStarts, editionPageForVerse } from '../lib/mushaf-page-ranges';
import { encodeWavPcm16 } from '../lib/pcm-wav';

export const WEAK_BOOK_KEY = 'ili_coach31_v1';

export function readStudioPrefs(): StudioPrefs {
  try { return resolveStudioPrefs(loadSettings().mic31); } catch { return resolveStudioPrefs(null); }
}
export function saveStudioPrefs(patch: Partial<StudioPrefs>): StudioPrefs {
  const settings = loadSettings();
  const next = { ...resolveStudioPrefs(settings.mic31), ...patch };
  saveSettings({
    ...settings,
    mic31: next,
    // Keep legacy engineTier in sync for older builds; Automatic
    // stays lite there (never a surprise 68MB download).
    engineTier: next.engine === 'full' ? 'full' : 'lite',
  });
  return next;
}
export function readWeakBook(): WeakBook {
  try { return JSON.parse(localStorage.getItem(WEAK_BOOK_KEY) ?? '{}') as WeakBook; } catch { return {}; }
}

/* v1.34 private learning profile: prefs + FSRS book (migrated from
 * the weak book, idempotent). On-device only. */
export function readLearningPrefs(): LearningPrefs {
  try { return resolveLearningPrefs(JSON.parse(localStorage.getItem(LEARNING_PROFILE_KEY) ?? 'null')); }
  catch { return resolveLearningPrefs(null); }
}
export function readFsrsBook(): FsrsBook {
  try {
    const book = migrateWeakBook(
      parseFsrsBook(JSON.parse(localStorage.getItem(FSRS_STORAGE_KEY) ?? 'null')),
      readWeakBook(), Date.now());
    try{localStorage.setItem(FSRS_STORAGE_KEY, JSON.stringify(book));}catch{/* preserve readable cards on a full device */}
    return book;
  } catch { return parseFsrsBook(null); }
}

export type StudioTab = 'lessons' | 'review' | 'revision' | 'similar' | 'settings' | 'hint' | 'planner' | 'recall';

export interface StudioProps {
  currentKey?: string;
  active?: boolean;
  paused?: boolean;
  result?: SessionResult | null;
  /** Expected words of the current ayah for hints (display forms). */
  hintWords?: string[];
  hintPos?: number;
  onHint?: (level: HintLevel) => string;
  readerHint150?: (level:number,show:(s:string)=>void)=>void;
  onPause?: () => void | Promise<void>;
  onResume?: () => void | Promise<void>;
  hidden?: boolean;
  onToggleHide?: () => void;
  warning?: string;
}

export function StudioBar(props: StudioProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const prefs = readStudioPrefs();
  // Keep-screen-awake during a take (opt-in pref, default on);
  // released on pause/unmount/hidden — never records secretly.
  useEffect(() => {
    if (!props.active || props.paused || !prefs.awake) return;
    let lock: { release: () => Promise<void> } | null = null;
    let dead = false;
    void (navigator as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } })
      .wakeLock?.request('screen')
      .then((l) => { if (dead) void l.release(); else lock = l; })
      .catch(() => undefined);
    return () => { dead = true; void lock?.release().catch(() => undefined); };
  }, [props.active, props.paused, prefs.awake]);
  const modeLabel = prefs.mode === 'follow' ? t('studio.follow')
    : prefs.mode === 'pronunciation' ? `${t('studio.pron')} · β` : t('studio.memory');
  return (
    <>
      <div className="ili-studio ili-studio-bar flex items-center text-[13px]" data-testid="studio-bar" data-active={props.active ? 'yes' : 'no'}>
        <button type="button" onClick={() => setOpen(true)}
          className="flex min-h-11 flex-1 items-center gap-2 px-3 font-semibold"
          aria-label={`${t('studio.coach')} · ${props.warning || modeLabel}`}>
          <span className="pulse shrink-0" aria-hidden="true" />
          <span className="truncate">{props.warning || `${t('studio.coach')} · ${modeLabel}`}</span>
        </button>
        <button type="button" onClick={() => setOpen(true)}
          className="hot min-h-11 shrink-0 px-3 font-semibold">
          {props.active ? t('studio.hint') : t('test.typeRevision')}
        </button>
      </div>
      {open && <StudioSheet {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export function StudioButton(props: StudioProps & { initialTab?: StudioTab; label?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid={props.initialTab==='lessons'?'lessons-open':'studio-open'} onClick={() => setOpen(true)}
        className="ili-vault-primary text-left">
        {props.label ?? `${t('studio.coach')} ›`}
      </button>
      {open && <StudioSheet {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Dashboard/settings launch row: planner + recall map (candidate ili33-launch). */
export function PlannerLaunch(props: StudioProps) {
  const t = useT();
  const [openTab, setOpenTab] = useState<StudioTab | null>(null);
  const [pinned, setPinned] = useState<string[]>([]);
  const readPinned = useCallback(() => {
    try { setPinned(resolvePlannerPrefs(JSON.parse(localStorage.getItem('ili_planner_v1') ?? '{}')).pinned); }
    catch { setPinned([]); }
  }, []);
  useEffect(() => { readPinned(); }, [readPinned]);
  const pinnedStyle = { outline: '3px solid #d6a045', outlineOffset: 1 } as const;
  return (
    <>
      <div className="ili-launch" data-testid="planner-launch">
        <button type="button" className="go" data-testid="planner-launch-planner"
          aria-pressed={pinned.includes('planner')}
          style={pinned.includes('planner') ? pinnedStyle : undefined}
          onClick={() => setOpenTab('planner')}>
          {pinned.includes('planner') ? '★ ' : ''}{t('planner.launch')}
        </button>
        <button type="button" className="map" data-testid="planner-launch-recall"
          aria-pressed={pinned.includes('recall')}
          style={pinned.includes('recall') ? pinnedStyle : undefined}
          onClick={() => setOpenTab('recall')}>
          {pinned.includes('recall') ? '★ ' : ''}{t('studio.recallMap')}
        </button>
      </div>
      {openTab && <StudioSheet {...props} initialTab={openTab}
        onClose={() => { setOpenTab(null); readPinned(); }} />}
    </>
  );
}

/** Dashboard continue/start revision entry (v1.34): due queue from the
 *  effective scheduler (FSRS or classic fallback). Planner/recall stay
 *  their own distinct launch above. */
export function RevisionLaunch(props: StudioProps) {
  const t = useT();
  const locale = useUiLocale();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<{ due: number; next: number | null; first: string | null }>({ due: 0, next: null, first: null });
  const refresh = useCallback(() => {
    try {
      const now = Date.now();
      if (effectiveScheduler(readLearningPrefs()) === 'fsrs') {
        const q = dueQueue(readFsrsBook(), now, { disputedKeys: readDisputedAyahKeys() });
        setInfo({ due: q.filter((c) => c.due <= now).length, next: q[0]?.due ?? null, first: q[0]?.key ?? null });
      } else {
        const q = excludeDisputed(revisionQueue(readWeakBook(), loadMistakes(), now), readDisputedAyahKeys());
        setInfo({ due: q.filter((w) => w.due <= now).length, next: q[0]?.due ?? null, first: q[0]?.k ?? null });
      }
    } catch { setInfo({ due: 0, next: null, first: null }); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return (
    <>
      <div className="mt-3" data-testid="dashboard-revision">
        <button type="button" className="ili-vault-primary text-left" data-testid="dashboard-revision-open"
          onClick={() => setOpen(true)}>
          {info.due > 0 ? t('learn.continueRevision') : t('learn.startRevision')}
          {' · '}{info.due > 0
            ? t('learn.dueCount').replace('{n}', formatNumber(info.due, locale))
            : info.next ? `${t('studio.next')} ${formatDate(info.next, undefined, locale)}` : t('learn.emptyNoneTracked')}
          {info.first ? ` · ${info.first}` : ''}
        </button>
      </div>
      {open && <StudioSheet {...props} initialTab="revision"
        onClose={() => { setOpen(false); refresh(); }} />}
    </>
  );
}

export function StudioSheet(props: StudioProps & { onClose: () => void; initialTab?: StudioTab }) {
  const t = useT();
  const [tab, setTab] = useState<StudioTab>(props.initialTab ?? (props.active ? 'hint' : props.result ? 'review' : 'settings'));
  const [prefs, setPrefs] = useState<StudioPrefs>(() => readStudioPrefs());
  const [planner, setPlanner] = useState<PlannerPrefs>(() => {
    try { return resolvePlannerPrefs(JSON.parse(localStorage.getItem('ili_planner_v1') ?? '{}')); }
    catch { return resolvePlannerPrefs(null); }
  });
  const [listName, setListName] = useState('');
  const [, setRevisionTick] = useState(0);
  const [assistedKey, setAssistedKey] = useState<string | null>(null);
  const [reportOpenKey, setReportOpenKey] = useState<string | null>(null);
  const [lastReport, setLastReport] = useState<{ key: string; wordKey?: string; wordText?: string } | null>(null);
  const locale = useUiLocale();
  const [legacyUndo, setLegacyUndo] = useState<{ key: string; prev: WeakBook[string] | null } | null>(null);
  const savePlanner = (patch: Partial<PlannerPrefs>) => {
    const next = resolvePlannerPrefs({ ...planner, ...patch });
    setPlanner(next);
    try { localStorage.setItem('ili_planner_v1', JSON.stringify(next)); } catch { /* live only */ }
    setMsg(t('studio.saved'));
  };
  const [msg, setMsg] = useState('');
  const [hintText, setHintText] = useState('');
  const [similar, setSimilar] = useState<Array<{ key: string }> | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const ownerRef = useRef<object>({});
  const current = props.currentKey ?? V150.position();
  // Planner/recall only (non-mic): stable surprise seed per sheet open,
  // saved plan loaded on open, recall juz/page selection.
  const surpriseSeedRef = useRef(Date.now());
  const [savedPlan, setSavedPlan] = useState<SavedPlan | null>(() => {
    try { return parseSavedPlan(JSON.parse(localStorage.getItem('ili_saved_plan') ?? 'null')); }
    catch { return null; }
  });
  const [recallJuz, setRecallJuz] = useState(() => juzForKey(current, JUZ_PAGES) || 1);
  const [recallPage, setRecallPage] = useState(() =>
    editionPageForVerse((loadSettings().mushafEdition ?? 'madani-1405') as never, current));

  const close = useCallback(() => {
    setModalBackHandler(ownerRef.current, null);
    dialogRef.current?.close();
    props.onClose();
  }, [props]);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    setModalBackHandler(ownerRef.current, () => { close(); return true; });
    if (props.active && !props.paused && props.onPause) {
      setMsg(t('mic.pause'));
      void Promise.resolve(props.onPause()).catch(() => setMsg(t('mic.interrupted')));
    }
    return () => setModalBackHandler(ownerRef.current, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (patch: Partial<StudioPrefs>) => {
    setPrefs(saveStudioPrefs(patch));
    setMsg(t('studio.saved'));
  };

  const go = (k: string) => {
    const [s, a] = k.split(':').map(Number);
    const row = getSurahById(s);
    if (row && a >= 1 && a <= row.ayahCount) {
      close();
      window.location.assign(`/hifz/recite?surah=${encodeURIComponent(row.slug)}&ayah=${a}&from=mistakes`);
    }
  };

  const micTest = async () => {
    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    try {
      setMsg(t('common.loading'));
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const levels: number[] = [];
      await ctx.resume();
      setMsg(t('common.startReciting'));
      for (let i = 0; i < 30 && !document.hidden; i++) {
        await new Promise((r) => setTimeout(r, 100));
        analyser.getFloatTimeDomainData(buf);
        const db = Math.round(10 * Math.log10(buf.reduce((a, b) => a + b * b, 0) / buf.length + 1e-12));
        levels.push(db);
        setMsg(`${t('mic.liveLevel')} · ${db} dB`);
      }
      const cal = calibrationQuantiles(levels.slice(0,10), levels.slice(10)); const floor = cal.floorDb ?? calibrationFloor(levels);
      if (floor !== null) update({ floorDb: floor });
      const max = Math.max(...levels);
      setMsg(`${t('mic.liveLevel')} · ${max} dB · ${max < -50 ? t('mic.warn.tooQuiet') : max > -3 ? t('studio.clip') : t('common.correct')}`);
    } catch {
      setMsg(t('mic.unavailable'));
    } finally {
      stream?.getTracks().forEach((tr) => tr.stop());
      void ctx?.close().catch(() => undefined);
    }
  };

  const loadSimilar = async () => {
    try {
      const data = await (await fetch('/mutashabihat.json')).json();
      setSimilar((data.byAyah?.[current] ?? []).slice(0, 6));
    } catch { setMsg(t('common.retry')); }
  };

  // v1.34: ayahs reported via "Report recognition issue" are excluded
  // from weak-practice recommendations (score/history untouched).
  const queue = excludeDisputed(revisionQueue(readWeakBook(), loadMistakes(), Date.now()), readDisputedAyahKeys());
  const now = Date.now();
  const result = props.result;
  const lag = result?.lagMs ? lagStats(result.lagMs) : null;
  const btn = 'min-h-11 px-3 py-2 text-sm font-semibold';
  const hot = 'hot min-h-11 px-3 py-2 text-sm font-semibold';

  return (
    <dialog ref={dialogRef} aria-label={t('studio.coach')} data-testid="studio-sheet"
      onCancel={(e) => { e.preventDefault(); close(); }}
      className="ili-studio fixed inset-x-0 bottom-0 m-0 mx-auto w-[540px] max-w-full overflow-hidden border-0 p-0">
      <div className="flex max-h-[calc(94dvh-var(--sat,0px)-var(--ili-ad-banner-h,0px))] flex-col">
        <header className="flex items-center justify-between px-4 pt-4">
          <h2 className="text-lg font-bold">{tab === 'recall' ? t('studio.recallMap') : t('studio.coach')}</h2>
          <button type="button" onClick={close} aria-label={t('common.close')} className={btn}>×</button>
        </header>
        <nav className="flex gap-1 overflow-x-auto px-3 py-2" aria-label={t('studio.coach')}>
          {(props.active ? (['hint', 'settings'] as StudioTab[]) : (['review', 'revision', 'lessons', 'planner', 'recall', 'similar', 'settings'] as StudioTab[])).map((k) => (
            <button key={k} type="button" aria-pressed={tab === k}
              onClick={(e) => { e.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'});setMsg('');setTab(k); if (k === 'similar') void loadSimilar(); }}
              className={tab === k ? hot : btn}>
              {k === 'lessons' ? t('lesson.title') : k === 'review' ? t('common.review') : k === 'revision' ? t('test.typeRevision')
                : k === 'similar' ? t('sim.title') : k === 'hint' ? t('studio.hint') : k === 'planner' ? t('studio.planner') : k === 'recall' ? t('studio.recallMap') : t('set.title')}
            </button>
          ))}
        </nav>
        {msg && <output className="px-4 text-sm font-semibold">{msg}</output>}
        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(max(22px,env(safe-area-inset-bottom))+var(--ili-ad-banner-h,0px))] pt-2">
          {tab === 'lessons' && !props.active && <LessonDesk current={current} go={go} focus={()=>{
            const prefs=readLearningPrefs();
            if(!prefs.personalisation)return [];
            return focusToday(effectiveScheduler(prefs)==='fsrs'?readFsrsBook():null,readWeakBook(),readDisputedAyahKeys(),Date.now(),5);
          }}/>}
          {tab === 'hint' && (
            <section className="grid gap-2">
              <strong>{current} · {t('studio.hint')}</strong>
              {hintText && <div dir="rtl" lang="ar" className="text-2xl leading-loose">{hintText}</div>}
              {([1, 2, 3, 4, 5] as HintLevel[]).map((level) => (
                <button key={level} type="button" className={btn} onClick={() => {
                  if (!props.paused) { setMsg(t('mic.pause')); return; }
                  if(props.readerHint150)return props.readerHint150(level,setHintText);const words = props.hintWords ?? [];
                  const pos = props.hintPos ?? 0;
                  const span = hintSpan(level, pos, words.length);
                  const shown = level === 1 ? firstLetter(words[pos] ?? '')
                    : words.slice(span.start, span.start + span.length).join(' ');
                  setHintText(props.onHint ? props.onHint(level) : shown);
                }}>
                  {level === 1 ? t('studio.letter') : level === 2 ? t('recite.nextWord')
                    : level === 3 ? t('mistakes.hearCorrectWord') : level === 4 ? t('studio.phrase') : t('studio.fullHint')}
                </button>
              ))}
              <p className="hint text-sm">{t('studio.assist')} · {t('mic.pausedResume')}</p>
              <button type="button" className={hot} onClick={async () => { close(); await props.onResume?.(); }}>
                {t('mic.resume')}
              </button>
            </section>
          )}

          {tab === 'review' && (
            <section className="grid gap-3">
              {!result && <p className="hint text-sm">{t('studio.empty')}</p>}
              {result && (
                <>
                  <strong>{t('reader.yourTake')}</strong>
                  <p className="text-sm">{t('mic.covered')} {result.reachedCount} · {t('mic.toReview')} {result.uncertainCount}</p>
                  <div className="flex flex-wrap gap-2 text-sm">
                    {Object.entries(MISTAKE_STATE_META).map(([k, meta]) => {
                      const n = result.words.filter((w) => w.status === k && !w.helped).length;
                      return n && k !== 'not-reached' ? <span key={k}>{t(meta.labelKey)} {n}</span> : null;
                    })}
                    {result.words.some((w) => w.helped) && (
                      <span>{t('studio.assist')} {result.words.filter((w) => w.helped).length}</span>
                    )}
                  </div>
                  {result.takeRecording?.truncated && <p className="text-sm">{t('studio.range')}</p>}
                  {result.coachMode === 'pronunciation' && (
                    <div className="grid gap-2">
                      <strong>{t('studio.notes')} · {result.pronunciationNotes?.length ?? 0}</strong>
                      <p className="hint text-sm">{t('studio.beta')}</p>
                      {(result.pronunciationNotes ?? []).map((q) => (
                        <span key={q.id} className="text-sm">
                          {q.location.surah}:{q.location.ayah}:{q.location.word} · {PRONUNCIATION_RULES[q.errorClass] ?? 'Makhārij'}
                        </span>
                      ))}
                    </div>
                  )}
                  <div dir="rtl" className="flex flex-wrap gap-1">
                    {result.words.filter((w) => w.status !== 'not-reached' || w.helped).map((w) => (
                      <button key={`${w.surah}:${w.ayah}:${w.word}`} type="button" className={btn}
                        aria-label={`${w.display} · ${t(MISTAKE_STATE_META[w.status]?.labelKey ?? 'coach.uncertainLabel')}${w.helped ? ` · ${t('studio.assist')}` : ''}`}
                        onClick={() => go(`${w.surah}:${w.ayah}`)}>
                        <span lang="ar" className="text-xl">{w.display}</span>
                      </button>
                    ))}
                  </div>
                  {lag && <p className="hint text-sm">{t('studio.diagnostics')} · {t('studio.lag')} P50 {Math.round(lag.median)} ms · P95 {Math.round(lag.p95)} ms{result.diagnostics?.peakDb!=null?` · ${t('studio.peak')} ${Math.round(result.diagnostics.peakDb)} dB`:''}{result.diagnostics?.startKey?` · ${result.diagnostics.startKey}`:''}</p>}
                  {result.words.some(w=>w.checkGap) && <div className="grid gap-2"><strong>{t('studio.checkGap')}</strong>
                    {result.words.filter(w=>w.checkGap).map(w=>(<span key={`${w.surah}:${w.ayah}:${w.word}`} className="text-sm">{w.surah}:{w.ayah}:{w.word} <span lang="ar">{w.display}</span></span>))}
                    {result.takeRecording && <button type="button" className={btn} onClick={()=>{
                      const rec=result.takeRecording!; const gap=result.words.find(w=>w.checkGap);
                      const start=Math.max(0,Math.floor(((gap?.clipStartMs??0)-400)/1000*16000));
                      const slice=rec.samples.slice(start,start+16000*4);
                      const url=URL.createObjectURL(encodeWavPcm16(slice,16000));
                      const a=new Audio(url); a.playbackRate=0.75; void a.play();
                    }}>{t('studio.compareVoice')} ×0.75</button>}
                  </div>}
                  <p className="hint text-sm">{t('studio.trackingBlue')}</p>
                </>
              )}
            </section>
          )}

          {tab === 'revision' && (() => {
            const prefs = readLearningPrefs();
            const eff = effectiveScheduler(prefs);
            const disputes = readDisputedAyahKeys();
            const wordDisputes = readDisputedWordKeys();
            const fsrsBook = eff === 'fsrs' ? readFsrsBook() : null;
            // Tracked = before whole-ayah report exclusion; visible =
            // after. Word reports never remove the ayah (v1.35).
            const rawLegacy = revisionQueue(readWeakBook(), loadMistakes(), now);
            const allItems = fsrsBook
              ? dueQueue(fsrsBook, now, { disputedKeys: readDisputedAyahKeys() }).map((c) => ({ k: c.key, due: c.due, card: c, legacy: null as null | (typeof queue)[number] }))
              : queue.map((w) => ({ k: w.k, due: w.due, card: null, legacy: w }));
            const tracked = fsrsBook ? Object.keys(fsrsBook.cards).length : rawLegacy.length;
            const items = (V150.rank(allItems,now) as typeof allItems).slice(0,20);
            const dueN = allItems.filter((w) => w.due <= now).length;
            const summary = revisionSummary({
              tracked, visible: allItems.length, due: dueN,
              visibleDueTimes: allItems.map((w) => w.due), now,
            });
            const rate = (key: string, rating: Rating) => {
              const opts = { assisted: assistedKey === key, disputed: disputes.has(key) };
              if (fsrsBook) {
                const res = applyReview(fsrsBook, key, rating, Date.now(), opts);
                if (!res.applied) { setMsg(t('learn.assistedNote')); setAssistedKey(null); return; }
                try { localStorage.setItem(FSRS_STORAGE_KEY, JSON.stringify(res.book)); } catch { /* live only */ }
                setMsg(t('learn.ratedNext').replace('{date}', formatDate(res.card!.due, undefined, locale)));
              } else {
                const weak = readWeakBook();
                const res = applyLegacyRating(weak, key, rating, Date.now(), opts);
                if (!res.applied) { setMsg(t('learn.assistedNote')); setAssistedKey(null); return; }
                setLegacyUndo({ key, prev: weak[key] ?? null });
                try { localStorage.setItem(WEAK_BOOK_KEY, JSON.stringify(res.book)); } catch { /* live only */ }
                setMsg(t('learn.ratedNext').replace('{date}', formatDate(res.entry!.due, undefined, locale)));
              }
              setAssistedKey(null);
              setRevisionTick((n) => n + 1);
            };
            const canUndo = fsrsBook ? !!fsrsBook.lastUndo : !!legacyUndo;
            const undo = () => {
              if (fsrsBook) {
                try { localStorage.setItem(FSRS_STORAGE_KEY, JSON.stringify(undoLastReview(fsrsBook))); } catch { /* live only */ }
              } else if (legacyUndo) {
                const weak = { ...readWeakBook() };
                if (legacyUndo.prev) weak[legacyUndo.key] = legacyUndo.prev; else delete weak[legacyUndo.key];
                try { localStorage.setItem(WEAK_BOOK_KEY, JSON.stringify(weak)); } catch { /* live only */ }
                setLegacyUndo(null);
              }
              setMsg(t('learn.undo'));
              setRevisionTick((n) => n + 1);
            };
            const intervalLabel = (key: string, rating: Rating, card: (typeof items)[number]['card']) => {
              if (card) {
                const d = previewReviews(card, now)[rating].scheduledDays;
                return d < 1 ? '10m' : `${Math.round(d)}d`;
              }
              const res = applyLegacyRating(readWeakBook(), key, rating, now);
              const days = res.entry ? Math.round((res.entry.due - now) / 86400000) : 0;
              return days <= 0 ? t('studio.due') : `${days}d`;
            };
            // Word choices for the report picker: error positions from
            // the weak book + word text from the mistake log.
            const wordOptions = (key: string): Array<{ pos: number; text?: string }> => {
              const byPos = new Map<number, string | undefined>();
              const weakEntry = readWeakBook()[key];
              for (const pos of Object.keys(weakEntry?.errors ?? {})) {
                const n = Number(pos);
                if (Number.isInteger(n) && n >= 1) byPos.set(n, byPos.get(n));
              }
              const [sid, ayah] = key.split(':').map(Number);
              for (const m of loadMistakes()) {
                if (m.surah === sid && m.ayah === ayah && typeof m.wordIndex === 'number') {
                  byPos.set(m.wordIndex + 1, m.word);
                }
              }
              return [...byPos.entries()]
                .sort((a, b) => a[0] - b[0])
                .slice(0, 12)
                .map(([pos, text]) => ({ pos, text }));
            };
            const reportWord = (key: string, pos: number, text?: string) => {
              const wordKey = `${key}:${pos}`;
              recordDisputeLocally({createdAt:Date.now(),source:'studio',verseKey:key,scope:'word',wordKey,wordText:text});
              setLastReport({ key, wordKey, wordText: text });
              setReportOpenKey(null);
              setMsg(t('ai.reportWordSaved'));
              setRevisionTick((n) => n + 1);
            };
            const undoReport = () => {
              if (!lastReport) return;
              restoreDisputeLocally(lastReport.key, undefined, {
                wordKey: lastReport.wordKey, wordText: lastReport.wordText,
              });
              setLastReport(null);
              setMsg(t('ai.reportRestored'));
              setRevisionTick((n) => n + 1);
            };
            return (
            <section className="grid gap-3" data-testid="revision-review">{!items.length && V150.card(R150,current,t)}
              <strong>
                {t('learn.revisionHeader')
                  .replace('{due}', formatNumber(summary.due, locale))
                  .replace('{tracked}', formatNumber(summary.tracked, locale))}
                {' · '}{eff === 'fsrs' ? t('learn.schedulerFsrs') : t('learn.schedulerLegacy')}
              </strong>
              {allItems.length > items.length && (
                <span className="hint text-sm">
                  {t('learn.showingOf')
                    .replace('{shown}', formatNumber(items.length, locale))
                    .replace('{total}', formatNumber(allItems.length, locale))}
                </span>
              )}
              {lastReport && (
                <div className="flex flex-wrap items-center gap-2" role="status">
                  <span className="hint text-sm">
                    {lastReport.wordKey ? t('ai.reportWordSaved') : t('ai.reportSaved')}
                  </span>
                  <button type="button" className={btn} data-testid="report-undo" onClick={undoReport}>
                    {t('ai.undoReport')}
                  </button>
                </div>
              )}
              {canUndo && (
                <button type="button" className={btn} data-testid="revision-undo" onClick={undo}>{t('learn.undo')}</button>
              )}
              {summary.emptyKind === 'none-tracked' && (
                <p className="hint text-sm">{t('learn.emptyNoneTracked')}</p>
              )}
              {summary.emptyKind === 'all-reported' && (
                <p className="hint text-sm">{t('learn.emptyAllReported')}</p>
              )}
              {summary.emptyKind === 'none-due' && summary.nextDue !== null && (
                <p className="hint text-sm">
                  {t('learn.emptyNoneDue').replace('{date}', formatDate(summary.nextDue, undefined, locale))}
                </p>
              )}
              {items.map((w) => {
                const disputed = disputes.has(w.k);
                const counters = w.card
                  ? `${tPlural('learn.reviewedCount', cardCounters(w.card).reviewed, locale)} · ${tPlural('learn.lapsesCount', cardCounters(w.card).lapses, locale)}`
                  : (() => {
                      const c = legacyCounters(w.legacy!);
                      return `${tPlural('learn.cleanStreak', c.cleanStreak, locale)} · ${tPlural('learn.reviewedCount', c.reviewed, locale)} · ${tPlural('learn.repairsCount', c.repairs, locale)} · ${tPlural('learn.assistsCount', c.assists, locale)}`;
                    })();
                return (
                <div key={w.k} className="grid gap-1 rounded-[18px] border p-3">
                  <span className="font-bold">{w.k} · {w.due <= now ? t('studio.due') : `${t('studio.next')} ${formatDate(w.due, undefined, locale)}`}</span>
                  {V150.card(R150,w.k,t)}<span className="hint text-sm">{counters}</span>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={hot} onClick={() => go(w.k)}>{t('common.recite')}</button>
                    <button type="button" className={btn} aria-expanded={reportOpenKey === w.k}
                      onClick={() => setReportOpenKey(reportOpenKey === w.k ? null : w.k)}>
                      {t('ai.reportIssue')}
                    </button>
                  </div>
                  {reportOpenKey === w.k && (
                    <div className="grid gap-2" data-testid="report-picker">
                      <span className="hint text-sm">{t('ai.reportPickWord')}</span>
                      <div className="flex flex-wrap gap-2">
                        {wordOptions(w.k).map((o) => {
                          const wordKey = `${w.k}:${o.pos}`;
                          const already = wordDisputes.has(wordKey);
                          return (
                            <button key={wordKey} type="button" className={btn} disabled={already}
                              aria-pressed={already}
                              onClick={() => reportWord(w.k, o.pos, o.text)}>
                              {o.text
                                ? <span dir="rtl" lang="ar" className="font-quran text-lg leading-[1.9]">{o.text}</span>
                                : t('ai.reportWordLabel').replace('{n}', formatNumber(o.pos, locale))}
                              {' · '}{t('ai.reportScopeWord')}
                            </button>
                          );
                        })}
                        <button type="button" className={btn} onClick={() => {
                          recordDisputeLocally({createdAt:Date.now(),source:'studio',verseKey:w.k});
                          setLastReport({ key: w.k });
                          setReportOpenKey(null);
                          setMsg(`${t('ai.reportIssue')} · ${t('studio.disputeNote')}`);
                          setRevisionTick((n) => n + 1);
                        }}>
                          {t('ai.reportScopeAyah')}
                        </button>
                      </div>
                      <span className="hint text-xs">{t('studio.disputeNote')}</span>
                    </div>
                  )}
                  <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" className="h-5 w-5" checked={assistedKey === w.k}
                      onChange={(e) => setAssistedKey(e.target.checked ? w.k : null)} />
                    <span>{t('learn.assisted')}</span>
                  </label>
                  <div className="flex flex-wrap gap-2" role="group" aria-label={w.k}>
                    {RATINGS.map((rating) => (
                      <button key={rating} type="button" className={btn} disabled={disputed}
                        data-testid={`revision-rate-${rating}`}
                        onClick={() => rate(w.k, rating)}>
                        {t(['learn.rateAgain', 'learn.rateHard', 'learn.rateGood', 'learn.rateEasy'][rating - 1])}
                        {' · '}{intervalLabel(w.k, rating, w.card ?? (eff === 'fsrs' ? newCard(w.k, now) : null))}
                      </button>
                    ))}
                  </div>
                  {(disputed || assistedKey === w.k) && (
                    <span className="hint text-xs">{t('learn.assistedNote')}</span>
                  )}
                </div>
                );
              })}
            </section>
            );
          })()}


          {tab === 'planner' && (() => {
            const book=readWeakBook(); const q=excludeDisputed(revisionQueue(book, loadMistakes(), Date.now()), readDisputedAyahKeys());
            const due=q.filter(w=>w.due<=now).map(w=>w.k); const weak=q.filter(w=>w.failed).map(w=>w.k);
            const edition=(loadSettings().mushafEdition ?? 'madani-1405') as never;
            const starts=editionPageStarts(edition); const page=editionPageForVerse(edition,current);
            const drill=pageConnectionDrills(starts,page);
            const all=q.map(w=>w.k);
            const surprise=surpriseTest(all.length?all:[current], all, surpriseSeedRef.current, 'memorised');
            const exam=surpriseExam(all.length?all:[current], surpriseSeedRef.current, 10);
            const recall=recallMap(Object.entries(book).map(([key,v])=>({key,streak:v.streak,failed:v.failed})),k=>juzForKey(k,JUZ_PAGES));
            const plan=dailyPlan({minutes:planner.minutes,due,weak,sabqi:weak.slice(0,5),manzil:q.slice(0,10).map(w=>w.k),sabaq:planner.pauseNew?[]:[current]});
            const ayahCounts=ALL_SURAHS.map(x=>x.ayahCount);
            const resumable=resumablePlan(savedPlan,now); const resumeStep=resumable?resumeNext(resumable):null;
            const activity=activitySummary(Object.values(book).map(v=>({at:v.at,clean:!v.failed})),now);
            const cal=calendarGrid(Object.values(book).map(v=>({at:v.at})),now);
            const lastBackup=Number(localStorage.getItem('ili_last_backup')||0)||null;
            return (<div className="ili-planner grid gap-3">
              <section>
                <h3>{t('studio.planner')} · {t('studio.planMinutes')} {planner.minutes}</h3>
                <div className="row flex flex-wrap gap-2">
                  {[1,5,10,15,30,45,60,90,120].map(m=>(
                    <button key={m} type="button" aria-pressed={planner.minutes===m}
                      onClick={()=>savePlanner({minutes:m})}>{m}</button>))}
                  <label>{t('planner.minutesCustom')}
                    <input type="number" min={1} max={120} value={planner.minutes}
                      onChange={(e)=>savePlanner({minutes:Number(e.target.value)||15})} />
                  </label>
                </div>
                <div className="row flex flex-wrap gap-2">
                  <button type="button" aria-pressed={planner.pauseNew}
                    onClick={()=>savePlanner({pauseNew:!planner.pauseNew})}>{t('planner.pauseNew')}</button>
                  <button type="button" aria-pressed={planner.simpleView}
                    onClick={()=>savePlanner({simpleView:!planner.simpleView})}>{t('planner.simpleView')}</button>
                  <button type="button" aria-pressed={planner.pinned.includes('planner')}
                    onClick={()=>savePlanner({pinned:pinToggle(planner.pinned,'planner')})}>{t('planner.pin')}</button>
                </div>
                {plan.map((it,i)=>(<div key={it.key+i} className="row flex items-center justify-between gap-2"><span>{it.key} · {it.kind}</span><button type="button" className="solid" onClick={()=>go(it.key)}>{t('common.recite')}</button></div>))}
                {resumeStep && resumable && (
                  <button type="button" className="wide" data-testid="planner-resume" onClick={()=>{
                    setSavedPlan(resumeStep.saved);
                    try { localStorage.setItem('ili_saved_plan',JSON.stringify(resumeStep.saved)); } catch { /* live only */ }
                    go(resumeStep.key);
                  }}>{t('studio.resumePlan')} · {resumeStep.key} · {resumable.done.length}/{resumable.keys.length}</button>
                )}
                <button type="button" className="wide" data-testid="planner-save-plan" disabled={!plan.length} onClick={()=>{
                  const saved:SavedPlan={keys:plan.map(x=>x.key),done:[],at:Date.now()};
                  setSavedPlan(saved);
                  try { localStorage.setItem('ili_saved_plan',JSON.stringify(saved)); } catch { /* live only */ }
                  setMsg(`${t('studio.saved')} · ${saved.keys.length}`);
                }}>{t('goal.saveChanges')} · {plan.length}</button>
              </section>
              {!planner.simpleView && (<>
              <section>
                <h3>{t('studio.pageConnect')}</h3>
                {drill && <p>{drill.page}/{drill.totalPages} · {drill.previousLast ?? ''} → {drill.first} → {drill.nextFirst ?? ''}</p>}
                <div className="row flex flex-wrap gap-2">
                  <button type="button" onClick={()=>setMsg(`${t('planner.ayahConnect')}: ${sequentialAyahChain(current,1,ayahCounts).join(' → ')}`)}>{t('planner.ayahConnect')}</button>
                  <button type="button" onClick={()=>setMsg(`${t('planner.ayahConnect5')}: ${sequentialAyahChain(current,5,ayahCounts).join(' → ')}`)}>{t('planner.ayahConnect5')}</button>
                  {surprise && <button type="button" onClick={()=>go(surprise)}>{t('studio.surprise')} · {surprise}</button>}
                </div>
                <h3>{t('planner.surpriseExam')}</h3>
                <div className="grid33">
                  {exam.map(k=>(<button key={k} type="button" onClick={()=>go(k)}>{k}</button>))}
                </div>
              </section>
              <section>
                <h3>{t('studio.recallMap')} · {recall.length}</h3>
                <button type="button" className="wide" data-testid="planner-open-recall"
                  onClick={()=>setTab('recall')}>{t('studio.recallMap')}</button>
                <h3>{t('planner.calendar')}</h3>
                <div className="cal">
                  {cal.map(c=>(<span key={c.day} className={c.count>2?'b4':c.count>0?'b1':'b0'} title={c.day}>{c.count||''}</span>))}
                </div>
              </section>
              <section>
                <h3>{t('planner.listCustom')}</h3>
                {namedLists({due,weak,memorised:all,custom:planner.customLists}).map(l=>(
                  <div key={l.name} className="row flex items-center gap-2">
                    <button type="button" className="wide" style={{flex:1}} disabled={!l.keys.length}
                      onClick={()=>{if(l.keys[0])go(l.keys[0]);}}>
                      {l.name==='prayer'?t('planner.listPrayer'):l.name==='ramadan'?t('planner.listRamadan'):l.name} · {l.keys.length}{l.keys[0]?` · ${l.keys[0]}`:''}
                    </button>
                    <button type="button" aria-label={`${t('search.copy')} · ${l.name}`}
                      onClick={()=>{void navigator.clipboard?.writeText(shareList(l));setMsg(shareList(l));}}>{t('search.copy')}</button>
                  </div>))}
                {makeLists(due,weak,all,surprise).map(l=>(
                  <div key={l.name} className="row flex items-center gap-2">
                    <button type="button" style={{flex:1}} disabled={!l.keys.length}
                      onClick={()=>{if(l.keys[0])go(l.keys[0]);}}>{l.name} · {l.keys.length}{l.keys[0]?` · ${l.keys[0]}`:''}</button>
                    <button type="button" aria-label={`${t('search.copy')} · ${l.name}`}
                      onClick={()=>{void navigator.clipboard?.writeText(shareList(l));setMsg(shareList(l));}}>{t('search.copy')}</button>
                  </div>))}
                <label>{t('planner.listName')}
                  <input value={listName} onChange={(e)=>setListName(e.target.value)} />
                </label>
                <div className="row flex flex-wrap gap-2">
                  <button type="button" onClick={()=>{
                    const name=listName.trim()||t('planner.listCustom');
                    savePlanner({customLists:[...planner.customLists,{name,keys:[...new Set([current,...due])]}]});
                  }}>{t('planner.createList')}</button>
                  <button type="button" onClick={()=>{
                    savePlanner({customLists:[...planner.customLists,{name:t('planner.listTeacher'),keys:[...new Set([current,...weak])]}]});
                  }}>{t('planner.listTeacher')}</button>
                  <button type="button" onClick={()=>{
                    const text=plan.map(x=>x.key).join('\n');
                    const url=URL.createObjectURL(new Blob([text],{type:'text/plain'}));
                    const a=document.createElement('a'); a.href=url; a.download='practice-plan.txt'; a.click();
                    URL.revokeObjectURL(url); setMsg(t('planner.prepareFile'));
                  }}>{t('planner.prepareFile')}</button>
                </div>
              </section>
              <section>
                <h3>{t('studio.activity')}</h3>
                <div className="info flex flex-wrap gap-2">
                  {([7,30,90] as const).map(d=>(<span key={d}>{activityShareText(activity,d)}</span>))}
                </div>
                <div className="row flex flex-wrap gap-2">
                  {([7,30,90] as const).map(d=>(
                    <button key={d} type="button" onClick={()=>{
                      const text=activityShareText(activity,d);
                      void navigator.clipboard?.writeText(text); setMsg(`${t('planner.activityShare')} · ${text}`);
                    }}>{t('planner.activityShare')} {d}</button>))}
                </div>
                <div className="row flex flex-wrap gap-2">
                  {[1,2,3].map(slot=>(<button key={slot} type="button" onClick={()=>{localStorage.setItem('ili_profile_slot',String(slot));setMsg(`${t('studio.profile')} ${slot} · ${profileKey(slot,WEAK_BOOK_KEY)}`);}}>{t('studio.profile')} {slot}</button>))}
                </div>
              </section>
              <section>
                <h3>{t(reportWordingKey(planner))}</h3>
                <div className="row flex flex-wrap gap-2">
                  <button type="button" aria-pressed={planner.reportWording==='gentle'}
                    onClick={()=>savePlanner({reportWording:'gentle'})}>{t('planner.reportGentle')}</button>
                  <button type="button" aria-pressed={planner.reportWording==='direct'}
                    onClick={()=>savePlanner({reportWording:'direct'})}>{t('planner.reportDirect')}</button>
                  <button type="button" aria-pressed={planner.neverShareRecordings}
                    onClick={()=>savePlanner({neverShareRecordings:!planner.neverShareRecordings})}>{t('planner.neverShare')}</button>
                </div>
                <label>{t('planner.backupReminder')}
                  <input type="number" min={0} max={365} value={planner.backupReminderDays}
                    onChange={(e)=>savePlanner({backupReminderDays:Number(e.target.value)||0})} />
                </label>
                {backupDue(lastBackup,planner.backupReminderDays,now) && <p role="status">{t('planner.backupDue')}</p>}
              </section>
              </>)}
            </div>);
          })()}
          {tab === 'recall' && (() => {
            const book=readWeakBook();
            const edition=(loadSettings().mushafEdition ?? 'madani-1405') as never;
            const starts=editionPageStarts(edition);
            const ayahCounts=ALL_SURAHS.map(x=>x.ayahCount);
            const bandLabel=(b:number)=>t(['planner.bandNone','planner.bandLearning','planner.bandReview','planner.bandWeak','planner.bandStrong'][b]);
            const juzInfo=JUZ_PAGES[recallJuz-1] ?? JUZ_PAGES[0];
            const juzRange=juzKeyRange(juzInfo);
            const firstPage=juzRange?editionPageForVerse(edition,juzRange.first):1;
            const lastPage=juzRange?editionPageForVerse(edition,juzRange.last):starts.length;
            const selPage=Math.min(lastPage,Math.max(firstPage,recallPage));
            const range=pageAyahRange(starts,selPage,ayahCounts);
            const drill=pageConnectionDrills(starts,selPage);
            const entries=Object.entries(book);
            const bandOf=(list:Array<{streak:number;failed:boolean}>)=>recallBand({
              total:list.length,failed:list.some(v=>v.failed),
              streak:list.length?Math.min(...list.map(v=>v.streak)):0});
            const juzBand=(j:number)=>bandOf(entries.filter(([k])=>juzForKey(k,JUZ_PAGES)===j).map(([,v])=>v));
            const pageBand=(pg:number)=>bandOf(entries.filter(([k])=>editionPageForVerse(edition,k)===pg).map(([,v])=>v));
            const selectJuz=(j:number)=>{
              setRecallJuz(j);
              const r=juzKeyRange(JUZ_PAGES[j-1]);
              if(r) setRecallPage(editionPageForVerse(edition,r.first));
            };
            return (<div className="ili-planner grid gap-3" data-testid="recall-map">
              <div className="row flex flex-wrap gap-2">
                <button type="button" style={{flex:1}} onClick={()=>setTab('planner')}>{t('common.back')}</button>
                <button type="button" style={{flex:1}} aria-pressed={planner.pinned.includes('recall')}
                  onClick={()=>savePlanner({pinned:pinToggle(planner.pinned,'recall')})}>
                  {planner.pinned.includes('recall')?'★ ':''}{t('planner.pin')}</button>
              </div>
              <section>
                <h3>{String(edition)} · {t('mem.page').replace('{p}',String(starts.length))}</h3>
                <div className="row flex flex-wrap gap-2" aria-label={t('studio.recallMap')}>
                  {[0,1,2,3,4].map(b=>(
                    <span key={b} className={`b${b}`} style={{padding:'4px 8px',borderRadius:8}}>{bandLabel(b)}</span>))}
                </div>
                <label>{t('shared.juz')}
                  <select value={recallJuz} data-testid="recall-juz-select"
                    onChange={(e)=>selectJuz(Number(e.target.value))}>
                    {JUZ_PAGES.map(j=>(
                      <option key={j.n} value={j.n}>{j.n} · {j.name}</option>))}
                  </select>
                </label>
                <div className="grid33">
                  {JUZ_PAGES.map(j=>{const b=juzBand(j.n);return (
                    <button key={j.n} type="button" className={`b${b}`} aria-pressed={recallJuz===j.n}
                      aria-label={`${t('mem.juz').replace('{n}',String(j.n))} · ${bandLabel(b)}`}
                      title={bandLabel(b)} onClick={()=>selectJuz(j.n)}>{j.n}</button>);})}
                </div>
                <div className="grid33" data-testid="recall-page-grid">
                  {Array.from({length:lastPage-firstPage+1},(_,i)=>firstPage+i).map(pg=>{const b=pageBand(pg);return (
                    <button key={pg} type="button" className={`b${b}`} aria-pressed={selPage===pg}
                      aria-label={`${t('mem.page').replace('{p}',String(pg))} · ${starts[pg-1]??''} · ${bandLabel(b)}`}
                      title={bandLabel(b)} onClick={()=>setRecallPage(pg)}>{pg}</button>);})}
                </div>
              </section>
              {range && (
                <section>
                  <h3>{t('mem.page').replace('{p}',String(range.page))} · {range.first} – {range.last}</h3>{V150.card(R150,range.first,t)}
                  <div className="row flex flex-wrap gap-2">
                    <button type="button" className="solid" onClick={()=>go(range.first)}>
                      {t('common.review')} · {range.count}</button>
                    <button type="button" onClick={()=>go(drill?.previousLast ?? range.first)}>
                      {t('studio.pageConnect')}</button>
                  </div>
                  <div className="grid33">
                    {sequentialAyahChain(range.first,Math.min(range.count-1,29),ayahCounts).map(k=>(
                      <button key={k} type="button" className={'b'+bandOf(book[k]?[book[k]]:[])} title={bandLabel(bandOf(book[k]?[book[k]]:[]))} aria-label={k+' · '+bandLabel(bandOf(book[k]?[book[k]]:[]))} onClick={()=>go(k)}>{k}</button>))}
                  </div>
                </section>
              )}
            </div>);
          })()}
          {tab === 'similar' && (
            <section className="grid gap-3">
              <strong>{t('sim.title')} · {current}</strong>
              {similar === null && <p className="text-sm">{t('common.loading')}</p>}
              {similar?.length === 0 && <p className="text-sm">{t('sim.title')} · 0</p>}
              {(similar ?? []).map((p) => (
                <div key={p.key} className="grid gap-2 rounded-[18px] border p-3">{V150.card(R150,current,t,p.key)}
                  <span className="font-bold">{p.key}</span>
                  <button type="button" className={hot} onClick={() => go(p.key)}>{t('common.recite')}</button>
                </div>
              ))}
            </section>
          )}

          {tab === 'settings' && (
            <section className="grid gap-4">{V150.timer(R150,t)}
              <div className="grid gap-2">
                <strong>{t('studio.mode')}</strong>
                <div className="flex flex-wrap gap-2">
                  {(['memory', 'follow', 'pronunciation'] as CoachMode[]).map((m) => (
                    <button key={m} type="button" aria-pressed={prefs.mode === m}
                      className={prefs.mode === m ? hot : btn} onClick={() => update({ mode: m })}>
                      {m === 'memory' ? t('studio.memory') : m === 'follow' ? t('studio.follow') : `${t('studio.pron')} · β`}
                    </button>
                  ))}
                </div>
                {prefs.mode === 'pronunciation' && <p className="hint text-sm">{t('studio.beta')}</p>}
              </div>
              <div className="grid gap-2">
                <strong>{t('set.model')}</strong>
                <div className="flex flex-wrap gap-2">
                  {(['auto', 'lite', 'full'] as const).map((tier) => (
                    <button key={tier} type="button" aria-pressed={prefs.engine === tier}
                      className={prefs.engine === tier ? hot : btn}
                      onClick={async () => {
                        if (tier === 'full') {
                          const { isFullModelCached } = await import('../lib/engine-tier');
                          if (!(await isFullModelCached())) {
                            setMsg(`${t('set.title')} › ${t('set.recitation')} › ${t('set.modelFull')}`);
                            return;
                          }
                          update({ engine: 'full', fullReady: true });
                        } else if (tier === 'auto') {
                          const { isFullModelCached } = await import('../lib/engine-tier');
                          update({ engine: 'auto', fullReady: await isFullModelCached() });
                        } else update({ engine: 'lite' });
                      }}>
                      {tier === 'auto' ? t('studio.auto') : tier === 'lite' ? t('set.modelLite') : t('set.modelFull')}
                    </button>
                  ))}
                </div>
                {prefs.bench && <p className="hint text-sm">{t('studio.lag')} · P50 {Math.round(prefs.bench.median)} ms · P95 {Math.round(prefs.bench.p95)} ms</p>}
                <button type="button" className={btn} onClick={() => void micTest()}>{t('studio.test')}</button>
              </div>
              <div className="grid gap-2">
                <strong>{t('reader.hideWords')}</strong>
                <div className="flex flex-wrap gap-2">
                  {([['all', 'studio.all'], ['alternate', 'studio.alternate'], ['first', 'studio.first'], ['letter', 'studio.letter'],
                    ['weak', 'studio.weak'], ['ayah', 'common.ayahCap'], ['pick', 'studio.pick']] as Array<[HideOption, string]>).map(([v, label]) => (
                    <button key={v} type="button" aria-pressed={prefs.hide === v}
                      className={prefs.hide === v ? hot : btn}
                      onClick={() => update({ hide: v, focus: current })}>{t(label)}</button>
                  ))}
                </div>
                <p className="hint text-sm">{t('studio.tapRevealAyah')}</p>
                {props.onToggleHide && (
                  <button type="button" className={btn} onClick={() => { props.onToggleHide?.(); close(); }}>
                    {props.hidden ? t('coach.show') : t('set.hideVerses')}
                  </button>
                )}
              </div>
              <div className="grid gap-2">
                {([['reveal', 'studio.reveal'], ['follow', 'studio.tracking'], ['verify', 'studio.verify'],
                  ['noise', 'studio.noise'], ['autoHint', 'studio.autoHint'], ['awake', 'studio.wake'], ['phoneProcessing', 'studio.phoneProcessing']] as const).map(([field, label]) => (
                  <label key={field} className="flex min-h-11 items-center justify-between gap-3 text-sm font-semibold">
                    <span>{t(label)}</span>
                    <input type="checkbox" className="h-6 w-6" checked={!!prefs[field]}
                      onChange={(e) => update({ [field]: e.target.checked })} />
                  </label>
                ))}
                <p className="hint text-sm">{t('studio.range')}</p>
              </div>

              <div className="grid gap-2">
                <strong>{t('studio.displayPerf')}</strong>
                <DisplayButton />
                <div className="flex flex-wrap gap-2" role="group" aria-label={t('display.performance')}>
                  {(['auto','smooth','battery','light'] as PerfMode[]).map(m=>(
                    <button key={m} type="button" aria-pressed={readDisplayPrefs().perf===m}
                      className={readDisplayPrefs().perf===m?hot:btn}
                      onClick={()=>{saveDisplayPrefs({perf:m});setMsg(t('studio.saved'));}}>{t(`perf.${m}`)}</button>))}
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t('display.themeLabel')}>
                  {SKIN_NAMES.map(name=>(
                    <button key={name} type="button" aria-pressed={readDisplayPrefs().theme===name}
                      className={readDisplayPrefs().theme===name?hot:btn}
                      onClick={()=>{saveDisplayPrefs({theme:name as SkinName});setMsg(t('studio.saved'));}}>{t(`skin.${name}`)}</button>))}
                </div>
                <label className="flex min-h-11 items-center justify-between text-sm font-semibold"><span>{t('studio.reduceMotion')}</span>
                  <input type="checkbox" className="h-6 w-6" defaultChecked={readDisplayPrefs().reduceMotion}
                    onChange={(e)=>saveDisplayPrefs({reduceMotion:e.target.checked})} /></label>
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{t('studio.hand')}</span>
                  {(['default','left','right'] as const).map(h=>(
                    <button key={h} type="button" aria-pressed={readDisplayPrefs().hand===h}
                      className={readDisplayPrefs().hand===h?hot:btn}
                      onClick={()=>{saveDisplayPrefs({hand:h});setMsg(t('studio.saved'));}}>
                      {h==='default'?t('display.handDefault'):h==='left'?t('display.handLeft'):t('display.handRight')}
                    </button>))}
                </div>
              </div>
            </section>
          )}
        </main>
      </div>
    </dialog>
  );
}
