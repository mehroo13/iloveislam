// app/hifz/components/KhatmPlanCard.tsx — the whole-Quran (Khatm) plan
// (C2, 2026-11-26). The Challenges page promises a Khatm plan — read
// the whole Quran in 1, 3, 6, 9 or 12 months — and this is it: the
// 6,236 ayahs split into near-equal daily chunks (buildKhatmPlan in
// app/hifz/plans.ts), each day naming its exact surah + ayah range
// with a Recite link to that day's starting ayah. The day list shows
// the first 7 days, the rest behind a "Show all days" toggle so a
// 12-month plan (360 days) does not render 360 rows on load.
//
// Plans + Challenges rebuild (2026-12-05): Khatm now uses the SAME
// active-plan store as every other plan (progress.activePlan with
// surahSlug 'khatm', planDays = months * 30), so it appears on My
// Progress and the hub and in the "Your plan" card. The old
// ili_khatm_plan_v1 key is no longer written (nothing ever read it)
// and is removed when a Khatm plan is started. Every day shows a tick
// once its ayahs are 'learning' or better, and starting while a plan
// is active asks first.
'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ALL_SURAHS } from '../surahs';
import { buildKhatmPlan, KHATM_MONTHS, isPlanDayDone, planDayToday, activePlanShortLabel, type KhatmMonths } from '../plans';
import { loadProgress, saveProgress, getStorageNotice } from '../progress';
import { useHifzProgress } from './ProgressWidget';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

const KHATM_KEY = 'ili_khatm_plan_v1';

export default function KhatmPlanCard() {
  const t = useT();
  const locale = useUiLocale();
  const progress = useHifzProgress();
  const [months, setMonths] = useState<KhatmMonths>(3);
  const [started, setStarted] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Replace-confirm: shown when a plan is already active.
  const [confirming, setConfirming] = useState(false);
  const [existingLabel, setExistingLabel] = useState<string | null>(null);
  const plan = useMemo(() => buildKhatmPlan(months), [months]);
  const visibleDays = showAll ? plan.days : plan.days.slice(0, 7);

  // Is THIS Khatm length the active plan? Read from storage (survives
  // a reload), not from local state.
  const isActive =
    progress?.activePlan?.surahSlug === 'khatm' &&
    progress.activePlan.planDays === months * 30;
  const today = isActive ? planDayToday(progress.activePlan!.startedAt, plan.totalDays) : null;

  const doStart = () => {
    try {
      const current = loadProgress();
      const next = {
        ...current,
        activePlan: {
          surahSlug: 'khatm',
          planDays: months * 30,
          startedAt: new Date().toISOString(),
          currentDay: 1,
        },
      };
      saveProgress(next);
      // The old key was never read by anything — stop writing it and
      // remove any stale copy.
      try {
        localStorage.removeItem(KHATM_KEY);
      } catch {
        /* storage unavailable — the shared store already saved */
      }
      setStarted(true);
      setConfirming(false);
      const n0 = getStorageNotice(); const n = n0 ? t(n0) : null;
      if (n) setNotice(n);
    } catch {
      setNotice(t('plan.saveFailed'));
    }
  };

  const requestStart = () => {
    // Starting while a plan is active asks first — no silent replace.
    try {
      const current = loadProgress();
      if (current.activePlan) {
        const label = activePlanShortLabel(current.activePlan, t('common.day'));
        setExistingLabel(label ?? current.activePlan.surahSlug);
        setConfirming(true);
        return;
      }
    } catch {
      /* storage unavailable — start anyway; doStart reports it */
    }
    doStart();
  };

  return (
    <article className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
      <h3 className="text-lg font-bold text-[#102E26]">
        {t('plan.khatmTitle').replace('{n}', formatNumber(months, locale)).replace('{unit}', months === 1 ? t('plan.monthOne') : t('plan.monthMany'))}
      </h3>
      <p className="mt-1 text-sm text-[#5b6b62]">
        {t('plan.khatmNote').replace('{ayahs}', formatNumber(plan.totalAyahs, locale)).replace('{days}', formatNumber(plan.totalDays, locale)).replace('{perDay}', formatNumber(plan.ayahsPerDay, locale))}
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('plan.khatmLength')}>
        {KHATM_MONTHS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={months === m}
            onClick={() => {
              setMonths(m);
              setStarted(false);
              setShowAll(false);
            }}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${
              months === m ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED]'
            }`}
          >
            {formatNumber(m, locale)} {m === 1 ? t('plan.monthOne') : t('plan.monthMany')}
          </button>
        ))}
      </div>
      <ol className="mt-3 space-y-1.5">
        {visibleDays.map((d) => {
          const slug = ALL_SURAHS[d.startSurahId - 1]?.slug ?? 'al-fatihah';
          const done = progress !== null && isPlanDayDone(plan, d.day, progress.ayahs);
          return (
            <li key={d.day} className="flex items-baseline gap-2 text-sm">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E4FFF2] text-xs font-bold text-[#15803D]">
                {d.day}
              </span>
              <span>{d.label}</span>
              {done && (
                <span className="shrink-0 font-bold text-[#15803D]" aria-label={t('plan.dayDone')}>
                  ✓
                </span>
              )}
              <Link
                href={`/hifz/recite?surah=${slug}&ayah=${d.startAyah}&from=plans`}
                className="ml-auto inline-block shrink-0 py-1 text-xs font-semibold text-[#15803D] underline"
              >
                {t('common.recite')}
              </Link>
            </li>
          );
        })}
      </ol>
      {plan.days.length > 7 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-sm font-semibold text-[#15803D] underline"
        >
          {showAll ? t('plan.showFewerDays') : t('plan.showAllDays').replace('{n}', formatNumber(plan.days.length, locale))}
        </button>
      )}
      {isActive && today !== null && !started && (
        <p className="mt-3 rounded-lg bg-[#E4FFF2] px-3 py-2 text-sm font-semibold text-[#15803D]">
          ✓ {t('plan.isActive').replace('{day}', String(today))}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={requestStart}
          className="min-h-11 rounded-full bg-[#102E26] px-5 py-2 text-sm font-semibold text-white hover:bg-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
        >
          {t('plan.start')}
        </button>
        <Link href="/hifz/my-progress" className="inline-block py-1 text-sm font-semibold text-[#15803D] underline">
          {t('plan.seeProgress')}
        </Link>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label={t('plan.replaceConfirmTitle')} className="mt-3 rounded-xl border border-[#E5E7EB] bg-[#FFFBF2] px-4 py-3">
          <p className="text-sm font-semibold text-[#102E26]">
            {t('plan.replaceConfirm').replace('{plan}', existingLabel ?? '')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={doStart}
              className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
            >
              {t('plan.replaceIt')}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
            >
              {t('plan.keepMine')}
            </button>
          </div>
        </div>
      )}
      {started && (
        <p role="status" className="mt-3 rounded-lg bg-[#E4FFF2] px-3 py-2 text-sm">
          {t('plan.activeNow')}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm text-[#5b6b62]">{notice}</p>
      )}
    </article>
  );
}
