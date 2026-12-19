// app/hifz/components/BookSettings.tsx — Book Settings: mushaf edition
// picker + tajweed-colours toggle (Setup screen layout matching the
// reference screenshots, our own wording and branding — no copied logo,
// name or text).
//
// THE TWO CHOICES: script family only — Madani (Uthmani) or
// Indo-Pak (Nastaleeq). The six real editions (Madani
// 1405/1421/1441, Indo-Pak Qudratullah 15, Taj 13/16) live in the
// Mushaf Type screen (lib/mushaf-edition.ts). v1.24: choosing a
// family never overrides a specific edition already chosen in
// that family; switching family lands on its 15-line print.
//
// The preview on each card is the real printed page 1 through the
// v1.15 fixed-layout engine, scaled as a whole to the card — never
// placeholder text, and no gold frame: the card is a plain white
// page, like the reference.
// Used both as onboarding step 4 and standalone at /hifz/setup (where
// Continue returns to Settings).
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BISMILLAH } from '../../quran/lib';
import { fetchMushafPage, type MushafVerse } from '../lib/fetch';
import { getScriptPref, setScriptPref, type QuranScript } from '../lib/script';
import { loadSettings, saveSettings } from '../progress';
import { useT } from '../lib/i18n';
import MushafFixedPage, { ScaledFixedPage } from './MushafFixedPage';
import { mushafDesignSpec, mushafDesignSpecFor } from '../lib/mushaf-fixed-layout';
import { editionFromSettings, linesPerPageForEdition, scriptForEdition, type MushafEditionId } from '../lib/mushaf-edition';

interface Edition {
  id: QuranScript;
  name: string;
  description: string;
  /** Real page count of this script's 15-line print. */
  pages: number;
}

const EDITIONS: Edition[] = [
  {
    id: 'uthmani',
    name: 'Madani Mushaf',
    description: 'rb.book.edUthmaniDesc',
    pages: 604,
  },
  {
    id: 'indopak',
    name: 'Indo-Pak Script',
    description: 'rb.book.edIndopakDesc',
    pages: 610,
  },
];

/** Edition preview (v1.15): the FULL printed page through the
 *  fixed-layout engine, scaled as a whole to the card. While the page
 *  loads, skeleton bars; if the fetch fails, the Bismillah (real text)
 *  instead of a blank or invented preview. Exported for the Mushaf
 *  Type screen, which shows the same real previews for its options. */
export function EditionPreview({
  script,
  edition,
  page = 1,
  verses,
  failed,
  tajweedOn,
}: {
  script: QuranScript;
  /** Exact print when known (Mushaf Type cards); Book Settings cards
   *  know only the script and use its 15-line geometry. */
  edition?: MushafEditionId;
  page?: number;
  verses: MushafVerse[] | null;
  failed: boolean;
  tajweedOn: boolean;
}) {
  const spec = edition ? mushafDesignSpec(edition) : mushafDesignSpecFor(script, 15);
  const fontClass = script === 'uthmani' ? 'font-mushaf-madani' : 'font-mushaf-indopak';
  if (verses === null && !failed) {
    return (
      <div className="space-y-2 bg-white px-2 py-3" aria-hidden="true" data-edition-preview>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-4 rounded bg-[#EFEFEF]" />
        ))}
      </div>
    );
  }
  if (failed || !verses || verses.length === 0) {
    return (
      <div dir="rtl" lang="ar" translate="no" className="bg-white px-2 py-6 text-center" data-edition-preview>
        <p className={`${fontClass} text-[22px] leading-relaxed text-[#111827]`}>{BISMILLAH}</p>
      </div>
    );
  }
  // v1.15: the FULL printed page through the fixed-layout engine,
  // scaled as a whole to the card — never the first 8 lines re-wrapped
  // at container width.
  return (
    <div className="bg-white" data-edition-preview>
      <ScaledFixedPage spec={spec}>
        <MushafFixedPage
          page={page}
          verses={verses}
          spec={spec}
          tajweedOn={tajweedOn}
        />
      </ScaledFixedPage>
    </div>
  );
}

