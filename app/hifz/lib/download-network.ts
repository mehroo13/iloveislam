// app/hifz/lib/download-network.ts — "Download over" preference +
// metered-network detection + enforcement decision (v1.18).
//
// WHY: v1.17's Wi-Fi-only toggle read navigator.connection.type,
// which Android WebView does not expose, so enforcement silently
// no-oped on the phone and per-page downloads ignored it anyway.
// v1.18: a remembered radio preference ("Wi-Fi only" / "Wi-Fi or
// mobile data", default Wi-Fi only for large downloads), native
// metered detection via the small NetworkMetering Capacitor plugin
// (NET_CAPABILITY_NOT_METERED / isActiveNetworkMetered — transport
// alone cannot tell a metered hotspot from real Wi-Fi), and ONE
// pure decision function every download point must consult:
// pack, per-page font/page-data, prefetch, and the Full model.
// Unknown connection + Wi-Fi-only is a prompt, never silent allow.
// Data Saver (navigator.connection.saveData / native metered)
// blocks background prefetch and prompts for large downloads.

export type DownloadOver = 'wifi' | 'any';
export type DownloadKind = 'pack' | 'page' | 'prefetch' | 'model';

export const DOWNLOAD_OVER_KEY = 'ili_download_over_v1';
const LEGACY_WIFI_ONLY_KEY = 'ili_mushaf_pack_wifi_only_v1';
export const DOWNLOAD_OVER_EVENT = 'ili-download-over-change';

export interface NetworkStatus {
  connected: boolean;
  /** wifi | cellular | ethernet | vpn | other | none | unknown */
  transport: string;
  /** true = metered (mobile data / metered hotspot), false =
   *  unmetered, null = platform cannot tell. */
  metered: boolean | null;
  validated?: boolean;
  saveData?: boolean;
  source: 'native' | 'web' | 'unknown';
}

export const UNKNOWN_NETWORK: NetworkStatus = {
  connected: true,
  transport: 'unknown',
  metered: null,
  source: 'unknown',
};

/** Read the remembered preference, migrating the v1.17 checkbox
 *  ('1' -> wifi, '0' -> any, absent -> wifi default). Pure given
 *  a storage-like object; unit-tested. */
export function readDownloadOver(
  storage?: { getItem(k: string): string | null } | null,
): DownloadOver {
  try {
    const s =
      storage ??
      (typeof window !== 'undefined' ? window.localStorage : null);
    if (!s) return 'wifi';
    const v = s.getItem(DOWNLOAD_OVER_KEY);
    if (v === 'wifi' || v === 'any') return v;
    const legacy = s.getItem(LEGACY_WIFI_ONLY_KEY);
    if (legacy === '0') return 'any';
    return 'wifi';
  } catch {
    return 'wifi';
  }
}

export function writeDownloadOver(v: DownloadOver): void {
  try {
    window.localStorage.setItem(DOWNLOAD_OVER_KEY, v);
    window.localStorage.setItem(LEGACY_WIFI_ONLY_KEY, v === 'wifi' ? '1' : '0');
    window.dispatchEvent(new CustomEvent(DOWNLOAD_OVER_EVENT, { detail: v }));
  } catch {
    /* storage unavailable */
  }
}

interface NativePlugin {
  getStatus(): Promise<Partial<NetworkStatus>>;
  addListener?(
    event: string,
    cb: (s: Partial<NetworkStatus>) => void,
  ): Promise<{ remove(): void }> | { remove(): void };
}

function nativePlugin(): NativePlugin | null {
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: Record<string, unknown> };
    }).Capacitor;
    const p = cap?.Plugins?.NetworkMetering as NativePlugin | undefined;
    return p && typeof p.getStatus === 'function' ? p : null;
  } catch {
    return null;
  }
}

function webStatus(): NetworkStatus {
  try {
    const nav = navigator as unknown as {
      onLine?: boolean;
      connection?: { type?: string; saveData?: boolean; effectiveType?: string };
    };
    const conn = nav.connection;
    const type = conn?.type;
    const transport =
      type === 'wifi' || type === 'ethernet' || type === 'cellular'
        ? type
        : nav.onLine === false
          ? 'none'
          : 'unknown';
    return {
      connected: nav.onLine !== false && transport !== 'none',
      transport,
      metered:
        transport === 'wifi' || transport === 'ethernet'
          ? false
          : transport === 'cellular'
            ? true
            : null,
      saveData: Boolean(conn?.saveData),
      source: conn ? 'web' : 'unknown',
    };
  } catch {
    return UNKNOWN_NETWORK;
  }
}

/** Current network status: native metered plugin in the app,
 *  navigator.connection on the web. Never throws. */
export async function getNetworkStatus(): Promise<NetworkStatus> {
  const plugin = typeof window !== 'undefined' ? nativePlugin() : null;
  if (plugin) {
    try {
      const s = await plugin.getStatus();
      const web = webStatus();
      return {
        connected: s.connected !== false,
        transport: typeof s.transport === 'string' ? s.transport : 'unknown',
        metered: typeof s.metered === 'boolean' ? s.metered : null,
        validated: s.validated,
        saveData: Boolean(s.saveData ?? web.saveData),
        source: 'native',
      };
    } catch {
      /* fall through to web signals */
    }
  }
  return webStatus();
}

