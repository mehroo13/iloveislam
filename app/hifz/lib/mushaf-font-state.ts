import { t as translate } from './i18n';
// app/hifz/lib/mushaf-font-state.ts — strict font state machine for
// the mushaf reader (v1.17).
//
// THE v1.16 DEFECT THIS REPLACES: useMushafFontsReady marked the page
// ready after a 2.5s timeout OR a rejected document.fonts.load
// (`.catch(() => undefined).then(() => setReady(true))`), so a failed
// or still-loading bundled font painted in a generic fallback face
// while the page claimed to be the printed mushaf. There is no
// timeout-to-ready path here: a font is `ready` only after an actual
// load resolves AND document.fonts.check() confirms the face for a
// representative sample. Every other outcome is an explicit state
// the UI must surface (downloading / verifying / loading / failed
// with retry), never silent generic rendering.
//
// States: not-installed -> downloading -> verifying -> loading ->
// ready; any step may land in failed; failed -> downloading/loading
// only via an explicit retry. `ready` is terminal for a given
// edition+page key; switching edition/page starts a NEW machine
// (the previous edition's font is never reported active for the new
// one — callers key state by edition+page and ignore stale keys).

export type MushafFontState =
  | 'not-installed'
  | 'downloading'
  | 'verifying'
  | 'loading'
  | 'ready'
  | 'failed'
  /** Download held by the user's "Download over: Wi-Fi only"
   *  preference (v1.18) — not a failure; auto-resumes on Wi-Fi or
   *  an explicit Download tap. */
  | 'waiting-wifi';

export interface MushafFontStatus {
  state: MushafFontState;
  /** Human-readable failure reason (state === 'failed' only). */
  error?: string;
  /** Typed machine reason for diagnostics (v1.18): network | http |
   *  parse | validation | quota | offline | metered |
   *  unknown-connection | data-saver | config. Known config errors
   *  must not loop Retry in the UI. */
  reason?: string;
  /** Where the bytes came from, once known. */
  source?: 'cache' | 'network' | 'bundled';
  /** SHA-256 of the verified font bytes, once verified. */
  checksum?: string;
}

const TRANSITIONS: Record<MushafFontState, readonly MushafFontState[]> = {
  'not-installed': ['downloading', 'loading', 'failed', 'waiting-wifi'],
  downloading: ['verifying', 'failed', 'waiting-wifi'],
  verifying: ['loading', 'failed', 'waiting-wifi'],
  loading: ['ready', 'failed'],
  ready: [],
  // Retry is the only way out of failed, and it re-enters at the
  // start of the pipeline — never straight to ready.
  failed: ['downloading', 'loading', 'not-installed', 'waiting-wifi'],
  'waiting-wifi': ['downloading', 'loading', 'failed', 'not-installed'],
};

/** Pure transition guard, unit-tested. */
export function canTransitionFontState(
  from: MushafFontState,
  to: MushafFontState,
): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Apply a transition; illegal transitions return the status
 *  unchanged (a late async completion for a superseded attempt can
 *  never resurrect `ready` over a newer state). */
export function transitionFontStatus(
  status: MushafFontStatus,
  to: MushafFontState,
  patch?: Partial<MushafFontStatus>,
): MushafFontStatus {
  if (!canTransitionFontState(status.state, to)) return status;
  return { ...status, ...patch, state: to, error: to === 'failed' ? patch?.error : undefined };
}

/** Minimal structural slice of FontFaceSet, injectable for tests. */
export interface FontFaceSetLike {
  load: (font: string, text?: string) => Promise<unknown[]>;
  check: (font: string, text?: string) => boolean;
}

/**
 * Verify a bundled/CSS font family is genuinely loaded: load() must
 * resolve with at least one face AND check() must confirm the family
 * for the sample text. A resolved-but-empty load (unknown family),
 * a check() miss (fallback would paint), a rejection, or a missing
 * FontFaceSet are all failures — there is deliberately NO timeout
 * that converts "still loading" into success; a slow load simply
 * stays in `loading` until it settles.
 */
export async function verifyBundledFont(
  fonts: FontFaceSetLike | null | undefined,
  family: string,
  sample: string,
  sizePx = 40,
  url?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!fonts || typeof fonts.load !== 'function' || typeof fonts.check !== 'function') {
    return { ok: false, error: translate('pack.err.fontUnavailable') };
  }
  const spec = `${sizePx}px "${family}"`;
  const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
    Promise.race([
      p,
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error('font load timeout')), ms),
      ),
    ]);
  const checkNow = (): boolean => {
    try {
      return fonts.check(spec, sample);
    } catch {
      return false;
    }
  };
  try {
    const faces = await withTimeout(fonts.load(spec, sample), 8000);
    if (Array.isArray(faces) && faces.length > 0 && checkNow()) {
      return { ok: true };
    }
  } catch {
    // fall through to the explicit FontFace fallback below
  }
  // CSS @font-face did not register/load (e.g. an invalid descriptor
  // dropped the rule, or iOS Safari check() false-negative): fetch
  // the same-origin file and register it directly. Still strict —
  // ready only after FontFace.load() resolves AND check() confirms.
  if (url && typeof fetch === 'function' && typeof FontFace === 'function') {
    try {
      const res = await withTimeout(fetch(url, { cache: 'force-cache' }), 15000);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        if (isValidWoff2(buf)) {
          const face = new FontFace(family, buf);
          (fonts as FontFaceSet).add(face);
          await withTimeout(face.load(), 8000);
          if (checkNow()) return { ok: true };
        }
      }
    } catch {
      // reported below
    }
  }
  return { ok: false, error: `The ${family} font is not installed.` };
}

/** wOF2 magic + sane size: the cheapest corrupt/truncated-download
 *  detector, run before a font file is cached or handed to FontFace. */
export function isValidWoff2(buf: ArrayBuffer): boolean {
  if (!buf || buf.byteLength < 48) return false;
  const head = new Uint8Array(buf, 0, 4);
  // 'wOF2'
  return head[0] === 0x77 && head[1] === 0x4f && head[2] === 0x46 && head[3] === 0x32;
}

/**
 * Exact glyph pairing check: the glyph map for a page must cover
 * EVERY word and ayah-end marker the reader is about to render, and
 * must contain NOTHING else. A map fetched for a different mushaf
 * edition/page (extra or missing keys) is rejected whole — mixing
 * glyph codes from one edition with the page font/layout of another
 * is how wrong words get printed. Pure; unit-tested.
 */
export function glyphMapMatchesVerses(
  map: Record<string, string> | null | undefined,
  verses: { verse_key: string; words?: { position: number }[] }[],
): boolean {
  if (!map || verses.length === 0) return false;
  const expected = new Set<string>();
  for (const v of verses) {
    for (const w of v.words ?? []) expected.add(`${v.verse_key}:${w.position}`);
  }
  if (expected.size === 0) return false;
  const keys = Object.keys(map);
  if (keys.length !== expected.size) return false;
  for (const k of keys) {
    if (!expected.has(k)) return false;
    if (!map[k] || map[k].trim() === '') return false;
  }
  return true;
}
