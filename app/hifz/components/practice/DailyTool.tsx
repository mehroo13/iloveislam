'use client';

/**
 * DailyTool — Sabaq / Sabqi / Manzil daily hifz (v1.12).
 * Route: /hifz/practice?tool=daily (practice shell: safe-area +
 * banner reserve already handled there).
 *
 * This screen is only a queue + runner: portion ayahs are fed one
 * at a time into the existing RecitationCoach (ayahs[] queue,
 * parent-owned Next, exactly like TalqinTool), sabaq listens first
 * (talqin) before the mic, and completion is derived by lib/ssm.ts
 * from the progress records the coach already writes. No engine,
 * mic-path, or scoring code lives here.
 *
 * Back paths: runner → "Back to today's portions" (progress kept,
 * resume at the first not-clean ayah); list → practice shell back
 * to the dashboard. Leaving mid-portion loses nothing: clean ayahs
 * are already in the progress document and the day log snapshot
 * keeps today's portions stable.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  loadMistakes,
  loadProgress,
  saveProgress,
  type HifzProgress,
  type MistakeEntry,
} from '../../progress';
import {
  PORTION_KINDS,
  applySsmSettings,
  completePortion,
  loadSsmState,
  refreshSsm,
  resetManzilCursor,
  saveSsmState,
  skipSabaq,
  ssmDaysThisWeek,
  suggestedManzilCycle,
  type DailyQueue,
  type ManzilCycleDays,
  type PortionKind,
  type PortionView,
  type SabaqSize,
  type SabqiDays,
  type SsmSettings,
  type SsmState,
} from '../../lib/ssm';
import { portionRangeLabel, ssmOptions } from '../../lib/ssm-page-end';
import { useT } from '../../lib/i18n';
import { getSurahById } from '../../surahs';
import type { CoachAyah } from '../RecitationCoach';
import { Card, GhostBtn, INK, MUTED, PrimaryBtn, audioSrc, fetchCoachAyah } from './shared';

const RecitationCoach = dynamic(() => import('../RecitationCoach'), { ssr: false });

const PORTION_META: Record<PortionKind, { nameKey: string; subKey: string }> = {
  sabaq: { nameKey: 'ssm.sabaq', subKey: 'ssm.sabaqSub' },
  sabqi: { nameKey: 'ssm.sabqi', subKey: 'ssm.sabqiSub' },
  manzil: { nameKey: 'ssm.manzil', subKey: 'ssm.manzilSub' },
};

interface DailyData {
  progress: HifzProgress;
  state: SsmState;
  queue: DailyQueue;
  mistakes: MistakeEntry[];
}

type View =
  | { mode: 'list' }
  | {
      mode: 'runner';
      kind: PortionKind;
      keys: string[];
      idx: number;
      phase: 'listen' | 'recite';
      listenEnabled: boolean;
    }
  | { mode: 'portion-done'; kind: PortionKind };

export default function DailyTool() {
  const t = useT();
  const [data, setData] = useState<DailyData | null>(null);
  const [view, setView] = useState<View>({ mode: 'list' });
  const [confirmOffline, setConfirmOffline] = useState<PortionKind | null>(null);
  const [resetNote, setResetNote] = useState(false);
  const [currentAyah, setCurrentAyah] = useState<CoachAyah | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const cacheRef = useRef(new Map<string, CoachAyah>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runRef = useRef(0);

  const stopAudio = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
  }, []);
  useEffect(() => () => {
    runRef.current++;
    stopAudio();
  }, [stopAudio]);

  /** Reload progress + SSM state, snapshot/complete via refreshSsm, save if changed. */
  const reload = useCallback((): DailyData => {
    const mistakes = loadMistakes();
    const result = refreshSsm(loadProgress(), loadSsmState(), new Date(), ssmOptions(mistakes));
    if (result.changed) {
      saveProgress(result.progress);
      saveSsmState(result.state);
    }
    const next: DailyData = {
      progress: result.progress,
      state: result.state,
      queue: result.queue,
      mistakes,
    };
    setData(next);
    return next;
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const applyResult = useCallback(
    (result: { progress: HifzProgress; state: SsmState; queue?: DailyQueue }) => {
      saveProgress(result.progress);
      saveSsmState(result.state);
      setData((prev) =>
        prev
          ? {
              progress: result.progress,
              state: result.state,
              queue: result.queue ?? prev.queue,
              mistakes: prev.mistakes,
            }
          : prev,
      );
    },
    [],
  );

  /* ---------------- runner ---------------- */

  const startPortion = useCallback(
    (kind: PortionKind, from?: DailyData) => {
      const d = from ?? data;
      if (!d) return;
      const portion = d.queue.portions[kind];
      if (portion.keys.length === 0) return;
      const clean = new Set(portion.cleanKeys);
      const firstOpen = portion.keys.findIndex((k) => !clean.has(k));
      stopAudio();
      setConfirmOffline(null);
      setView({
        mode: 'runner',
        kind,
        keys: portion.keys,
        idx: firstOpen >= 0 ? firstOpen : 0,
        phase: kind === 'sabaq' ? 'listen' : 'recite',
        listenEnabled: kind === 'sabaq',
      });
    },
    [data, stopAudio],
  );

  const runnerKey = view.mode === 'runner' ? view.keys[view.idx] : null;

  // Fetch the current ayah lazily (portions can be 60-100 ayahs;
  // never a per-ayah waterfall on start) and prefetch the next.
  useEffect(() => {
    if (view.mode !== 'runner' || !runnerKey) return;
    const run = ++runRef.current;
    setLoadError(false);
    const cached = cacheRef.current.get(runnerKey);
    if (cached) {
      setCurrentAyah(cached);
    } else {
      setCurrentAyah(null);
      const [s, a] = runnerKey.split(':').map(Number);
      fetchCoachAyah(s, a)
        .then((ayah) => {
          cacheRef.current.set(runnerKey, ayah);
          if (runRef.current === run) setCurrentAyah(ayah);
        })
        .catch(() => {
          if (runRef.current === run) setLoadError(true);
        });
    }
    const nextKey = view.keys[view.idx + 1];
    if (nextKey && !cacheRef.current.has(nextKey)) {
      const [s, a] = nextKey.split(':').map(Number);
      fetchCoachAyah(s, a)
        .then((ayah) => cacheRef.current.set(nextKey, ayah))
        .catch(() => { /* prefetch only; the real fetch retries on arrival */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.mode, runnerKey, retryCount]);

  const playListen = useCallback(() => {
    if (!currentAyah) return;
    stopAudio();
    const src = audioSrc(currentAyah.audioUrl);
    if (!src) {
      setView((v) => (v.mode === 'runner' ? { ...v, phase: 'recite' } : v));
      return;
    }
    const audio = new Audio(src);
    audioRef.current = audio;
    audio.onended = () =>
      setView((v) => (v.mode === 'runner' ? { ...v, phase: 'recite' } : v));
    audio.onerror = () =>
      setView((v) => (v.mode === 'runner' ? { ...v, phase: 'recite' } : v));
    void audio.play().catch(() => {
      setView((v) => (v.mode === 'runner' ? { ...v, phase: 'recite' } : v));
    });
  }, [currentAyah, stopAudio]);

  // Talqin: sabaq ayahs play once automatically when the listen
  // phase opens (the user can replay, go straight to reciting, or
  // skip listening for the rest of the lesson).
  const listenKey =
    view.mode === 'runner' && view.phase === 'listen' && currentAyah
      ? `${view.kind}:${runnerKey}`
      : null;
  const playedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (listenKey && playedForRef.current !== listenKey) {
      playedForRef.current = listenKey;
      playListen();
    }
  }, [listenKey, playListen]);

  const advance = useCallback(() => {
    if (view.mode !== 'runner') return;
    stopAudio();
    // The coach just wrote this ayah's attempt; refresh derives
    // clean ticks and completes the portion when all are clean.
    reload();
    if (view.idx + 1 < view.keys.length) {
      setView({
        ...view,
        idx: view.idx + 1,
        phase: view.kind === 'sabaq' && view.listenEnabled ? 'listen' : 'recite',
      });
    } else {
      setView({ mode: 'portion-done', kind: view.kind });
    }
  }, [view, reload, stopAudio]);

  const backToList = useCallback(() => {
    stopAudio();
    setConfirmOffline(null);
    reload();
    setView({ mode: 'list' });
  }, [reload, stopAudio]);

  /* ---------------- portion actions ---------------- */

  const doOffline = (kind: PortionKind) => {
    if (!data) return;
    const result = completePortion(
      loadProgress(),
      loadSsmState(),
      kind,
      new Date(),
      'offline',
      ssmOptions(data.mistakes),
    );
    saveProgress(result.progress);
    saveSsmState(result.state);
    setConfirmOffline(null);
    reload();
    if (view.mode === 'portion-done') setView({ mode: 'list' });
  };

  const doSkip = () => {
    if (!data) return;
    const result = skipSabaq(loadProgress(), loadSsmState(), new Date(), ssmOptions(data.mistakes));
    saveProgress(result.progress);
    saveSsmState(result.state);
    reload();
  };

  const changeSettings = (settings: SsmSettings) => {
    if (!data) return;
    setResetNote(false);
    const result = applySsmSettings(
      loadProgress(),
      loadSsmState(),
      settings,
      new Date(),
      ssmOptions(data.mistakes),
    );
    applyResult(result);
  };

  const doResetCursor = () => {
    if (!data) return;
    const result = resetManzilCursor(
      loadProgress(),
      loadSsmState(),
      new Date(),
      ssmOptions(data.mistakes),
    );
    applyResult(result);
    setResetNote(true);
  };

  if (!data) {
    return (
      <Card>
        <p className="text-sm" style={{ color: MUTED }}>{t('ssm.loading')}</p>
      </Card>
    );
  }

  const { queue, state } = data;
  const settings = state.settings;
  const portionName = (kind: PortionKind) => t(PORTION_META[kind].nameKey);
  const ayahWord = (n: number) => (n === 1 ? t('common.ayah') : t('common.ayahs'));
  const allKeys = new Set(PORTION_KINDS.flatMap((k) => queue.portions[k].keys));
  const weakWordsInside = data.mistakes.filter(
    (m) => !m.corrected && allKeys.has(`${m.surah}:${m.ayah}`),
  ).length;
  const nextOpenPortion = PORTION_KINDS.find((k) => {
    const p = queue.portions[k];
    return p.keys.length > 0 && p.state !== 'done' && p.state !== 'skipped';
  });

  /* ---------------- runner view ---------------- */
  if (view.mode === 'runner') {
    const portion = queue.portions[view.kind];
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="break-words text-base font-bold" style={{ color: INK }}>
                {portionName(view.kind)} · {t(PORTION_META[view.kind].subKey)}
              </h2>
              <p className="text-xs" style={{ color: MUTED }}>
                {t('ssm.ayahOf')
                  .replace('{i}', String(view.idx + 1))
                  .replace('{n}', String(view.keys.length))}
                {' · '}
                {t('ssm.cleanOf')
                  .replace('{clean}', String(portion.cleanKeys.length))
                  .replace('{total}', String(portion.keys.length))}
              </p>
            </div>
            <GhostBtn onClick={backToList}>{t('ssm.backToPortions')}</GhostBtn>
          </div>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={portion.keys.length}
            aria-valuenow={portion.cleanKeys.length}
          >
            <div
              className="h-full rounded-full bg-emerald-600 transition-all"
              style={{
                width: `${portion.keys.length ? (portion.cleanKeys.length / portion.keys.length) * 100 : 0}%`,
              }}
            />
          </div>
        </Card>

        {loadError ? (
          <Card>
            <p className="text-sm font-semibold text-rose-700">{t('ssm.loadError')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <PrimaryBtn onClick={() => setRetryCount((c) => c + 1)}>{t('ssm.retry')}</PrimaryBtn>
              <GhostBtn onClick={backToList}>{t('ssm.backToPortions')}</GhostBtn>
            </div>
          </Card>
        ) : !currentAyah ? (
          <Card>
            <p className="text-sm" style={{ color: MUTED }}>{t('ssm.loading')}</p>
          </Card>
        ) : view.phase === 'listen' ? (
          <Card>
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: MUTED }}>
              {t('ssm.listenFirst')} · {getSurahById(currentAyah.surah)?.name} {currentAyah.surah}:{currentAyah.ayah}
            </p>
            <p dir="rtl" lang="ar" className="mt-2 break-words text-right font-arabic text-3xl leading-[2.2]" style={{ color: INK }}>
              {currentAyah.text}
            </p>
            {currentAyah.translation && (
              <p className="mt-2 break-words text-sm" style={{ color: MUTED }}>{currentAyah.translation}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <GhostBtn onClick={playListen}>{t('ssm.playAgain')}</GhostBtn>
              <PrimaryBtn
                onClick={() => {
                  stopAudio();
                  setView({ ...view, phase: 'recite' });
                }}
              >
                {t('ssm.readyRecite')}
              </PrimaryBtn>
              <GhostBtn
                onClick={() => {
                  stopAudio();
                  setView({ ...view, phase: 'recite', listenEnabled: false });
                }}
              >
                {t('ssm.skipListening')}
              </GhostBtn>
            </div>
          </Card>
        ) : (
          <RecitationCoach
            key={`${view.kind}:${runnerKey}`}
            surah={currentAyah.surah}
            surahName={getSurahById(currentAyah.surah)?.name ?? ''}
            ayahs={[currentAyah]}
            onNextAyah={advance}
            hasNextAyah
            nextLabel={view.idx + 1 < view.keys.length ? undefined : t('ssm.done')}
          />
        )}
      </div>
    );
  }

  /* ---------------- portion-done view ---------------- */
  if (view.mode === 'portion-done') {
    const portion = queue.portions[view.kind];
    const remaining = portion.keys.length - portion.cleanKeys.length;
    const dayDone = !nextOpenPortion;
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <Card>
          {portion.state === 'done' ? (
            <p className="break-words rounded-xl bg-emerald-50 p-4 text-base font-bold text-emerald-900">
              {t('ssm.portionDone').replace('{name}', portionName(view.kind))}
            </p>
          ) : (
            <>
              <h2 className="break-words text-base font-bold" style={{ color: INK }}>
                {portionName(view.kind)} · {t(PORTION_META[view.kind].subKey)}
              </h2>
              <p className="mt-1 text-sm" style={{ color: MUTED }}>
                {t('ssm.cleanOf')
                  .replace('{clean}', String(portion.cleanKeys.length))
                  .replace('{total}', String(portion.keys.length))}
                {' · '}
                {t('ssm.remaining').replace('{n}', String(remaining))}
              </p>
            </>
          )}
          {dayDone && portion.state === 'done' && (
            <p className="mt-3 break-words text-sm font-semibold" style={{ color: INK }}>
              {t('ssm.dayDone')}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {portion.state !== 'done' && (
              <PrimaryBtn onClick={() => startPortion(view.kind)}>{t('ssm.reciteRemaining')}</PrimaryBtn>
            )}
            {portion.state === 'done' && nextOpenPortion && (
              <PrimaryBtn onClick={() => startPortion(nextOpenPortion)}>
                {t('ssm.nextPortion')}: {portionName(nextOpenPortion)}
              </PrimaryBtn>
            )}
            <GhostBtn onClick={backToList}>{t('ssm.backToPortions')}</GhostBtn>
          </div>
          {portion.state !== 'done' && (
            <div className="mt-4 border-t border-hairline pt-3">
              {confirmOffline === view.kind ? (
                <div className="flex flex-wrap items-center gap-2">
                  <PrimaryBtn onClick={() => doOffline(view.kind)}>{t('ssm.offlineConfirm')}</PrimaryBtn>
                  <GhostBtn onClick={() => setConfirmOffline(null)}>{t('common.cancel')}</GhostBtn>
                </div>
              ) : (
                <GhostBtn onClick={() => setConfirmOffline(view.kind)}>{t('ssm.offline')}</GhostBtn>
              )}
              <p className="mt-2 text-xs" style={{ color: MUTED }}>{t('ssm.offlineNote')}</p>
            </div>
          )}
        </Card>
      </div>
    );
  }

  /* ---------------- list view ---------------- */
  const emptyText = (portion: PortionView): string => {
    switch (portion.state) {
      case 'paused': return t('ssm.paused');
      case 'review-day': return t('ssm.reviewDay');
      case 'complete': return t('ssm.completeAll');
      case 'skipped': return t('ssm.skipped');
      default:
        return portion.kind === 'sabqi' ? t('ssm.emptySabqi') : t('ssm.emptyManzil');
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <h2 className="break-words text-lg font-extrabold" style={{ color: INK }}>{t('ssm.title')}</h2>
        <p className="mt-1 break-words text-sm" style={{ color: MUTED }}>{t('ssm.subtitle')}</p>
        <p className="mt-2 text-sm font-semibold" style={{ color: INK }}>
          {t('ssm.cleanOf')
            .replace('{clean}', String(queue.cleanAyahs))
            .replace('{total}', String(queue.totalAyahs))}
          {' · '}
          {t('ssm.weekLine').replace('{n}', String(ssmDaysThisWeek(state, new Date())))}
        </p>
        {weakWordsInside > 0 && (
          <p className="mt-1 text-sm" style={{ color: MUTED }}>
            {t('ssm.weakInside').replace('{n}', String(weakWordsInside))}
          </p>
        )}
        {queue.backfillMemorised > 0 && queue.portions.sabqi.keys.length === 0 && (
          <p className="mt-2 break-words rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            {t('ssm.backfill')}
          </p>
        )}
        {nextOpenPortion && (
          <div className="mt-3">
            <PrimaryBtn onClick={() => startPortion(nextOpenPortion)}>{t('ssm.start')}</PrimaryBtn>
          </div>
        )}
        {!nextOpenPortion && queue.activePortions > 0 && (
          <p className="mt-3 break-words rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-900">
            {t('ssm.dayDone')}
          </p>
        )}
      </Card>

      {PORTION_KINDS.map((kind) => {
        const portion = queue.portions[kind];
        const suggested = suggestedManzilCycle(queue.memorisedTotal);
        return (
          <Card key={kind}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words text-base font-bold" style={{ color: INK }}>
                  {portionName(kind)}
                  <span className="font-semibold" style={{ color: MUTED }}>
                    {' · '}{t(PORTION_META[kind].subKey)}
                  </span>
                </h3>
                {portion.keys.length > 0 && (
                  <p className="mt-0.5 break-words text-sm" style={{ color: MUTED }}>
                    {portionRangeLabel(portion.keys)} · {portion.keys.length} {ayahWord(portion.keys.length)}
                  </p>
                )}
              </div>
              {portion.state === 'done' ? (
                <span className="flex min-h-11 items-center gap-1.5 rounded-full bg-emerald-50 px-3 text-sm font-bold text-emerald-800">
                  <span aria-hidden="true">✓</span> {t('ssm.done')}
                </span>
              ) : portion.keys.length > 0 ? (
                <span className="flex min-h-11 items-center rounded-full bg-neutral-100 px-3 text-sm font-semibold" style={{ color: INK }}>
                  {portion.cleanKeys.length}/{portion.keys.length}
                </span>
              ) : null}
            </div>

            {portion.keys.length > 0 ? (
              <>
                <div
                  className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-200"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={portion.keys.length}
                  aria-valuenow={portion.cleanKeys.length}
                  aria-label={portionName(kind)}
                >
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${(portion.cleanKeys.length / portion.keys.length) * 100}%` }}
                  />
                </div>
                {kind === 'sabqi' && portion.groups.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1">
                    {portion.groups.map((g) => (
                      <li key={g.date} className="break-words text-xs" style={{ color: MUTED }}>
                        {g.ageDays === 1
                          ? t('ssm.yesterday')
                          : t('ssm.lessonDaysAgo').replace('{n}', String(g.ageDays))}
                        {': '}{portionRangeLabel(g.keys)} ({g.keys.length} {ayahWord(g.keys.length)})
                      </li>
                    ))}
                  </ul>
                )}
                {portion.overflow > 0 && (
                  <p className="mt-1 text-xs" style={{ color: MUTED }}>
                    {t('ssm.overflow').replace('{n}', String(portion.overflow))}
                  </p>
                )}
                {kind === 'manzil' && portion.manzilCycleEstimateDays > settings.manzilCycleDays && (
                  <p className="mt-1 break-words text-xs" style={{ color: MUTED }}>
                    {t('ssm.cycleNote').replace('{n}', String(portion.manzilCycleEstimateDays))}
                  </p>
                )}
                {kind === 'manzil' && suggested !== settings.manzilCycleDays && queue.memorisedTotal > 0 && (
                  <p className="mt-1 break-words text-xs" style={{ color: MUTED }}>
                    {t('ssm.suggestCycle')
                      .replace('{n}', String(queue.memorisedTotal))
                      .replace('{cycle}', String(suggested))}
                  </p>
                )}
                {portion.state !== 'done' && portion.state !== 'skipped' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <PrimaryBtn onClick={() => startPortion(kind)}>
                      {portion.state === 'in-progress' ? t('ssm.continue') : t('ssm.startOne')}
                    </PrimaryBtn>
                    {confirmOffline === kind ? (
                      <>
                        <PrimaryBtn onClick={() => doOffline(kind)}>{t('ssm.offlineConfirm')}</PrimaryBtn>
                        <GhostBtn onClick={() => setConfirmOffline(null)}>{t('common.cancel')}</GhostBtn>
                      </>
                    ) : (
                      <GhostBtn onClick={() => setConfirmOffline(kind)}>{t('ssm.offline')}</GhostBtn>
                    )}
                    {kind === 'sabaq' && (
                      <GhostBtn onClick={doSkip}>{t('ssm.skip')}</GhostBtn>
                    )}
                  </div>
                )}
                {portion.state !== 'done' && (
                  <p className="mt-2 text-xs" style={{ color: MUTED }}>{t('ssm.offlineNote')}</p>
                )}
              </>
            ) : (
              <p className="mt-2 break-words text-sm" style={{ color: MUTED }}>{emptyText(portion)}</p>
            )}
          </Card>
        );
      })}

      <Card>
        <h3 className="break-words text-base font-bold" style={{ color: INK }}>{t('ssm.settings')}</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block min-w-0 text-xs font-semibold" style={{ color: MUTED }}>
            {t('ssm.sabaqSize')}
            <select
              value={String(settings.sabaqSize)}
              onChange={(e) => {
                const v = e.target.value;
                const sabaqSize: SabaqSize =
                  v === 'half-page' || v === 'page' ? v : (Number(v) as SabaqSize);
                changeSettings({ ...settings, sabaqSize });
              }}
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm"
              style={{ color: INK }}
            >
              <option value="3">3 {t('common.ayahs')}</option>
              <option value="5">5 {t('common.ayahs')}</option>
              <option value="10">10 {t('common.ayahs')}</option>
              <option value="half-page">{t('ssm.halfPage')}</option>
              <option value="page">{t('ssm.page')}</option>
            </select>
          </label>
          <label className="block min-w-0 text-xs font-semibold" style={{ color: MUTED }}>
            {t('ssm.sabqiWindow')}
            <select
              value={settings.sabqiDays}
              onChange={(e) =>
                changeSettings({ ...settings, sabqiDays: Number(e.target.value) as SabqiDays })
              }
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm"
              style={{ color: INK }}
            >
              {[3, 7, 14].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="block min-w-0 text-xs font-semibold" style={{ color: MUTED }}>
            {t('ssm.manzilCycle')}
            <select
              value={settings.manzilCycleDays}
              onChange={(e) =>
                changeSettings({
                  ...settings,
                  manzilCycleDays: Number(e.target.value) as ManzilCycleDays,
                })
              }
              className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm"
              style={{ color: INK }}
            >
              {[7, 14, 30].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-xs" style={{ color: MUTED }}>{t('ssm.planWins')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.pauseNewLessons}
            aria-label={t('ssm.pause')}
            onClick={() =>
              changeSettings({ ...settings, pauseNewLessons: !settings.pauseNewLessons })
            }
            className={`press relative h-11 w-[76px] shrink-0 rounded-full ${settings.pauseNewLessons ? 'bg-emerald-600' : 'bg-neutral-300'}`}
          >
            <span
              className="absolute top-1 h-9 w-9 rounded-full bg-white shadow transition-all"
              style={{ insetInlineStart: settings.pauseNewLessons ? 36 : 4 }}
            />
          </button>
          <span className="min-w-0 break-words text-sm font-semibold" style={{ color: INK }}>
            {t('ssm.pause')}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <GhostBtn onClick={doResetCursor}>{t('ssm.resetCursor')}</GhostBtn>
          {resetNote && (
            <span className="text-sm font-semibold text-emerald-800" aria-live="polite">
              {t('ssm.resetDone')}
            </span>
          )}
        </div>
      </Card>
    </div>
  );
}
