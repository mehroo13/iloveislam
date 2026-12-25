// app/hifz/components/MushafTypeScreen.tsx — the "Mushaf Type"
// full-screen screen (fourth refinement, 2026-11-25; made real,
// 2026-11-25). Opens from the "MUSHAF LAYOUT AND FONT" row in the
// Mushaf Layout sheet. Layout follows Mehran's Tarteel reference
// screenshot (image-46c661cd): circular back button + "Mushaf Type"
// title, "BOOK SETTINGS" + info icon, a description line,
// horizontally swipeable cards each with title, preview, description
// and "15 Lines / N pages", and a "Show Tajweed Colors" toggle row
// at the bottom. Our own wording and branding throughout — no
// Tarteel logo, name, artwork or exact text; the edition names are
// factual.
//
// The previews are REAL and DISTINCT: each card previews ITS OWN
// edition's data on a page where the editions DIFFER (page 208,
// the start of Surah Yunus — 1405's second text line ends at
// 10:2:14, 1421's at 10:2:13, 1441's first text line already holds
// 10:2:4 where 1421 holds only up to 10:2:3, and Indo-Pak's first
// line holds up to 10:2:5 in the Indo-Pak script; verified
// 2026-11-25 from the layout maps + the live API), fetched from
// the edition-aware reader-page API route and rendered in the
// edition's own script (the shared EditionPreview from
// BookSettings) — never placeholder art, and never page 1, which
// is identical in every Madani edition. There are no notes or
// disclaimers on the cards: every edition renders its own real
// layout (see lib/mushaf-edition.ts).
//
// Selection is real and persisted (the `mushafEdition` setting); the
// parent applies it to the reader at once. The Tajweed toggle writes
// the existing `tajweedColors` setting and the parent applies it to
// the reader at once.
'use client';

import { afterPaint } from '../lib/after-paint';
import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { TAJWEED_GUIDE } from './tajweed-colours';
import type { MushafVerse } from '../lib/fetch';
import { MUSHAF_EDITIONS, type MushafEdition, type MushafEditionId } from '../lib/mushaf-edition';
import { useT } from '../lib/i18n';
import { EditionPreview } from './BookSettings';
import MushafPacks from './MushafPacks';
import { fetchReaderPageCached } from '../lib/reader-page-cache';
/* v1.7 (item 38/G10): shared modal focus (trap + initial focus +
   restoration). */
import { useModalFocus } from './SharedSheets';

