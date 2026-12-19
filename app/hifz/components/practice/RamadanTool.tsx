'use client';

import { useEffect, useMemo, useState } from 'react';
import { MUSHAF_PAGES, RAMADAN_1448_FIRST_FAST, daysUntilRamadan, khatmDailyPages } from '../../lib/practice';
import { Card, GhostBtn, INK, MUTED, PrimaryBtn } from './shared';
import { formatNumber, localeTag, useT, useUiLocale } from '../../lib/i18n';

/* ---------------- 6. Ramadan mode ---------------- */

const RAMADAN_KEY = 'ili_ramadan_khatm_v1';

interface RamadanState { shift: number; days: number; donePages: number; }

export default function RamadanTool() {
  const t = useT();
  const locale = useUiLocale();
  const [state, setState] = useState<RamadanState>({ shift: 0, days: 30, donePages: 0 });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(RAMADAN_KEY);
      if (raw) setState({ shift: 0, days: 30, donePages: 0, ...(JSON.parse(raw) as Partial<RamadanState>) });
    } catch { /* defaults */ }
  }, []);
  const save = (next: RamadanState) => {
    setState(next);
    try { localStorage.setItem(RAMADAN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const todayIso = new Date().toLocaleDateString('en-CA');
  const firstFast = useMemo(() => {
    const d = new Date(`${RAMADAN_1448_FIRST_FAST}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + state.shift);
    return d.toISOString().slice(0, 10);
  }, [state.shift]);
  const daysLeft = daysUntilRamadan(todayIso, firstFast);
  const inRamadan = daysLeft <= 0 && daysLeft > -30;
  const elapsed = inRamadan ? Math.min(state.days, -daysLeft) : 0;
  const plan = khatmDailyPages(MUSHAF_PAGES, state.days, state.donePages, elapsed);
  const firstFastLabel = new Date(`${firstFast}T00:00:00Z`).toLocaleDateString(localeTag(locale), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-2xl bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 p-5 text-center text-white shadow-card">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300">{t('ram.title')}</p>
        {daysLeft > 0 ? (
          <>
            <p className="mt-2 text-5xl font-extrabold">{formatNumber(daysLeft, locale)}</p>
            <p className="mt-1 text-sm text-emerald-100">{t('ram.daysUntil')}</p>
          </>
        ) : inRamadan ? (
          <>
            <p className="mt-2 text-4xl font-extrabold">{t('ram.mubarak')}</p>
            <p className="mt-1 text-sm text-emerald-100">{t('ram.dayOf').replace('{n}', formatNumber(elapsed + 1, locale))}</p>
          </>
        ) : (
          <p className="mt-2 text-2xl font-extrabold">{t('ram.passed')}</p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-emerald-200">
          {t('ram.expected').replace('{date}', firstFastLabel)}
        </p>
        <div className="mt-3 flex justify-center gap-2">
          {[-1, 0, 1].map((s) => (
            <button key={s} type="button" onClick={() => save({ ...state, shift: s })}
              aria-pressed={state.shift === s}
              className={`press min-h-11 rounded-full px-4 text-sm font-bold ${state.shift === s ? 'bg-amber-400 text-emerald-950' : 'bg-white/10 text-white'}`}>
              {s === 0 ? t('ram.expectedDate') : s > 0 ? t('ram.plusDay') : t('ram.minusDay')}
            </button>
          ))}
        </div>
      </section>
      <Card>
        <h2 className="text-base font-bold" style={{ color: INK }}>{t('ram.khatmPlanner')}</h2>
        <p className="mt-1 text-sm" style={{ color: MUTED }}>
          {t('ram.khatmNote').replace('{pages}', formatNumber(MUSHAF_PAGES, locale))}
        </p>
        <label className="mt-3 block text-xs font-semibold" style={{ color: MUTED }}>
          {t('ram.finishIn')}
          <select value={state.days} onChange={(e) => save({ ...state, days: Number(e.target.value) })}
            className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }}>
            {[29, 30, 40, 60].map((d) => <option key={d} value={d}>{t('ram.days').replace('{n}', formatNumber(d, locale))}</option>)}
          </select>
        </label>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[
            [formatNumber(plan.pagesPerDay, locale), t('ram.pagesPerDay')],
            [formatNumber(state.donePages, locale), t('ram.pagesDone')],
            [formatNumber(plan.pagesLeft, locale), t('ram.pagesLeft')],
          ].map(([n, label]) => (
            <div key={label} className="rounded-xl bg-emerald-50 p-3">
              <p className="text-2xl font-extrabold text-emerald-900">{n}</p>
              <p className="text-[11px] font-semibold text-emerald-800">{label}</p>
            </div>
          ))}
        </div>
        {state.donePages > 0 && plan.pagesLeft > 0 && (
          <p className="mt-2 text-sm" style={{ color: MUTED }}>
            {t('ram.catchUp').replace('{n}', formatNumber(plan.catchUpPerDay, locale))}
          </p>
        )}
        {plan.pagesLeft === 0 && (
          <p className="mt-2 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
            {t('ram.complete')}
          </p>
        )}
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-200" role="progressbar"
          aria-valuenow={state.donePages} aria-valuemin={0} aria-valuemax={MUSHAF_PAGES} aria-label={t('ram.progressAria')}>
          <div className="h-full bg-gradient-to-r from-emerald-600 to-teal-500"
            style={{ width: `${Math.min(100, (state.donePages / MUSHAF_PAGES) * 100)}%` }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <PrimaryBtn onClick={() => save({ ...state, donePages: Math.min(MUSHAF_PAGES, state.donePages + plan.pagesPerDay) })}>
            {t('ram.readToday').replace('{n}', formatNumber(plan.pagesPerDay, locale))}
          </PrimaryBtn>
          <GhostBtn onClick={() => save({ ...state, donePages: Math.min(MUSHAF_PAGES, state.donePages + 1) })}>{t('ram.plusPage')}</GhostBtn>
          <GhostBtn onClick={() => save({ ...state, donePages: Math.max(0, state.donePages - 1) })}>−1</GhostBtn>
          {state.donePages > 0 && <GhostBtn onClick={() => save({ ...state, donePages: 0 })}>{t('common.restart')}</GhostBtn>}
        </div>
      </Card>
    </div>
  );
}
