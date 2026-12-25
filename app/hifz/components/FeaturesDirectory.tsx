'use client';

// app/hifz/components/FeaturesDirectory.tsx — searchable, categorised
// directory generated entirely from the central registry
// (lib/features-registry.ts): cards, category filters, search
// results and the displayed count share one source, so they cannot
// disagree. Used by the Dashboard Features tab and /features.
// Lightweight: no Quran data, mic model, tafsir or audio loads here.

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { tPlural, useT, useUiLocale } from '../lib/i18n';
import {
  FEATURE_CATEGORIES,
  searchFeatures,
  type FeatureCategory,
} from '../lib/features-registry';
import { FeatureChip, OutlineIcon } from './HifzShared';

const INK = 'var(--reader-ink, var(--t-ink))';
const MUTED = 'var(--reader-muted, var(--t-muted))';
const SEARCH_KEY = 'ili_features_search_v1';
const CAT_KEY = 'ili_features_category_v1';
const SCROLL_KEY = 'ili_features_scroll_v1';

type Filter = 'all' | FeatureCategory;

export default function FeaturesDirectory({
  onNavigate,
  onOpenMushaf,
  headingLevel = 1,
}: {
  onNavigate?: () => void;
  /** When the directory sits over the reader (Dashboard overlay),
   *  the Mushaf card reveals that same reader in place — no route
   *  change, no unmount, no position/model reset. Absent on
   *  /features, where the card links to /hifz/mushaf (same reader). */
  onOpenMushaf?: () => void;
  headingLevel?: 1 | 2;
}) {
  const t = useT();
  const locale = useUiLocale();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Restore search + category + scroll when returning from a feature.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(SEARCH_KEY);
      if (saved) setQuery(saved);
      const cat = sessionStorage.getItem(CAT_KEY);
      if (cat === 'all' || FEATURE_CATEGORIES.some((c) => c.id === cat)) {
        setFilter(cat as Filter);
      }
      const y = Number(sessionStorage.getItem(SCROLL_KEY) ?? '');
      if (y > 0 && headingLevel === 1) {
        requestAnimationFrame(() => window.scrollTo(0, y));
      }
    } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateQuery = (v: string) => {
    setQuery(v);
    try { sessionStorage.setItem(SEARCH_KEY, v); } catch { /* ignore */ }
  };
  const updateFilter = (v: Filter) => {
    setFilter(v);
    try { sessionStorage.setItem(CAT_KEY, v); } catch { /* ignore */ }
  };
  const handleNavigate = () => {
    try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch { /* ignore */ }
    onNavigate?.();
  };
  const handleCard = (id: string) => (e: React.MouseEvent) => {
    if (id === 'mushaf' && onOpenMushaf && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
      e.preventDefault();
      handleNavigate();
      onOpenMushaf();
      return;
    }
    handleNavigate();
  };

  const results = useMemo(() => {
    const found = searchFeatures(query, t);
    return filter === 'all' ? found : found.filter((e) => e.category === filter);
  }, [query, filter, t]);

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
  const CategoryHeading = headingLevel === 1 ? 'h2' : 'h3';

  return (
    <div ref={rootRef} className="feat-dir">
      <Heading className="mt-4 text-[22px] font-bold leading-[1.2] tracking-[-0.02em]" style={{ color: INK }}>
        {t('feat.title')}
      </Heading>
      <p className="mt-1 text-[13px] leading-relaxed" style={{ color: MUTED }}>
        {t('feat.intro')}
      </p>

      <div
        className="sticky top-0 z-10 -mx-1 px-1 pb-2 pt-3"
        style={{ background: 'var(--reader-bg, var(--t-page, transparent))' }}
      >
        <div className="relative">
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
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                rootRef.current?.querySelector<HTMLElement>('[data-feature-card]')?.focus();
              }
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
              className="dash-press absolute inset-y-0 end-1 flex min-h-[44px] w-11 items-center justify-center rounded-full text-lg"
              style={{ color: MUTED }}
            >
              ×
            </button>
          )}
        </div>

        <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label={t('feat.filterLabel')}>
          {([{ id: 'all' as Filter, key: 'feat.filter.all' },
            ...FEATURE_CATEGORIES.map((c) => ({ id: c.id as Filter, key: c.filterKey }))]).map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={filter === c.id}
              onClick={() => updateFilter(c.id)}
              className={`dash-press flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-[13px] font-semibold ${filter === c.id ? 'text-white' : 'border border-hairline bg-card'}`}
              style={filter === c.id ? { backgroundImage: 'var(--cta-grad)' } : { color: INK }}
            >
              {t(c.key)}
            </button>
          ))}
        </div>

        <p className="mt-1 text-[12.5px] font-medium" style={{ color: MUTED }} role="status" aria-live="polite">
          {tPlural('feat.resultsCount', results.length, locale)}
        </p>
      </div>

      {results.length === 0 ? (
        <div className="dash-card mt-6 px-5 py-8 text-center" style={{ borderRadius: 20 }}>
          <p className="text-[15px] font-semibold" style={{ color: INK }}>{t('feat.noResults')}</p>
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>{t('feat.noResultsHint')}</p>
          <button
            type="button"
            onClick={() => { updateQuery(''); updateFilter('all'); inputRef.current?.focus(); }}
            className="dash-press mt-4 min-h-[44px] rounded-full px-5 text-[14px] font-semibold text-white"
            style={{ backgroundImage: 'var(--cta-grad)' }}
          >
            {t('feat.clearSearch')}
          </button>
        </div>
      ) : query.trim() !== '' ? (
        /* Searching: one flat ranked list — exact matches first,
           never buried under an earlier category. */
        <div className="feat-grid mt-4">
          {results.map((entry) => (
            <Link
              key={entry.id}
              href={entry.href}
              prefetch={false}
              data-feature-card={entry.id}
              onClick={handleCard(entry.id)}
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
        </div>
      ) : (
        FEATURE_CATEGORIES.filter((c) => byCategory.has(c.id)).map((cat) => (
          <section key={cat.id} className="mt-6" aria-label={t(cat.key)}>
            <CategoryHeading className="dash-eyebrow">{t(cat.key)}</CategoryHeading>
            <div className="feat-grid mt-2">
              {(byCategory.get(cat.id) ?? []).map((entry) => (
                <Link
                  key={entry.id}
                  href={entry.href}
                  prefetch={false}
                  data-feature-card={entry.id}
                  onClick={handleCard(entry.id)}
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
            </div>
          </section>
        ))
      )}
    </div>
  );
}
