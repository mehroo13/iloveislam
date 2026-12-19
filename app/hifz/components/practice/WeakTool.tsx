'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { getSurahById } from '../../surahs';
import { weakWords } from '../../lib/practice';
import { excludeDisputedWords, readDisputedAyahKeys, readDisputedWordKeys } from '../../lib/ai-feedback';
import { Card, INK, MUTED, useProgressData } from './shared';
import { useT } from '../../lib/i18n';

export default function WeakTool() {
  const t = useT();
  const data = useProgressData();
  // v1.34: ayahs reported as recognition issues leave weak practice
  // (mistake history itself is preserved, only recommendations change).
  // v1.35 scope: a WHOLE-AYAH report hides the ayah's words here; a
  // WORD report hides only that word — the ayah's other weak words
  // stay (excludeDisputedWords, lib/ai-feedback.ts).
  const weak = useMemo(() => {
    if (!data) return [];
    const disputed = readDisputedAyahKeys();
    const list = weakWords(data.mistakes, 40).filter((w) => !disputed.has(`${w.surah}:${w.ayah}`));
    return excludeDisputedWords(list, readDisputedWordKeys()).slice(0, 20);
  }, [data]);
  const drillHref = `/hifz/recite?drill=${weak.slice(0, 10).map((w) => `${w.surah}:${w.ayah}:${w.wordIndex ?? ''}`).join(',')}`;
  return (
    <Card>
      <h2 className="text-base font-bold" style={{ color: INK }}>{t('weak.title')}</h2>
      <p className="mt-1 text-sm" style={{ color: MUTED }}>
        {t('weak.note')}
      </p>
      {data === null ? (
        <p className="mt-3 text-sm" style={{ color: MUTED }}>{t('common.loading')}</p>
      ) : weak.length === 0 ? (
        <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('weak.empty')}
        </p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-hairline">
            {weak.map((w) => (
              <li key={`${w.surah}:${w.ayah}:${w.wordIndex ?? w.word}`} className="flex items-center justify-between gap-3 py-2.5">
                <span>
                  <span dir="rtl" lang="ar" className="font-arabic text-xl" style={{ color: INK }}>{w.word}</span>
                  <span className="ms-2 text-xs" style={{ color: MUTED }}>
                    {getSurahById(w.surah)?.name} {w.surah}:{w.ayah}
                  </span>
                </span>
                <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700">
                  {t('weak.missed').replace('{n}', String(w.misses))}
                </span>
              </li>
            ))}
          </ul>
          <Link href={drillHref}
            className="press mt-3 inline-flex min-h-11 items-center rounded-full bg-gradient-to-r from-emerald-700 to-teal-700 px-5 text-sm font-semibold text-white shadow">
            {t('weak.drill').replace('{n}', String(Math.min(10, weak.length)))}
          </Link>
        </>
      )}
    </Card>
  );
}

/* ---------------- 3. Mistake map ---------------- */
