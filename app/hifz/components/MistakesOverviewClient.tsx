// app/hifz/components/MistakesOverviewClient.tsx — dedicated mistakes
// overview screen (/hifz/mistakes).
//
// Everything here comes from the REAL mistake store (loadMistakes() in
// app/hifz/progress.ts) — the same log the coach and reader write. No
// fake data, no invented "you said X": `heard` is shown only when the
// engine returned it, and only for the ayah it was heard on. Mark-corrected
// reuses the same rule as My Progress: history is kept, flagged corrected,
// and stops counting as a weak spot. Word-accuracy only — no tajweed-mistake
// claims anywhere. No confidence % anywhere: the store keeps mistake
// attempts only, never a correct-recitation count.
'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BackToReader } from './HifzShared';
import {
  loadMistakes,
  saveMistakes,
  markWordMistakesCorrectedByWord,
  mistakesByWord,
  mistakesBySurah,
  mistakesPerDay,
  type MistakeEntry,
  type MistakeType,
  type MistakeWordLocation,
} from '../progress';
import { listCoachSessions, type CoachSessionRecord } from '../lib/session-records';
import { getSurahById } from '../surahs';
import { useT } from '../lib/i18n';
import {
  AyahText,
  MistakeAudioButton,
  ReciterWordButton,
  audioStatusForMistake,
  formatMistakeDate,
  mistakeTypeLabelT,
  practiseHref,
  prefetchSurahAudio,
} from './MistakeAudioButton';

type Filter = 'all' | 'uncorrected';

function timesLabel(t: (key: string) => string, n: number): string {
  return n === 1 ? t('common.time') : t('common.times');
}

/** Wash colour by all-time attempts (red most → green fewest). */
function washClass(n: number): string {
  return n >= 6 ? 'wash-most' : n >= 3 ? 'wash-often' : n >= 2 ? 'wash-some' : 'wash-few';
}

/** Shared mistake-badge shape (v1.35): nowrap so the label wraps as
 *  a whole to the next line, never mid-label ("Said" /
 *  "differently" on two lines); inline-flex + shrink-0 so rows can
 *  wrap around it with a gap instead of squeezing it. */
export const MISTAKE_BADGE_CLASS =
  'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold leading-tight';

function typeBadgeClass(): string {
  return `${MISTAKE_BADGE_CLASS} bg-white text-[#6B7280] ring-1 ring-[#E8EAED]`;
}

/** Inline detail for one ranked word or one recent entry — the My
 *  Progress weak-spot detail pattern, with existing data only. */