function IconBack() {
  return (
    /* v1.7 (item 13c): the stroke was hardcoded #111827, which on the
       dark-mode button background #122019 is 1.05:1 — invisible.
       currentColor inherits the button's ink (body colour, theme-aware
       in every theme: #1C2420 on white, #E8F5EE on #122019). */
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}
function IconInfo() {
  return (
    /* v1.7 (item 13c): was hardcoded #9CA3AF (2.54:1 on white in
       light mode). currentColor inherits the surrounding ink. */
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" strokeLinecap="round" />
      <circle cx="12" cy="7.5" r="0.5" fill="currentColor" />
    </svg>
  );
}

export default function MushafTypeScreen({
  open,
  onClose,
  edition,
  onSelect,
  tajweedOn,
  onToggleTajweed,
}: {
  open: boolean;
  onClose: () => void;
  edition: MushafEditionId;
  onSelect: (id: MushafEditionId) => void;
  tajweedOn: boolean;
  onToggleTajweed: (v: boolean) => void;
}) {
  const t = useT();
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  /* v1.7 (item 38/G10): focus trap + initial focus + restoration.
     Called before the `if (!rendered) return null` below. */
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(panelRef, open);
  /* One preview per edition: the edition's own page data on its
   * preview page (a page where the editions differ), fetched from
   * the edition-aware reader-page route. `failed` marks the
   * editions whose preview could not load (the card then shows the
   * Bismillah fallback instead of a blank). */
  const [previews, setPreviews] = useState<Partial<Record<MushafEditionId, MushafVerse[]>>>({});
  const [failed, setFailed] = useState<Partial<Record<MushafEditionId, boolean>>>({});
  const carouselRef = useRef<HTMLDivElement | null>(null);

  // Mount / fade lifecycle, like the Settings screen.
  useEffect(() => {
    if (open) {
      setRendered(true);
      return afterPaint(() => setShown(true));
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 200);
    return () => window.clearTimeout(timer);
  }, [open ]);

  // Reuse a preview on reopen. Commit a single group of ready cards per
  // animation frame instead of repainting the carousel on every response.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let frame = 0;
    let loaded: Partial<Record<MushafEditionId, MushafVerse[]>> = {};
    const flush = () => {
      frame = 0;
      const batch = loaded;
      loaded = {};
      setPreviews(p => ({...p,...batch}));
    };
    for (const ed of MUSHAF_EDITIONS) {
      if (previews[ed.id]?.length) continue;
      void fetchReaderPageCached(ed.previewPage, ed.id).then(d => {
        if (cancelled) return;
        if (!d.verses.length) throw new Error('No verses');
        loaded[ed.id] = d.verses;
        if (!frame) frame = requestAnimationFrame(flush);
      }).catch(() => {
        if (!cancelled) setFailed(f => ({...f,[ed.id]:true}));
      });
    }
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [open]);

  const priorSelection = useRef<MushafEditionId | null>(null);
  useLayoutEffect(() => {
    if (!open || !rendered) { priorSelection.current = null; return; }
    const el = carouselRef.current;
    const card = el?.querySelector<HTMLElement>(`[data-mushaf-type="${edition}"]`);
    if (!el || !card) return;
    const previous = priorSelection.current;
    priorSelection.current = edition;
    const centre = (animate:boolean) => {
      const a = el.getBoundingClientRect(), b = card.getBoundingClientRect();
      const shift = (b.left + b.right - a.left - a.right) / 2;
      if (Math.abs(shift) < 1) return;
      el.scrollBy({left:shift,behavior:animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant'});
    };
    centre(previous !== null && previous !== edition);
    const resize = () => centre(false);
    window.addEventListener('resize',resize);
    return () => window.removeEventListener('resize',resize);
  }, [edition, open, rendered]);

  if (!rendered) return null;

  return (
    <div
      ref={panelRef}
      data-mushaf-type-screen
      className="absolute inset-0 z-[70] flex flex-col transition-opacity duration-200"
      style={{ backgroundColor: 'var(--reader-bg)', opacity: shown ? 1 : 0 }}
      role="dialog"
      aria-label={t('rb.mushafType.title')}
    >
      {/* Header: back button + title, like the Settings screen. */}
      <div className="safe-pt-4 safe-px-4 flex items-center gap-3 px-4">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('rb.mushafType.back')}
          className="hit-48-40 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-[#E8EAED]"
        >
          <IconBack />
        </button>
        <h1 className="text-[22px] font-bold leading-tight text-[#111827]">{t('rb.mushafType.title')}</h1>
      </div>

      <div className="safe-pb-8 flex-1 overflow-y-auto px-4 pt-4">
        {/* BOOK SETTINGS label + description (our own words). */}
        <div className="flex items-center gap-2">
          <p className="text-[15px] font-extrabold uppercase tracking-wide text-[#111827]">
            {t('rb.mushafType.bookSettings')}
          </p>
          <IconInfo />
        </div>
        <p className="pt-1 text-[14px] leading-snug text-[#6B7280]">{t('rb.mushafType.choose')}</p>

        {/* Swipeable edition cards (horizontal scroll-snap, next card
            peeking) — the same pattern as BookSettings. */}
        <div
          ref={carouselRef}
          className="mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2"
          role="group"
          aria-label={t('rb.mushafType.edition')}
        >
          {MUSHAF_EDITIONS.map((ed: MushafEdition) => {
            const selected = edition === ed.id;
            return (
              <article
                key={ed.id}
                data-mushaf-type={ed.id}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={`${ed.name} — ${selected ? t('rb.book.selected') : t('rb.book.select')}`}
                onClick={() => onSelect(ed.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(ed.id);
                  }
                }}
                className="w-[82%] shrink-0 cursor-pointer snap-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D] sm:w-[340px]"
              >
                <h3 className="pb-2 text-center text-base font-bold text-[#111827]">{ed.name}</h3>
                <div
                  className={`relative rounded-xl border-2 bg-white p-2 ${
                    selected ? 'border-[#57D798]' : 'border-[#E8EAED]'
                  }`}
                >
                  <EditionPreview
                    script={ed.script}
                    edition={ed.id}
                    page={ed.previewPage}
                    verses={previews[ed.id] ?? null}
                    failed={!previews[ed.id]?.length && !!failed[ed.id]}
                    tajweedOn={tajweedOn}
                  />
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#57D798] text-[#102E26] shadow ring-2 ring-white"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        className="h-5 w-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </span>
                  )}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">{t(ed.descKey)}</p>
                <p className="mt-1.5 text-sm text-[#111827]">
                  <span className="font-bold">{t(ed.linesKey)}</span>{' '}
                  {t('rb.mushafType.ofPages').replace('{n}', String(ed.totalPages))}
                </p>
              </article>
            );
          })}
        </div>

        {/* Show Tajweed Colors — the real `tajweedColors` setting. */}
        <div className="mt-5 flex items-center justify-between gap-4 rounded-2xl border border-[#E8EAED] bg-white px-4 py-3">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="font-quran shrink-0 text-2xl leading-none text-[#15803D]">
              ج
            </span>
            <p className="text-sm font-semibold text-[#111827]">{t('rb.book.showTajweed')}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={tajweedOn}
            aria-label={t('rb.book.showTajweed')}
            onClick={() => onToggleTajweed(!tajweedOn)}
            className={`ili-switch relative h-7 w-12 shrink-0 rounded-full transition-colors ${
              tajweedOn ? 'bg-[#57D798]' : 'bg-[#72827a]'
            }`}
          >
            <span
              className={`absolute top-0.5 h-6 w-6 rounded-full toggle-knob shadow transition-all ${
                tajweedOn ? 'start-[22px]' : 'start-0.5'
              }`}
            />
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#6B7280]">{t('rb.book.tajweedHint')}</p>
        <details className="ili-colour-key" data-tajweed-guide>
          <summary>{t('sheet.tajweedTitle')}</summary>
          <p>{t('sheet.tajweedColoursNote')}</p>
          {TAJWEED_GUIDE.map(g => (
            <details key={g.cls}>
              <summary><span aria-hidden="true" className={g.cls} />{t(g.nameKey)}</summary>
              <p dir="auto">{t(g.noteKey)}</p>
            </details>
          ))}
        </details>
        <MushafPacks />
      </div>
    </div>
  );
}
