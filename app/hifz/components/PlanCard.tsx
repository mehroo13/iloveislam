// app/hifz/components/PlanCard.tsx — memorisation plan cards (spec §5.2).
// Client component: "Start this plan" writes the active plan to localStorage.
// Every plan is free — 7-day, 30-day and the Juz Amma 90-day plan.
//
// Plans + Challenges rebuild (2026-12-05): every day shows a tick once
// its ayahs are 'learning' or better (computed from the progress the
// coach already records — plans.ts isPlanDayDone), starting while a
// plan is active asks first (no silent replace), and the card shows
// when it IS the active plan (read from storage, so it survives a reload).
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { loadProgress, saveProgress, getStorageNotice } from '../progress';
import { ALL_SURAHS } from '../surahs';
import type { PlanDay, SurahPlan, JuzAmmaPlan, KhatmPlan } from '../plans';
import {
  isPlanDayDone,
  planDayToday,
  resolveActivePlan,
  activePlanShortLabel,
  type ResolvedActivePlan,
} from '../plans';
import { useHifzProgress } from './ProgressWidget';
import { useT } from '../lib/i18n';

/* `from` is the coach's back destination for this card's Recite links
 * (2026-12-01): the same card renders on the surah page
 * (`surah:<slug>`), the plans page (`plans`) and the Juz Amma page
 * (`juz-amma`) — the host, not the plan's surah, decides where Back
 * returns, so every call site passes it explicitly. */
