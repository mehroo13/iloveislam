/**
 * app/hifz/lib/recitation-anchor.ts — Where did the reciter actually start?
 *
 * Pure functions + one tiny stateful tracker. No browser APIs, no engine
 * imports: safe to import from client components, server components and
 * Node test scripts alike.
 *
 * THE PROBLEM (Mehran, 2026-11-26): on the Mushaf Reader, opening the mic
 * and starting from the MIDDLE of a page still marked from the TOP of the
 * page and marked him wrong. The passage is always declared from its first
 * ayah (Tilawa's MemorizationPassage is ayah-granular only — there is NO
 * word-level start position in the API), so the tracker always starts
 * expecting word 1. Tilawa is a sequential tracker, not a transcriber: on
 * a mid-page start it spends ~1-3 s in `ambiguous` state before locking
 * onto the declared passage at the mid-page word. It DOES find him — but
 * in that window the checker can CONFIRM omitted_word / skipped_passage
 * for the un-recited head words, and the old buildResult() grace let a
 * checker-CONFIRMED flag beat every grace, so the head words stayed
 * `missed` live, in the final result, the Mistakes modal, the saved
 * session and the test score.
 *
 * THE FIX — the anchor: the first word of the first run of >=
 * ANCHOR_RUN_LENGTH consecutive LOCKED observations (consecutive passage
 * indices, in observation order, ignoring intervening `ambiguous`
 * observations). Words before the anchor were never attempted: they are
 * `not-reached`, never `missed`/`wrong`, live or at stop — the anchor
 * grace BEATS checker flags (a deliberate change to the old grace (A)
 * in lib/tilawa.ts). From-the-top start: the anchor is passage index 0,
 * so nothing is suppressed and behaviour is identical.
 *
 * Fallbacks, used only when no 3-run exists by stop: the first locked
 * word (2026-11-27: NEVER an `ambiguous` first-observed word — a
 * never-locking take has no anchor at all, so its words stay
 * `not-reached` and the take reports `unclear` instead of being
 * silently anchored on an acquisition guess).
 *
 * HARDENING (Mehran, 2026-11-27 — the starting line still came back
 * missed after the first anchor landed, so the anchor itself was
 * re-diagnosed from scratch and the holes below were found in the
 * wild, then measured headless against the real engine on clean
 * professional audio — tools/mic-calib, 2026-11-27):
 *  - Floor: the anchor may not land before the floor — the first word
 *    of the ayah BEFORE the ayah the reciter started on (one ayah of
 *    slack for a half-visible ayah above the recorded topmost one).
 *    A lock onto the passage head can then never become the anchor.
 *    The floor can only turn would-be-correct words into
 *    `not-reached`, never into `missed` (pre-anchor words are
 *    protected, and a lock below the floor is ignored entirely).
 *  - Confidence: a locked observation only joins the run when the
 *    tracker is at least half-sure of it (confidence >= 0.5).
 *    Measured: genuine locks on clean audio run 0.68–1.00, while the
 *    tracker's own lock floor is 0.08 — a 0.1 lock is the tracker
 *    guessing, not knowing. A take whose locks are all below the
 *    floor still anchors at stop via the first-locked fallback.
 *  - Time: a lock in the first 500 ms of the session never joins the
 *    run (measured first genuine locks: 1.9 s mid-passage, 9.0 s
 *    from the top — a sub-500 ms lock is acquisition noise). A
 *    genuine fast lock only restarts its run one word later.
 *  - Logging: the adapter logs the anchor index when it lands, so the
 *    next phone test can prove where it landed instead of assuming.
 */

/** Consecutive locked observations needed to declare the anchor. */
export const ANCHOR_RUN_LENGTH = 3;

/**
 * Minimum tracker confidence for a locked observation to join the
 * anchor run (see hardening note above). `PositionCandidate.confidence`
 * is `fit * separation`, 0..1; Tilawa itself locks at 0.08.
 */
export const ANCHOR_MIN_CONFIDENCE = 0.5;
/** Session-audio ms before which a lock never joins the anchor run. */
export const ANCHOR_MIN_TIME_MS = 500;

/** One tracker observation, reduced to what the anchor needs. */
export interface AnchorObservation {
  /** 0-based index of the word in passage order. */
  index: number;
  /** Tracker state for this observation ('locked' / 'ambiguous' / …). */
  state: string;
  /** Tracker confidence 0..1 (`PositionCandidate.confidence`), when known. */
  confidence?: number;
  /** Session-audio clock ms of the observation, when known. */
  timeMs?: number;
}

/** Options for AnchorTracker (all optional; defaults = the hardening above). */
export interface AnchorTrackerOptions {
  /**
   * v1.35 improved variant: 'weighted' tolerates a repeat or a
   * one-word gap inside the opening run (weighted score, >=3
   * distinct locked words) instead of demanding 3 strictly
   * consecutive indices. Default 'strict' = original behaviour.
   */
  mode?: 'strict' | 'weighted';
  /**
   * Passage index the anchor may not land before — the first word of
   * the ayah before the reciter's start ayah (0 = passage head, i.e.
   * no floor, as the coach uses). Locks below the floor are ignored.
   */
  floorIndex?: number;
  /** Minimum confidence for a locked observation to join the run. */
  minConfidence?: number;
  /** Session-audio ms before which a lock never joins the run. */
  minTimeMs?: number;
}

/**
 * Stateful anchor detector, fed one position observation at a time in
 * arrival order by the engine adapter (lib/tilawa.ts).
 *
 * - Non-'locked' observations are ignored entirely: an `ambiguous`
 *   observation between two locked ones does not break the run, and an
 *   `ambiguous` observation of an early word never starts one.
 * - A locked observation at the next consecutive index extends the
 *   current run; any other locked index (a repeat, a jump, a step back)
 *   restarts the run at that word.
 * - Once the anchor is set it never moves: later observations — a
 *   re-lock further in, a jump back — cannot drag it.
 */
export class AnchorTracker {
  private runStart: number | null = null;
  private runLength = 0;
  private prevIndex: number | null = null;
  private readonly mode: 'strict' | 'weighted';
  private weightedScore = 0;
  private weightedDistinct = new Set<number>();
  private detected: number | null = null;
  private readonly floorIndex: number;
  private readonly minConfidence: number;
  private readonly minTimeMs: number;

  constructor(opts: AnchorTrackerOptions = {}) {
    this.floorIndex = opts.floorIndex ?? 0;
    this.minConfidence = opts.minConfidence ?? ANCHOR_MIN_CONFIDENCE;
    this.minTimeMs = opts.minTimeMs ?? ANCHOR_MIN_TIME_MS;
    this.mode = opts.mode ?? 'strict';
  }

  /** Passage index of the anchor once detected, else null. */
  get anchor(): number | null {
    return this.detected;
  }

