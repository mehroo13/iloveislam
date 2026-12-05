// app/hifz/components/MemorizeClient.tsx — Memorize tab (spec §22).
// Memorisation tracker (Chapter 114 / Juz 30 / Hizb 60 tabs, surah rows
// expanding to per-page rows with segmented strength bars) + hide-and-
// reveal practice picker + Test Mode entry. All free, all on-device.
//
// 2026-12-01 Memorize update: the tracker is now a coach, not just a
// read-out — revision queue (same rules/data as My Progress), continue
// card, today-at-a-glance (streak / goals / plan / overall progress),
// mistakes link, remembered practice picker + Juz / from-ayah start,
// and the Hizb tab fixed to the real hizb boundaries (Quran.com API
// v4 — Hizb 1 = 1:1–2:74, Hizb 2 = 2:75–2:141; see HIZB_RANGES).
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ALL_SURAHS, getSurahById, getSurahBySlug } from '../surahs';
import { SURAH_FIRST_PAGE, SURAH_LAST_PAGE, JUZ_FIRST_PAGE } from '../mushaf';
import { JUZ_PAGES } from '../juz';
import {
  loadProgress,
  loadMistakes,
  revisionDue,
  peekedDue,
  currentStreakCount,
  localDateString,
  getTypeGoals,
  mistakesByWord,
  type HifzProgress,
  type MistakeEntry,
} from '../progress';
import { setPageBackHandler } from './HifzShared';
import { useT } from '../lib/i18n';

type Tab = 'chapter' | 'juz' | 'hizb';

/** Total ayahs in the Quran — the denominator for overall progress. */
const TOTAL_AYAH = 6236;

/** localStorage key for the remembered practice picker (surah + juz). */
const PRACTICE_PICKER_KEY = 'ili_memorize_practice_v1';

function strengthSegments(memorised: number, learning: number, total: number) {
  // Segmented bar: green memorised, light-green learning, grey untouched.
  const mem = total > 0 ? (memorised / total) * 100 : 0;
  const lea = total > 0 ? (learning / total) * 100 : 0;
  return { mem, lea };
}

