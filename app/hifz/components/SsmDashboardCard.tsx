'use client';

/**
 * SsmDashboardCard — "Today's Hifz" (Sabaq/Sabqi/Manzil) at the top
 * of the Dashboard tab (v1.12). Reads the same queue the Daily Hifz
 * screen runs (lib/ssm.ts refreshSsm: snapshot today, complete any
 * portion already recited clean today, credit goals/cursor once)
 * and links to /hifz/practice?tool=daily. Loaded via next/dynamic
 * from ReaderDashboard so the reader bundle stays light.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loadMistakes, loadProgress, saveProgress } from '../progress';
import {
  PORTION_KINDS,
  loadSsmState,
  refreshSsm,
  saveSsmState,
  type DailyQueue,
  type PortionKind,
} from '../lib/ssm';
import { portionRangeLabel, ssmOptions } from '../lib/ssm-page-end';
import { useT } from '../lib/i18n';

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

const PORTION_META: Record<PortionKind, { nameKey: string; subKey: string }> = {
  sabaq: { nameKey: 'ssm.sabaq', subKey: 'ssm.sabaqSub' },
  sabqi: { nameKey: 'ssm.sabqi', subKey: 'ssm.sabqiSub' },
  manzil: { nameKey: 'ssm.manzil', subKey: 'ssm.manzilSub' },
};

export default function SsmDashboardCard({ onFeatureTap }: { onFeatureTap?: () => void }) {
  const t = useT();
  const [queue, setQueue] = useState<DailyQueue | null>(null);

  useEffect(() => {
    try {
      const result = refreshSsm(
        loadProgress(),
        loadSsmState(),
        new Date(),
        ssmOptions(loadMistakes()),
      );
      if (result.changed) {
        saveProgress(result.progress);
        saveSsmState(result.state);
      }
      setQueue(result.queue);
    } catch {
      setQueue(null);
    }
  }, []);

  const ayahWord = (n: number) => (n === 1 ? t('common.ayah') : t('common.ayahs'));
  const emptyText = (kind: PortionKind): string => {
    const portion = queue?.portions[kind];
    switch (portion?.state) {
      case 'paused': return t('ssm.paused');
      case 'review-day': return t('ssm.reviewDay');
      case 'complete': return t('ssm.completeAll');
      case 'skipped': return t('ssm.skipped');
      default:
        return kind === 'sabqi' ? t('ssm.emptySabqi') : t('ssm.emptyManzil');
    }
  };
  const allDone =
    queue !== null &&
    queue.activePortions > 0 &&
    !PORTION_KINDS.some((k) => {
      const p = queue.portions[k];
      return p.keys.length > 0 && p.state !== 'done' && p.state !== 'skipped';
    });

  return (
    <section
      aria-label={t('ssm.title')}
      className="dash-card mt-4 min-w-0 p-4"
      style={{ borderRadius: 20 }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-words text-[17px] font-bold leading-snug" style={{ color: INK }}>
            {t('ssm.title')}
          </h2>
          <p className="mt-0.5 break-words text-[13px] leading-relaxed" style={{ color: MUTED }}>
            {t('ssm.subtitle')}
          </p>
        </div>
        {queue && queue.totalAyahs > 0 && (
          <span
            className="flex min-h-11 shrink-0 items-center rounded-full px-3 text-[13px] font-bold" style={{ backgroundColor: 'var(--reader-mint)', color: 'var(--t-accent-text)' }}
            aria-label={t('ssm.cleanOf')
              .replace('{clean}', String(queue.cleanAyahs))
              .replace('{total}', String(queue.totalAyahs))}
          >
            {queue.cleanAyahs}/{queue.totalAyahs}
          </span>
        )}
      </div>

      {queue === null ? (
        <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('ssm.loading')}</p>
      ) : (
        <>
          <ul className="mt-3 flex flex-col gap-2">
            {PORTION_KINDS.map((kind) => {
              const portion = queue.portions[kind];
              return (
                <li
                  key={kind}
                  className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-hairline px-3 py-2"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                      portion.state === 'done' ? 'text-white' : ''
                    }`}
                    style={portion.state === 'done' ? { backgroundColor: 'var(--t-accent-text)' } : { backgroundColor: 'var(--t-chip-bg)', color: MUTED }}
                  >
                    {portion.state === 'done' ? '✓' : portion.keys.length || '–'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[15px] font-bold leading-snug" style={{ color: INK }}>
                      {t(PORTION_META[kind].nameKey)}
                      <span className="font-semibold" style={{ color: MUTED }}>
                        {' · '}{t(PORTION_META[kind].subKey)}
                      </span>
                    </span>
                    <span className="block break-words text-[13px] leading-relaxed" style={{ color: MUTED }}>
                      {portion.keys.length > 0
                        ? `${portionRangeLabel(portion.keys)} · ${portion.keys.length} ${ayahWord(portion.keys.length)} · ${portion.cleanKeys.length}/${portion.keys.length}`
                        : emptyText(kind)}
                    </span>
                  </span>
                  {portion.state === 'done' && (
                    <span className="shrink-0 text-[13px] font-bold" style={{ color: 'var(--t-accent-text)' }}>{t('ssm.done')}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {queue.backfillMemorised > 0 && queue.portions.sabqi.keys.length === 0 && (
            <p className="mt-2 break-words text-[13px] leading-relaxed" style={{ color: MUTED }}>
              {t('ssm.backfill')}
            </p>
          )}
          {allDone ? (
            <p className="mt-3 break-words rounded-xl p-3 text-sm font-bold" style={{ backgroundColor: 'var(--reader-mint)', color: 'var(--t-accent-text)' }}>
              {t('ssm.dayDone')}
            </p>
          ) : (
            <Link
              href="/hifz/practice?tool=daily"
              prefetch={false}
              onClick={onFeatureTap}
              className="dash-press mt-3 flex min-h-[50px] w-full items-center justify-center rounded-full px-5 py-2 text-center text-[15px] font-bold leading-snug text-white shadow" style={{ backgroundImage: 'var(--cta-grad)' }}
            >
              {t('ssm.start')}
            </Link>
          )}
        </>
      )}
    </section>
  );
}