  /** Feed one position observation (arrival order). */
  observe(index: number, state: string, confidence?: number, timeMs?: number): void {
    if (this.detected !== null) return;
    if (state !== 'locked') return;
    // Hardening (2026-11-27): a lock below the start floor, a
    // low-confidence lock, or a lock in the first 500 ms of the
    // session never starts or extends the run — any of them may be
    // acquisition noise, and none of them may become the anchor.
    // (An observation without confidence/time — e.g. a replayed
    // sequence — skips only the check it cannot run.)
    if (index < this.floorIndex) return;
    if (confidence !== undefined && confidence < this.minConfidence) return;
    if (timeMs !== undefined && timeMs < this.minTimeMs) return;
    if (this.mode === 'weighted') {
      // v1.35 weighted run: a repeat (same word again, or stepping
      // back inside the run) and a one-word gap (a skipped/short
      // word the tracker jumped) no longer restart the run — they
      // add less weight. A jump of >=2 past the frontier, or a step
      // back before the run start, still restarts it. Anchor needs
      // score >= 2.6 AND >= 3 distinct words, so repeats alone can
      // never anchor a take (0,0,0 stays unanchored) and a single
      // gap case (0,2,3 = 1+0.8+1) does anchor at 0.
      if (this.prevIndex === null || this.runStart === null) {
        this.runStart = index; this.weightedScore = 1;
        this.weightedDistinct = new Set([index]); this.prevIndex = index;
      } else if (index === this.prevIndex + 1) {
        this.weightedScore += 1; this.weightedDistinct.add(index); this.prevIndex = index;
      } else if (index === this.prevIndex + 2) {
        this.weightedScore += 0.8; this.weightedDistinct.add(index); this.prevIndex = index;
      } else if (index >= this.runStart && index <= this.prevIndex) {
        this.weightedScore += 0.3; this.weightedDistinct.add(index);
        // frontier (prevIndex) does not move backwards on a repeat
      } else {
        this.runStart = index; this.weightedScore = 1;
        this.weightedDistinct = new Set([index]); this.prevIndex = index;
      }
      if (this.weightedScore >= 2.6 && this.weightedDistinct.size >= 3) {
        this.detected = this.runStart;
      }
      return;
    }
    if (this.prevIndex !== null && index === this.prevIndex + 1) {
      this.runLength += 1;
    } else {
      this.runStart = index;
      this.runLength = 1;
    }
    this.prevIndex = index;
    if (this.runLength >= ANCHOR_RUN_LENGTH) {
      this.detected = this.runStart;
    }
  }

  /**
   * Resolve the anchor at stop, when no 3-run was ever detected: the
   * first locked word at/after the floor, else null — NEVER the first
   * observed word (2026-11-27, H3: an `ambiguous` acquisition guess
   * must not become the anchor). A take with no trustworthy lock has
   * no anchor: its words stay `not-reached` and the take reports
   * `unclear`. Memoised — the resolved anchor is the anchor from then on.
   */
  resolveAtStop(firstLockedIndex: number | null): number | null {
    if (this.detected !== null) return this.detected;
    this.detected = firstLockedIndex ?? null;
    return this.detected;
  }
}

/**
 * Stateless version of the same rule, over a whole observation sequence:
 * the anchor for a recorded take, or the stop-time fallback. Used by the
 * Node test (tools/test-recitation-anchor.mjs) and anywhere a recorded
 * sequence needs re-playing. The adapter uses AnchorTracker live.
 */
export function detectAnchor(
  observations: AnchorObservation[],
  firstLockedIndex: number | null,
  opts: AnchorTrackerOptions = {},
): number | null {
  const tracker = new AnchorTracker(opts);
  for (const obs of observations) tracker.observe(obs.index, obs.state, obs.confidence, obs.timeMs);
  return tracker.resolveAtStop(firstLockedIndex);
}

/* ------------------------------------------------------------------ */
/* v1.35 improved mic variant — pure classification helpers.           */
/* Original variant never calls these; behaviour there is unchanged.  */
/* ------------------------------------------------------------------ */

/** One mic only: the persisted variant name is pinned. The
 * grading helpers below (classifyImproved etc.) are now simply
 * how the single mic grades — not a selectable variant. */
export type MicVariant = 'original';

/** How a word earned (or did not earn) credit in the improved variant. */
export type WordEvidence =
  | 'direct'       // tracker locked ON this exact word, conf >= 0.5
  | 'direct-weak'  // tracker locked on this word, conf < 0.5
  | 'span-clean'   // span/cover membership, near-zero error budget
  | 'span'         // span/cover membership only (weak evidence)
  | 'resolved'     // checker resolved + subsequent locked observation
  | 'checker'      // confirmed checker flag
  | 'none';

/**
 * Near-zero absolute error budget for span membership to count as
 * green at stop (improved). `per` is a rate, so a long span dilutes
 * one skipped word — the budget is therefore ABSOLUTE: estimated
 * word-equivalent errors = per * spanWords must stay under half a
 * word, and per itself must stay at the clean-audio ceiling
 * (measured clean first-lock spans per 0–0.03; a span covering a
 * skipped word ran per 0.207). Either bound failing = weak evidence
 * (blue tracking live, uncertain/not-reached at stop), never green.
 */
export const SPAN_CLEAN_MAX_PER = 0.05;
export const SPAN_CLEAN_MAX_WORD_ERRORS = 0.5;
export function spanIsClean(per: number, spanWords: number): boolean {
  if (!Number.isFinite(per) || spanWords <= 0) return false;
  return per <= SPAN_CLEAN_MAX_PER && per * spanWords < SPAN_CLEAN_MAX_WORD_ERRORS;
}

/**
 * A checker `resolved` credits the word (improved) only when a
 * locked observation of that same word lands at/after the resolution
 * (1.5 s tolerance: the lock event for the corrected word can be
 * emitted just before the checker's resolved event for it).
 * Resolved alone — no lock ever — is uncertain, never green.
 */
export function resolvedHasLock(resolvedTimeMs: number, directLockTimesMs: readonly number[]): boolean {
  return directLockTimesMs.some((t) => t >= resolvedTimeMs - 1500);
}

/**
 * May a checker `resolved` credit this word on these locks?
 * Omission-class resolutions (omitted_word / skipped_passage) are
 * stricter: the crediting lock must land at/after the SUSPICION.
 * Measured failure (error-jump2-juz7-6-16, lite): the tracker
 * false-locked the first jumped-over word, the checker suspected
 * skipped_passage on it, then resolved 160 ms later with no new
 * audio evidence — resolvedHasLock's 1.5 s tolerance credited the
 * pre-suspicion false lock itself and the word lit live green
 * inside the omitted ayah (the checker re-suspected 40 ms later
 * and finally confirmed the skip). A pre-suspicion lock is exactly
 * the disputed alias/false lock, so it cannot prove a correction:
 * genuine correction evidence (the reader goes back and says the
 * word) locks after the suspicion. A genuinely recited word whose
 * omission suspicion was checker noise loses only the
 * self-corrected label — its direct lock still greens it through
 * the normal pending gate / final classification. Wrong/added-word
 * resolutions keep resolvedHasLock: there the pre-flag lock IS the
 * saying the checker first doubted and then accepted.
 */
export function resolvedCreditLock(input: {
  errorClass: string;
  suspectedTimeMs: number | null;
  resolvedTimeMs: number;
  directLockTimesMs: readonly number[];
}): boolean {
  if (
    (input.errorClass === 'omitted_word' || input.errorClass === 'skipped_passage')
    && input.suspectedTimeMs !== null
  ) {
    return input.directLockTimesMs.some((t) => t >= input.suspectedTimeMs!);
  }
  return resolvedHasLock(input.resolvedTimeMs, input.directLockTimesMs);
}

/* ------------------------------------------------------------------ */
/* Whole-Quran harness fixes — pure gates (live pending green,       */
/* aliasing, tail/slack demotion, head certification v2).             */
/* No forced alignment anywhere below: every gate only HOLDS or      */
/* DEMOTES credit; green still needs the evidence it needed before.  */
/* ------------------------------------------------------------------ */

/** Live-green deferral window: checker suspicion lagged a false
 * lock by 250–1500 ms in the omission traces, so green waits it out
 * (blue tracking is immediate). */
export const PENDING_GREEN_MIN_DELAY_MS = 1600;
/** A pending word flushes only with a supporting direct lock this
 * many words ahead (inclusive range). */
export const PENDING_GREEN_SUPPORT_MIN = 1;
export const PENDING_GREEN_SUPPORT_MAX = 4;
/** …and only while the direct-lock frontier is at most this far
 * past it. A frontier that jumped further is a skip/jump shape:
 * the word stays blue live whatever the final classification says. */
export const PENDING_GREEN_FRONTIER_MAX = 8;

/**
 * One aliasing hazard for a word: its normalised sequence shares a
 * common prefix of >= 3 words with a later ayah head, so a lock on
 * this word may really be the reciter saying the later ayah
 * (measured: 2:68/2:69/2:70 share a 7-word head prefix; skipping
 * 2:68 greened 6 final + 7 live words of it).
 */