export default function MemorizeClient() {
  const [progress, setProgress] = useState<HifzProgress | null>(null);
  const [mistakes, setMistakes] = useState<MistakeEntry[]>([]);
  const [tab, setTab] = useState<Tab>('chapter');
  const [expanded, setExpanded] = useState<number | null>(null);
  // Practice picker: fresh default is Al-Fatihah (1) — the natural first
  // step — and the last choice is remembered (see picker effects below),
  // so it never silently resets to Al-Baqarah.
  const [practiceSurah, setPracticeSurah] = useState(1);
  const [practiceJuz, setPracticeJuz] = useState<number | null>(null);
  const [practiceFromAyah, setPracticeFromAyah] = useState('');
  const [pickerReady, setPickerReady] = useState(false);
  const t = useT();
  // Back unwinds one level (2026-11-30): the page-level back button
  // lives in memorize/page.tsx, above this component, so the unwind
  // is registered with BackToReader (see HifzShared). First press
  // collapses an expanded surah row, then resets the Juz/Hizb tab
  // to Chapter; only at the top level does Back go to the Features
  // menu.
  const backOwnerRef = useRef({});
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (expanded !== null) {
      setExpanded(null);
      return true;
    }
    if (tab !== 'chapter') {
      setTab('chapter');
      return true;
    }
    return false;
  };
  useEffect(() => {
    const owner = backOwnerRef.current;
    setPageBackHandler(owner, () => backRef.current());
    return () => setPageBackHandler(owner, null);
  }, []);

  useEffect(() => {
    try {
      setProgress(loadProgress());
    } catch {
      setProgress(null);
    }
    try {
      setMistakes(loadMistakes());
    } catch {
      setMistakes([]);
    }
    // Remembered practice picker: restore the last surah / juz choice.
    try {
      const raw = window.localStorage.getItem(PRACTICE_PICKER_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { surah?: unknown; juz?: unknown };
        if (typeof saved.surah === 'number' && getSurahById(saved.surah)) {
          setPracticeSurah(saved.surah);
        }
        if (typeof saved.juz === 'number' && saved.juz >= 1 && saved.juz <= 30) {
          setPracticeJuz(saved.juz);
        }
      }
    } catch {
      // Corrupt save: fall back to the Al-Fatihah default.
    }
    setPickerReady(true);
  }, []);

  // Persist the picker choice whenever it changes (after the restore
  // above has run, so the first render never clobbers the saved value).
  useEffect(() => {
    if (!pickerReady) return;
    try {
      window.localStorage.setItem(
        PRACTICE_PICKER_KEY,
        JSON.stringify({ surah: practiceSurah, juz: practiceJuz }),
      );
    } catch {
      // Storage unavailable: the picker still works for this visit.
    }
  }, [practiceSurah, practiceJuz, pickerReady]);

  const counts = useMemo(() => {
    const out = new Map<string, { memorised: number; learning: number; total: number }>();
    if (!progress) return out;
    for (const [key, a] of Object.entries(progress.ayahs)) {
      const [s, ay] = key.split(':').map(Number);
      const surah = getSurahById(s);
      if (!surah) continue;
      const rec = out.get(String(s)) ?? { memorised: 0, learning: 0, total: surah.ayahCount };
      if (a.status === 'memorised') rec.memorised += 1;
      else if (a.status === 'learning') rec.learning += 1;
      out.set(String(s), rec);
      void ay;
    }
    return out;
  }, [progress]);

  const surahPages = (id: number) => {
    const first = SURAH_FIRST_PAGE[id] ?? 1;
    const last = SURAH_LAST_PAGE[id] ?? first;
    const pages: number[] = [];
    for (let p = first; p <= last; p++) pages.push(p);
    return pages;
  };

  const juzRows = JUZ_PAGES.map((j) => {
    let memorised = 0;
    let learning = 0;
    let total = 0;
    for (const seg of j.segments) {
      const surah = getSurahById(seg.surahId);
      if (!surah) continue;
      total += seg.toAyah - seg.fromAyah + 1;
      for (let ay = seg.fromAyah; ay <= seg.toAyah; ay++) {
        const st = progress?.ayahs[`${seg.surahId}:${ay}`]?.status;
        if (st === 'memorised') memorised += 1;
        else if (st === 'learning') learning += 1;
      }
    }
    return { n: j.n, memorised, learning, total };
  });

  // Real hizb boundaries (Quran.com API v4, verses/by_hizb — verified
  // 2026-12-01: all 60 ranges fetched, contiguous, totalling 6,236
  // ayahs; cross-checked against the published hizb table, e.g. Hizb 1
  // = 1:1–2:74, Hizb 2 = 2:75–2:141). A hizb is NOT an equal half of
  // its juz by ayah count (Hizb 1 is 81 ayahs, Hizb 2 is 67), so no
  // midpoint approximation can be right — the table is the fix.
  // Each entry: [startSurah, startAyah, endSurah, endAyah].
  const HIZB_RANGES: [number, number, number, number][] = [
    [1, 1, 2, 74], [2, 75, 2, 141], [2, 142, 2, 202], [2, 203, 2, 252],
    [2, 253, 3, 14], [3, 15, 3, 92], [3, 93, 3, 170], [3, 171, 4, 23],
    [4, 24, 4, 87], [4, 88, 4, 147], [4, 148, 5, 26], [5, 27, 5, 81],
    [5, 82, 6, 35], [6, 36, 6, 110], [6, 111, 6, 165], [7, 1, 7, 87],
    [7, 88, 7, 170], [7, 171, 8, 40], [8, 41, 9, 33], [9, 34, 9, 92],
    [9, 93, 10, 25], [10, 26, 11, 5], [11, 6, 11, 83], [11, 84, 12, 52],
    [12, 53, 13, 18], [13, 19, 14, 52], [15, 1, 16, 50], [16, 51, 16, 128],
    [17, 1, 17, 98], [17, 99, 18, 74], [18, 75, 19, 98], [20, 1, 20, 135],
    [21, 1, 21, 112], [22, 1, 22, 78], [23, 1, 24, 20], [24, 21, 25, 20],
    [25, 21, 26, 110], [26, 111, 27, 55], [27, 56, 28, 50], [28, 51, 29, 45],
    [29, 46, 31, 21], [31, 22, 33, 30], [33, 31, 34, 23], [34, 24, 36, 27],
    [36, 28, 37, 144], [37, 145, 39, 31], [39, 32, 40, 40], [40, 41, 41, 46],
    [41, 47, 43, 23], [43, 24, 45, 37], [46, 1, 48, 17], [48, 18, 51, 30],
    [51, 31, 54, 55], [55, 1, 57, 29], [58, 1, 61, 14], [62, 1, 66, 12],
    [67, 1, 71, 28], [72, 1, 77, 50], [78, 1, 86, 17], [87, 1, 114, 6],
  ];

  const hizbRows = HIZB_RANGES.map(([fromSurah, fromAyah, toSurah, toAyah], i) => {
    let memorised = 0;
    let learning = 0;
    let total = 0;
    for (let s = fromSurah; s <= toSurah; s++) {
      const surah = getSurahById(s);
      if (!surah) continue;
      const from = s === fromSurah ? fromAyah : 1;
      const to = s === toSurah ? toAyah : surah.ayahCount;
      for (let ay = from; ay <= to; ay++) {
        total += 1;
        const st = progress?.ayahs[`${s}:${ay}`]?.status;
        if (st === 'memorised') memorised += 1;
        else if (st === 'learning') learning += 1;
      }
    }
    return { n: i + 1, memorised, learning, total, firstSurah: fromSurah, firstAyah: fromAyah };
  });

  const totalMemorised = [...counts.values()].reduce((a, c) => a + c.memorised, 0);
  const totalLearning = [...counts.values()].reduce((a, c) => a + c.learning, 0);
  // One decimal place: 11 of 6,236 ayahs is 0.2%, not 0% — a new
  // memorizer must see their progress move.
  const overallPct =
    totalMemorised > 0 ? String(Number(((totalMemorised / TOTAL_AYAH) * 100).toFixed(1))) : '0';

  // --- Today at a glance (same ili_hifz_v1 data My Progress shows) ---
  const today = localDateString();
  const streak = progress ? currentStreakCount(progress.streak, today) : 0;
  const typeGoals = progress ? getTypeGoals(progress) : null;
  const minutesToday =
    progress && progress.minutesToday.date === today ? progress.minutesToday.minutes : 0;
  const planSurah = progress?.activePlan ? getSurahBySlug(progress.activePlan.surahSlug) : undefined;
  // A Khatm / Juz Amma plan has no single surah — show its name, never
  // the raw store slug ("khatm" / "juz-amma").
  const planName = planSurah
    ? planSurah.name
    : progress?.activePlan?.surahSlug === 'khatm'
      ? 'Khatm'
      : progress?.activePlan?.surahSlug === 'juz-amma'
        ? 'Juz Amma'
        : progress?.activePlan?.surahSlug ?? '';
  const wordsToFix = mistakesByWord(mistakes, { uncorrectedOnly: true }).length;

  // --- Revision queue: the SAME rules and data as My Progress ---
  // learning due after 2 days, memorised after 7 days, peeked first.
  const peeked = progress ? peekedDue(progress) : [];
  const due = progress ? revisionDue(progress) : [];
  const dueTotal = peeked.length + due.length;

  // --- Continue where you left off: the most recently practised ayah. ---
  const lastPractised = useMemo(() => {
    if (!progress) return null;
    let best: { surah: number; ayah: number; at: string } | null = null;
    for (const [key, a] of Object.entries(progress.ayahs)) {
      if (!a.lastPractised) continue;
      if (!best || a.lastPractised > best.at) {
        const [s, ay] = key.split(':').map(Number);
        best = { surah: s, ayah: ay, at: a.lastPractised };
      }
    }
    return best;
  }, [progress]);
  // First ayah in that surah never practised yet — the next new step.
  const nextNewAyah = useMemo(() => {
    if (!progress || !lastPractised) return null;
    const surah = getSurahById(lastPractised.surah);
    if (!surah) return null;
    for (let ay = 1; ay <= surah.ayahCount; ay++) {
      if (!progress.ayahs[`${surah.id}:${ay}`]) return { surah: surah.id, ayah: ay };
    }
    return null;
  }, [progress, lastPractised]);
  const lastSurah = lastPractised ? getSurahById(lastPractised.surah) : undefined;

  // --- Practice picker targets ---
  const practiceSurahObj = getSurahById(practiceSurah);
  const fromAyahNum = practiceFromAyah.trim() === '' ? null : Number(practiceFromAyah);
  const fromAyahValid =
    fromAyahNum !== null &&
    Number.isInteger(fromAyahNum) &&
    practiceSurahObj !== undefined &&
    fromAyahNum >= 1 &&
    fromAyahNum <= practiceSurahObj.ayahCount;
  // A picked juz starts practice on the juz's first mushaf page;
  // otherwise practice starts on the chosen surah's first page.
  const practiseHref =
    practiceJuz !== null
      ? `/hifz/mushaf/${JUZ_FIRST_PAGE[practiceJuz] ?? 1}?memorize=1`
      : `/hifz/mushaf/${SURAH_FIRST_PAGE[practiceSurah] ?? 1}?memorize=1`;

  return (
    <div className="space-y-6">
      {/* Hide & reveal practice — the action comes first, the rules second. */}
      <section aria-labelledby="practice-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 text-[#1C2420] shadow-sm sm:p-6">
        <h2 id="practice-heading" className="text-xl font-bold text-[#111827]">{t('mem.practiceHeading')}</h2>
        <p className="mt-1 text-sm leading-relaxed text-[#6B7280]">{t('mem.rulesShort')}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            {t('mem.surah')}
            <select
              value={practiceSurah}
              onChange={(e) => {
                setPracticeSurah(Number(e.target.value));
                setPracticeJuz(null);
                setPracticeFromAyah('');
              }}
              className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420] outline-none"
            >
              {ALL_SURAHS.map((s) => (
                <option key={s.id} value={s.id} className="text-black">
                  {s.id}. {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            {t('mem.fromAyah')}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={practiceSurahObj?.ayahCount ?? 1}
              value={practiceFromAyah}
              placeholder="1"
              aria-label={t('mem.fromAyah')}
              onChange={(e) => setPracticeFromAyah(e.target.value.replace(/[^0-9]/g, ''))}
              className="w-20 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420] outline-none placeholder:text-[#9CA3AF]"
            />
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            {t('mem.juzPicker')}
            <select
              value={practiceJuz ?? ''}
              onChange={(e) => {
                const v = e.target.value === '' ? null : Number(e.target.value);
                setPracticeJuz(v);
                if (v !== null) {
                  const juz = JUZ_PAGES[v - 1];
                  if (juz && juz.segments[0]) {
                    setPracticeSurah(juz.segments[0].surahId);
                    setPracticeFromAyah('');
                  }
                }
              }}
              className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm text-[#1C2420] outline-none"
            >
              <option value="" className="text-black">
                {t('mem.wholeSurah')}
              </option>
              {JUZ_PAGES.map((j) => (
                <option key={j.n} value={j.n} className="text-black">
                  {t('mem.juz').replace('{n}', String(j.n))}
                </option>
              ))}
            </select>
          </label>
          <Link
            href={practiseHref}
            className="rounded-full bg-[#57D798] px-5 py-2.5 text-sm font-bold text-[#102E26] hover:brightness-105"
          >
            {t('mem.practiseHidden')}
          </Link>
          <Link
            href="/hifz/test"
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1FA36B]"
          >
            {t('mem.testMode')}
          </Link>
        </div>
        {fromAyahValid && practiceSurahObj && (
          <p className="mt-3 text-sm">
            <Link
              href={`/hifz/recite?surah=${practiceSurahObj.slug}&ayah=${fromAyahNum}&from=memorize`}
              className="font-semibold text-[#1FA36B] underline"
            >
              {t('mem.reciteFrom')
                .replace('{name}', practiceSurahObj.name)
                .replace('{ref}', `${practiceSurahObj.id}:${fromAyahNum}`)}
            </Link>
          </p>
        )}
        <details className="mt-3 text-xs text-[#6B7280]">
          <summary className="cursor-pointer font-semibold text-[#6B7280]">{t('mem.howHidingWorks')}</summary>
          <p className="mt-1 leading-relaxed">{t('mem.rulesFull')}</p>
        </details>
        <p className="mt-3 text-xs text-[#6B7280]">
          You have {totalMemorised} memorised {totalMemorised === 1 ? 'ayah' : 'ayahs'} so far.
        </p>
      </section>

      {/* Continue where you left off — or, for a fresh guest, the first step. */}
      {progress !== null && (
        <section aria-labelledby="continue-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          {lastPractised && lastSurah ? (
            <>
              <h2 id="continue-heading" className="text-xl font-bold text-[#111827]">{t('prog.continue')}</h2>
              <p className="mt-1 text-sm text-[#6B7280]">
                {lastSurah.name} {lastPractised.surah}:{lastPractised.ayah}
                {nextNewAyah && (
                  <>
                    {' · '}
                    {t('mem.nextNew').replace('{ref}', `${nextNewAyah.surah}:${nextNewAyah.ayah}`)}
                  </>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={`/hifz/recite?surah=${lastSurah.slug}&ayah=${lastPractised.ayah}&from=memorize`}
                  className="rounded-full bg-[#57D798] px-5 py-2.5 text-sm font-bold text-[#102E26] hover:brightness-105"
                >
                  {t('mem.reciteCoach').replace('{name}', lastSurah.name)}
                </Link>
                <Link
                  href={`/hifz/mushaf/${SURAH_FIRST_PAGE[lastSurah.id] ?? 1}?memorize=1`}
                  className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1FA36B]"
                >
                  {t('mem.practiseHidden')}
                </Link>
              </div>
            </>
          ) : (
            <>
              <h2 id="continue-heading" className="text-xl font-bold text-[#111827]">{t('mem.startHere')}</h2>
              <p className="mt-1 text-sm text-[#6B7280]">{t('mem.startFatihah')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href="/hifz/mushaf/1?memorize=1"
                  className="rounded-full bg-[#57D798] px-5 py-2.5 text-sm font-bold text-[#102E26] hover:brightness-105"
                >
                  {t('mem.practiseHidden')}
                </Link>
                <Link
                  href="/hifz/recite?surah=al-fatihah&ayah=1&from=memorize"
                  className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1FA36B]"
                >
                  {t('mem.reciteCoach').replace('{name}', 'Al-Fatihah')}
                </Link>
              </div>
              <p className="mt-3 text-sm">
                <Link href="/hifz/juz-amma" className="font-semibold text-[#1FA36B] underline">
                  {t('rb.dash.startJuzAmma')} →
                </Link>
              </p>
            </>
          )}
        </section>
      )}

      {/* Revision due — the spaced-repetition queue, on this screen. */}
      {progress !== null && (
        <section aria-labelledby="revision-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="revision-heading" className="text-xl font-bold text-[#111827]">{t('prog.revision')}</h2>
            <Link href="/hifz/my-progress" className="text-sm font-semibold text-[#1FA36B] underline">
              {t('mem.fullProgress')}
            </Link>
          </div>
          <p className="mt-1 text-sm text-[#6B7280]">{t('rb.dash.memoryFades')}</p>
          {dueTotal === 0 ? (
            <p className="mt-3 text-sm text-[#6B7280]">{t('prog.nothingDue')}</p>
          ) : (
            <>
              <p className="mt-3 text-sm font-semibold text-[#1C2420]">
                {dueTotal} {dueTotal === 1 ? t('common.ayah') : t('common.ayahs')}{' — '}
                {peeked.length > 0 ? t('rb.dash.peekedDue').replace('{n}', String(peeked.length)) + ' ' : ''}
                {due.length > 0 ? t('rb.dash.dueBySchedule').replace('{n}', String(due.length)) : ''}
              </p>
              {peeked.length > 0 && (
                <div className="mt-3">
                  <h3 className="text-sm font-bold text-[#111827]">
                    {t('rb.dash.peekedReviseFirst').replace('{n}', String(peeked.length))}
                  </h3>
                  <ul className="mt-2 space-y-2">
                    {peeked.slice(0, 5).map((item) => {
                      const surah = getSurahById(item.surah);
                      return (
                        <li key={`peek-${item.surah}:${item.ayah}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#FFB800]/60 bg-[#F4F5F7] px-3 py-2 text-sm">
                          <span>
                            {surah ? surah.name : `Surah ${item.surah}`} {item.surah}:{item.ayah} ·{' '}
                            {t('rb.dash.peekedWord')} {item.peekCount} {item.peekCount === 1 ? t('common.time') : t('common.times')}
                            {item.daysSincePeek === 0 ? t('rb.dash.todaySuffix') : ` · ${item.daysSincePeek} ${item.daysSincePeek === 1 ? t('prog.dayAgo') : t('prog.daysAgo')}`}
                          </span>
                          <Link
                            href={surah ? `/hifz/recite?surah=${surah.slug}&ayah=${item.ayah}&from=memorize` : '/hifz'}
                            className="ml-auto font-semibold text-[#1FA36B] underline"
                          >
                            {t('prog.reviseNow')}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {due.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {due.slice(0, 5).map((item) => {
                    const surah = getSurahById(item.surah);
                    return (
                      <li key={`${item.surah}:${item.ayah}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
                        <span>
                          {surah ? surah.name : `Surah ${item.surah}`} {item.surah}:{item.ayah} ·{' '}
                          {item.status === 'memorised' ? t('common.memorised') : t('common.learning')} · {t('prog.lastPractised')}{' '}
                          {item.daysSincePractised} {item.daysSincePractised === 1 ? t('prog.dayAgo') : t('prog.daysAgo')}
                        </span>
                        <Link
                          href={surah ? `/hifz/recite?surah=${surah.slug}&ayah=${item.ayah}&from=memorize` : '/hifz'}
                          className="ml-auto font-semibold text-[#1FA36B] underline"
                        >
                          {t('prog.reviseNow')}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
              {due.length > 5 && (
                <p className="mt-2 text-sm text-[#6B7280]">{t('prog.moreDue').replace('{n}', String(due.length - 5))}</p>
              )}
            </>
          )}
        </section>
      )}

      {/* Today at a glance — streak, goals, plan, overall progress, mistakes. */}
      {progress !== null && typeGoals !== null && (
        <section aria-labelledby="today-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
          <h2 id="today-heading" className="text-xl font-bold text-[#111827]">{t('mem.today')}</h2>
          <p className="mt-2 text-base text-[#1C2420]">
            <span className="font-bold text-[#1FA36B]">
              {t('mem.overall').replace('{m}', String(totalMemorised)).replace('{pct}', overallPct)}
            </span>
            {totalLearning > 0 && (
              <span className="text-sm text-[#6B7280]">
                {' · '}
                {t('mem.learningCount').replace('{n}', String(totalLearning))}
              </span>
            )}
          </p>
          <span className="mt-2 flex h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
            <span className="h-full bg-[#1FA36B]" style={{ width: `${(totalMemorised / TOTAL_AYAH) * 100}%` }} />
            <span className="h-full bg-[#7FB894]" style={{ width: `${(totalLearning / TOTAL_AYAH) * 100}%` }} />
          </span>
          <ul className="mt-4 space-y-2 text-sm text-[#6B7280]">
            <li>
              {streak > 0 ? (
                <>
                  <span className="font-semibold text-[#1C2420]">{t('mem.streak').replace('{n}', String(streak))}</span>
                  {' · '}
                  {t('mem.minutesToday').replace('{n}', String(minutesToday))}
                </>
              ) : (
                t('mem.noStreak')
              )}
            </li>
            <li>
              {t('mem.goalLine')
                .replace('{label}', t('rb.dash.memGoal'))
                .replace('{done}', String(typeGoals.memorisation.done))
                .replace('{target}', String(typeGoals.memorisation.target))}
              {' · '}
              {t('mem.goalLine')
                .replace('{label}', t('rb.dash.reviewGoal'))
                .replace('{done}', String(typeGoals.revision.done))
                .replace('{target}', String(typeGoals.revision.target))}
              {' · '}
              <Link href="/hifz/goals" className="font-semibold text-[#1FA36B] underline">
                {t('rb.goals.goals')} →
              </Link>
            </li>
            <li>
              {progress.activePlan ? (
                <>
                  {t('mem.planActive')
                    .replace('{name}', planName)
                    .replace('{days}', String(progress.activePlan.planDays))
                    .replace('{day}', String(progress.activePlan.currentDay))}
                  {' · '}
                  <Link href="/hifz/plans" className="font-semibold text-[#1FA36B] underline">
                    {t('mem.viewPlan')}
                  </Link>
                </>
              ) : (
                <>
                  {t('mem.planNone')}{' '}
                  <Link href="/hifz/plans" className="font-semibold text-[#1FA36B] underline">
                    {t('mem.startPlan')}
                  </Link>
                </>
              )}
            </li>
            <li>
              {wordsToFix > 0 ? (
                <>
                  {t('mem.wordsToFix').replace('{n}', String(wordsToFix))}
                  {' · '}
                </>
              ) : (
                <>{t('mem.noMistakesYet')} </>
              )}
              <Link href="/hifz/mistakes" className="font-semibold text-[#1FA36B] underline">
                {t('mem.seeMistakes')}
              </Link>
            </li>
          </ul>
        </section>
      )}

      {/* Tracker */}
      <section aria-labelledby="tracker-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="tracker-heading" className="text-xl font-bold text-[#111827]">{t('mem.tracker')}</h2>
          <Link href="/hifz/my-progress" className="text-sm font-semibold text-[#1FA36B] underline">
            {t('mem.fullProgress')}
          </Link>
        </div>
        <div className="mt-4 flex gap-1 border-b border-[#E8EAED]" role="group" aria-label={t('mem.trackerViewLabel')}>
          {(
            [
              ['chapter', t('mem.tabChapter')],
              ['juz', t('mem.tabJuz')],
              ['hizb', t('mem.tabHizb')],
            ] as [Tab, string][]
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
              className={`min-h-11 shrink-0 border-b-[3px] px-2.5 py-2 text-sm ${
                tab === t ? 'border-black font-bold text-black' : 'border-transparent font-medium text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {/* Bar legend: green = memorised, light green = learning. */}
        <p className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#1FA36B]" aria-hidden="true" />
            {t('common.memorised')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#7FB894]" aria-hidden="true" />
            {t('common.learning')}
          </span>
        </p>

        {tab === 'chapter' && (
          <ul className="mt-4 divide-y divide-[#E5E7EB]">
            {ALL_SURAHS.map((s) => {
              const c = counts.get(String(s.id)) ?? { memorised: 0, learning: 0, total: s.ayahCount };
              const { mem, lea } = strengthSegments(c.memorised, c.learning, c.total);
              const isOpen = expanded === s.id;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : s.id)}
                    className="flex w-full items-center gap-3 py-3 text-left"
                  >
                    <span className="w-8 shrink-0 text-sm font-semibold text-[#6B7280]">{s.id}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-[#1C2420]">{s.name}</span>
                      <span className="block text-xs text-[#6B7280]">
                        <span className="whitespace-nowrap">{t('mem.verses').replace('{n}', String(s.ayahCount))}</span>
                        {' · '}
                        <span className="whitespace-nowrap">{s.revelation}</span>
                        {' · '}
                        <span className="whitespace-nowrap">{t('mem.memorisedCount').replace('{n}', String(c.memorised))}</span>
                      </span>
                      <span className="mt-1 flex h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                        <span className="h-full bg-[#1FA36B]" style={{ width: `${mem}%` }} />
                        <span className="h-full bg-[#7FB894]" style={{ width: `${lea}%` }} />
                      </span>
                    </span>
                    <span dir="rtl" lang="ar" className="font-quran-madani shrink-0 text-2xl text-[#1C2420]">
                      {s.arabic}
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-[#6B7280]">{isOpen ? '⌃' : '⌄'}</span>
                  </button>
                  {isOpen && (
                    <ul className="mb-3 ml-11 space-y-1">
                      {surahPages(s.id).map((p) => (
                        <li key={p}>
                          <Link
                            href={`/hifz/mushaf/${p}?memorize=1`}
                            className="flex items-center justify-between gap-3 rounded-lg bg-[#F4F5F7] px-3 py-2 text-sm hover:bg-[#E8EAED]"
                          >
                            <span className="font-bold">{t('mem.page').replace('{p}', String(p))}</span>
                            <span className="shrink-0 whitespace-nowrap font-semibold text-[#1FA36B]">{t('mem.practisePage')}</span>
                          </Link>
                        </li>
                      ))}
                      <li>
                        <Link
                          href={`/hifz/recite?surah=${s.slug}&ayah=1&from=memorize`}
                          className="mt-1 block rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-center text-sm font-semibold text-[#1C2420] hover:border-[#1FA36B]"
                        >
                          {t('mem.reciteCoach').replace('{name}', s.name)}
                        </Link>
                      </li>
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {tab === 'juz' && (
          <ul className="mt-4 divide-y divide-[#E5E7EB]">
            {juzRows.map((j) => {
              const { mem, lea } = strengthSegments(j.memorised, j.learning, j.total);
              return (
                <li key={j.n} className="py-3">
                  <Link href={`/hifz/juz/${j.n}`} className="flex items-center gap-3">
                    <span className="w-14 shrink-0 font-bold text-[#1C2420]">{t('mem.juz').replace('{n}', String(j.n))}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs text-[#6B7280]">{t('mem.memorisedCount').replace('{n}', String(j.memorised))} · {t('mem.learningCount').replace('{n}', String(j.learning))} {t('mem.ofAyahs').replace('{n}', String(j.total))}</span>
                      <span className="mt-1 flex h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                        <span className="h-full bg-[#1FA36B]" style={{ width: `${mem}%` }} />
                        <span className="h-full bg-[#7FB894]" style={{ width: `${lea}%` }} />
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-[#6B7280]">›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {tab === 'hizb' && (
          <ul className="mt-4 divide-y divide-[#E5E7EB]">
            {hizbRows.map((h) => {
              const { mem, lea } = strengthSegments(h.memorised, h.learning, h.total);
              const firstSurah = getSurahById(h.firstSurah);
              return (
                <li key={h.n} className="py-2.5">
                  <Link
                    href={
                      firstSurah
                        ? `/hifz/recite?surah=${firstSurah.slug}&ayah=${h.firstAyah}&from=memorize`
                        : '/hifz/memorize'
                    }
                    className="flex items-center gap-3"
                  >
                    <span className="w-16 shrink-0 font-bold text-[#1C2420]">{t('mem.hizb').replace('{n}', String(h.n))}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs text-[#6B7280]">{t('mem.memorisedCount').replace('{n}', String(h.memorised))} · {t('mem.learningCount').replace('{n}', String(h.learning))} {t('mem.ofAyahs').replace('{n}', String(h.total))}</span>
                      <span className="mt-1 flex h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#E8EAED]" aria-hidden="true">
                        <span className="h-full bg-[#1FA36B]" style={{ width: `${mem}%` }} />
                        <span className="h-full bg-[#7FB894]" style={{ width: `${lea}%` }} />
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-[#6B7280]">›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-4 text-xs text-[#6B7280]">
          Mark an ayah memorised from its surah page (tap “Mark memorised”) or by reciting it
          correctly three times in a row with the coach. Nothing here is shared — it lives on this device.
        </p>
      </section>
    </div>
  );
}
