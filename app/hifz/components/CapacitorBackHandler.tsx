// app/hifz/components/CapacitorBackHandler.tsx — system back gesture /
// button (v1.6 FIX 2).
//
// Before v1.6 the app registered NO Capacitor backButton listener
// anywhere, and Capacitor 9 core's BridgeActivity has no onBackPressed
// handling at all — so a swipe from the edge (or the Android back
// button) fell through to AppCompatActivity's default and finished
// the activity: the app EXITED whatever screen the user was on.
//
// This component registers the sanctioned `@capacitor/app` backButton
// listener (native only — on the web it never mounts a listener, so
// the browser Back button is untouched). Priority mirrors the
// on-screen back button exactly:
//   0. A live mic take stops first (see the mic registry).
//   0.5. The modal stack (v1.8, item 6): bottom sheets, Mushaf
//      drawers, Dashboard account/tab/goal-modal, Reader Settings
//      sub-screens, onboarding — Back closes ONE level, never the
//      whole overlay and never navigates away under an open layer.
//   1. A registered page unwind handler (Goals, Memorize, Settings,
//      Test) — true = one level unwound, stay; false = already at the
//      page's main screen, go to the Features menu (/?dashboard=1).
//   2. The reader's topmost-layer unwind (tooltip / tafsir sheet /
//      modes menu / open modal incl. search / test-score popup).
//   3. On the reader itself (/) with nothing open: the reader IS the
//      root/home — exit the app. (Never history.back() here: returning
//      from a feature pushes /?dashboard=1 onto the stack, so back()
//      would walk BACK INTO the feature just left.)
//   4. Feature pages: back to the Features menu (/?dashboard=1),
//      mirroring the on-screen back — history.back() cannot do
//      this, because the reader strips ?dashboard=1 from its entry
//      on mount (replaceState), so back() lands on `/` with the
//      Dashboard closed (the bare reader, not the menu).
//      Anywhere else: browser history back — the user came from
//      the reader or a parent page, so this is the on-screen back.
//   5. No history to go back to (v1.8, item 6): a COLD-loaded page
//      (process-death restore, WebView reload, deep link) has no
//      in-app history — Back goes to its parent surface (settings
//      detail -> Settings, a Mushaf page -> the Mushaf reader,
//      everything else -> the Features menu), never out of the app.
//      Cold loads also carry a ".html" pathname, normalised below
//      before any path matching.
//
// Mounted once in the root layout, inside PWAProvider, so it covers
// every screen. His phone is the final proof for the gesture itself.
'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getPageBackHandler, getReaderBackHandler, getMicBackHandler, runModalBackHandlers } from './HifzShared';
import { applyThemeColor, ensureAutoThemeListener, getReaderTheme } from '../lib/reader-theme';

// Feature pages (the Dashboard's 8 feature links): the on-screen
// back from each is a link to /?dashboard=1, and the standing rule
// (Mehran 2026-11-26) is that back from a feature returns to the
// Features menu, not the bare reader.
const FEATURE_PATHS = new Set([
  '/hifz/recite',
  '/hifz/my-progress',
  '/hifz/mistakes',
  '/hifz/search',
  '/hifz/plans',
  '/hifz/challenges',
  '/hifz/bookmarks',
  '/hifz/juz-amma',
  // v1.11 practice tools: on-screen back is /?dashboard=1; without
  // this, system Back walked ?tool= history / landed on the bare
  // reader instead of the Features menu (v1.12 bug sweep).
  '/hifz/practice',
]);