export interface AliasHazard {
  /** First index where the two sequences diverge. */
  divergentIndex: number;
  /** Head index of the later ayah the prefix aliases with. */
  counterpartHead: number;
  /** Index in the counterpart ayah matching this word's position
   * in the shared prefix. */
  counterpartIndex: number;
  /** Shared-prefix length (>= 3). */
  prefixLen: number;
}

/**
 * Precompute alias horizons for a passage. Two shapes, both bounded
 * to a counterpart ayah head within the next 2 ayahs and 64 words:
 *  (a) ayah-head vs later ayah-head — every word inside the shared
 *      prefix gets a hazard whose horizon is the divergence index
 *      (the 2:68 shape: interior prefix words need the hold too,
 *      although their own suffix does not match the later head);
 *  (b) any word's suffix vs a later ayah head — a mid-ayah sequence
 *      identical to the next ayah's opening.
 * `ayahKeys[i]` identifies word i's ayah (e.g. "2:68"); heads are
 * the first index of each run. Normalised forms only — display
 * diacritics must not break an otherwise identical prefix.
 */
export function computeAliasHorizons(
  normalised: readonly string[],
  ayahKeys: readonly string[],
): Map<number, AliasHazard[]> {
  const n = normalised.length;
  const heads: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || ayahKeys[i] !== ayahKeys[i - 1]) heads.push(i);
  }
  const headPos = new Map(heads.map((h, i) => [h, i]));
  const ayahEnd = (head: number): number => {
    const pos = headPos.get(head) ?? -1;
    return pos >= 0 && pos + 1 < heads.length ? heads[pos + 1] - 1 : n - 1;
  };
  const commonPrefix = (a: number, b: number, maxLen: number): number => {
    let len = 0;
    while (
      len < maxLen && a + len < n && b + len < n &&
      normalised[a + len] !== '' && normalised[a + len] === normalised[b + len]
    ) len++;
    return len;
  };
  const out = new Map<number, AliasHazard[]>();
  const add = (idx: number, hazard: AliasHazard) => {
    const list = out.get(idx) ?? [];
    if (!list.some((h) => h.counterpartHead === hazard.counterpartHead
      && h.divergentIndex === hazard.divergentIndex)) list.push(hazard);
    out.set(idx, list);
  };
  for (let hi = 0; hi < heads.length; hi++) {
    const a = heads[hi];
    for (let hj = hi + 1; hj <= Math.min(heads.length - 1, hi + 2); hj++) {
      const b = heads[hj];
      if (b - a > 64) continue;
      // (a) head vs head, bounded by both ayahs' lengths.
      const maxLen = Math.min(ayahEnd(a) - a + 1, ayahEnd(b) - b + 1);
      const len = commonPrefix(a, b, maxLen);
      if (len >= 3) {
        for (let i = a; i < a + len; i++) {
          add(i, {
            divergentIndex: a + len,
            counterpartHead: b,
            counterpartIndex: b + (i - a),
            prefixLen: len,
          });
        }
      }
      // (b) suffix starting inside ayah A (or an earlier ayah within
      // range) vs head B. Only starts whose ayah is within the two
      // ayahs before B and within 64 words of B are considered.
      const from = Math.max(0, b - 64);
      for (let i = from; i < b; i++) {
        if (i === a) continue; // shape (a) already covers the head
        // i's ayah must be one of the two ayahs before B.
        let pos = hi;
        while (pos >= 0 && heads[pos] > i) pos--;
        if (pos < hj - 2) continue;
        const suffixLen = commonPrefix(i, b, Math.min(64, ayahEnd(b) - b + 1));
        if (suffixLen >= 3) {
          add(i, {
            divergentIndex: i + suffixLen,
            counterpartHead: b,
            counterpartIndex: b,
            prefixLen: suffixLen,
          });
        }
      }
    }
  }
  return out;
}

export type PendingGreenDecision = 'flush' | 'hold' | 'drop';

/**
 * May a pending (blue) word light green live yet?
 *  - 'flush': anchored, at/after the scoring floor, a supporting
 *    direct lock sits within idx+1..idx+4, the frontier is within
 *    idx+8, the suspicion window has elapsed, no unresolved
 *    suspected omission covers it, and no alias hazard is live.
 *  - 'hold': not yet — a later lock / checker verdict / timer may
 *    still flush it. It stays blue meanwhile.
 *  - 'drop': never live-green (below floor/anchor, frontier jumped
 *    past, or the alias counterpart is what was actually locked).
 *    Final classification still decides the word at stop.
 * Alias rule: hold while frontier <= divergentIndex (the shared
 * prefix has not been passed). Past divergence, flush only with
 * positive evidence THIS sequence was recited — a direct lock at
 * the divergent word or within 2 after it — and no direct lock on
 * the counterpart prefix. A counterpart lock with no divergent
 * evidence means the later ayah is the one being said: drop.
 */
export function pendingGreenGate(input: {
  idx: number;
  timeMs: number;
  nowMs: number;
  frontierIdx: number;
  directIndices: ReadonlySet<number>;
  anchorIndex: number | null;
  scoringFloorIndex: number;
  aliasHazards?: readonly AliasHazard[];
  /** Indices of unresolved suspected omissions. */
  suspectedOmissionIndices?: readonly number[];
}): PendingGreenDecision {
  const { idx, frontierIdx, directIndices } = input;
  if (idx < input.scoringFloorIndex) return 'drop';
  if (input.anchorIndex === null) return 'hold';
  if (idx < input.anchorIndex) return 'drop';
  if (frontierIdx - idx > PENDING_GREEN_FRONTIER_MAX) return 'drop';
  for (const hazard of input.aliasHazards ?? []) {
    // Divergent evidence must sit before the counterpart head: when
    // the shared prefix runs to the end of ayah A (identical
    // consecutive ayahs), a lock at the "divergent" index IS the
    // counterpart lock and proves nothing about A.
    const divergentEvidence = hazard.divergentIndex < hazard.counterpartHead
      && [0, 1, 2].some(
        (d) => hazard.divergentIndex + d < hazard.counterpartHead
          && directIndices.has(hazard.divergentIndex + d),
      );
    const counterpartLocked = directIndices.has(hazard.counterpartIndex)
      || directIndices.has(hazard.counterpartHead);
    if (counterpartLocked && !divergentEvidence) return 'drop';
    if (frontierIdx <= hazard.divergentIndex) return 'hold';
    if (!divergentEvidence) return 'hold';
  }
  for (const s of input.suspectedOmissionIndices ?? []) {
    // An unresolved suspected omission at/before this word (within
    // one omission span, 64 words) holds its green until the
    // checker finalises: confirmed flags it, resolved/uncertain
    // releases the hold on the next flush attempt.
    if (s <= idx && idx - s <= 64) return 'hold';
  }
  let supported = false;
  for (let d = PENDING_GREEN_SUPPORT_MIN; d <= PENDING_GREEN_SUPPORT_MAX; d++) {
    if (directIndices.has(idx + d)) { supported = true; break; }
  }
  if (!supported) return 'hold';
  if (input.nowMs < input.timeMs + PENDING_GREEN_MIN_DELAY_MS) return 'hold';
  return 'flush';
}

/**
 * Suspected-omission pending deletion: when the checker suspects an
 * omission at `suspectedIdx`, pending greens in
 * [suspectedIdx, nextDirect) are deleted — nextDirect is the first
 * direct lock beyond the suspected word, so that resumed word
 * itself keeps its pending green while every word the tracker
 * claimed between the suspicion and the resume loses it. With no
 * direct lock beyond, every pending at/after the suspicion goes.
 * (A false lock at/after nextDirect is still held by the gate's
 * suspected-omission hold until the checker finalises, then
 * flagged or released.) Deleted words stay blue live; final
 * classification is unaffected.
 */
