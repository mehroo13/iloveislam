// app/hifz/components/SearchClient.tsx — Search hub (spec §22).
// Thin wrapper since the 2026-11-30 one-search rebuild: ALL search
// behaviour lives in UnifiedSearch (shared with the reader overlay
// and voice search — one component, one backend, one jump rule).
// This file stays so the /hifz/search route's import does not move.
'use client';

import { useSearchParams } from 'next/navigation';
import UnifiedSearch from './UnifiedSearch';

export default function SearchClient({
  initialQuery,
  surahScopeId,
}: {
  initialQuery?: string;
  /** ?surah=N — search within one surah, from its page. */
  surahScopeId?: number | null;
}) {
  // CAPACITOR (packaged app, static export): the server page no longer
  // passes ?q=/?surah= as props, so read them client-side. The
  // UnifiedSearch initialQuery effect re-runs when they change, so
  // Back/Forward restore keeps working.
  const sp = useSearchParams();
  const q = sp.get('q') ?? initialQuery ?? '';
  const surahRaw = sp.get('surah');
  const scope =
    surahRaw !== null
      ? Number.isInteger(Number(surahRaw)) && Number(surahRaw) >= 1 && Number(surahRaw) <= 114
        ? Number(surahRaw)
        : null
      : surahScopeId;
  return <UnifiedSearch variant="hub" initialQuery={q} surahScopeId={scope} />;
}
