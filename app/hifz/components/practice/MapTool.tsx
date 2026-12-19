'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ALL_SURAHS, getSurahById } from '../../surahs';
import { JUZ_PAGES } from '../../juz';
import { surahStrengthMap } from '../../lib/practice';
import { Card, INK, MUTED, useProgressData } from './shared';
import { useT } from '../../lib/i18n';

const BAND_STYLE: Record<string, { bg: string; labelKey: string }> = {
  none: { bg: '#E8ECE9', labelKey: 'map.band.none' },
  started: { bg: '#FDE68A', labelKey: 'map.band.started' },
  learning: { bg: '#6EE7B7', labelKey: 'map.band.learning' },
  strong: { bg: '#047857', labelKey: 'map.band.strong' },
  weak: { bg: '#BE123C', labelKey: 'map.band.weak' },
};

export default function MapTool() {
  const t = useT();
  const data = useProgressData();
  const [view, setView] = useState<'surah' | 'juz'>('surah');
  const [selected, setSelected] = useState<number | null>(null);
  const map = useMemo(
    () => (data ? surahStrengthMap(data.progress.ayahs, data.mistakes, ALL_SURAHS.map((s) => s.ayahCount)) : []),
    [data],
  );
  const juzRows = useMemo(() => {
    if (!data) return [];
    return JUZ_PAGES.map((j) => {
      let memorised = 0;
      let learning = 0;
      for (const seg of j.segments) {
        for (let a = seg.fromAyah; a <= seg.toAyah; a++) {
          const rec = data.progress.ayahs[`${seg.surahId}:${a}`];
          if (rec?.status === 'memorised') memorised++;
          else if (rec?.status === 'learning') learning++;
        }
      }
      const ratio = j.totalAyahs ? memorised / j.totalAyahs : 0;
      const band = ratio >= 0.8 ? 'strong' : memorised + learning > 0 ? 'learning' : 'none';
      return { n: j.n, name: j.name, total: j.totalAyahs, memorised, learning, band };
    });
  }, [data]);
  const sel = selected ? map[selected - 1] : null;
  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('map.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('map.note')}
      </p>
      <div className="mt-3 flex gap-2" role="tablist" aria-label={t('map.viewAria')}>
        {(['surah', 'juz'] as const).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`press min-h-11 rounded-full px-4 text-sm font-semibold ${view === v ? 'bg-emerald-700 text-white' : 'border border-hairline'}`}
            style={view === v ? undefined : { color: INK }}>
            {v === 'surah' ? t('map.bySurah') : t('map.byJuz')}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold" style={{ color: MUTED }}>
        {Object.values(BAND_STYLE).map((b) => (
          <span key={b.labelKey} className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded" style={{ background: b.bg }} /> {t(b.labelKey)}
          </span>
        ))}
      </div>
      {data === null ? (
        <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>
      ) : view === 'surah' ? (
        <>
          <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-8">
            {map.map((row) => (
              <button key={row.surah} type="button" onClick={() => setSelected(row.surah)}
                aria-label={t('map.surahAria').replace('{n}', String(row.surah)).replace('{name}', getSurahById(row.surah)?.name ?? '').replace('{band}', t(BAND_STYLE[row.band].labelKey)).replace('{mem}', String(row.memorised)).replace('{total}', String(row.totalAyahs)).replace('{mistakes}', String(row.mistakes))}
                className="press flex min-h-11 flex-col items-center justify-center rounded-lg text-xs font-bold"
                style={{
                  background: BAND_STYLE[row.band].bg,
                  color: row.band === 'strong' || row.band === 'weak' ? '#fff' : INK,
                  outline: selected === row.surah ? '2px solid #B45309' : undefined,
                }}>
                {row.surah}
              </button>
            ))}
          </div>
          {sel && (
            <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950">
              <strong>{sel.surah}. {getSurahById(sel.surah)?.name}</strong> — {t(BAND_STYLE[sel.band].labelKey)}.{' '}
              {t('map.selNote').replace('{mem}', String(sel.memorised)).replace('{total}', String(sel.totalAyahs)).replace('{learning}', String(sel.learning)).replace('{mistakes}', String(sel.mistakes))}{' '}
              <Link className="font-bold underline" href={`/hifz/recite?surah=${getSurahById(sel.surah)?.slug}&ayah=1`}>
                {t('map.practiseIt')}
              </Link>
            </p>
          )}
        </>
      ) : (
        <ul className="mt-3 divide-y divide-hairline">
          {juzRows.map((j) => (
            <li key={j.n} className="flex items-center gap-3 py-2.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold"
                style={{ background: BAND_STYLE[j.band].bg, color: j.band === 'strong' ? '#fff' : INK }}>{j.n}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold" style={{ color: INK }}>{t('map.juzRow').replace('{n}', String(j.n)).replace('{name}', j.name)}</span>
                <span className="block text-xs" style={{ color: MUTED }}>{t('map.juzMeta').replace('{mem}', String(j.memorised)).replace('{total}', String(j.total)).replace('{learning}', String(j.learning))}</span>
              </span>
              <Link href={`/hifz/juz/${j.n}`} className="text-sm font-bold text-emerald-700">{t('common.open')}</Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
