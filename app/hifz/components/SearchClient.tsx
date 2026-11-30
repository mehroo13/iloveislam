// app/hifz/components/SearchClient.tsx — Search hub (spec §22).
// Thin wrapper since the 2026-11-30 one-search rebuild: ALL search
// behaviour lives in UnifiedSearch (shared with the reader overlay
// and voice search — one component, one backend, one jump rule).
// This file stays so the /hifz/search route's import does not move.
'use client';

import UnifiedSearch from './UnifiedSearch';

export default function SearchClient({
  initialQuery,
  surahScopeId,
}: {
  initialQuery?: string;
  /** ?surah=N — search within one surah, from its page. */
  surahScopeId?: number | null;
}) {
  return <UnifiedSearch variant="hub" initialQuery={initialQuery} surahScopeId={surahScopeId} />;
}
