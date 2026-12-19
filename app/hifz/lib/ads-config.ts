/* ------------------------------------------------------------------ */
/*  AdMob banner configuration (v1.9) — THE one place ad IDs live.     */
/*                                                                    */
/*  Mehran's decision 2026-12-13: the REAL AdMob App ID ships in the  */
/*  Android manifest now, and the banner ad unit is selected at app   */
/*  start by a website switch so production needs no app update:      */
/*                                                                    */
/*    GET https://www.iloveislam.life/ads-config.json                 */
/*      {"ads":"test"} -> Google's demo banner unit (test ads only)   */
/*      {"ads":"real"} -> the real "Bottom banner" unit               */
/*                                                                    */
/*  Failure behaviour: any failure (offline, timeout, non-200, bad    */
/*  JSON, unexpected value) falls back to the last good value cached  */
/*  on the device, and to "test" when nothing good is cached — so a   */
/*  fresh install can never serve real ads before the switch says    */
/*  so, and a transient network failure never flips a live install.   */
/*  The fetch is tiny, carries no personal data, has a short timeout  */
/*  and never blocks startup or layout (see AdBanner.tsx).            */
/*                                                                    */
/*  NEVER click a real ad (owner/testers) — invalid traffic can get   */
/*  the AdMob account banned. Test ads are safe to view.              */
/* ------------------------------------------------------------------ */

export type AdsMode = 'test' | 'real';

/** Real AdMob App ID (also in android strings.xml `admob_app_id`,
 *  referenced by the APPLICATION_ID manifest meta-data). Kept here so
 *  both IDs are visible in one module; the manifest is what the SDK
 *  actually reads. */
export const ADMOB_APP_ID = 'ca-app-pub-2264561932019289~3798780090';

/** Google's demo banner unit — always serves labelled test ads. */
export const ADMOB_BANNER_UNIT_TEST = 'ca-app-pub-3940256099942544/6300978111';

/** Real banner unit "Bottom banner" (AdMob console, app I Love Islam). */
export const ADMOB_BANNER_UNIT_REAL = 'ca-app-pub-2264561932019289/7681863985';

/** The website switch. Served as a static file; starts as {"ads":"test"}. */
export const ADS_CONFIG_URL = 'https://www.iloveislam.life/ads-config.json';

/** localStorage key for the last good switch value. */
export const ADS_MODE_CACHE_KEY = 'ili_ads_mode_v1';

/** Short timeout: the switch must never delay the banner (or the app). */
export const ADS_CONFIG_TIMEOUT_MS = 3000;

export function bannerUnitForMode(mode: AdsMode): string {
  return mode === 'real' ? ADMOB_BANNER_UNIT_REAL : ADMOB_BANNER_UNIT_TEST;
}

/** Parse a switch payload. Only exactly {"ads":"test"|"real"} is good;
 *  anything else returns null (caller falls back). */
export function parseAdsSwitch(payload: unknown): AdsMode | null {
  if (payload === null || typeof payload !== 'object') return null;
  const ads = (payload as { ads?: unknown }).ads;
  return ads === 'test' || ads === 'real' ? ads : null;
}

export interface AdsModeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): AdsModeStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readCachedAdsMode(
  storage: AdsModeStorage | null = defaultStorage(),
): AdsMode | null {
  try {
    const v = storage?.getItem(ADS_MODE_CACHE_KEY);
    return v === 'test' || v === 'real' ? v : null;
  } catch {
    return null;
  }
}

export function cacheAdsMode(
  mode: AdsMode,
  storage: AdsModeStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(ADS_MODE_CACHE_KEY, mode);
  } catch {
    /* cache failure must never break startup */
  }
}

export interface ResolveAdsModeOptions {
  fetchFn?: typeof fetch;
  storage?: AdsModeStorage | null;
  timeoutMs?: number;
  url?: string;
}

/**
 * Resolve the banner mode for this app start. One fetch, short
 * timeout, no retries. Success -> that mode (and cache it). Any
 * failure -> last good cached mode, else "test". Never throws.
 */
export async function resolveAdsMode(
  options: ResolveAdsModeOptions = {},
): Promise<AdsMode> {
  const fetchFn = options.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : null);
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const fallback = (): AdsMode => readCachedAdsMode(storage) ?? 'test';
  if (!fetchFn) return fallback();
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs ?? ADS_CONFIG_TIMEOUT_MS)
    : null;
  try {
    const res = await fetchFn(options.url ?? ADS_CONFIG_URL, {
      method: 'GET',
      // Always re-check the switch on app start; never serve a stale
      // HTTP-cached value after the flip to real.
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: controller?.signal,
    });
    if (!res.ok) return fallback();
    const mode = parseAdsSwitch(await res.json());
    if (!mode) return fallback();
    cacheAdsMode(mode, storage);
    return mode;
  } catch {
    return fallback();
  } finally {
    if (timer) clearTimeout(timer);
  }
}