export default function BookSettings({
  onContinue,
  continueHref,
}: {
  /** Called when Continue is tapped (onboarding: finish onboarding). */
  onContinue?: () => void;
  /** If set, Continue navigates here instead (standalone /hifz/setup). */
  continueHref?: string;
}) {
  const [script, setScript] = useState<QuranScript>('uthmani');
  const [tajweed, setTajweed] = useState(true);
  const [verses, setVerses] = useState<MushafVerse[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const t = useT();
  // Horizontal edition carousel — scrolled so the selected card is
  // fully visible (see the scroll effect below).
  const carouselRef = useRef<HTMLDivElement | null>(null);
  // True once the stored script preference has loaded: the scroll
  // must wait for it, or it would scroll to the initial 'uthmani'
  // state before the real preference is known.
  const [prefLoaded, setPrefLoaded] = useState(false);

  useEffect(() => {
    setScript(getScriptPref());
    setPrefLoaded(true);
    try {
      setTajweed(loadSettings().tajweedColors ?? false);
    } catch {
      /* storage unavailable — default on */
    }
    let cancelled = false;
    void fetchMushafPage(1)
      .then((v) => {
        if (cancelled) return;
        if (v.length > 0) setVerses(v);
        else setLoadFailed(true);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the selected edition fully visible: the stored script default
  // (Indo-Pak) is the SECOND card, so on first paint the green border /
  // check would sit on a half-off-screen card while Madani shows first.
  // Scroll the selected card into view once the stored preference has
  // loaded, and again whenever the selection changes. The default and
  // the card order are unchanged — only the scroll position moves.
  useEffect(() => {
    if (!prefLoaded) return;
    carouselRef.current
      ?.querySelector(`[data-edition="${script}"]`)
      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [script, prefLoaded]);

  const choose = (id: QuranScript) => {
    setScript(id);
    setScriptPref(id);
    // v1.24 consolidation: this two-script picker must not override
    // a specific edition chosen in Mushaf Type. Same family: keep
    // the exact edition (1421/1441, Taj 13/16). Switching family:
    // land on that family's 15-line print and clear any stale
    // lines choice, so editionFromSettings cannot resurrect it.
    try {
      const settings = loadSettings();
      const current = editionFromSettings(settings, getScriptPref());
      if (scriptForEdition(current) !== id) {
        const target: MushafEditionId = id === 'indopak' ? 'indopak' : 'madani-1405';
        saveSettings({ ...settings, mushafEdition: target, mushafLinesPerPage: linesPerPageForEdition(target) });
      }
    } catch {
      /* storage unavailable — script pref above still applies */
    }
  };

  const toggleTajweed = (v: boolean) => {
    setTajweed(v);
    try {
      saveSettings({ ...loadSettings(), tajweedColors: v });
    } catch {
      /* storage unavailable — the choice just doesn't persist */
    }
  };

  return (
    <section aria-label={t('rb.book.ariaLabel')} className="rounded-3xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-extrabold tracking-wide text-[#111827]">{t('rb.book.title')}</h2>
      <p className="mt-1 text-sm leading-relaxed text-[#6B7280]">{t('rb.book.choose')}</p>

      {/* Swipeable edition cards (horizontal scroll-snap, next card peeking). */}
      <div
        ref={carouselRef}
        className="mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2"
        role="group"
        aria-label={t('rb.book.edition')}
      >
        {EDITIONS.map((ed) => {
          const selected = script === ed.id;
          return (
            <article
              key={ed.id}
              data-edition={ed.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={`${ed.name} — ${selected ? t('rb.book.selected') : t('rb.book.select')}`}
              onClick={() => choose(ed.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  choose(ed.id);
                }
              }}
              className="w-[82%] shrink-0 cursor-pointer snap-center focus:outline-none sm:w-[340px]"
            >
              <h3 className="pb-2 text-center text-base font-bold text-[#111827]">{ed.name}</h3>
              <div
                className={`relative rounded-xl border-2 bg-white p-2 ${
                  selected ? 'border-[#57D798]' : 'border-[#E8EAED]'
                }`}
              >
                <EditionPreview script={ed.id} verses={verses} failed={loadFailed} tajweedOn={tajweed} />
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
              <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">{t(ed.description)}</p>
              <p className="mt-1.5 text-sm text-[#111827]">
                <span className="font-bold">{t('rb.book.lines15')}</span> {t('rb.book.ofPages').replace('{n}', String(ed.pages))}
              </p>
            </article>
          );
        })}
      </div>

      {/* Tajweed colours — wired to the real set.tajweedColors setting.
          Label + toggle only, like the reference: no subtitle. */}
      <div className="mt-5 flex items-center justify-between gap-4 rounded-2xl border border-[#E8EAED] px-4 py-3">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="font-quran shrink-0 text-2xl leading-none text-[#15803D]">
            ج
          </span>
          <p className="text-sm font-semibold text-[#111827]">{t('rb.book.showTajweed')}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tajweed}
          aria-label={t('rb.book.showTajweed')}
          onClick={() => toggleTajweed(!tajweed)}
          className={`ili-switch relative h-7 w-12 shrink-0 rounded-full transition-colors ${
            tajweed ? 'bg-[#57D798]' : 'bg-[#72827a]'
          }`}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full toggle-knob shadow transition-all ${
              tajweed ? 'start-[22px]' : 'start-0.5'
            }`}
          />
        </button>
      </div>

      <details className="ili-colour-key" data-tajweed-guide>
        <summary>{t('sheet.tajweedTitle')}</summary>
        <p>{t('sheet.tajweedColoursNote')}</p>
      </details>

      {continueHref ? (
        <Link
          href={continueHref}
          /* v1.7 (item 13b): this was white text on mint #57D798 —
             1.81:1 in light mode (dark mode was already rescued by
             the globals.css override). Dark text #102E26 on #57D798
             is 8.04:1 in every theme. */
          className="mt-6 block w-full rounded-full bg-[#57D798] py-4 text-center text-lg font-bold text-[#102E26] hover:brightness-105"
        >{t('common.continue')}</Link>
      ) : (
        <button
          type="button"
          onClick={() => onContinue?.()}
          className="mt-6 w-full rounded-full bg-[#57D798] py-4 text-lg font-bold text-[#102E26] hover:brightness-105"
        >{t('common.continue')}</button>
      )}
    </section>
  );
}