export function suspectedPendingDeletion(
  suspectedIdx: number,
  pendingIndices: readonly number[],
  directIndices: ReadonlySet<number>,
): number[] {
  let nextDirect = Number.POSITIVE_INFINITY;
  for (const d of directIndices) {
    if (d > suspectedIdx && d < nextDirect) nextDirect = d;
  }
  return pendingIndices.filter((i) => i >= suspectedIdx && i < nextDirect);
}

/**
 * Provisional anchor (span-live): an explicit start ayah plus a
 * clean first-lock span starting EXACTLY at the scoring floor
 * anchors the take immediately, instead of waiting for 3 direct
 * locks a short ayah (112:1-2) may never produce. The span-clean
 * budget is the trust gate; a span starting anywhere else, or a
 * take with no explicit start, anchors exactly as before.
 */
export function provisionalAnchorIndex(input: {
  explicitStart: boolean;
  scoringFloorIndex: number;
  spanStartIndex: number | null;
  spanPer: number;
  spanWords: number;
  spanConfidence: number;
}): number | null {
  if (!input.explicitStart) return null;
  if (input.spanStartIndex === null || input.spanStartIndex !== input.scoringFloorIndex) return null;
  if (input.spanConfidence < ANCHOR_MIN_CONFIDENCE) return null;
  if (!spanIsClean(input.spanPer, input.spanWords)) return null;
  return input.scoringFloorIndex;
}

/**
 * Head certification v2 (muqattaat heads: 2:1, 3:1, 7:1, 36:1 —
 * one word the phrase cutter drops before any lock, so the strict
 * basmala bar of >= 2 ambiguous events at per<=0.05/cost<=0.01 may
 * never be met). Credit is allowed ONLY on positive ambiguous
 * evidence, relaxed to per<=0.10/cost<=0.05 and a single event,
 * and only when every other gate agrees: the cover starts exactly
 * at the floor, the first lock's span starts within 2 words after
 * the cover ends, the checker is clean on the covered words, and a
 * direct lock sits within 2 words after the cover ends. Credit is
 * bounded to the head ayah and to words before the span start —
 * never the whole cover. No cover (the skip-head control shape:
 * audio from :2 declared :1) means no credit, full stop: if the
 * engine emits no ambiguous evidence for a recited head word, that
 * is an engine limit to document, not a gap to paper over.
 */
export function headCertV2Decision(input: {
  cover: { startIndex: number; endIndex: number; rawStartIndex: number } | null;
  floorIndex: number;
  spanStartIndex: number | null;
  checkerClean: boolean;
  directIndices: ReadonlySet<number>;
  /** Last index of the head ayah (credit bound). */
  headAyahEndIndex: number;
}): { credit: boolean; creditEndIndex: number; reason: string } {
  const no = (reason: string) => ({ credit: false, creditEndIndex: -1, reason });
  if (input.cover === null) return no('no-ambiguous-cover');
  if (input.cover.startIndex !== input.floorIndex
    || input.cover.rawStartIndex !== input.floorIndex) return no('cover-not-at-floor');
  if (input.spanStartIndex === null) return no('no-first-lock-span');
  if (input.spanStartIndex > input.cover.endIndex + 2) return no('span-start-too-far');
  if (!input.checkerClean) return no('checker-not-clean');
  const directNear = [1, 2].some((d) => input.directIndices.has(input.cover!.endIndex + d));
  if (!directNear) return no('no-direct-lock-after-cover');
  const creditEndIndex = Math.min(
    input.cover.endIndex,
    input.headAyahEndIndex,
    input.spanStartIndex > input.floorIndex
      ? input.spanStartIndex - 1
      : input.cover.endIndex,
  );
  if (creditEndIndex < input.floorIndex) return no('nothing-before-span');
  return { credit: true, creditEndIndex, reason: 'relaxed-cover' };
}

/**
 * Head certification, first-lock-span leg (round 2, measured lite
 * 2026-12-19). The ambiguous leg above never fires on muqattaat
 * heads: the engine emits ZERO pre-lock ambiguous events on clean
 * 2:1/3:1/7:1/36:1 starts AND on the skip-head controls. The
 * positive evidence is the first lock's committed span itself:
 *   clean head recited — span STARTS exactly at the head word,
 *     ends at the head or the next ayah's first word, but runs
 *     dirty (2:1 per 0.083/cost 0.091/conf 0.564; 3:1 per
 *     0.200/cost 0.208/conf 0.173; 7:1 per 0.125/cost 0.143/conf
 *     0.643; 36:1 per 0.250/cost 0.200/conf 0.122) because the
 *     spelled-out letters mismatch the single expected token, so
 *     the span-clean budget (per<=0.05) can never pass;
 *   head skipped (audio from :2, basmala-then-:2, or a wrong
 *     muqattaat then :2) — span starts at :2:1, never at the head.
 * Credit is therefore allowed ONLY for a single-word head ayah
 * (no interior word a dirty span could hide a skip inside), only
 * when the span starts exactly at the floor and ends within 2
 * words, the span is not garbage-dirty, the checker is clean on
 * the head, and a direct lock lands within 4 words after the head
 * (measured clean direct distances: 2:1 +1, 3:1 +3, 7:1 +1,
 * 36:1 +4 — the following ayah's opening locks weak first).
 * Head recited then next ayah skipped (direct lock 8+ words out)
 * deliberately does NOT credit: sequence confirmation is the
 * price of trusting a dirty span, and not-reached is the honest
 * verdict there. Credit is the head word only.
 */
export const HEAD_SPAN_MAX_PER = 0.3;
export const HEAD_SPAN_MAX_COST = 0.3;
export const HEAD_SPAN_DIRECT_WITHIN = 4;
export function headCertFirstLockSpanDecision(input: {
  floorIndex: number;
  /** Last index of the head ayah; must equal floorIndex. */
  headAyahEndIndex: number;
  spanStartIndex: number | null;
  spanEndIndex: number | null;
  spanPer: number | null;
  spanCost: number | null;
  checkerClean: boolean;
  directIndices: ReadonlySet<number>;
}): { credit: boolean; creditEndIndex: number; reason: string } {
  const no = (reason: string) => ({ credit: false, creditEndIndex: -1, reason });
  if (input.headAyahEndIndex !== input.floorIndex) {
    return no('head-ayah-not-single-word');
  }
  if (input.spanStartIndex === null || input.spanEndIndex === null) {
    return no('no-first-lock-span');
  }
  if (input.spanStartIndex !== input.floorIndex) {
    return no('span-start-not-at-floor');
  }
  if (input.spanEndIndex > input.floorIndex + 2) return no('span-end-too-far');
  if (input.spanPer === null || input.spanCost === null
    || input.spanPer > HEAD_SPAN_MAX_PER
    || input.spanCost > HEAD_SPAN_MAX_COST) return no('span-too-dirty');
  if (!input.checkerClean) return no('checker-not-clean');
  const directNear = [1, 2, 3, 4].some(
    (d) => d <= HEAD_SPAN_DIRECT_WITHIN
      && input.directIndices.has(input.floorIndex + d),
  );
  if (!directNear) return no('no-direct-lock-after-head');
  return {
    credit: true,
    creditEndIndex: input.floorIndex,
    reason: 'first-lock-span-start',
  };
}

export interface ClassifyWordInput {
  /** Preliminary status from the adapter's original rules. */
  status: string;
  evidence: WordEvidence;
  /** Normalised (diacritic-stripped) letter count of the word. */
  normLen: number;
  /** First or last word of its ayah (boundary blind spot). */
  boundary: boolean;
  /** Confirmed checker class for this word, if any. */
  checkerClass?: string;
  /** Checker flagged this word uncertain (doubted), if so. */
  checkerUncertain?: boolean;
  /** Best direct-lock confidence for this word, if any. */
  confidence?: number;
  /** Capture was lost/interrupted while this word was due (WS7):
   * never missed — uncertain/not-reached only. */
  captureLost?: boolean;
}

