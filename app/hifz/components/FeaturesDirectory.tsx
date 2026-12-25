'use client';

// app/hifz/components/FeaturesDirectory.tsx — searchable, categorised
// directory of every genuine website feature, generated from the
// central registry (lib/features-registry.ts). Used by the Dashboard
// overlay's Features tab and the public /features page. Lightweight:
// no Quran data, no mic model, no tafsir/audio is loaded here — heavy
// tools load only when their card is opened.

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useT } from '../lib/i18n';
import {
  FEATURE_CATEGORIES,
  searchFeatures,
  type FeatureCategory,
} from '../lib/features-registry';
import { FeatureChip, OutlineIcon } from './HifzShared';

/* Teacher & lessons + Recitation studio are overlay sheets, not
 * routes; they open from action cards in their categories. Lazy so
 * the directory itself stays light. */
const StudioButton = dynamic(
  () => import('./RecitationStudio').then((m) => m.StudioButton),
  { ssr: false },
);

const INK = 'var(--reader-ink, var(--t-ink))';
const MUTED = 'var(--reader-muted, var(--t-muted))';
const SEARCH_KEY = 'ili_features_search_v1';

export default function FeaturesDirectory({
  onNavigate,
  headingLevel = 1,
}: {
  onNavigate?: () => void;
  headingLevel?: 1 | 2;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Preserve the search when returning from a feature.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(SEARCH_KEY);
      if (saved) setQuery(saved);
    } catch { /* private mode */ }
  }, []);
  const updateQuery = (v: string) => {
    setQuery(v);
    try { sessionStorage.setItem(SEARCH_KEY, v); } catch { /* ignore */ }
  };

  const results = useMemo(() => searchFeatures(query, t), [query, t]);
  const byCategory = useMemo(() => {
    const map = new Map<FeatureCategory, typeof results>();
    for (const entry of results) {
      const list = map.get(entry.category) ?? [];
      list.push(entry);
      map.set(entry.category, list);
    }
    return map;
  }, [results]);

  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const showActions = query.trim() === '';

  return (
    <div>
      <Heading className="mt-4 text-[22px] font-bold leading-[1.2] tracking-[-0.02em]" style={{ color: INK }}>
        {t('feat.title')}
      </Heading>
      <p className="mt-1 text-[13px] leading-relaxed" style={{ color: MUTED }}>
        {t('feat.intro')}
      </p>

      <div className="relative mt-4">
        <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center" style={{ color: MUTED }} aria-hidden="true">
          <OutlineIcon name="search" className="h-5 w-5" />
        </span>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => updateQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') updateQuery('');
          }}
          placeholder={t('feat.searchPlaceholder')}
          aria-label={t('feat.searchPlaceholder')}
          className="min-h-[48px] w-full rounded-2xl border border-hairline bg-card ps-10 pe-11 text-[15px] outline-none focus-visible:ring-2"
          style={{ color: INK }}
        />
        {query && (
          <button
            type="button"
            aria-label={t('feat.clearSearch')}
            onClick={() => { updateQuery(''); inputRef.current?.focus(); }}
            className="dash-press absolute inset-y-0 end-1 flex w-11 items-center justify-center rounded-full text-lg"
            style={{ color: MUTED }}
          >
            ×
          </button>
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {t('feat.resultsCount').replace('{n}', String(results.length))}
      </p>

      {results.length === 0 ? (
        <div className="dash-card mt-6 px-5 py-8 text-center" style={{ borderRadius: 20 }}>
          <p className="text-[15px] font-semibold" style={{ color: INK }}>{t('feat.noResults')}</p>
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>{t('feat.noResultsHint')}</p>
          <button
            type="button"
            onClick={() => updateQuery('')}
            className="dash-press mt-4 min-h-[44px] rounded-full px-5 text-[14px] font-semibold text-white"
            style={{ backgroundImage: 'var(--cta-grad)' }}
          >
            {t('feat.clearSearch')}
          </button>
        </div>
      ) : (
        FEATURE_CATEGORIES.filter((c) => byCategory.has(c.id)).map((cat) => (
          <section key={cat.id} className="mt-6" aria-label={t(cat.key)}>
            <h3 className="dash-eyebrow">{t(cat.key)}</h3>
            <div className="mt-2 grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
              {(byCategory.get(cat.id) ?? []).map((entry) => (
                <Link
                  key={entry.id}
                  href={entry.href}
                  prefetch={false}
                  onClick={onNavigate}
                  className="dash-card dash-press flex min-h-[88px] flex-col gap-1.5 px-4 py-3.5 focus-visible:outline-2"
                  style={{ borderRadius: 18 }}
                >
                  <span className="flex items-center justify-between gap-2">
                    <FeatureChip icon={entry.icon} tone={entry.tone} />
                    <OutlineIcon name="chevron" className="h-4 w-4 shrink-0 opacity-60 rtl:-scale-x-100" />
                  </span>
                  <span className="text-[15px] font-semibold leading-snug" style={{ color: INK }}>
                    {t(entry.titleKey)}
                  </span>
                  <span className="text-[12.5px] leading-snug" style={{ color: MUTED }}>
                    {t(entry.descKey)}
                  </span>
                </Link>
              ))}
              {showActions && cat.id === 'recitation' && (
                <div className="dash-card flex min-h-[88px] flex-col gap-1.5 px-4 py-3.5" style={{ borderRadius: 18 }}>
                  <FeatureChip icon="mic" tone="violet" />
                  <span className="text-[15px] font-semibold leading-snug" style={{ color: INK }}>{t('studio.coach')}</span>
                  <StudioButton label={`${t('studio.coach')} ›`} />
                  <span className="text-[12.5px] leading-snug" style={{ color: MUTED }}>{t('feat.desc.studio')}</span>
                </div>
              )}
              {showActions && cat.id === 'community' && (
                <div className="dash-card flex min-h-[88px] flex-col gap-1.5 px-4 py-3.5" style={{ borderRadius: 18 }}>
                  <FeatureChip icon="book" tone="gold" />
                  <span className="text-[15px] font-semibold leading-snug" style={{ color: INK }}>{t('lesson.title')}</span>
                  <StudioButton initialTab="lessons" label={`${t('lesson.title')} ›`} />
                  <span className="text-[12.5px] leading-snug" style={{ color: MUTED }}>{t('feat.desc.lessons')}</span>
                </div>
              )}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
