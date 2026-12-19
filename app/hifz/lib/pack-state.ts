// app/hifz/lib/pack-state.ts — offline pack state machine +
// monotonic progress model (v1.18, pure; unit-tested).
//
// v1.17 progress jumped forwards/backwards because two writers
// owned the same `cached` field (cache-key count vs verified
// count) and a double-tap could start two runs. The model here:
// one run, one writer, byte-based progress that never goes
// backwards, 100% only after verify+commit, and an explicit
// state machine the UI renders verbatim.

export type PackState =
  | 'NOT_INSTALLED'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'INSTALLING'
  | 'READY'
  | 'FAILED'
  | 'WAITING_FOR_WIFI'
  | 'PAUSED';

export const PACK_TRANSITIONS: Record<PackState, readonly PackState[]> = {
  NOT_INSTALLED: ['DOWNLOADING', 'VERIFYING', 'WAITING_FOR_WIFI', 'READY', 'FAILED'],
  DOWNLOADING: ['VERIFYING', 'PAUSED', 'WAITING_FOR_WIFI', 'FAILED'],
  VERIFYING: ['DOWNLOADING', 'INSTALLING', 'PAUSED', 'WAITING_FOR_WIFI', 'FAILED', 'READY'],
  INSTALLING: ['READY', 'FAILED'],
  READY: ['NOT_INSTALLED', 'VERIFYING', 'DOWNLOADING'],
  FAILED: ['DOWNLOADING', 'VERIFYING', 'WAITING_FOR_WIFI', 'NOT_INSTALLED'],
  WAITING_FOR_WIFI: ['DOWNLOADING', 'PAUSED', 'FAILED', 'NOT_INSTALLED'],
  PAUSED: ['DOWNLOADING', 'VERIFYING', 'WAITING_FOR_WIFI', 'NOT_INSTALLED'],
};

export function canTransitionPack(from: PackState, to: PackState): boolean {
  return from === to || PACK_TRANSITIONS[from].includes(to);
}

/** i18n key for the stage label (v1.24) — UI translates via t(). */
export function packStateLabelKey(state: PackState): string {
  return `pack.state.${state}`;
}

/** Plain-language stage label (no QCF/glyph jargon in user UI). */
export function packStateLabel(state: PackState): string {
  switch (state) {
    case 'NOT_INSTALLED':
      return 'Not installed';
    case 'DOWNLOADING':
      return 'Downloading';
    case 'VERIFYING':
      return 'Verifying';
    case 'INSTALLING':
      return 'Installing';
    case 'READY':
      return 'Available offline';
    case 'FAILED':
      return 'Download failed';
    case 'WAITING_FOR_WIFI':
      return 'Waiting for Wi-Fi';
    case 'PAUSED':
      return 'Paused';
  }
}

export interface PackProgressModel {
  state: PackState;
  /** Verified + downloaded bytes committed so far this run. */
  downloadedBytes: number;
  /** Expected total; 0 = unknown (indeterminate bar). */
  totalExpectedBytes: number;
  pagesDone: number;
  totalPages: number;
  currentPage: number;
  /** 0..1, monotonic within a run; null = indeterminate.
   *  Exactly 1 only in READY (after verify + commit). */
  fraction: number | null;
}

/**
 * Monotonic progress accumulator for one download run. Feed it
 * byte/page observations in any order (cache scan, per-file
 * completions, retries); the emitted fraction never decreases
 * and never reaches 1 before finishReady().
 */
export class MonotonicProgress {
  private bytes = 0;
  private pages = 0;
  private peakFraction = 0;
  private state: PackState = 'NOT_INSTALLED';
  private currentPage = 0;

  constructor(
    private totalExpectedBytes: number,
    private totalPages: number,
  ) {}

  setState(state: PackState): PackProgressModel {
    if (canTransitionPack(this.state, state)) this.state = state;
    return this.snapshot();
  }

  /** Observe committed bytes/pages (absolute totals, not deltas).
   *  Lower observations (e.g. a rescan finding fewer verified
   *  files) never move the bar backwards. */
  observe(bytes: number, pages: number, currentPage = 0): PackProgressModel {
    if (Number.isFinite(bytes)) this.bytes = Math.max(this.bytes, bytes);
    if (Number.isFinite(pages)) this.pages = Math.max(this.pages, pages);
    if (currentPage > 0) this.currentPage = currentPage;
    return this.snapshot();
  }

  /** The only path to 100%: verification passed and the pack is
   *  committed. */
  finishReady(): PackProgressModel {
    this.state = 'READY';
    this.bytes = Math.max(this.bytes, this.totalExpectedBytes);
    this.pages = this.totalPages;
    this.peakFraction = 1;
    return this.snapshot();
  }

  snapshot(): PackProgressModel {
    let fraction: number | null;
    if (this.state === 'READY') {
      fraction = 1;
    } else if (this.totalExpectedBytes > 0) {
      // Cap below 1 until READY: bytes alone never claim complete.
      const raw = Math.min(0.999, this.bytes / this.totalExpectedBytes);
      this.peakFraction = Math.max(this.peakFraction, raw);
      fraction = this.peakFraction;
    } else {
      fraction = null; // indeterminate
    }
    return {
      state: this.state,
      downloadedBytes: this.bytes,
      totalExpectedBytes: this.totalExpectedBytes,
      pagesDone: Math.min(this.pages, this.totalPages),
      totalPages: this.totalPages,
      currentPage: this.currentPage,
      fraction,
    };
  }
}

/**
 * READY gate: a pack is offline-ready only when the font files
 * are installed + checksummed, the page data (glyph codes) is
 * present for every page, the page TEXT is seeded for every page
 * (v1.25 — fonts+glyphs alone render an empty page offline), the
 * edition matches, and a sample font actually loaded + the page
 * data validated. Cached failures are never valid — any missing
 * piece keeps it out of READY. Pure.
 */
export function packReadyGate(input: {
  editionMatches: boolean;
  fontPagesInstalled: number;
  fontPagesChecksummed: number;
  glyphPagesPresent: number;
  glyphPagesValid: number;
  textPagesPresent: number;
  textPagesValid: number;
  totalPages: number;
  sampleFontLoaded: boolean;
}): boolean {
  return (
    input.editionMatches &&
    input.totalPages > 0 &&
    input.fontPagesInstalled >= input.totalPages &&
    input.fontPagesChecksummed >= input.totalPages &&
    input.glyphPagesPresent >= input.totalPages &&
    input.glyphPagesValid >= input.totalPages &&
    input.textPagesPresent >= input.totalPages &&
    input.textPagesValid >= input.totalPages &&
    input.sampleFontLoaded
  );
}

/**
 * Exact page coverage (v1.28, Labs v1.27 adoption 6): every page
 * 1..total present in the set. A set SIZE >= total is not proof —
 * wrong/extra pages could pass while a real page is missing.
 * Extra entries beyond the range do not invalidate a pack (a
 * legacy cache may hold them); only a missing required page does.
 * Pure.
 */
export function hasExactPageCoverage(
  pages: ReadonlySet<number>,
  total: number,
): boolean {
  if (!Number.isInteger(total) || total <= 0) return false;
  for (let page = 1; page <= total; page++) {
    if (!pages.has(page)) return false;
  }
  return true;
}