export function WordDetailPanel({
  word,
  surah,
  ayah,
  attempts,
  uncorrectedAttempts,
  corrected,
  correctedAt,
  lastMistake,
  type,
  wordIndex,
  heard,
  locations,
  audioEntry,
  practiseSlug,
  coachSessions,
  onMarkCorrected,
  hideMarkCorrected,
}: {
  word: string;
  surah: number;
  ayah: number;
  attempts: number;
  uncorrectedAttempts: number;
  corrected: boolean;
  correctedAt?: string;
  lastMistake: string;
  type?: MistakeType;
  wordIndex?: number;
  heard?: string;
  locations?: MistakeWordLocation[];
  /** Entry the session-audio lookup reads (representative entry for a group). */
  audioEntry: MistakeEntry;
  /** Surah slug for the Practise link; null when the surah is unknown. */
  practiseSlug: string | null;
  coachSessions: CoachSessionRecord[];
  onMarkCorrected: () => void;
  /** Current-take rows (ReaderMistakes) have no stored entry to mark,
   *  so the button is hidden rather than left as a dead control. */
  hideMarkCorrected?: boolean;
}) {
  const t = useT();
  const surahInfo = getSurahById(surah);
  const audio = audioStatusForMistake(audioEntry, coachSessions);
  return (
    <div className="mt-3 rounded-xl border border-[#15803D] bg-white p-4 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-bold text-[#111827]">
        <span dir="rtl" lang="ar" className={`font-quran text-xl leading-[1.9] ${washClass(attempts)}`}>
          {word}
        </span>
        <span>· {surahInfo ? surahInfo.name : `Surah ${surah}`} {surah}:{ayah}</span>
        <span className={typeBadgeClass()}>{mistakeTypeLabelT(type, t)}</span>
      </p>
      <div className="mt-2">
        <AyahText surah={surah} ayah={ayah} />
      </div>
      <p className="mt-1 text-[#6B7280]">
        {t('mistakes.count').replace('{n}', String(attempts))}
        {uncorrectedAttempts > 0 && uncorrectedAttempts !== attempts
          ? ` · ${t('mistakes.stillToFix').replace('{n}', String(uncorrectedAttempts))}`
          : ''}
        {formatMistakeDate(lastMistake) ? ` · ${t('mistakes.lastMissed')} ${formatMistakeDate(lastMistake)}` : ''}
        {typeof wordIndex === 'number' ? ` · ${t('rb.dash.wordNum').replace('{n}', String(wordIndex + 1))}` : ''}
        {heard ? ` · ${t('rb.dash.heardAs').replace('{heard}', heard)}` : ''}
      </p>
      {locations && locations.length > 1 && (
        <div className="mt-2">
          <p className="font-semibold text-[#111827]">{t('mistakes.missedInAyahs')}</p>
          <ul className="mt-1 space-y-1 text-[#6B7280]">
            {locations.map((loc) => {
              const locSurah = getSurahById(loc.surah);
              return (
                <li key={`${loc.surah}:${loc.ayah}`}>
                  {locSurah ? locSurah.name : `Surah ${loc.surah}`} {loc.surah}:{loc.ayah} —{' '}
                  {t('mistakes.count').replace('{n}', String(loc.attempts))}
                  {loc.heard ? ` · ${t('rb.dash.heardAs').replace('{heard}', loc.heard)}` : ''}
                  {locSurah && (
                    <>
                      {' · '}
                      <Link
                        href={practiseHref(locSurah.slug, loc.ayah, loc.wordIndex ?? null, word)}
                        className="font-semibold text-[#15803D] underline"
                      >
                        {t('prog.practiseWord')}
                      </Link>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {corrected && (
        <p className="mt-2">
          <span className={`${MISTAKE_BADGE_CLASS} bg-[#E4FFF2] font-bold text-[#15803D]`}>
            ✓ {t('mistakes.correctedLabel')}
          </span>
          {correctedAt && formatMistakeDate(correctedAt)
            ? ` ${t('mistakes.correctedOn')} ${formatMistakeDate(correctedAt)}`
            : ''}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <MistakeAudioButton
          sessionId={audio.kind === 'ready' ? audio.sessionId : undefined}
          audioReason={audio.kind === 'ready' ? undefined : audio.kind}
        />
        <ReciterWordButton surah={surah} ayah={ayah} wordIndex={wordIndex ?? null} word={word} />
        {practiseSlug && (
          <Link href={practiseHref(practiseSlug, ayah, wordIndex ?? null, word)} className="font-semibold text-[#15803D] underline">
            {t('prog.practiseWord')}
          </Link>
        )}
        {!corrected && !hideMarkCorrected && (
          <button
            type="button"
            onClick={onMarkCorrected}
            className="inline-flex min-h-9 items-center justify-center rounded-full border border-[#15803D] px-3 py-1 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
          >
            {t('mistakes.markCorrected')}
          </button>
        )}
      </div>
    </div>
  );
}

export default function MistakesOverviewClient() {
  const t = useT();
  const [mistakes, setMistakes] = useState<MistakeEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [coachSessions, setCoachSessions] = useState<CoachSessionRecord[]>(() => {
    try {
      return listCoachSessions();
    } catch {
      return [];
    }
  });
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [selectedRecent, setSelectedRecent] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  // Undo for Mark corrected: the whole-array snapshot before the last
  // mark action (last action only; replaced by the next action).
  const [undoPrev, setUndoPrev] = useState<MistakeEntry[] | null>(null);
  const [undoMsg, setUndoMsg] = useState<'marked' | 'undone' | null>(null);

  useEffect(() => {
    setMistakes(loadMistakes());
    setLoaded(true);
    try {
      setCoachSessions(listCoachSessions());
    } catch {
      /* session audio is a progressive enhancement */
    }
  }, []);

  /* v1.6 FIX 1 — idle prefetch: warm the by_chapter cache for every
   *  surah this screen shows, in idle time after the list renders.
   *  The first tap then shows the ayah text and word audio at once
   *  instead of waiting on a cold whole-surah fetch. */
  useEffect(() => {
    if (!loaded) return;
    const surahs = new Set<number>();
    for (const m of mistakes) surahs.add(m.surah);
    if (surahs.size === 0) return;
    const run = () => {
      for (const surah of surahs) prefetchSurahAudio(surah);
    };
    const idle = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idle.requestIdleCallback === 'function') {
      const id = idle.requestIdleCallback(run, { timeout: 3000 });
      return () => idle.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(run, 400);
    return () => window.clearTimeout(timer);
  }, [loaded, mistakes]);

  const uncorrectedOnly = filter === 'uncorrected';

  const totals = useMemo(() => {
    let total = 0;
    let uncorrected = 0;
    const words = new Set<string>();
    for (const m of mistakes) {
      const attempts = Number.isFinite(m.attempts) ? m.attempts : 0;
      total += attempts;
      if (!m.corrected) uncorrected += attempts;
      // Distinct WORDS (M1): one word missed in two ayahs is one word.
      words.add(m.word);
    }
    return { total, uncorrected, corrected: total - uncorrected, words: words.size };
  }, [mistakes]);

  const rankedWords = useMemo(
    () => mistakesByWord(mistakes, { uncorrectedOnly, limit: 10 }),
    [mistakes, uncorrectedOnly],
  );
  const bySurah = useMemo(
    () => mistakesBySurah(mistakes, { uncorrectedOnly }),
    [mistakes, uncorrectedOnly],
  );
  const trend = useMemo(
    () => mistakesPerDay(mistakes, 30, { uncorrectedOnly }),
    [mistakes, uncorrectedOnly],
  );
  const trendTotal = useMemo(() => trend.reduce((s, p) => s + p.count, 0), [trend]);
  const trendMax = useMemo(() => Math.max(1, ...trend.map((p) => p.count)), [trend]);
  const busiest = useMemo(() => {
    let best: { date: string; label: string; count: number } | null = null;
    for (const p of trend) {
      if (!best || p.count > best.count) best = p;
    }
    return best && best.count > 0 ? best : null;
  }, [trend]);
  const selectedDayPoint = useMemo(
    () => (selectedDay ? trend.find((p) => p.date === selectedDay) ?? null : null),
    [selectedDay, trend],
  );

  const recent = useMemo(() => {
    const list = mistakes
      .map((m, idx) => ({ m, idx }))
      .filter(({ m }) => (uncorrectedOnly ? !m.corrected : true))
      .sort((a, b) => (b.m.date ?? '').localeCompare(a.m.date ?? '') || b.idx - a.idx);
    return list.slice(0, 20);
  }, [mistakes, uncorrectedOnly]);

  // The drill queue is always the uncorrected top 10 — what the user
  // sees in Most-missed — whatever the filter says.
  const drillQueue = useMemo(
    () => mistakesByWord(mistakes, { uncorrectedOnly: true, limit: 10 }),
    [mistakes],
  );
  const drillParam = useMemo(
    () =>
      drillQueue
        .map((w) => `${w.surah}:${w.ayah}:${typeof w.wordIndex === 'number' ? w.wordIndex : ''}`)
        .join(','),
    [drillQueue],
  );

  // The drill link must ALSO name item 0's surah/ayah: the coach
  // seeds from ?surah=/ ?ayah=, so a bare ?drill= link lands on
  // Al-Fatihah 1:1 and drill item 0 is never shown ("Next word"
  // jumps straight to item 1). Item 0's word is the drill's target
  // once the ayah on screen matches it.
  const drillHref = useMemo(() => {
    if (drillQueue.length === 0) return null;
    const first = drillQueue[0];
    const slug = getSurahById(first.surah)?.slug;
    const landing = slug ? `surah=${slug}&ayah=${first.ayah}&` : '';
    return `/hifz/recite?${landing}drill=${drillParam}&from=mistakes`;
  }, [drillQueue, drillParam]);

  const persist = (next: MistakeEntry[]) => {
    saveMistakes(next);
    setMistakes(next);
  };

  // M1: the ranking is per word now, so marking a row corrects the
  // whole word (every ayah it was missed in), not one ayah of it.
  const markWord = (word: string) => {
    const next = markWordMistakesCorrectedByWord(mistakes, word);
    if (next === mistakes) return;
    setUndoPrev(mistakes);
    setUndoMsg('marked');
    persist(next);
  };

  const markOne = (idx: number) => {
    if (mistakes[idx]?.corrected) return;
    setUndoPrev(mistakes);
    setUndoMsg('marked');
    const next = mistakes.map((m, i) =>
      i === idx ? { ...m, corrected: true, correctedAt: new Date().toISOString() } : m,
    );
    persist(next);
  };

  const undoLast = () => {
    if (!undoPrev) return;
    persist(undoPrev);
    setUndoPrev(null);
    setUndoMsg('undone');
  };

  if (!loaded) {
    return <p className="py-8 text-sm text-[#6B7280]">{t('prog.loading')}</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        {/* Back unwinds one level (2026-11-30): with a word, recent
            or day detail open it collapses the detail and stays on
            this page; only at the top level does it go to the
            Features menu. */}
        <BackToReader
          onBack={
            selectedWord !== null || selectedRecent !== null || selectedDay !== null
              ? () => {
                  setSelectedWord(null);
                  setSelectedRecent(null);
                  setSelectedDay(null);
                }
              : undefined
          }
        />
        <h1 className="mt-2 text-[22px] font-bold text-[#111827]">{t('mistakes.title')}</h1>
        <p className="mt-1 text-sm text-[#6B7280]">{t('mistakes.subtitle')}</p>
      </div>

      {undoMsg && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[#15803D] bg-[#E4FFF2] px-4 py-3 text-sm font-semibold text-[#111827]"
        >
          {undoMsg === 'marked' ? t('mistakes.markedCorrected') : t('mistakes.undone')}
          {undoPrev && (
            <button type="button" onClick={undoLast} className="font-semibold text-[#15803D] underline">
              {t('prog.undo')}
            </button>
          )}
        </p>
      )}

      {mistakes.length === 0 ? (
        <section className="rounded-2xl border border-[#E8EAED] bg-white p-5 text-center shadow-sm sm:p-6">
          <p className="text-base font-bold text-[#111827]">{t('mistakes.empty')}</p>
          <Link
            href="/hifz/recite"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-5 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
          >
            {t('mistakes.emptyRecite')}
          </Link>
        </section>
      ) : (
        <>
          {/* Summary — all from the stored log. */}
          <section aria-label={t('mistakes.title')} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: t('mistakes.total'), value: totals.total },
              { label: t('mistakes.toFix'), value: totals.uncorrected },
              { label: t('mistakes.wordsMissed'), value: totals.words },
              { label: t('mistakes.correctedCount'), value: totals.corrected },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl border border-[#E8EAED] bg-white p-4 shadow-sm">
                <p className="text-2xl font-bold text-[#111827]">{s.value}</p>
                <p className="mt-0.5 text-xs font-semibold text-[#6B7280]">{s.label}</p>
              </div>
            ))}
          </section>
          <p className="text-xs text-[#6B7280]">{t('mistakes.totalsNote')}</p>

          {/* Filter: all / uncorrected only, plus the weak-words drill. */}
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('rb.dash.filterMistakes')}>
            {(['all', 'uncorrected'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-11 rounded-full px-4 py-1.5 text-sm font-semibold ${
                  filter === f ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white hover:border-[#15803D]'
                }`}
              >
                {f === 'all' ? t('mistakes.filterAll') : t('mistakes.filterUncorrected')}
              </button>
            ))}
            {drillQueue.length > 0 ? (
              <Link
                href={drillHref ?? `/hifz/recite?drill=${drillParam}&from=mistakes`}
                className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#15803D] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#102E26]"
              >
                {t('mistakes.drillButton').replace('{n}', String(drillQueue.length))}
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-full border border-[#E8EAED] bg-white px-4 py-1.5 text-sm font-semibold text-[#9CA3AF]"
              >
                {t('mistakes.drillButton').replace('{n}', '0')}
              </button>
            )}
          </div>

          {/* Most-missed words — ranked, with bars (same style as the
              weak-spots chart on My Progress). */}
          <section aria-labelledby="most-missed-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
            <h2 id="most-missed-heading" className="text-xl font-bold text-[#111827]">{t('mistakes.mostMissed')}</h2>
            <p className="mt-1 text-sm text-[#6B7280]">{t('mistakes.mostMissedHint')}</p>
            {/* Wash legend — always visible while the section renders
                (it used to live only in the empty state, where there
                is nothing to colour). The wash is the word's all-time
                attempt sum, not a recent window. */}
            <div className="mt-3">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280]">
                {[
                  ['wash-most', '6+'],
                  ['wash-often', '3–5'],
                  ['wash-some', '2'],
                  ['wash-few', '1'],
                ].map(([cls, label]) => (
                  <span key={cls} className="inline-flex items-center gap-1">
                    <span dir="rtl" lang="ar" className={`font-quran text-base leading-[1.9] ${cls}`}>
                      ا
                    </span>
                    {label}
                  </span>
                ))}
              </p>
              <p className="mt-1 text-xs text-[#6B7280]">{t('rb.dash.mistakeLogNote')}</p>
            </div>
            {rankedWords.length === 0 ? (
              <p className="mt-3 text-sm text-[#6B7280]">{t('mistakes.allCorrected')}</p>
            ) : (
              <div className="mt-4 space-y-2" role="list" aria-label={t('mistakes.mostMissed')}>
                {rankedWords.map((w) => {
                  const surah = getSurahById(w.surah);
                  const maxAttempts = rankedWords[0].attempts;
                  const isSelected = selectedWord === w.word;
                  const repEntry: MistakeEntry = {
                    surah: w.surah,
                    ayah: w.ayah,
                    word: w.word,
                    expected: w.word,
                    date: w.lastMistake,
                    attempts: w.attempts,
                  };
                  const audio = audioStatusForMistake(repEntry, coachSessions);
                  return (
                    <div
                      key={w.word}
                      role="listitem"
                      className={`rounded-xl px-3 py-2 ${isSelected ? 'bg-[#E4FFF2] ring-2 ring-[#15803D]' : 'bg-[#F4F5F7]'}`}
                    >
                      <button
                        type="button"
                        aria-expanded={isSelected}
                        onClick={() => setSelectedWord(isSelected ? null : w.word)}
                        className="block w-full text-left"
                      >
                        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm">
                          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <span dir="rtl" lang="ar" className={`font-quran text-lg leading-[1.9] ${washClass(w.attempts)}`}>{w.word}</span>
                            {' '}
                            <span className="text-[#6B7280]">
                              {surah ? surah.name : `Surah ${w.surah}`} {w.surah}:{w.ayah}
                              {w.ayahs > 1 ? ` · ${w.ayahs} ${t('common.ayahs')}` : ''}
                            </span>{' '}
                            <span className={typeBadgeClass()}>{mistakeTypeLabelT(w.type, t)}</span>
                          </span>
                          <span className="font-bold text-[#111827]">
                            {t('mistakes.count').replace('{n}', String(w.attempts))}
                            {w.uncorrectedAttempts > 0 && w.uncorrectedAttempts !== w.attempts
                              ? ` · ${t('mistakes.stillToFix').replace('{n}', String(w.uncorrectedAttempts))}`
                              : ''}
                          </span>
                        </span>
                        <span className="mt-1.5 block h-3 overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                          <span
                            className="block h-full rounded-full bg-[#15803D]"
                            style={{ width: `${Math.max(4, (w.attempts / maxAttempts) * 100)}%` }}
                          />
                        </span>
                      </button>
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                        {w.corrected ? (
                          <span className={`${MISTAKE_BADGE_CLASS} bg-[#E4FFF2] font-bold text-[#15803D]`}>
                            ✓ {t('mistakes.correctedLabel')}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => markWord(w.word)}
                            className="inline-flex min-h-9 items-center justify-center rounded-full border border-[#15803D] px-3 py-1 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                          >
                            {t('mistakes.markCorrected')}
                          </button>
                        )}
                        {surah && (
                          <Link
                            href={practiseHref(surah.slug, w.ayah, w.wordIndex, w.word)}
                            className="text-xs font-semibold text-[#15803D] underline"
                          >
                            {t('prog.practiseWord')}
                          </Link>
                        )}
                        <MistakeAudioButton
                          sessionId={audio.kind === 'ready' ? audio.sessionId : undefined}
                          audioReason={audio.kind === 'ready' ? undefined : audio.kind}
                        />
                        <ReciterWordButton surah={w.surah} ayah={w.ayah} wordIndex={w.wordIndex ?? null} word={w.word} />
                        {w.heard && (
                          <span className="text-xs text-[#6B7280]">
                            {t('rb.dash.heardAs').replace('{heard}', w.heard)}
                          </span>
                        )}
                      </span>
                      {isSelected && (
                        <WordDetailPanel
                          word={w.word}
                          surah={w.surah}
                          ayah={w.ayah}
                          attempts={w.attempts}
                          uncorrectedAttempts={w.uncorrectedAttempts}
                          corrected={w.corrected}
                          correctedAt={w.correctedAt}
                          lastMistake={w.lastMistake}
                          type={w.type}
                          wordIndex={w.wordIndex}
                          heard={w.heard}
                          locations={w.locations}
                          audioEntry={repEntry}
                          practiseSlug={surah ? surah.slug : null}
                          coachSessions={coachSessions}
                          onMarkCorrected={() => markWord(w.word)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Mistakes by surah — ranked. */}
          <section aria-labelledby="by-surah-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
            <h2 id="by-surah-heading" className="text-xl font-bold text-[#111827]">{t('mistakes.bySurah')}</h2>
            <p className="mt-1 text-sm text-[#6B7280]">{t('mistakes.bySurahHint')}</p>
            {bySurah.length === 0 ? (
              <p className="mt-3 text-sm text-[#6B7280]">{t('mistakes.noWords')}</p>
            ) : (
              <div className="mt-4 space-y-2" role="list" aria-label={t('mistakes.bySurah')}>
                {bySurah.map((s) => {
                  const surah = getSurahById(s.surah);
                  const maxAttempts = bySurah[0].attempts;
                  return (
                    <div key={s.surah} role="listitem" className="rounded-xl bg-[#F4F5F7] px-3 py-2">
                      <span className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span>
                          {surah ? (
                            <Link href={`/hifz/${surah.slug}`} className="font-semibold text-[#111827] underline">
                              {surah.name}
                            </Link>
                          ) : (
                            <span className="font-semibold text-[#111827]">{t('common.surah')} {s.surah}</span>
                          )}
                          {' '}
                          <span className="text-[#6B7280]">
                            {t('mistakes.surahDetail')
                              .replace('{w}', String(s.words))
                              .replace('{wordWord}', s.words === 1 ? t('common.word') : t('common.words'))
                              .replace('{a}', String(s.ayahs))
                              .replace('{ayahWord}', s.ayahs === 1 ? t('common.ayah') : t('common.ayahs'))}
                          </span>
                        </span>
                        <span className="font-bold text-[#111827]">
                          {t('mistakes.count').replace('{n}', String(s.attempts))}
                        </span>
                      </span>
                      <span className="mt-1.5 block h-3 overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                        <span
                          className="block h-full rounded-full bg-[#15803D]"
                          style={{ width: `${Math.max(4, (s.attempts / maxAttempts) * 100)}%` }}
                        />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Trends — mistakes per day, last 30 days. Bars are
              30 × ~10px wide at 390px, so per-bar labels won't fit:
              tap a bar to read that day, and the busiest day is
              labelled below. */}
          <section aria-labelledby="trend-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
            <h2 id="trend-heading" className="text-xl font-bold text-[#111827]">{t('mistakes.trend')}</h2>
            <p className="mt-1 text-sm text-[#6B7280]">{t('mistakes.trendHint')}</p>
            {trendTotal === 0 ? (
              <p className="mt-3 text-sm text-[#6B7280]">{t('mistakes.noTrend')}</p>
            ) : (
              <>
                <p className="mt-3 text-right text-xs text-[#6B7280]">
                  {t('mistakes.maxInDay').replace('{n}', String(trendMax))}
                </p>
                <div
                  className="mt-1 flex h-36 items-end gap-[2px]"
                  role="img"
                  aria-label={`${t('mistakes.inLast30').replace('{n}', String(trendTotal))}`}
                >
                  {trend.map((p) => (
                    <button
                      key={p.date}
                      type="button"
                      title={`${p.label}: ${p.count} ${timesLabel(t, p.count)}`}
                      aria-label={`${p.label}: ${p.count} ${timesLabel(t, p.count)}`}
                      aria-pressed={selectedDay === p.date}
                      onClick={() => setSelectedDay(selectedDay === p.date ? null : p.date)}
                      className={`min-w-0 flex-1 rounded-t ${p.count > 0 ? 'bg-[#15803D]' : 'bg-[#E8EAED]'} ${
                        selectedDay === p.date ? 'outline outline-2 outline-[#102E26]' : ''
                      }`}
                      style={{ height: `${p.count > 0 ? Math.max(4, (p.count / trendMax) * 100) : 4}%` }}
                    />
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-xs text-[#6B7280]">
                  <span>{trend[0].label}</span>
                  <span>{trend[Math.floor(trend.length / 2)].label}</span>
                  <span>{trend[trend.length - 1].label}</span>
                </div>
                <p className="mt-3 text-sm text-[#111827]">
                  {selectedDayPoint
                    ? selectedDayPoint.count > 0
                      ? t('mistakes.dayReadout')
                          .replace('{date}', selectedDayPoint.label)
                          .replace('{n}', String(selectedDayPoint.count))
                      : t('mistakes.dayReadoutNone').replace('{date}', selectedDayPoint.label)
                    : (
                      <>
                        {t('mistakes.inLast30').replace('{n}', String(trendTotal))}
                        {busiest
                          ? ` · ${t('mistakes.busiestDay')
                              .replace('{date}', busiest.label)
                              .replace('{n}', String(busiest.count))
                              .replace('{times}', timesLabel(t, busiest.count))}`
                          : ''}
                      </>
                    )}
                </p>
              </>
            )}
          </section>

          {/* Recent mistakes — newest first, mark corrected per entry. */}
          <section aria-labelledby="recent-heading" className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
            <h2 id="recent-heading" className="text-xl font-bold text-[#111827]">{t('mistakes.recent')}</h2>
            {recent.length === 0 ? (
              <p className="mt-3 text-sm text-[#6B7280]">{t('mistakes.noWords')}</p>
            ) : (
              <ul className="mt-4 space-y-2">
                {recent.map(({ m, idx }) => {
                  const surah = getSurahById(m.surah);
                  const isSelected = selectedRecent === idx;
                  const audio = audioStatusForMistake(m, coachSessions);
                  return (
                    <li key={`${m.surah}:${m.ayah}:${m.word}:${m.date}:${idx}`} className={`rounded-xl px-3 py-2 text-sm ${isSelected ? 'bg-[#E4FFF2] ring-2 ring-[#15803D]' : 'bg-[#F4F5F7]'}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-expanded={isSelected}
                          onClick={() => setSelectedRecent(isSelected ? null : idx)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
                        >
                          <span dir="rtl" lang="ar" className="font-quran text-lg leading-[1.9]">{m.word}</span>
                          <span>
                            {surah ? surah.name : `Surah ${m.surah}`} {m.surah}:{m.ayah} · {m.attempts}{' '}
                            {timesLabel(t, m.attempts)}
                            {typeof m.wordIndex === 'number' ? ` · ${t('rb.dash.wordNum').replace('{n}', String(m.wordIndex + 1))}` : ''}
                            {m.heard ? ` · ${t('rb.dash.heardAs').replace('{heard}', m.heard)}` : ''}
                            {formatMistakeDate(m.date) ? ` · ${formatMistakeDate(m.date)}` : ''}
                          </span>
                          <span className={typeBadgeClass()}>{mistakeTypeLabelT(m.type, t)}</span>
                        </button>
                        {m.corrected ? (
                          <span className={`ml-auto ${MISTAKE_BADGE_CLASS} bg-[#E4FFF2] font-bold text-[#15803D]`}>
                            ✓ {t('mistakes.correctedLabel')}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => markOne(idx)}
                            className="ml-auto inline-flex min-h-9 items-center justify-center rounded-full border border-[#15803D] px-3 py-1 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                          >
                            {t('mistakes.markCorrected')}
                          </button>
                        )}
                      </div>
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <MistakeAudioButton
                          sessionId={audio.kind === 'ready' ? audio.sessionId : undefined}
                          audioReason={audio.kind === 'ready' ? undefined : audio.kind}
                        />
                        <ReciterWordButton surah={m.surah} ayah={m.ayah} wordIndex={m.wordIndex ?? null} word={m.word} />
                        {surah && (
                          <Link
                            href={practiseHref(surah.slug, m.ayah, m.wordIndex, m.word)}
                            className="text-xs font-semibold text-[#15803D] underline"
                          >
                            {t('prog.practiseWord')}
                          </Link>
                        )}
                      </span>
                      {isSelected && (
                        <WordDetailPanel
                          word={m.word}
                          surah={m.surah}
                          ayah={m.ayah}
                          attempts={m.attempts}
                          uncorrectedAttempts={m.corrected ? 0 : m.attempts}
                          corrected={!!m.corrected}
                          correctedAt={m.correctedAt}
                          lastMistake={m.date}
                          type={m.type}
                          wordIndex={m.wordIndex}
                          heard={m.heard}
                          audioEntry={m}
                          practiseSlug={surah ? surah.slug : null}
                          coachSessions={coachSessions}
                          onMarkCorrected={() => markOne(idx)}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
