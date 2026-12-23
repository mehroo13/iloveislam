// app/hifz/components/PlansListClient.tsx — the Plans page client area
// (Plans + Challenges rebuild, 2026-12-05).
//
// The old page rendered ALL 114 surahs × 2 plans at once (a 200,105px
// wall, 230 Start buttons, 4,315 day rows). Now it is a picker: the
// "Your plan" card on top, then four plain choices — pick a surah
// (search + 7/30-day pills), Juz Amma 90-day, Khatm (1/3/6/9/12
// months). Tapping a choice shows THAT ONE plan only, with one Start
// button. The surah filter (name / number / Arabic) is unchanged.
// A #khatm or #juz-amma hash (the Challenges page links here) opens
// that plan directly.
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_SURAHS } from '../surahs';
import { getPlan, JUZ_AMMA_90_DAY, resolveActivePlan, type KhatmMonths, type ResolvedActivePlan, type SurahPlan } from '../plans';
import PlanCard, { YourPlanCard } from './PlanCard';
import KhatmPlanCard from './KhatmPlanCard';
import { useT } from '../lib/i18n';

type Selection =
  | { kind: 'surah'; slug: string; days: 7 | 30 }
  | { kind: 'juz-amma' }
  | { kind: 'khatm'; months: KhatmMonths }
  | null;

export default function PlansListClient() {
  const t = useT();
  const [filter, setFilter] = useState('');
  const [speed, setSpeed] = useState<7 | 30>(7);
  const [selected, setSelected] = useState<Selection>(null);
  const planRef = useRef<HTMLDivElement | null>(null);

  // Deep links: /hifz/plans#khatm (Challenges page) and #juz-amma
  // open that plan directly instead of the picker.
  useEffect(() => {
    try {
      const hash = window.location.hash;
      if (hash === '#khatm') setSelected({ kind: 'khatm', months: 3 });
      else if (hash === '#juz-amma') setSelected({ kind: 'juz-amma' });
    } catch {
      /* ignore */
    }
  }, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return ALL_SURAHS;
    const n = Number(q);
    return ALL_SURAHS.filter((s) => {
      if (!Number.isNaN(n) && n >= 1 && n <= 114 && s.id === n) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.meaning.toLowerCase().includes(q) ||
        s.arabic.includes(filter.trim())
      );
    });
  }, [filter]);

  // "View plan" on the Your-plan card: open the active plan in the
  // picker and scroll to it.
  const handleViewPlan = (resolved: ResolvedActivePlan) => {
    if (resolved.kind === 'surah') {
      setSelected({ kind: 'surah', slug: (resolved.plan as SurahPlan).surahSlug, days: resolved.totalDays as 7 | 30 });
    } else if (resolved.kind === 'juz-amma') {
      setSelected({ kind: 'juz-amma' });
    } else {
      setSelected({ kind: 'khatm', months: (resolved.totalDays / 30) as KhatmMonths });
    }
    // Scroll after the state lands (the plan renders below).
    requestAnimationFrame(() => {
      planRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const selectSurah = (slug: string) => {
    setSelected({ kind: 'surah', slug, days: speed });
  };

  return (
    <div>
      <YourPlanCard onViewPlan={handleViewPlan} />

      {selected ? (
        <div ref={planRef} className="mt-6">
          <button
            type="button"
            onClick={() => setSelected(null)}
            className="inline-flex min-h-11 items-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
          >
            {t('plan.backToPlans')}
          </button>
          <div className="mt-3 max-w-3xl">
            {selected.kind === 'surah' && (() => {
              const s = ALL_SURAHS.find((x) => x.slug === selected.slug);
              const plan = getPlan(selected.slug, selected.days);
              if (!s || !plan) return null;
              return <PlanCard plan={plan} surahSlug={s.slug} surahName={s.name} from="plans" />;
            })()}
            {selected.kind === 'juz-amma' && (
              <PlanCard plan={JUZ_AMMA_90_DAY} surahName="Juz Amma" from="plans" />
            )}
            {selected.kind === 'khatm' && <KhatmPlanCard />}
          </div>
        </div>
      ) : (
        <div className="mt-6">
          <h2 className="text-2xl font-bold text-[#102E26]">{t('plan.pickPlan')}</h2>

          {/* Pick a surah — the same search box as before, now opening
              one plan instead of rendering 228 cards. */}
          <label className="mt-4 block text-sm font-semibold text-[#102E26]">
            {t('plan.pickSurah')}
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('plan.filterPlaceholder')}
              aria-label={t('plan.filterAria')}
              className="mt-1 block min-h-[48px] w-full max-w-md rounded-full border border-hairline bg-card px-4 py-2.5 text-base outline-none focus:border-[#15803D]"
            />
          </label>

          {/* How fast? — the speed applies to the surah you pick. */}
          <div className="mt-4">
            <p className="text-sm font-semibold text-[#102E26]">{t('plan.howFast')}</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('plan.howFast')}>
              {([7, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={speed === d}
                  onClick={() => setSpeed(d)}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold ${
                    speed === d ? 'bg-[#102E26] text-white' : 'border border-[#E8EAED] bg-white'
                  }`}
                >
                  {d} {t('common.days')}
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="mt-4 text-sm text-[#5b6b62]">
              {t('list.noMatch')} “<bdi>{filter.trim()}</bdi>” · {t('common.surah')} 1–114
            </p>
          ) : (
            <>
              <ul className="mt-4 divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-card shadow-card">
                {shown.map((s) => (
                  <li key={s.slug}>
                    <button
                      type="button"
                      onClick={() => selectSurah(s.slug)}
                      className="press flex min-h-[56px] w-full items-center justify-between gap-3 px-5 py-3 text-left"
                    >
                      <span className="flex items-center gap-3 text-base font-medium text-ink">
                        <span className="feat-chip feat-sapphire !h-8 !w-8 !rounded-full text-[13px] font-bold" aria-hidden="true">{s.id}</span>
                        <span>{t('common.surah')} {s.name} <span className="text-sm font-normal text-muted">· {s.ayahCount} {t('common.ayahs')}</span></span>
                      </span>
                      <span aria-hidden="true" className="shrink-0 text-muted">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* The other two choices — one tap opens that one plan. */}
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setSelected({ kind: 'juz-amma' })}
              className="mint-tint rounded-2xl p-5 text-left shadow-card hover:border-[#15803D]"
            >
              <span className="block text-lg font-bold text-[#102E26]">{t('plan.juzAmmaChoice')}</span>
              <span className="mt-1 block text-sm text-[#5b6b62]">{t('plan.desc90')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelected({ kind: 'khatm', months: 3 })}
              className="gold-tint rounded-2xl p-5 text-left shadow-card hover:border-[#15803D]"
            >
              <span className="block text-lg font-bold text-[#102E26]">{t('plan.khatmChoice')}</span>
              <span className="mt-1 block text-sm text-[#5b6b62]">{t('chal.khatmNote')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