export default function CapacitorBackHandler() {
  const router = useRouter();
  const pathname = usePathname();
  // v1.6 repair (BUG-1): this MUST be a real useRef. The previous code
  // built a fresh `{ current: pathname }` object literal on every
  // render, so the backButton listener registered in the mount-time
  // useEffect kept the FIRST object — frozen at the mount pathname
  // '/' — and the root-exit branch fired on every screen, exiting
  // the app from feature pages instead of going back.
  const pathnameRef = useRef(pathname);
  // v1.8 (item 6): has the user soft-navigated anywhere since this
  // WebView loaded? On the FIRST screen there is no in-app history
  // to go back to, whatever history.length says (a cold load can
  // sit on top of a WebView initial entry) — Back must use the
  // parent-surface fallback below, never history.back() out.
  const firstPathRef = useRef<string | null>(null);
  const navigatedRef = useRef(false);
  useEffect(() => {
    pathnameRef.current = pathname;
    if (firstPathRef.current === null) firstPathRef.current = pathname;
    else if (pathname !== firstPathRef.current) navigatedRef.current = true;
  }, [pathname]);

  // v1.8 (items 2/6): theme the status-bar icons from the resolved
  // in-app theme on first mount (this handler is mounted once in
  // the root layout, so the reader root — which has no ThemeApplier
  // — is covered too). Later theme changes flow through
  // applyReaderTheme -> applyThemeColor. 'auto' keeps following
  // the system via the shared listener.
  useEffect(() => {
    applyThemeColor(getReaderTheme());
    ensureAutoThemeListener();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let removeListener: (() => void) | null = null;
    // Native only: the Capacitor runtime object exists solely in the
    // packaged app. Dynamic import keeps @capacitor/app out of the
    // web bundle's first load.
    if (typeof window === 'undefined' || !(window as unknown as { Capacitor?: unknown }).Capacitor) {
      return;
    }
    void (async () => {
      try {
        const { App } = await import('@capacitor/app');
        if (cancelled) return;
        const listener = await App.addListener('backButton', () => {
          // 0. A live mic take stops FIRST (v1.7, C4/C10): Back
          // during a live take (or while a stop is being checked)
          // ends the take and stays on the screen — it never exits
          // the app or navigates away with a live mic and no UI.
          const micHandler = getMicBackHandler();
          if (micHandler && micHandler()) return;
          // 0.5. Modal stack (v1.8, item 6): close/unwind the
          // topmost open layer one level — sheet, drawer,
          // Dashboard account/tab/goal modal, Settings sub-screen,
          // onboarding step. False from every layer = nothing
          // modal to unwind; fall through.
          if (runModalBackHandlers()) return;
          // 1. Page-level unwind (feature screens).
          const pageHandler = getPageBackHandler();
          if (pageHandler) {
            if (pageHandler()) return;
            // Already at the page's main screen — the on-screen back
            // goes to the Features menu, not out of the app.
            router.push('/?dashboard=1');
            return;
          }
          // 2. Reader's topmost layer.
          const readerHandler = getReaderBackHandler();
          if (readerHandler && readerHandler()) return;
          // v1.8 (item 6): normalise the pathname before matching.
          // A cold-loaded page (process-death restore, reload, deep
          // link) reports e.g. "/hifz/bookmarks.html", which missed
          // FEATURE_PATHS and fell through to history.back() — out
          // of the app. Strip the static-export suffixes first.
          const path =
            (pathnameRef.current ?? '/').replace(/\.html$/, '').replace(/\/index$/, '') || '/';
          // 3. The reader is the root/home — exit.
          if (path === '/') {
            void App.exitApp();
            return;
          }
          // 4. Feature pages: back to the Features menu, mirroring
          // the on-screen back (see FEATURE_PATHS). Anything else:
          // history back — the user came from the reader or a
          // parent page.
          if (FEATURE_PATHS.has(path)) {
            router.push('/?dashboard=1');
            return;
          }
          if (window.history.length > 1 && navigatedRef.current) {
            window.history.back();
            return;
          }
          // 5. Cold-loaded with no in-app history: go to the parent
          // surface, never out of the app.
          if (path.startsWith('/hifz/settings/')) {
            router.push('/hifz/settings');
            return;
          }
          if (/^\/hifz\/mushaf\/\d+$/.test(path)) {
            router.push('/hifz/mushaf');
            return;
          }
          router.push('/?dashboard=1');
        });
        // v1.8 (item 6): the cleanup may have run while addListener
        // was awaited — remove immediately instead of leaking a
        // duplicate listener that would double-handle every Back.
        if (cancelled) {
          void listener.remove();
          return;
        }
        removeListener = () => void listener.remove();
      } catch {
        /* @capacitor/app unavailable (web build) — no listener */
      }
    })();
    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, [router]);

  return null;
}
