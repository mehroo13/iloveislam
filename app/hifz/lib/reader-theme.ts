// app/hifz/lib/reader-theme.ts — Light / Dark theme for the reader
// (Phase 7). The reader stack (ReaderScreen + its overlays) paints
// its chrome with hardcoded light colours, so a theme toggle needs a
// single shared switch:
//
//   * The stored value lives in the SAME settings document the old
//     settings page already uses — `ili_hifz_settings_v1.theme`
//     ('light' | 'dark' | 'sepia' | 'auto'), via progress.ts
//     loadSettings / saveSettings — so the reader toggle and the old
//     Settings → Themes picker agree, and the pre-paint script in
//     app/layout.tsx (which sets data-theme from that same document
//     before first paint) makes the choice persist across reloads
//     with no flash.
//   * `applyReaderTheme` also sets / removes `data-theme` on
//     <html> live, so the change is visible immediately, and
//     dispatches `ili-theme-change` so any mounted toggle UI
//     re-renders.
//   * The reader's colours are CSS variables (--reader-bg,
//     --reader-ink, ...) defined in :root and redefined under
//     [data-theme="dark"] in globals.css, so components using them
//     restyle without re-rendering.
//   * 'auto' resolves through prefers-color-scheme and follows the
//     system while it is stored (a matchMedia listener re-applies
//     on change). 'sepia' is its own resolved theme (v1.7, item 35):
//     it used to read as Light, so the ThemeScreen note reported
//     "light theme" while sepia was active and the per-theme
//     theme-color never followed it.

import { loadSettings, saveSettings } from '../progress';
import { syncPrefsFromStorage } from './i18n';

export type ReaderTheme = 'light' | 'dark' | 'sepia';

/** Status-bar / theme-color value per resolved theme (v1.7, item
 *  35/G9): the colour of the page top the status bar sits over —
 *  light reader bg, dark page, sepia paper. */
export const THEME_COLORS: Record<ReaderTheme, string> = {
  light: '#EAF4EC',
  dark: '#071410',
  sepia: '#F3E7CB',
};

/** Keep the <meta name="theme-color"> in step with the resolved
 *  theme, so the Android status bar follows light/dark/sepia
 *  (the static viewport export in app/layout.tsx can only carry
 *  one fixed value). No-op when the meta tag is absent. */
export function applyThemeColor(theme: ReaderTheme): void {
  try {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
  } catch {
    /* no document — nothing to update */
  }
  // v1.8 (items 2/6): the meta tag above does NOT theme the Android
  // status bar (that is Chrome) — inside the Capacitor app the bar
  // icons followed the DEVICE night mode, so an in-app dark theme on
  // a light-mode phone put dark icons on a dark page top (and the
  // reverse for light/sepia). Drive Capacitor's SystemBars style
  // from the resolved in-app theme instead: Dark = light icons for
  // a dark page top, Light = dark icons for light/sepia. Native
  // only, fire-and-forget; the web build never loads the plugin.
  try {
    if (typeof window !== 'undefined' && (window as unknown as { Capacitor?: unknown }).Capacitor) {
      void import('@capacitor/core')
        .then(({ SystemBars, SystemBarsStyle }) =>
          SystemBars.setStyle({
            style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
          }),
        )
        .catch(() => undefined);
    }
  } catch {
    /* no window — nothing to style */
  }
}

/** What is stored in the settings document. */
export type StoredTheme = 'light' | 'dark' | 'sepia' | 'auto';

/** Dispatched on window after applyReaderTheme(). */
export const READER_THEME_EVENT = 'ili-theme-change';

/** Resolve a stored theme to what the reader actually paints. */
export function resolveStoredTheme(stored: StoredTheme | string | undefined): ReaderTheme {
  if (stored === 'dark') return 'dark';
  if (stored === 'sepia') return 'sepia';
  if (stored === 'auto' && typeof window !== 'undefined') {
    try {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    } catch {
      /* matchMedia unavailable — fall through to light */
    }
  }
  return 'light';
}

export function getReaderTheme(): ReaderTheme {
  try {
    return resolveStoredTheme(loadSettings().theme);
  } catch {
    return 'light';
  }
}

/** While 'auto' is stored, follow the system when it flips. */
let autoWatching = false;
export function ensureAutoThemeListener(): void {
  if (autoWatching || typeof window === 'undefined' || !window.matchMedia) return;
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', () => {
      try {
        if (loadSettings().theme === 'auto') {
          applyReaderTheme('auto', false);
          syncPrefsFromStorage();
        }
      } catch {
        /* storage unavailable — nothing to re-apply */
      }
    });
    autoWatching = true;
  } catch {
    /* matchMedia unavailable */
  }
}

/** Persist the theme, apply it to <html> live, and notify listeners. */
export function applyReaderTheme(theme: StoredTheme, persist = true): void {
  if (persist) {
    try {
      const settings = loadSettings();
      settings.theme = theme;
      saveSettings(settings);
    } catch {
      /* storage unavailable — still apply it live */
    }
  }
  try {
    if (theme === 'sepia') {
      document.documentElement.setAttribute('data-theme', 'sepia');
    } else if (resolveStoredTheme(theme) === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    applyThemeColor(resolveStoredTheme(theme));
  } catch {
    /* no document (SSR) — the pre-paint script applies it on load */
  }
  if (theme === 'auto') ensureAutoThemeListener();
  try {
    window.dispatchEvent(new Event(READER_THEME_EVENT));
  } catch {
    /* no window — nothing to notify */
  }
}