export interface ClassifyOptions {
  /** Passage index of the anchor (null = never anchored). */
  anchorIndex: number | null;
  /** Scoring floor: first word of the explicit start ayah. */
  scoringFloorIndex: number;
  /** Indices with direct (conf>=0.5) locked observations. */
  directIndices: ReadonlySet<number>;
  /** Direct-lock session times per index (tail/slack demotion:
   * an out-of-order lock with no later in-order lock). */
  directLockTimesMs?: ReadonlyMap<number, readonly number[]>;
  /** Indices credited via checker resolved+lock (never demoted
   * as isolated: the correction itself is the evidence). */
  resolvedIndices?: ReadonlySet<number>;
  /** Normalised word forms + ayah key per index (alias demotion).
   * Both or neither; absent = no alias pass. */
  aliasNormalised?: readonly string[];
  aliasAyahKeys?: readonly string[];
}

/**
 * Improved final classification over the whole passage.
 *
 * Rules (v1.35 + whole-Quran harness fixes):
 *  - Before the scoring floor: ALWAYS not-reached, even when
 *    directly locked — the slack ayah before an explicit start is
 *    acquisition context, and a lock there (tail/slack shape: one
 *    green word in the unrecited ayah after a page crossing, or
 *    before the start) is never credit in this take. Between the
 *    scoring floor and a later anchor, a direct lock still stands
 *    (he started a word or two before the anchor run landed).
 *  - Green only on direct lock, span-clean budget, or resolved+lock
 *    (evidence is computed by the caller; a preliminary 'correct'
 *    whose evidence is only 'span'/'direct-weak'/'none' demotes to
 *    uncertain when bounded by direct neighbours, else not-reached).
 *  - Interior cursor gap (run of non-green words between direct
 *    neighbours, at/after the anchor): confirmed checker omission
 *    evidence marks the flagged part of the run missed (the
 *    adapter expands a confirmed skip onto each omitted word, so
 *    flagged = checker-established) — except a single short
 *    particle / boundary word, which is uncertain (tracker blind
 *    spots). The UNFLAGGED suffix after the last flagged word is
 *    the recovery tail (the reciter resumed; locks there are weak
 *    while the tracker re-acquires): uncertain, never missed by
 *    gap inference alone. That contamination was the two-ayah
 *    omission defect: the first resumed ayah was marked missed
 *    although the checker never flagged it. Without checker
 *    evidence the run is uncertain (check), never missed by
 *    inference and never green.
 *  - After the last direct word: not-reached (tail never reached),
 *    except a confirmed wrong_word (he said a wrong word there).
 *  - A confirmed wrong/extra flag stands wherever it is at/after
 *    the anchor; a confirmed omission stands only when bounded by
 *    a later direct word (otherwise it is tail, above).
 */
