// app/hifz/components/ReaderSearch.tsx — Step 3 of the step-by-step
// Tarteel match: the "Search" screen. Full-screen overlay over the
// Step 1 Mushaf Reader, opened from the magnifying-glass icon in the
// top bar.
//
// Thin shell since the 2026-11-30 one-search rebuild: ALL search
// behaviour lives in UnifiedSearch (shared with the /hifz/search hub
// — one component, one backend, one jump rule). This file keeps only
// the overlay's mount / fade lifecycle and the input focus, and
// passes the reader's edition and current surah through. A result
// tap jumps the reader to the ayah's page in the current edition,
// ANCHORED on the ayah — never the top of the page (the old overlay
// landed 114:6 on p604's topmost ayah, 112:1).
'use client';

import { afterPaint } from '../lib/after-paint';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import type { MushafEditionId } from '../lib/mushaf-edition';
import UnifiedSearch from './UnifiedSearch';
/* v1.7 (item 38/G10): shared modal focus (trap + initial focus +
   restoration). The search input's own autoFocus is respected —
   the hook leaves focus where it already is inside the dialog. */
import { useModalFocus } from './SharedSheets';

export default function ReaderSearch({
  open,
  onClose,
  onSelectPage,
  edition,
  currentSurahId,
  initialQuery,
}: {
  open: boolean;
  onClose: () => void;
  /** A result tap jumps the reader to this mushaf page. Surah
   *  results also pass the surah id, so the reader's sticky pill
   *  names the surah jumped to; ayah results pass the "S:A" anchor,
   *  so the landing is on the ayah itself. */
  onSelectPage: (page: number, surahId?: number, ayah?: string | null) => void;
  /** The print edition: surah/Juz first pages differ per edition. */
  edition: MushafEditionId;
  /** The surah open in the reader — what a bare "ayah N" resolves
   *  against. */
  currentSurahId?: number;
  /** The `?search=` restore query (ReaderScreen, overlay Back
   *  redesign): on Back/Forward/direct load the overlay re-opens
   *  with this query and UnifiedSearch re-runs it. `undefined` =
   *  a fresh open — empty overlay. */
  initialQuery?: string;
}) {
  const t = useT();
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  /* v1.7 (item 38/G10): focus trap + initial focus + restoration.
     Called before the `if (!rendered) return null` below. */
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(panelRef, open);

  // Mount / fade lifecycle: mount, then fade in; on close, fade out
  // and unmount after the transition.
  useEffect(() => {
    if (open) {
      setRendered(true);
      return afterPaint(() => setShown(true));
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 200);
    return () => window.clearTimeout(timer);
  }, [open ]);

  if (!rendered) return null;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={t('common.search')}
      className="absolute inset-0 z-[60] flex flex-col transition-opacity duration-200"
      style={{ backgroundColor: 'var(--reader-bg)', opacity: shown ? 1 : 0 }}
    >
      <UnifiedSearch
        variant="overlay"
        initialQuery={initialQuery}
        edition={edition}
        contextSurahId={currentSurahId}
        onClose={onClose}
        onSelectPage={onSelectPage}
        autoFocus={shown}
      />
    </div>
  );
}
