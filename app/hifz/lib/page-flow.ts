// app/hifz/lib/page-flow.ts — continuous-scroll vs one-page
// preference (v1.18; default corrected v1.19). Orthogonal to the
// reading layout (Mushaf Page / Translation).
//
// DEFAULT: continuous scroll. Pages follow one another vertically,
// as Mehran asked (2026-12-15); "One page at a time" is a
// selectable option, never auto-selected and never badged
// "recommended".
//
// MIGRATION / EXPLICIT CHOICE: this key is written ONLY when the
// user explicitly picks a flow (Settings radio, secondary-reader
// mode switch). v1.18 defaulted to one-page WITHOUT writing the
// key, so a stored 'page' here is always an explicit user choice
// and is preserved across upgrades; no stored value (new user, or
// a v1.18 user who never chose) reads as the continuous default.
// The saved reading-position record also carries a mode, but that
// was written automatically from whatever flow was active — it is
// NOT an explicit choice and must never override this preference
// (see MushafReader init).

export type PageFlow = 'page' | 'continuous';

export const PAGE_FLOW_KEY = 'ili_reader_page_flow_v1';
export const PAGE_FLOW_EVENT = 'ili-page-flow-change';
export const DEFAULT_PAGE_FLOW: PageFlow = 'continuous';

/** The explicitly stored choice, or null when the user has never
 *  chosen (new install, or defaulted by an older build). */
export function explicitPageFlow(
  storage?: { getItem(k: string): string | null } | null,
): PageFlow | null {
  try {
    const s =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    const v = s?.getItem(PAGE_FLOW_KEY);
    return v === 'page' || v === 'continuous' ? v : null;
  } catch {
    return null;
  }
}

export function readPageFlow(
  storage?: { getItem(k: string): string | null } | null,
): PageFlow {
  return explicitPageFlow(storage) ?? DEFAULT_PAGE_FLOW;
}

export function writePageFlow(v: PageFlow): void {
  try {
    window.localStorage.setItem(PAGE_FLOW_KEY, v);
    window.dispatchEvent(new CustomEvent(PAGE_FLOW_EVENT, { detail: v }));
  } catch {
    /* storage unavailable */
  }
}
