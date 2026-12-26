/* Coach context declaration (website v6.2, Workstream C).
 *
 * The coach practises ONE ayah, and used to declare ONLY that ayah
 * to the engine. For a 1–3 word ayah (36:1, 55:1, 93:1, 103:1, …)
 * that is not enough evidence for the tracker/verifier to lock:
 * measured with Alafasy fixtures through the real adapter, 7/7
 * single-token first ayahs produced ZERO live green and an
 * uncertain/unclear final — even when the reciter continued into
 * the next ayahs, because those words were outside the declared
 * passage. Declaring the following ayahs as CONTEXT (same surah,
 * until the passage holds enough words) lets a continuing
 * recitation lock and light the practised ayah live, while a lone
 * short ayah followed by stop stays honestly `uncertain` — no
 * threshold is lowered and no green is invented.
 *
 * Scoring stays target-only: filterCoachResult drops every
 * context word/mistake/note and recomputes the counts from the
 * practised ayah alone, so context can never inflate accuracy,
 * mastery, the mistake log or pronunciation notes.
 */
/* Structural slice of the adapter's SessionResult — declared here
 * so this module stays dependency-free (the adapter import would
 * drag the engine types into every consumer/test compile). */
export interface CoachResultLike {
  words: { surah: number; ayah: number; status: string }[];
  correctCount: number;
  reachedCount: number;
  missedCount: number;
  extraCount: number;
  uncertainCount: number;
  selfCorrectedCount: number;
  unclear: boolean;
  noSpeech: boolean;
  mistakes: { location: { surah: number; ayah: number } }[];
  pronunciationNotes?: { location: { surah: number; ayah: number } }[];
}

export interface CoachContextAyah {
  surah: number;
  ayah: number;
  text: string;
  uthmaniText?: string;
}

/* Enough words for a lock (the reader's first lock lands a few
 * words in); capped so a short ayah never drags half a surah of
 * context behind it. */
export const COACH_CONTEXT_MIN_WORDS = 10;
export const COACH_CONTEXT_MAX_EXTRA_AYAHS = 3;

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** The declared passage for a coach take on ayahs[index]: the
 *  practised ayah plus following same-surah ayahs while the total
 *  is under COACH_CONTEXT_MIN_WORDS (max COACH_CONTEXT_MAX_EXTRA_AYAHS
 *  extra). A long ayah declares alone, exactly as before. */
export function coachContextAyahs<T extends CoachContextAyah>(
  ayahs: readonly T[],
  index: number,
): T[] {
  const target = ayahs[index];
  if (!target) return [];
  const out: T[] = [target];
  let words = wordCount(target.uthmaniText ?? target.text);
  for (
    let i = index + 1;
    i < ayahs.length &&
    out.length - 1 < COACH_CONTEXT_MAX_EXTRA_AYAHS &&
    words < COACH_CONTEXT_MIN_WORDS;
    i++
  ) {
    const next = ayahs[i];
    if (next.surah !== target.surah || next.ayah !== out[out.length - 1].ayah + 1) break;
    out.push(next);
    words += wordCount(next.uthmaniText ?? next.text);
  }
  return out;
}

/** Reduce a context-declared take's result to the practised ayah:
 *  context words/mistakes/pronunciation notes are removed and the
 *  counts recomputed with the adapter's own definitions
 *  (reached = status !== 'not-reached'; correct includes
 *  self-corrected). `unclear` becomes "nothing of the practised
 *  ayah was reached" — a take that only reached context words
 *  never proved the practised ayah. Everything else (duration,
 *  recording, latency, mode, followOnly) passes through. */
export function filterCoachResult<T extends CoachResultLike>(
  res: T,
  target: { surah: number; ayah: number },
): T {
  const words = res.words.filter(
    (w) => w.surah === target.surah && w.ayah === target.ayah,
  );
  if (words.length === res.words.length) return res;
  let correctCount = 0;
  let reachedCount = 0;
  let missedCount = 0;
  let extraCount = 0;
  let uncertainCount = 0;
  let selfCorrectedCount = 0;
  for (const w of words) {
    if (w.status !== 'not-reached') reachedCount++;
    if (w.status === 'correct' || w.status === 'self-corrected') correctCount++;
    if (w.status === 'self-corrected') selfCorrectedCount++;
    if (w.status === 'missed') missedCount++;
    if (w.status === 'extra') extraCount++;
    if (w.status === 'uncertain') uncertainCount++;
  }
  return {
    ...res,
    words,
    correctCount,
    reachedCount,
    missedCount,
    extraCount,
    uncertainCount,
    selfCorrectedCount,
    unclear: reachedCount === 0,
    noSpeech: reachedCount === 0 ? res.noSpeech : false,
    mistakes: res.mistakes.filter(
      (m) => m.location.surah === target.surah && m.location.ayah === target.ayah,
    ),
    pronunciationNotes: (res.pronunciationNotes ?? []).filter(
      (n) => n.location.surah === target.surah && n.location.ayah === target.ayah,
    ),
  };
}