function DayList({
  plan,
  surahSlug,
  from,
  progress,
}: {
  plan: SurahPlan | JuzAmmaPlan;
  surahSlug?: string;
  from: string;
  progress: ReturnType<typeof useHifzProgress>;
}) {
  const t = useT();
  // P4 (2026-11-26): every day gets a Recite link. Juz Amma days
  // carry their own surah (day.surahSlug); per-surah review days
  // have no ayahs of their own, so they link to the plan's surah
  // (or, for Juz Amma review days, the last surah learned so far).
  let lastSurah = surahSlug;
  const days: (PlanDay & { surahSlug?: string | null })[] = plan.days;
  return (
    <ol className="mt-3 space-y-1.5">
      {days.map((d) => {
        if (d.surahSlug) lastSurah = d.surahSlug;
        const linkSlug = d.surahSlug ?? lastSurah;
        const linkAyah = d.startAyah ?? undefined;
        // A day ticks once its ayahs are 'learning' or better (the
        // progress the coach already records). No progress yet → no tick.
        const done = progress !== null && isPlanDayDone(plan, d.day, progress.ayahs);
        return (
          <li key={d.day} className="flex items-baseline gap-2 text-sm">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E4FFF2] text-xs font-bold text-[#1FA36B]">
              {d.day}
            </span>
            <span className={d.isReview ? 'font-semibold text-[#1FA36B]' : ''}>
              {d.label}
              {/* P5: the label already starts with "Review —", so the
                  old " · Review" suffix just duplicated it. */}
              {d.isReview && !/^review/i.test(d.label) ? ` · ${t('common.review')}` : ''}
            </span>
            {done && (
              <span className="shrink-0 font-bold text-[#1FA36B]" aria-label={t('plan.dayDone')}>
                ✓
              </span>
            )}
            {linkSlug && (
              <Link
                href={`/hifz/recite?surah=${linkSlug}&ayah=${linkAyah ?? 1}&from=${encodeURIComponent(from)}`}
                className="ml-auto inline-block shrink-0 py-1 text-xs font-semibold text-[#1FA36B] underline"
              >
                {t('common.recite')}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function PlanCard({
  plan,
  surahSlug,
  surahName,
  from,
}: {
  plan: SurahPlan | JuzAmmaPlan;
  surahSlug?: string;
  surahName?: string;
  /** Coach back destination for the Recite links — see DayList. */
  from: string;
}) {
  const t = useT();
  const progress = useHifzProgress();
  const [started, setStarted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Replace-confirm: shown when a plan is already active. The label
  // names the plan that would be replaced, with its real day.
  const [confirming, setConfirming] = useState(false);
  const [existingLabel, setExistingLabel] = useState<string | null>(null);

  // Is THIS plan the active one? Read from storage (survives a reload),
  // not from local state.
  const storedSlug = surahSlug ?? 'juz-amma';
  const isActive =
    progress?.activePlan !== null &&
    progress?.activePlan !== undefined &&
    progress.activePlan.surahSlug === storedSlug &&
    progress.activePlan.planDays === plan.planDays;
  const today = isActive
    ? planDayToday(progress.activePlan!.startedAt, plan.planDays)
    : null;

  const doStart = () => {
    try {
      const current = loadProgress();
      const next = {
        ...current,
        activePlan: {
          surahSlug: storedSlug,
          planDays: plan.planDays,
          startedAt: new Date().toISOString(),
          currentDay: 1,
        },
      };
      saveProgress(next);
      setStarted(true);
      setConfirming(false);
      const n = getStorageNotice();
      if (n) setNotice(n);
    } catch {
      setNotice(t('plan.saveFailed'));
    }
  };

  const requestStart = () => {
    // Starting while a plan is active asks first — no silent replace.
    // The label is read fresh (not from the hook) so it is never stale.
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
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-bold text-[#102E26]">
          {plan.planDays === 7 ? t('plan.7day') : plan.planDays === 30 ? t('plan.30day') : t('plan.90day')}{surahName ? ` — ${surahName}` : ` — ${t('hub.juzAmma')}`}
        </h3>
      </div>
      <p className="mt-1 text-sm text-[#5b6b62]">
        {plan.planDays === 7
          ? t('plan.desc7')
          : plan.planDays === 30
            ? t('plan.desc30')
            : t('plan.desc90')}
      </p>
      <DayList plan={plan} surahSlug={surahSlug} from={from} progress={progress} />
      {isActive && today !== null && !started && (
        <p className="mt-3 rounded-lg bg-[#E4FFF2] px-3 py-2 text-sm font-semibold text-[#1FA36B]">
          ✓ {t('plan.isActive').replace('{day}', String(today))}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={requestStart}
          className="rounded-full bg-[#102E26] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1FA36B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B] min-h-11"
        >
          {t('plan.start')}
        </button>
        <Link href="/hifz/my-progress" className="inline-block py-1 text-sm font-semibold text-[#1FA36B] underline">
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
              className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1FA36B]"
            >
              {t('plan.replaceIt')}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#1FA36B]"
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

/**
 * "Your plan" card — the top card of the Plans page. Shows the active
 * plan's TODAY (counted from the start date), today's ayahs with a
 * Recite button, and a tick when today's ayahs are 'learning' or
 * better. No active plan → one honest line. The "View plan" button
 * opens that plan in the picker below (via onViewPlan, which receives
 * the resolved plan).
 */
export function YourPlanCard({ onViewPlan }: { onViewPlan?: (resolved: ResolvedActivePlan) => void }) {
  const t = useT();
  const progress = useHifzProgress();
  const resolved = resolveActivePlan(progress?.activePlan ?? null);
  if (!resolved) {
    return (
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-[#102E26]">{t('plan.yourPlan')}</h2>
        <p className="mt-1 text-sm text-[#5b6b62]">{t('plan.noPlan')}</p>
      </div>
    );
  }
  const { plan, today, totalDays } = resolved;
  const day = plan.days.find((d) => d.day === today);
  const done = progress !== null && isPlanDayDone(plan, today, progress.ayahs);
  // Recite link for today: the day's own ayahs (learning day), or the
  // most recently learned ayahs (review day). Khatm days name their
  // starting surah + ayah directly.
  let reciteSlug: string | undefined;
  let reciteAyah = 1;
  if ('months' in plan) {
    const kd = (plan as KhatmPlan).days.find((x) => x.day === today);
    if (kd) {
      reciteSlug = ALL_SURAHS[kd.startSurahId - 1]?.slug ?? 'al-fatihah';
      reciteAyah = kd.startAyah;
    }
  } else if (day) {
    if (!day.isReview && day.startAyah !== null) {
      reciteAyah = day.startAyah;
      reciteSlug =
        resolved.kind === 'surah'
          ? (plan as SurahPlan).surahSlug
          : (day as { surahSlug?: string | null }).surahSlug ?? undefined;
    } else {
      // Review day: recite from the most recently learned day.
      const lastLearned = [...plan.days]
        .filter((x) => x.day < today && !x.isReview && x.startAyah !== null)
        .pop();
      if (lastLearned) {
        reciteAyah = lastLearned.startAyah ?? 1;
        reciteSlug =
          resolved.kind === 'surah'
            ? (plan as SurahPlan).surahSlug
            : (lastLearned as { surahSlug?: string | null }).surahSlug ?? undefined;
      } else if (resolved.kind === 'surah') {
        reciteSlug = (plan as SurahPlan).surahSlug;
      }
    }
  }
  return (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-[#102E26]">{t('plan.yourPlan')}</h2>
      <p className="mt-1 text-sm font-semibold text-[#102E26]">
        {resolved.name} · {resolved.lengthLabel} · {t('common.day')} {today} {t('common.of')} {totalDays}
      </p>
      {day && (
        <p className="mt-2 text-sm text-[#5b6b62]">
          {t('plan.todayAyahs')}: {day.label}
          {done && (
            <span className="ml-2 font-bold text-[#1FA36B]" aria-label={t('plan.dayDone')}>
              ✓ {t('plan.dayDone')}
            </span>
          )}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {reciteSlug && (
          <Link
            href={`/hifz/recite?surah=${reciteSlug}&ayah=${reciteAyah}&from=plans`}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1FA36B]"
          >
            {t('common.recite')}
          </Link>
        )}
        {onViewPlan && (
          <button
            type="button"
            onClick={() => onViewPlan(resolved)}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] px-5 py-2 text-sm font-semibold hover:border-[#1FA36B]"
          >
            {t('plan.viewPlan')}
          </button>
        )}
        <Link href="/hifz/my-progress" className="inline-flex min-h-11 items-center justify-center py-1 text-sm font-semibold text-[#1FA36B] underline">
          {t('plan.seeProgress')}
        </Link>
      </div>
    </div>
  );
}
