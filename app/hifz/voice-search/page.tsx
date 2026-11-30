// app/hifz/voice-search/page.tsx — retired 2026-11-30 (one-search
// rebuild). Voice search is no longer a separate page: the mic lives
// inside the search pill on the one search screen, so this route
// redirects there. The redirect keeps every old link, bookmark and
// PWA shortcut working.
import { redirect } from 'next/navigation';

export default function VoiceSearchPage() {
  redirect('/hifz/search');
}