export function classifyImproved(
  words: ClassifyWordInput[],
  opts: ClassifyOptions,
): string[] {
  const n = words.length;
  const out = words.map((w) => w.status);
  const anchor = opts.anchorIndex ?? opts.scoringFloorIndex;
  const floor = Math.max(anchor, opts.scoringFloorIndex);
  const direct = opts.directIndices;
  let lastDirect = -1;
  let firstInScope = Infinity;
  for (const i of direct) {
    if (i > lastDirect) lastDirect = i;
    if (i >= floor && i < firstInScope) firstInScope = i;
  }
  const isGreenEvidence = (w: ClassifyWordInput) =>
    w.evidence === 'direct' || w.evidence === 'span-clean' || w.evidence === 'resolved';

  for (let i = 0; i < n; i++) {
    const w = words[i];
    if (i < opts.scoringFloorIndex) {
      // Slack before the explicit start: never credit, never a
      // mistake — whatever the tracker locked there.
      out[i] = 'not-reached';
      continue;
    }
    if (i < floor) {
      // Between the scoring floor and the anchor: never attempted
      // as far as the anchor knows, but a direct lock still counts
      // (he started a word or two before the anchor run landed).
      out[i] = direct.has(i) && w.checkerClass !== 'wrong_word'
        ? (w.status === 'self-corrected' ? 'self-corrected' : 'correct')
        : 'not-reached';
      continue;
    }
    if (w.checkerClass === 'wrong_word') { out[i] = 'wrong'; continue; }
    if (w.checkerClass === 'added_word') { out[i] = 'extra'; continue; }
    if ((w.status === 'correct' || w.status === 'self-corrected') && isGreenEvidence(w)) {
      out[i] = w.status;
      continue;
    }
    // Sequential weak-lock credit: tracker locked ON this exact
    // word (conf 0.25–0.5, measured clean Fatihah 0.34–0.46),
    // checker-clean, bounded by direct/green neighbours on both
    // sides. A skipped word gets no exact-word lock; acquisition
    // noise is excluded by the anchor floor + bounding. This is
    // the checker-clean agreement leg, not span membership.
    if (
      w.evidence === 'direct-weak' && !w.checkerClass && !w.checkerUncertain &&
      (w.confidence ?? 0) >= 0.25 && !w.captureLost
    ) {
      const beforeOk = firstInScope < i;
      const afterOk = lastDirect > i;
      if (beforeOk && afterOk) { out[i] = 'correct'; continue; }
    }
    // Not green on evidence. Provisional; gap pass below decides
    // missed vs uncertain vs not-reached for interior runs.
    out[i] = w.checkerUncertain ? 'uncertain' : 'not-reached';
  }

  // Interior gap pass: runs of non-green between direct neighbours.
  let i = 0;
  while (i < n) {
    if (out[i] === 'correct' || out[i] === 'self-corrected' || out[i] === 'wrong' || out[i] === 'extra') { i++; continue; }
    let j = i;
    while (j < n && out[j] !== 'correct' && out[j] !== 'self-corrected' && out[j] !== 'wrong' && out[j] !== 'extra') j++;
    // run [i, j)
    const greenAt = (k: number) => out[k] === 'correct' || out[k] === 'self-corrected';
    const boundedBefore = (i > 0 && greenAt(i - 1)) || [...direct].some((d) => d < i && d >= floor);
    const boundedAfter = (j < n && greenAt(j)) || [...direct].some((d) => d >= j);
    const interior = i >= floor && boundedBefore && boundedAfter && j - 1 <= lastDirect;
    if (interior) {
      const run = words.slice(i, j);
      const checkerOmission = run.some(
        (w) => w.checkerClass === 'omitted_word' || w.checkerClass === 'skipped_passage',
      );
      // Last checker-flagged omission word in the run: only the
      // flagged part (up to here) can be missed; the unflagged
      // suffix is recovery — uncertain, upgradeable by a direct
      // second pass, never a definite miss.
      let flaggedEnd = -1;
      for (let k = i; k < j; k++) {
        if (words[k].checkerClass === 'omitted_word' || words[k].checkerClass === 'skipped_passage') {
          flaggedEnd = k;
        }
      }
      const singleBlindSpot =
        run.length === 1 && (run[0].normLen <= 2 || run[0].boundary);
      for (let k = i; k < j; k++) {
        // Exact-word weak lock or capture loss: the word may well
        // have been said — uncertain, never missed (WS7).
        if (words[k].evidence === 'direct-weak' || words[k].captureLost) out[k] = 'uncertain';
        else if (checkerOmission && !singleBlindSpot && k <= flaggedEnd) out[k] = 'missed';
        else out[k] = 'uncertain';
      }
    } else if (i >= floor && lastDirect >= 0 && i > lastDirect) {
      // Tail after the last direct word: not reached, even if the
      // checker flagged an omission there (he simply stopped /
      // moved on past the passage). Wrong/extra already handled.
      for (let k = i; k < j; k++) {
        // A weak exact-word lock in the tail means it was attempted
        // but unproven: uncertain, not not-reached.
        out[k] = words[k].evidence === 'direct-weak' || words[k].captureLost
          ? 'uncertain' : 'not-reached';
      }
    }
    i = j;
  }

  /* Tail/slack demotion (whole-Quran harness): a direct lock is
   * conclusive only in sequence. Two shapes demote green to
   * uncertain (never missed — the word may have been said; the
   * lock alone cannot prove it):
   *  - out-of-order: the word locked > 1.5 s before the latest
   *    lock of a lower-index word, with no later in-order lock of
   *    itself (acquisition alias onto an unrecited tail ayah:
   *    page-67-68 greened one word of 3:143 this way);
   *  - isolated: no other direct lock within ±4 words and not
   *    resolved-credited (a single false lock inside a skipped
   *    ayah: error-skip1-juz6-5-7 greened one word of 5:9).
   * Resolved+lock credit is exempt from both: the checker's
   * correction cycle is independent evidence. */
  const green = (k: number) => out[k] === 'correct' || out[k] === 'self-corrected';
  // Process by passage index even when locks arrived out of sequence.
  // Their running maximum includes pre-floor and resolved locks as before.
  // This removes the repeated scan of every prior timestamp on Stop.
  let latest = Number.NEGATIVE_INFINITY;
  for (let idx = 0; idx < n; idx++) {
    if (!direct.has(idx)) continue;
    const maxLowerTime = latest;
    const times = opts.directLockTimesMs?.get(idx);
    if (times) for (const t of times) if (t > latest) latest = t;
    if (idx < opts.scoringFloorIndex || idx >= n || !green(idx)) continue;
    if (opts.resolvedIndices?.has(idx) || words[idx].evidence === 'resolved') continue;
    let isolated = true;
    for (let d = -4; d <= 4; d++) {
      if (d !== 0 && direct.has(idx + d)) { isolated = false; break; }
    }
    if (isolated) { out[idx] = 'uncertain'; continue; }
    if (times && times.length) {
      if (Number.isFinite(maxLowerTime)) {
        const earlyLock = times.some((t) => t < maxLowerTime - 1500);
        const laterInOrder = times.some((t) => t >= maxLowerTime - 1500);
        if (earlyLock && !laterInOrder) out[idx] = 'uncertain';
      }
    }
  }

  /* Omission-island demotion (round 2, error-skip1-juz6-5-7):
   * the checker confirmed a skipped passage starting inside an
   * ayah, yet one word of that ayah is green on a direct lock —
   * the tracker's relocation guess while re-acquiring on the next
   * ayah (measured: skipped_passage at 5:9:1, expansion flagged
   * 5:9:1-2 missed and stopped at the lone direct lock 5:9:3
   * conf 0.64, the same confidence as the 5:10:2-3 relocation
   * locks; 5:9:4-10 + 5:10:1 have no direct lock at all). The
   * isolated-lock demote above cannot see it: direct neighbours
   * in the previous ayah sit within ±4. Demote to uncertain
   * (never missed) only when every leg agrees: the ayah is at
   * least 4 words, a checker omission is flagged at/before the
   * word, it is the ayah's ONLY green word, and no direct lock
   * follows it inside the ayah. Genuine partial recitation that
   * resumes inside the ayah greens/locks more than one word and
   * stands; a clean ayah has no omission flag and stands. */
  if (opts.aliasAyahKeys && opts.aliasAyahKeys.length === n) {
    const ayahKeys = opts.aliasAyahKeys;
    let ayahStart = 0;
    while (ayahStart < n) {
      let ayahEnd = ayahStart;
      while (ayahEnd + 1 < n && ayahKeys[ayahEnd + 1] === ayahKeys[ayahStart]) {
        ayahEnd++;
      }
      if (ayahEnd - ayahStart + 1 >= 4) {
        const greenInAyah: number[] = [];
        for (let k = ayahStart; k <= ayahEnd; k++) if (green(k)) greenInAyah.push(k);
        if (greenInAyah.length === 1) {
          const idx = greenInAyah[0];
          const omissionAtOrBefore = words
            .slice(ayahStart, idx + 1)
            .some((w) => w.checkerClass === 'omitted_word'
              || w.checkerClass === 'skipped_passage');
          let directAfterInAyah = false;
          for (let d = idx + 1; d <= ayahEnd; d++) {
            if (direct.has(d)) { directAfterInAyah = true; break; }
          }
          if (omissionAtOrBefore && !directAfterInAyah
            && !opts.resolvedIndices?.has(idx)
            && words[idx].evidence !== 'resolved'
            && idx >= opts.scoringFloorIndex) {
            out[idx] = 'uncertain';
          }
        }
      }
      ayahStart = ayahEnd + 1;
    }
  }

  /* Alias demotion: ayah A's head prefix (>= 3 words) is identical
   * to the next ayah B's head, A's prefix is green and B's head is
   * not — the green prefix is really B being recited while the
   * tracker sat on A (2:68 skipped, 2:69 recited). Two proofs,
   * either suffices:
   *  (i) checker proof: A's suffix is omission-flagged;
   *  (ii) sequence proof (round 2 — the measured 2:68 shape has
   *      NO checker flag at all: mistakes=[], A prefix words 2-7
   *      direct-green, word 1 direct but uncertain, A suffix
   *      8-23 zero direct/green, B prefix 1-7 zero green, B
   *      divergent word 8 direct): A's suffix has zero green AND
   *      zero direct locks, B's whole shared prefix has zero
   *      green, and B's divergent region (first 3 words past the
   *      prefix) carries a direct lock — the reciter demonstrably
   *      resumed on B's suffix, so the prefix locks were B's
   *      prefix heard through A. Genuine A+B recitation locks A's
   *      suffix and B's prefix and never matches; reciting A's
   *      prefix then stopping/jumping elsewhere leaves B's
   *      divergent region unlocked and never matches.
   * Demote A's prefix to uncertain: never missed (it may have
   * been said), and never transfer the credit to B (B stays
   * exactly as classified — no forced alignment). */
  if (opts.aliasNormalised && opts.aliasAyahKeys
    && opts.aliasNormalised.length === n && opts.aliasAyahKeys.length === n) {
    const normalised = opts.aliasNormalised;
    const ayahKeys = opts.aliasAyahKeys;
    const heads: number[] = [];
    for (let k = 0; k < n; k++) {
      if (k === 0 || ayahKeys[k] !== ayahKeys[k - 1]) heads.push(k);
    }
    for (let hi = 0; hi < heads.length; hi++) {
      const a = heads[hi];
      const aEnd = hi + 1 < heads.length ? heads[hi + 1] - 1 : n - 1;
      for (let hj = hi + 1; hj <= Math.min(heads.length - 1, hi + 2); hj++) {
        const b = heads[hj];
        if (b - a > 64) continue;
        const bEnd = hj + 1 < heads.length ? heads[hj + 1] - 1 : n - 1;
        const maxLen = Math.min(aEnd - a + 1, bEnd - b + 1);
        let len = 0;
        while (len < maxLen && normalised[a + len] !== ''
          && normalised[a + len] === normalised[b + len]) len++;
        if (len < 3) continue;
        const suffixFlagged = words.slice(a + len, aEnd + 1).some(
          (w) => w.checkerClass === 'omitted_word'
            || w.checkerClass === 'skipped_passage',
        );
        // Sequence proof (see above): no checker flag needed when
        // the lock sequence itself shows the resume on B's suffix.
        const suffixSilent = a + len <= aEnd
          && words.slice(a + len, aEnd + 1).every((_, off) => {
            const k = a + len + off;
            return !green(k) && !direct.has(k);
          });
        const counterpartPrefixSilent = words
          .slice(b, b + len)
          .every((_, off) => !green(b + off) && !direct.has(b + off));
        const divergentDirect = [0, 1, 2].some(
          (d) => b + len + d <= bEnd && direct.has(b + len + d),
        );
        const sequenceProof = suffixSilent
          && counterpartPrefixSilent && divergentDirect;
        if (!suffixFlagged && !sequenceProof) continue;
        if (green(b)) continue; // B's head green: no alias verdict
        let greenPrefix = 0;
        for (let k = a; k < a + len; k++) if (green(k)) greenPrefix++;
        if (greenPrefix < 3) continue;
        for (let k = a; k < a + len; k++) {
          if (green(k) && k >= opts.scoringFloorIndex) out[k] = 'uncertain';
        }
      }
    }
  }
  return out;
}

