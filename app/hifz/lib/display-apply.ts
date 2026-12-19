// app/hifz/lib/display-apply.ts — v1.31 skin/perf/hand/reduce application.
// Single place that paints DisplayPrefs onto <html>: data-ili-skin (real
// candidate palettes in globals.css), data-ili-perf (resolved mode),
// data-ili-hand, data-ili-reduce (presence attribute, candidate semantics:
// manual toggle OR battery/light). Base light/dark/sepia/auto still flows
// through reader-theme.ts so ThemeScreen, first-paint scripts and the
// status bar all agree. No MutationObserver reconcile (rejected trap).
import { loadSettings } from '../progress';
import { applyReaderTheme, type StoredTheme } from './reader-theme';
import {
  effectiveReduceMotion, nextDisplayPrefs, resolveDisplayPrefs, resolvePerfMode,
  skinBaseTheme, type BaseTheme, type DisplayPrefs,
} from './v130-core';

export const DISPLAY_KEY = 'ili_display_v1';

export function readDisplayPrefs(): DisplayPrefs {
  try {
    return resolveDisplayPrefs(JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? '{}'));
  } catch {
    return resolveDisplayPrefs(null);
  }
}

function perfEnv() {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  return {
    saveData: nav.connection?.saveData,
    deviceMemory: nav.deviceMemory,
    cores: nav.hardwareConcurrency,
  };
}

function currentBase(): BaseTheme {
  try {
    const th = loadSettings().theme;
    return th === 'dark' || th === 'sepia' || th === 'auto' ? th : 'light';
  } catch {
    return 'light';
  }
}

/** Paint prefs onto <html> without persisting (startup / re-sync). */
export function paintDisplayPrefs(prefs: DisplayPrefs): void {
  try {
    const el = document.documentElement;
    const resolved = resolvePerfMode(prefs.perf, perfEnv());
    el.dataset.iliSkin = prefs.theme;
    el.dataset.iliPerf = resolved;
    if (prefs.hand === 'default') delete el.dataset.iliHand;
    else el.dataset.iliHand = prefs.hand;
    if (effectiveReduceMotion(prefs, resolved)) el.setAttribute('data-ili-reduce', '');
    else el.removeAttribute('data-ili-reduce');
  } catch {
    /* no document — first-paint script already painted */
  }
}

/** Persist + paint + apply the skin's base theme. Returns saved prefs. */
export function saveDisplayPrefs(patch: Partial<DisplayPrefs>): DisplayPrefs {
  const cur = readDisplayPrefs();
  const next = nextDisplayPrefs(cur, patch, currentBase());
  try {
    localStorage.setItem(DISPLAY_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable — still apply live */
  }
  paintDisplayPrefs(next);
  // Only a theme change moves the base; perf/hand/reduce never repaint it.
  if (patch.theme) {
    applyReaderTheme(skinBaseTheme(next, currentBase()) as StoredTheme);
    paintDisplayPrefs(next);
  }
  return next;
}

/** Startup: paint stored prefs; if a skin is stored, its base wins so a
 *  stale settings theme can never leave e.g. Midnight on a light base. */
export function applyDisplayFromStorage(): void {
  const prefs = readDisplayPrefs();
  paintDisplayPrefs(prefs);
  if (prefs.theme !== 'original') {
    applyReaderTheme(skinBaseTheme(prefs, currentBase()) as StoredTheme, false);
    paintDisplayPrefs(prefs);
  }
}