/** Subscribe to network changes (native callback + online/offline
 *  + connection change). Returns an unsubscribe function. */
export function subscribeNetworkChanges(
  cb: (s: NetworkStatus) => void,
): () => void {
  let alive = true;
  let sequence = 0;
  const emit = () => {
    const request = ++sequence;
    void getNetworkStatus().then((s) => {
      if (alive && request === sequence) cb(s);
    }).catch(() => { /* status read failed; next change retries */ });
  };
  const plugin = typeof window !== 'undefined' ? nativePlugin() : null;
  let handle: { remove(): void } | null = null;
  if (plugin?.addListener) {
    try {
      const r = plugin.addListener('networkStatusChange', () => emit());
      if (r && typeof (r as Promise<{ remove(): void }>).then === 'function') {
        void (r as Promise<{ remove(): void }>).then((h) => {
          if (alive) handle = h;
          else h.remove();
        }).catch(() => { /* native listener unavailable; web events remain */ });
      } else {
        handle = r as { remove(): void };
      }
    } catch {
      /* web events below still apply */
    }
  }
  try {
    window.addEventListener('online', emit);
    window.addEventListener('offline', emit);
    const conn = (navigator as unknown as {
      connection?: { addEventListener?: (e: string, cb: () => void) => void; removeEventListener?: (e: string, cb: () => void) => void };
    }).connection;
    conn?.addEventListener?.('change', emit);
    return () => {
      alive = false;
      handle?.remove();
      window.removeEventListener('online', emit);
      window.removeEventListener('offline', emit);
      conn?.removeEventListener?.('change', emit);
    };
  } catch {
    return () => {
      alive = false;
      handle?.remove();
    };
  }
}

export type DownloadBlockReason =
  | 'offline'
  | 'metered'
  | 'unknown-connection'
  | 'data-saver';

export interface DownloadDecision {
  allowed: boolean;
  /** True when the user may explicitly confirm (mobile-data prompt
   *  with exact size + charges warning) instead of a hard block. */
  needsPrompt: boolean;
  reason?: DownloadBlockReason;
}

/**
 * The one enforcement decision. Pure; unit-tested.
 * - offline: never allowed (cached content is unaffected).
 * - prefetch (background): never prompts; allowed only when the
 *   connection is known-unmetered, or pref='any' + known metered
 *   is still blocked (silent data use) unless saveData is off and
 *   pref='any' — no: prefetch on metered is blocked outright;
 *   the user turning the page triggers the foreground path.
 * - pref='wifi': metered -> prompt; unknown -> prompt.
 * - pref='any': allowed; Data Saver prompts for pack/model only.
 * - userConfirmedMetered (explicit "Download now" tap) allows a
 *   metered/unknown prompt case for this one download.
 */
export function decideDownload(input: {
  pref: DownloadOver;
  status: NetworkStatus;
  kind: DownloadKind;
  userConfirmedMetered?: boolean;
}): DownloadDecision {
  const { pref, status, kind } = input;
  if (!status.connected || status.transport === 'none') {
    return { allowed: false, needsPrompt: false, reason: 'offline' };
  }
  if (kind === 'prefetch') {
    if (status.saveData) return { allowed: false, needsPrompt: false, reason: 'data-saver' };
    if (status.metered === false) return { allowed: true, needsPrompt: false };
    return {
      allowed: false,
      needsPrompt: false,
      reason: status.metered === true ? 'metered' : 'unknown-connection',
    };
  }
  if (input.userConfirmedMetered) return { allowed: true, needsPrompt: false };
  if (pref === 'any') {
    if (status.saveData && (kind === 'pack' || kind === 'model')) {
      return { allowed: false, needsPrompt: true, reason: 'data-saver' };
    }
    return { allowed: true, needsPrompt: false };
  }
  // pref === 'wifi'
  if (status.metered === false) return { allowed: true, needsPrompt: false };
  if (status.metered === true) {
    return { allowed: false, needsPrompt: true, reason: 'metered' };
  }
  return { allowed: false, needsPrompt: true, reason: 'unknown-connection' };
}

/** i18n key for the current-connection label (v1.24). */
export function networkStatusLabelKey(s: NetworkStatus): string {
  if (!s.connected || s.transport === 'none') return 'net.nowOffline';
  if (s.transport === 'wifi') return s.metered ? 'net.nowWifiMetered' : 'net.nowWifi';
  if (s.transport === 'ethernet') return 'net.nowWired';
  if (s.transport === 'cellular') return 'net.nowMobile';
  if (s.metered === true) return 'net.nowMobileMetered';
  if (s.metered === false) return 'net.nowUnmetered';
  return 'net.nowUnknown';
}

/** Plain-language current-connection label for Settings. */
export function networkStatusLabel(s: NetworkStatus): string {
  if (!s.connected || s.transport === 'none') return 'Now: Offline';
  if (s.transport === 'wifi') return s.metered ? 'Now: Wi-Fi (metered)' : 'Now: Wi-Fi';
  if (s.transport === 'ethernet') return 'Now: Wired connection';
  if (s.transport === 'cellular') return 'Now: Mobile data';
  if (s.metered === true) return 'Now: Mobile data (metered)';
  if (s.metered === false) return 'Now: Wi-Fi or wired (unmetered)';
  return 'Now: Connection type unknown';
}
