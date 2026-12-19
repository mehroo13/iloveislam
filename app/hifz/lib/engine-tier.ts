// app/hifz/lib/engine-tier.ts — which recognition model tier the mic
// uses (v1.12, Mehran's 2026-12-14 decision, reversing his
// 2026-12-10 full-default pick).
//
// LITE is the default everywhere (coach, reader mic, talqin — which
// embeds the coach — voice search, diagnostics): the lite model
// (24,869,045 B) is bundled in the app, so the coach works offline
// immediately with no first-use download. FULL (68,114,094 B) is an
// explicit Settings choice only (Settings → Recitation →
// Recitation model); choosing it downloads once from the Tilawa CDN
// and caches on the device. Evidence for the reversal: lite and
// full scored identically in the v3 A/B tests (29/29, 52/52,
// 128/128, offline 4/4), so the 68 MB first-use download bought
// nothing for default users.
//
// STORAGE: the explicit choice lives in the shared settings
// document (`ili_hifz_settings_v1.engineTier`, see progress.ts).
// ABSENT = never chosen = lite. That is also the existing-user
// rule: nobody could choose a tier before v1.12 (full was forced),
// so a full model already sitting in the `tilawa-models` cache was
// never explicitly chosen — those users get lite by default, their
// cached full bytes are left untouched, and switching to Full in
// Settings reuses the cache with no re-download. A stored 'full'
// (only ever written by the Settings picker, after a successful
// download) is respected on every engine load.
//
// This module is deliberately tiny and engine-free: Settings imports
// it statically, and the Tilawa adapter (lib/tilawa.ts) reads the
// choice through here, so every entry point resolves the tier the
// same way and none can drift back to a hardcoded tier.

import { loadSettings, saveSettings } from '../progress';
import { resolveEngineChoice, resolveStudioPrefs, type EngineChoice } from './recitation-studio';

export type { EngineChoice };

/** A model tier the engine can load. */
export type EngineModelChoice = 'lite' | 'full';

/**
 * THE tier policy: the tier used when the user has never chosen.
 * `'lite'` — bundled, instant, offline (Mehran, 2026-12-14).
 * `loadEngine()` defaults to `readEngineTierChoice()`, which falls
 * back to this; every call site passes `readEngineTierChoice()`
 * explicitly. Do NOT change this back to `'full'` without his call:
 * the default tier is a product decision, not a loading fix.
 */
export const ENGINE_TIER_POLICY: EngineModelChoice = 'lite';

/** Exact model sizes (Tilawa v3 registry; guarded against the installed package). */
export const LITE_MODEL_BYTES = 24869045;
export const FULL_MODEL_BYTES = 68114094;

/** Cache API cache the Tilawa SDK keeps model + reference bytes in. */
export const TILAWA_CACHE_NAME = 'tilawa-models';
/** The SDK's cache key for the full model (see lib/tilawa.ts KNOWN_RECOGNITION_ASSETS). */
export const FULL_MODEL_CACHE_KEY = 'tilawa-v3-full-c16-l256-int8@1/model.onnx';

/**
 * Resolve a stored value to the tier to load: `'full'` only when it
 * was explicitly chosen and stored as exactly `'full'`; anything
 * else (absent, junk, a future value) is the lite default. A cached
 * full model alone never resolves to full.
 */
export function resolveEngineTier(stored: unknown): EngineModelChoice {
  return stored === 'full' ? 'full' : ENGINE_TIER_POLICY;
}

/** The tier every engine load should request right now. */
export function readEngineTierChoice(): EngineModelChoice {
  try {
    const settings = loadSettings();
    const studio = resolveStudioPrefs(settings.mic31);
    // v1.29 Automatic: only when explicitly chosen in the Studio.
    // An explicit Lite/Full choice always wins; Automatic never
    // downloads Full and stays Lite unless Full is cached and a
    // measured take was fast. Resolved at load only — a live
    // session is never interrupted to switch models.
    if (studio.engine === 'auto') {
      return resolveEngineChoice('auto', { fullReady: studio.fullReady, autoFull: studio.autoFull });
    }
    return resolveEngineTier(settings.engineTier);
  } catch {
    return ENGINE_TIER_POLICY;
  }
}

/** The user's model choice incl. Automatic (for pickers). */
export function readEngineChoice(): EngineChoice {
  try {
    const settings = loadSettings();
    const studio = resolveStudioPrefs(settings.mic31);
    if (settings.mic31?.engine) return studio.engine;
    return settings.engineTier === 'full' ? 'full' : 'lite';
  } catch {
    return 'lite';
  }
}

/**
 * Persist an explicit Settings choice. Callers write `'full'` only
 * after the full model has downloaded successfully (a failed
 * download keeps lite selected — see SettingsScreens), and `'lite'`
 * immediately. Merge-writes the settings document so nothing else
 * in it is disturbed.
 */
export function writeEngineTierChoice(tier: EngineModelChoice): void {
  try {
    const settings = loadSettings();
    saveSettings({
      ...settings,
      engineTier: tier,
      mic31: { ...resolveStudioPrefs(settings.mic31), engine: tier },
    });
  } catch {
    /* storage unavailable — the in-memory choice still applies */
  }
}

/** Persist Automatic (never downloads Full; see readEngineTierChoice). */
export function writeEngineAutoChoice(fullReady: boolean): void {
  try {
    const settings = loadSettings();
    saveSettings({
      ...settings,
      // Keep engineTier at lite so older builds stay on the default.
      engineTier: 'lite',
      mic31: { ...resolveStudioPrefs(settings.mic31), engine: 'auto', fullReady },
    });
  } catch { /* in-memory choice still applies */ }
}

/**
 * Is the full model already downloaded on this device? Checks the
 * `tilawa-models` Cache API entry the SDK loads through. Cache API
 * puts are whole-response, so a present entry is complete bytes;
 * when the stored content-length is readable it must also match
 * the registry size exactly (a wrong-length entry is treated as
 * not downloaded — the loader's SHA check would re-download it
 * anyway). Never reads the 68 MB body. Any failure (no Cache API,
 * quota, SecurityError) reports false: the honest "not downloaded"
 * state, and choosing Full then goes through the normal loader.
 */
export async function isFullModelCached(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(TILAWA_CACHE_NAME);
    const res = await cache.match(`https://tilawa.models/${FULL_MODEL_CACHE_KEY}`);
    if (!res) return false;
    const len = res.headers.get('content-length');
    if (len !== null && Number(len) !== FULL_MODEL_BYTES) return false;
    return true;
  } catch {
    return false;
  }
}
