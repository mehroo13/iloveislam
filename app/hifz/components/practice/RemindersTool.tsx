'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSurahById } from '../../surahs';
import { dueRevision } from '../../lib/practice';
import { loadSsmState, refreshSsm, saveSsmState } from '../../lib/ssm';
import { ssmOptions } from '../../lib/ssm-page-end';
import { saveProgress } from '../../progress';
import { useT } from '../../lib/i18n';
import { Card, INK, MUTED, useProgressData } from './shared';

/* ---------------- 5. Revision reminders (in-app) ---------------- */

const REMINDER_KEY = 'ili_practice_reminder_v1';

export default function RemindersTool() {
  const t = useT();
  const data = useProgressData();
  const [enabled, setEnabled] = useState(false);
  // Sabaq/Sabqi/Manzil reconciliation (v1.12): the ONE due-today
  // number is today's Sabqi + Manzil from the SSM queue; the list
  // below stays as the peeked/mistakes detail behind it.
  const [ssmCounts, setSsmCounts] = useState<{ sabqi: number; manzil: number } | null>(null);
  useEffect(() => {
    if (!data) return;
    try {
      const result = refreshSsm(data.progress, loadSsmState(), new Date(), ssmOptions(data.mistakes));
      if (result.changed) {
        saveProgress(result.progress);
        saveSsmState(result.state);
      }
      setSsmCounts({
        sabqi: result.queue.portions.sabqi.keys.length,
        manzil: result.queue.portions.manzil.keys.length,
      });
    } catch {
      setSsmCounts(null);
    }
  }, [data]);
  const [time, setTime] = useState('19:00');
  useEffect(() => {
    try {
      const raw = localStorage.getItem(REMINDER_KEY);
      if (raw) {
        const v = JSON.parse(raw) as { enabled?: boolean; time?: string };
        setEnabled(Boolean(v.enabled));
        if (v.time) setTime(v.time);
      }
    } catch { /* defaults */ }
  }, []);
  const save = (en: boolean, timeValue: string) => {
    setEnabled(en);
    setTime(timeValue);
    try { localStorage.setItem(REMINDER_KEY, JSON.stringify({ enabled: en, time: timeValue })); } catch { /* ignore */ }
  };
  const due = useMemo(
    () => (data ? dueRevision(data.progress.ayahs, data.mistakes, new Date()) : []),
    [data],
  );
  const reasonLabel = { peeked: t('rem.reasonPeeked'), mistakes: t('rem.reasonMistakes'), stale: t('rem.reasonStale') } as const;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {ssmCounts && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words text-base font-bold" style={{ color: INK }}>{t('ssm.title')}</h2>
              <p className="mt-1 break-words text-sm" style={{ color: MUTED }}>
                {t('ssm.sabqi')} {ssmCounts.sabqi} + {t('ssm.manzil')} {ssmCounts.manzil}
                {' · '}{ssmCounts.sabqi + ssmCounts.manzil} {ssmCounts.sabqi + ssmCounts.manzil === 1 ? t('common.ayah') : t('common.ayahs')}
              </p>
            </div>
            <Link
              href="/hifz/practice?tool=daily"
              prefetch={false}
              className="press flex min-h-11 shrink-0 items-center rounded-full bg-gradient-to-r from-emerald-700 to-teal-700 px-5 text-sm font-semibold text-white shadow"
            >
              {t('ssm.start')}
            </Link>
          </div>
        </Card>
      )}
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('rem.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('rem.note')}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" role="switch" aria-checked={enabled} onClick={() => save(!enabled, time)}
          className={`press relative h-11 w-[76px] rounded-full ${enabled ? 'bg-emerald-600' : 'bg-neutral-300'}`}>
          <span className={`absolute top-1 h-9 w-9 rounded-full bg-white shadow transition-all ${enabled ? 'left-[36px]' : 'left-1'}`} />
          <span className="sr-only">{enabled ? t('rem.switchOn') : t('rem.switchOff')}</span>
        </button>
        <span className="text-sm font-semibold" style={{ color: INK }}>{enabled ? t('rem.on') : t('rem.off')}</span>
        <label className="text-xs font-semibold" style={{ color: MUTED }}>
          {t('common.timeLabel')}
          <input type="time" value={time} onChange={(e) => save(enabled, e.target.value)}
            className="ms-2 min-h-11 rounded-xl border border-hairline bg-card px-3 text-sm" style={{ color: INK }} />
        </label>
      </div>
      {enabled && ssmCounts && ssmCounts.sabqi + ssmCounts.manzil > 0 && (
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-950">
          {t('ssm.title')}: {t('ssm.sabqi')} {ssmCounts.sabqi} + {t('ssm.manzil')} {ssmCounts.manzil}.
        </p>
      )}
      {data === null ? (
        <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>
      ) : due.length === 0 ? (
        <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('rem.empty')}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-hairline">
          {due.map((d) => (
            <li key={`${d.surah}:${d.ayah}`} className="flex items-center justify-between gap-3 py-2.5">
              <span className="text-sm" style={{ color: INK }}>
                <strong>{getSurahById(d.surah)?.name} {d.surah}:{d.ayah}</strong>
                <span className="block text-xs" style={{ color: MUTED }}>
                  {reasonLabel[d.reason]}{d.daysSince < 999 ? (d.daysSince === 1 ? t('rem.daysSince') : t('rem.daysSinceMany')).replace('{n}', String(d.daysSince)) : ''}
                </span>
              </span>
              <Link href={`/hifz/recite?surah=${getSurahById(d.surah)?.slug}&ayah=${d.ayah}`}
                className="shrink-0 text-sm font-bold text-emerald-700">{t('rem.revise')}</Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
    </div>
  );
}