/**
 * Improved re-analysis merge decision for one word.
 * Returns 'upgrade' | 'demote' | 'keep'.
 *  - Never upgrade a live missed/wrong/extra (skipped stays skipped,
 *    however the second pass reads it).
 *  - Upgrade not-reached/uncertain only on second-pass DIRECT lock
 *    (conf>=0.5), or span-clean second pass agreeing with live span
 *    evidence (two weak-but-clean readings agreeing).
 *  - Demote a live span-credit green to missed when the second pass
 *    confirms an omission there; never demote direct/resolved green.
 */
export function mergeDecisionImproved(input: {
  liveStatus: string;
  liveEvidence?: string;
  reStatus?: string;
  reEvidence?: string;
  reConfidence?: number;
  checkGap?: boolean;
}): 'upgrade' | 'demote' | 'keep' {
  const { liveStatus, liveEvidence, reStatus, reEvidence } = input;
  if (input.checkGap) return 'keep';
  if (
    (liveStatus === 'correct' || liveStatus === 'self-corrected') &&
    (liveEvidence === 'span' || liveEvidence === 'span-clean') &&
    reStatus === 'missed'
  ) return 'demote';
  if (liveStatus !== 'not-reached' && liveStatus !== 'uncertain') return 'keep';
  if (reStatus !== 'correct' && reStatus !== 'self-corrected' &&
      !(liveEvidence === 'direct-weak' && reEvidence === 'direct-weak' && reStatus === 'uncertain')) return 'keep';
  if ((input.reConfidence ?? 0) < ANCHOR_MIN_CONFIDENCE &&
      !(liveEvidence === 'direct-weak' && reEvidence === 'direct-weak')) return 'keep';
  if (reEvidence === 'direct' || reEvidence === 'resolved') return 'upgrade';
  // Checker-clean second-pass agreement on exact-word weak locks:
  // both passes locked on this word, neither flagged it.
  if (liveEvidence === 'direct-weak' && reEvidence === 'direct-weak' &&
      (reStatus === 'uncertain' || reStatus === 'correct') &&
      (input.reConfidence ?? 0) >= 0.25) return 'upgrade';
  if (reEvidence === 'span-clean' && (liveEvidence === 'span' || liveEvidence === 'span-clean')) return 'upgrade';
  return 'keep';
}

/**
 * Re-analysis window redeclaration (v1.35): a windowed second pass
 * must declare the ayah range its audio actually covers, not the
 * passage head. Given the passage ayahs and the window's word-index
 * span [firstWordIdx, lastWordIdx] (indices into the passage word
 * list with each word's ayah), returns the sub-range to declare and
 * its start ayah. Pure; caller maps ayahs to ExpectedAyah entries.
 */
export function reanalysisWindowRange(
  wordAyahs: readonly number[],
  firstWordIdx: number,
  lastWordIdx: number,
): { fromAyah: number; toAyah: number; startAyah: number } | null {
  if (!wordAyahs.length) return null;
  const a = Math.max(0, Math.min(wordAyahs.length - 1, firstWordIdx));
  const b = Math.max(a, Math.min(wordAyahs.length - 1, lastWordIdx));
  return { fromAyah: wordAyahs[a], toAyah: wordAyahs[b], startAyah: wordAyahs[a] };
}

/* ------------------------------------------------------------------ */
/* v1.35 workstreams 1–10 — pure helpers (improved variant + tools).  */
/* ------------------------------------------------------------------ */

/** WS1 live colour semantics. Blue=tracking evidence, green=direct
 * evidence, amber=uncertain, red=confirmed mistake, withdrawn is
 * visibly taken back (never silently un-lit). */
export const LIVE_STATUS_COLOUR: Record<string, 'blue' | 'green' | 'amber' | 'red' | 'grey'> = {
  tracking: 'blue', correct: 'green', 'self-corrected': 'green',
  uncertain: 'amber', provisional: 'amber',
  wrong: 'red', missed: 'red', extra: 'red',
  withdrawn: 'grey', 'not-reached': 'grey',
};

/** WS2 omission span: expand a confirmed omitted/skipped checker
 * event to each missing word ONCE. Phonetic validation: the span's
 * total normalised length must be plausible for the audio gap
 * (words are ~0.25–0.9s each at normal pace; a span claiming 20
 * words in a 1s gap is alignment noise and is trimmed to the
 * flagged word). No reference is hardcoded. */
export function omissionSpanWords(input: {
  orderedKeys: readonly string[];
  startKey: string;
  endKey?: string | null;
  /** Cursor-gap end (next direct word index), when known. */
  nextDirectIndex?: number;
  normLens: readonly number[];
  gapMs?: number;
}): string[] {
  const start = input.orderedKeys.indexOf(input.startKey);
  if (start < 0) return [];
  let end = start;
  if (input.endKey) {
    const e = input.orderedKeys.indexOf(input.endKey);
    if (e >= start) end = e;
  }
  if (input.nextDirectIndex !== undefined && input.nextDirectIndex > start) {
    end = Math.max(end, input.nextDirectIndex - 1);
  }
  end = Math.min(end, input.orderedKeys.length - 1, start + 63);
  if (input.gapMs !== undefined && input.gapMs > 0) {
    // Plausibility: at least ~120ms per omitted word would have
    // been needed to say them; if the gap is far too short for the
    // claimed span, the span is not trusted beyond the flag.
    const words = end - start + 1;
    if (input.gapMs < words * 120 && words > 3) end = start;
  }
  return [...new Set(input.orderedKeys.slice(start, end + 1))];
}

/** WS3 recovery multi-hypothesis: when the tracker loses the
 * reciter, score competing explanations instead of trusting the
 * first lock (locked != correct). Hypotheses: continued (next
 * words), skipped-ahead, repeated-back, wrong-passage. Returns
 * ranked hypotheses; credit requires the winner to clear the
 * margin, else uncertain. */
export interface RecoveryHypothesis {
  kind: 'continued' | 'skipped-ahead' | 'repeated' | 'wrong-passage';
  atIndex: number;
  score: number;
}
export function rankRecoveryHypotheses(input: {
  lastDirectIndex: number;
  candidateIndex: number;
  candidateConfidence: number;
  checkerOmissionBetween: boolean;
  gapMs: number;
}): RecoveryHypothesis[] {
  const { lastDirectIndex: last, candidateIndex: cand, candidateConfidence: conf } = input;
  const jump = cand - last;
  const hyps: RecoveryHypothesis[] = [];
  hyps.push({ kind: 'continued', atIndex: cand, score: conf * (jump >= 1 && jump <= 3 ? 1 : 0.3) });
  hyps.push({ kind: 'skipped-ahead', atIndex: cand, score: conf * (jump > 3 ? (input.checkerOmissionBetween ? 1 : 0.7) : 0.1) });
  hyps.push({ kind: 'repeated', atIndex: cand, score: conf * (jump <= 0 ? 1 : 0.05) });
  hyps.push({ kind: 'wrong-passage', atIndex: cand, score: (1 - conf) * 0.8 });
  return hyps.sort((a, b) => b.score - a.score);
}
export function recoveryWinner(hyps: RecoveryHypothesis[]): RecoveryHypothesis | null {
  if (!hyps.length) return null;
  const [top, second] = hyps;
  return top.score >= 0.5 && top.score - (second?.score ?? 0) >= 0.15 ? top : null;
}

/** WS4 selective second pass: only difficult audio gets re-analysis
 * (uncertain/weak words, low confidence, capture issues). Clean
 * takes skip it entirely — Stop stays fast. */
