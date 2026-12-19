/**
 * app/hifz/lib/session-records.ts — one record per finished coach session
 * (BA, 2026-11-23).
 *
 * Until now a coach session produced NO session record at all — only
 * per-ayah activity and mistake entries. These records are what session
 * history / analytics read: one row per session, with the REAL measured
 * accuracy from that session's result.
 *
 * ACCURACY HONESTY: `accuracy` is a percentage (0–100) computed as
 * correct / reached words from the session result (engine or self-mark).
 * It is NEVER the synthetic `Math.max(90, 100 - totalMistakes)` formula
 * that the analytics sheet used to derive from the mistake log — a
 * session with no mistakes logged is not automatically 100%, and a
 * session is not 90% just because it had few mistakes.
 *
 * Storage: localStorage key `ili_coach_sessions_v1`, no cap. Audio is
 * NOT stored here — only the `audioId` linking to the recording in the
 * IndexedDB `session-audio` store (see lib/store.ts), when the user has
 * `saveAudio` on and the recording was actually persisted. Everything
 * is local-only and free; nothing is uploaded.
 */

export interface CoachSessionRecord {
  /** Session id (same id as the stored audio, when audio was saved). */
  id: string;
  /** ISO timestamp of the session end. */
  date: string;
  /** Human range label, e.g. "67:1–5". The reader writes the surah
   *  name in front, e.g. "Al-Fatihah 1:1–7". */
  range: string;
  /** Surah name, e.g. "Al-Fatihah" — the reader's session label
   *  (Phase 4). Absent on older coach records, which only have `range`. */
  surah?: string;
  /** Mushaf page the take was on (1–604), recorded by the reader
   *  from 2026-11-25 — the Activity tab's Pages chart counts distinct
   *  pages per day from this. Absent on older sessions, which the
   *  chart honestly leaves out instead of guessing. */
  page?: number;
  /** Mushaf edition the page number belongs to (v1.24 Phase 2): page
   *  42 is different text in Madani vs Indo-Pak, so distinct-page
   *  counts key on edition+page. Absent on older records. */
  edition?: string;
  /** Session length in seconds (excludes any paused time). */
  durationSec: number;
  /** REAL measured accuracy, percent 0–100: correct / reached words. */
  accuracy: number;
  /**
   * D-06 coverage (v1.7): how many words of the declared passage the
   * tracker reached, out of how many the passage holds. `accuracy`
   * stays correct / reached by definition, so a 1-word-correct
   * early stop still reads 100% on its own — these fields are what
   * keep that honest: reachedWords 1 of totalWords 7 is a partial
   * take, never a clean one. Absent on records written before v1.7.
   */
  reachedWords?: number;
  /** Total words in the declared passage for this take (v1.7). */
  totalWords?: number;
  /**
   * True when the take reached EVERY word of the passage
   * (reachedWords === totalWords). A partial take records
   * complete: false and must never count as clean, move the ayah's
   * correct streak, clear mistakes, or mark the ayah memorised
   * (D-06). Absent on pre-v1.7 records, which read as complete.
   */
  complete?: boolean;
  /** Number of missed/wrong words in the session. */
  mistakes: number;
  /** Display text of the missed/wrong words, in passage order — the
   *  session's mistake list (Phase 4). Real said-vs-correct detail
   *  arrives in Phase 5; until then this is the engine's missed/wrong
   *  words. Empty when nothing was missed. */
  mistakeWords?: string[];
  /** Id of the stored recording in the `session-audio` store, when one
   * was saved for this session. Absent when `saveAudio` is off, the
   * recording failed to save, or the session had no mic audio
   * (self-mark). */
  audioId?: string;
}

export const COACH_SESSIONS_KEY = 'ili_coach_sessions_v1';

const KEY = COACH_SESSIONS_KEY;

/** Id for a coach session — crypto.randomUUID with a timestamp
 *  fallback (same shape as RecitationCoach's local helper). */
export function newCoachSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the timestamp fallback */
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRecord(value: unknown): value is CoachSessionRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<CoachSessionRecord>;
  return (
    typeof r.id === 'string' &&
    typeof r.date === 'string' &&
    typeof r.range === 'string' &&
    typeof r.durationSec === 'number' &&
    typeof r.accuracy === 'number' &&
    typeof r.mistakes === 'number'
  );
}

/** All recorded coach sessions, oldest first. Never throws. */
export function listCoachSessions(): CoachSessionRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecord);
  } catch {
    return [];
  }
}

/** Append one finished session's record. No cap. Never throws — a
 * storage failure must never break the feedback screen.
 * D-04/D-10 (v1.7): dedupe by id — a second stop of the same take
 * (double-tap, page change during "processing") must not write a
 * second identical record. */
export function recordCoachSession(record: CoachSessionRecord): boolean {
  // v1.24: true only when newly persisted — a duplicate or a failed
  // (quota) write must not earn practice minutes a second time.
  try {
    if (typeof localStorage === 'undefined') return false;
    if (!isRecord(record)) return false;
    const sessions = listCoachSessions();
    if (sessions.some((s) => s.id === record.id)) return false;
    sessions.push(record);
    localStorage.setItem(KEY, JSON.stringify(sessions));
    return true;
  } catch {
    return false;
  }
}
