// app/hifz/voice-search/page.tsx — retired 2026-11-30 (one-search
// rebuild). Voice search is no longer a separate page: the mic lives
// inside the search pill on the one search screen, so this route
// redirects there. The redirect keeps every old link, bookmark and
// PWA shortcut working.
// CAPACITOR: server redirect() is unsupported with output: 'export',
// so the redirect runs client-side instead.
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function VoiceSearchPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/hifz/search');
  }, [router]);
  return null;
}