export function needsSecondPass(input: {
  uncertainCount: number;
  weakCount: number;
  correctCount: number;
  totalWords: number;
  captureLost: boolean;
  unclear: boolean;
}): { run: boolean; reason: string } {
  if (input.unclear) return { run: true, reason: 'unclear-live' };
  if (input.captureLost) return { run: true, reason: 'capture-loss' };
  if (input.uncertainCount > 0) return { run: true, reason: 'uncertain-words' };
  if (input.weakCount > 0) return { run: true, reason: 'weak-evidence' };
  return { run: false, reason: 'clean-take' };
}

/** WS4 stop timing instrumentation (diagnostics). */
export interface StopTiming {
  ackMs: number | null;      // Stop tap -> UI acknowledgement
  firstResultMs: number | null; // Stop tap -> live result shown
  finalMs: number | null;    // Stop tap -> refined final
}
export function stopTimingSummary(t: StopTiming): string {
  const f = (v: number | null) => (v === null ? '—' : `${Math.round(v)}ms`);
  return `ack ${f(t.ackMs)} · first ${f(t.firstResultMs)} · final ${f(t.finalMs)}`;
}

/** WS5 benchmark stats by clip: median / p95 / worst. */
export function benchmarkStats(valuesMs: readonly number[]): { n: number; median: number; p95: number; worst: number } | null {
  if (!valuesMs.length) return null;
  const s = [...valuesMs].sort((a, b) => a - b);
  return {
    n: s.length,
    median: s[Math.floor(s.length * 0.5)],
    p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))],
    worst: s[s.length - 1],
  };
}
/** WS5 model catalogue honesty: only models actually available
 * (bundled/cached, licence-checked) may be selectable. Larger /
 * alternative packs are listed as unavailable with the reason —
 * never a selector for a model that cannot be obtained. */
export const MODEL_CATALOGUE = [
  { id: 'tilawa-lite', label: 'Tilawa Lite (bundled)', available: true, licence: 'MIT (@tilawa/core)', hosting: 'bundled in app' },
  { id: 'tilawa-full', label: 'Tilawa Full (68MB download)', available: true, licence: 'MIT (@tilawa/core)', hosting: 'tilawa.dev CDN, cached on device' },
  { id: 'larger-alternative', label: 'Larger/alternative model', available: false, licence: 'not verified', hosting: 'no approved hosting — not selectable' },
] as const;

/** WS7 mic quality guidance from level stats. Guidance only —
 * never a score penalty. */
export type MicQuality = 'good' | 'too-quiet' | 'clipping' | 'noisy' | 'silent' | 'interrupted';
export function micQuality(input: {
  peakDb: number; floorDb: number; clipCallbacks: number;
  levelCallbacks: number; maxGapMs: number;
}): { quality: MicQuality; guidanceKey: string } {
  if (input.maxGapMs > 2500 && input.levelCallbacks > 0) return { quality: 'interrupted', guidanceKey: 'micq.interrupted' };
  if (input.levelCallbacks >= 50 && input.peakDb <= -110) return { quality: 'silent', guidanceKey: 'micq.silent' };
  if (input.clipCallbacks > 5) return { quality: 'clipping', guidanceKey: 'micq.clipping' };
  if (input.peakDb < -50) return { quality: 'too-quiet', guidanceKey: 'micq.tooQuiet' };
  if (input.floorDb > -34) return { quality: 'noisy', guidanceKey: 'micq.noisy' };
  return { quality: 'good', guidanceKey: 'micq.good' };
}

/** WS8 private voice calibration (Fatihah/Ikhlas/Falaq/Nas):
 * local-only profile; thresholds may move ONLY inside
 * no-false-green bounds (weak-lock floor 0.25–0.4, never below;
 * direct-green bar stays 0.5). Unproven profiles are stored with
 * applied=false and labelled honestly. */
export interface CalibrationProfile {
  surahs: number[];
  medianLockConfidence: number;
  samples: number;
  createdAt: number;
  applied: boolean;
}
export function calibrationWeakFloor(profile: CalibrationProfile | null): number {
  if (!profile?.applied || profile.samples < 20) return 0.25;
  // A consistently strong voice may raise the weak floor slightly;
  // a weak voice never lowers it below 0.25 (no false green).
  return Math.max(0.25, Math.min(0.4, profile.medianLockConfidence - 0.25));
}
export const CALIBRATION_SURAHS = [1, 112, 113, 114] as const;

/** Compare mode A/B diff (practice-only): differing words with
 * Arabic display + ref + both statuses. Live vs final kept apart
 * by the caller passing final results; liveGreen sets optional. */
export interface CompareWord { key: string; display: string; a: string; b: string; saidOrSkipped: string }
export function compareResults(
  aWords: readonly { surah: number; ayah: number; word: number; status: string; display: string }[],
  bWords: readonly { surah: number; ayah: number; word: number; status: string; display: string }[],
): CompareWord[] {
  const bByKey = new Map(bWords.map((w) => [`${w.surah}:${w.ayah}:${w.word}`, w]));
  const out: CompareWord[] = [];
  for (const w of aWords) {
    const key = `${w.surah}:${w.ayah}:${w.word}`;
    const bw = bByKey.get(key);
    if (!bw || bw.status === w.status) continue;
    const said = (s: string) => s === 'correct' || s === 'self-corrected' ? 'said'
      : s === 'missed' ? 'skipped' : s === 'wrong' ? 'said-differently' : 'unknown';
    out.push({ key, display: w.display, a: w.status, b: bw.status,
      saidOrSkipped: said(w.status) === said(bw.status) ? said(w.status) : `${said(w.status)}/${said(bw.status)}` });
  }
  return out;
}
/** Input identity hash for Compare (same recording proof). FNV-1a
 * over PCM bytes — identity label only, not security. */
export function pcmHash(samples: Int16Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < samples.length; i++) {
    h ^= samples[i] & 0xff; h = Math.imul(h, 0x01000193);
    h ^= (samples[i] >> 8) & 0xff; h = Math.imul(h, 0x01000193);
  }
  return `fnv1a-${(h >>> 0).toString(16).padStart(8, '0')}-${samples.length}`;
}

/** WS9 local test dataset: opt-in, on-device only, no upload.
 * Clip label format + evaluator + 1300-clip goal counter. */
export interface DatasetClip {
  id: string; surah: number; ayahFrom: number; ayahTo: number;
  label: 'clean' | 'omit' | 'wrong' | 'repeat' | 'silence' | 'noise' | 'mid-start';
  omittedKeys?: string[]; durationMs: number; createdAt: number;
}
export const DATASET_GOAL_CLIPS = 1300;
export function datasetProgress(clips: readonly DatasetClip[]): { count: number; goal: number; pct: number; byLabel: Record<string, number> } {
  const byLabel: Record<string, number> = {};
  for (const c of clips) byLabel[c.label] = (byLabel[c.label] ?? 0) + 1;
  return { count: clips.length, goal: DATASET_GOAL_CLIPS,
    pct: Math.min(100, Math.round((clips.length / DATASET_GOAL_CLIPS) * 1000) / 10), byLabel };
}
export function evaluateDatasetClip(
  clip: DatasetClip,
  words: readonly { surah: number; ayah: number; word: number; status: string }[],
): { falseGreen: string[]; located: string[]; pass: boolean } {
  const omitted = new Set(clip.omittedKeys ?? []);
  const falseGreen: string[] = []; const located: string[] = [];
  for (const w of words) {
    const key = `${w.surah}:${w.ayah}:${w.word}`;
    if (!omitted.has(key)) continue;
    if (w.status === 'correct' || w.status === 'self-corrected') falseGreen.push(key);
    else if (w.status === 'missed' || w.status === 'uncertain') located.push(key);
  }
  return { falseGreen, located, pass: falseGreen.length === 0 };
}

/** WS10 Tajweed experiment gate: developer-only, OFF by default,
 * unvalidated, never part of grades. */
export function tajweedExperimentEnabled(prefs: { tajweedDev?: boolean }, devBuild: boolean): boolean {
  return devBuild && prefs.tajweedDev === true;
}
