/**
 * app/hifz/lib/practice.ts — pure logic for the v1.11 practice tools
 * (talqin, weak-word drills, mistake map, mutashabihat trainer,
 * revision reminders, Ramadan mode, word meanings, family mode,
 * milestone cards, offline audio packs, voice search, friend
 * leagues). No DOM, no network — unit-tested in tests/practice.test.mjs.
 */

export interface PracticeMistake {
  surah: number;
  ayah: number;
  word: string;
  attempts: number;
  date: string;
  wordIndex?: number;
  corrected?: boolean;
}

export interface PracticeAyahProgress {
  status: 'new' | 'learning' | 'memorised';
  lastPractised: string | null;
  attempts: number;
  lastPeekAt?: string | null;
}

/* ---------------- Ramadan / khatm ---------------- */

/** Expected first fast of Ramadan 1448: Monday 8 February 2027
 *  (Umm al-Qura calendar; first Taraweeh the evening of 7 Feb).
 *  Moon-sighting communities may start a day later — the UI says
 *  "expected" and lets the user shift the date. Verified against
 *  multiple published 2027 calendars on 2026-12-13. */
export const RAMADAN_1448_FIRST_FAST = '2027-02-08';
export const MUSHAF_PAGES = 604;

function parseDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
}

/** Whole days from `todayIso` (YYYY-MM-DD) until the first fast.
 *  Negative once Ramadan has started. */
export function daysUntilRamadan(todayIso: string, firstFastIso = RAMADAN_1448_FIRST_FAST): number {
  return Math.round((parseDay(firstFastIso) - parseDay(todayIso)) / 86400000);
}

/** Pages per day to finish the mushaf in `days` days, and the
 *  catch-up rate when some pages are already done. */
export function khatmDailyPages(totalPages: number, days: number, pagesDone = 0, daysElapsed = 0): {
  pagesPerDay: number;
  catchUpPerDay: number;
  pagesLeft: number;
} {
  const safeDays = Math.max(1, Math.floor(days) || 1);
  const done = Math.min(totalPages, Math.max(0, pagesDone));
  const left = totalPages - done;
  const daysLeft = Math.max(1, safeDays - Math.max(0, Math.floor(daysElapsed) || 0));
  return {
    pagesPerDay: Math.ceil(totalPages / safeDays),
    catchUpPerDay: left === 0 ? 0 : Math.ceil(left / daysLeft),
    pagesLeft: left,
  };
}

/* ---------------- weak words / mistake map ---------------- */

export interface WeakWord {
  surah: number;
  ayah: number;
  word: string;
  wordIndex: number | null;
  misses: number;
  lastDate: string;
}

/** The exact words the user keeps missing: uncorrected mistakes
 *  grouped by word, most-missed first. */
export function weakWords(mistakes: PracticeMistake[], limit = 20): WeakWord[] {
  const byKey = new Map<string, WeakWord>();
  for (const m of mistakes) {
    if (m.corrected) continue;
    const key = `${m.surah}:${m.ayah}:${m.wordIndex ?? m.word}`;
    const prev = byKey.get(key);
    if (prev) {
      prev.misses += Math.max(1, m.attempts || 1);
      if (m.date > prev.lastDate) prev.lastDate = m.date;
    } else {
      byKey.set(key, {
        surah: m.surah,
        ayah: m.ayah,
        word: m.word,
        wordIndex: typeof m.wordIndex === 'number' ? m.wordIndex : null,
        misses: Math.max(1, m.attempts || 1),
        lastDate: m.date,
      });
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b.misses - a.misses || b.lastDate.localeCompare(a.lastDate))
    .slice(0, limit);
}

export type StrengthBand = 'none' | 'started' | 'learning' | 'strong' | 'weak';

export interface SurahStrength {
  surah: number;
  totalAyahs: number;
  memorised: number;
  learning: number;
  mistakes: number;
  band: StrengthBand;
}

/** Whole-Quran strength per surah from real progress + mistakes.
 *  A surah with uncorrected mistakes and little memorised is 'weak'
 *  (needs work); mostly memorised with few mistakes is 'strong'. */
export function surahStrengthMap(
  ayahs: Record<string, PracticeAyahProgress>,
  mistakes: PracticeMistake[],
  surahAyahCounts: number[],
): SurahStrength[] {
  const mistakeCount = new Map<number, number>();
  for (const m of mistakes) {
    if (!m.corrected) mistakeCount.set(m.surah, (mistakeCount.get(m.surah) ?? 0) + Math.max(1, m.attempts || 1));
  }
  return surahAyahCounts.map((total, i) => {
    const surah = i + 1;
    let memorised = 0;
    let learning = 0;
    for (let a = 1; a <= total; a++) {
      const rec = ayahs[`${surah}:${a}`];
      if (!rec) continue;
      if (rec.status === 'memorised') memorised++;
      else if (rec.status === 'learning') learning++;
    }
    const errs = mistakeCount.get(surah) ?? 0;
    const ratio = total > 0 ? memorised / total : 0;
    let band: StrengthBand = 'none';
    if (memorised + learning > 0 || errs > 0) band = 'started';
    if (learning > 0 || ratio >= 0.25) band = 'learning';
    if (ratio >= 0.8 && errs <= Math.max(2, total * 0.05)) band = 'strong';
    if (errs >= 5 && ratio < 0.5) band = 'weak';
    return { surah, totalAyahs: total, memorised, learning, mistakes: errs, band };
  });
}

/* ---------------- revision due ---------------- */

export interface DueAyah {
  surah: number;
  ayah: number;
  reason: 'peeked' | 'mistakes' | 'stale';
  daysSince: number;
}

/** Ayahs due for revision: peeked (help needed), with uncorrected
 *  mistakes, or memorised but not practised for `staleDays`. */
export function dueRevision(
  ayahs: Record<string, PracticeAyahProgress>,
  mistakes: PracticeMistake[],
  now: Date,
  staleDays = 7,
  limit = 30,
): DueAyah[] {
  const mistakeAyahs = new Set(
    mistakes.filter((m) => !m.corrected).map((m) => `${m.surah}:${m.ayah}`),
  );
  const out: DueAyah[] = [];
  for (const [key, rec] of Object.entries(ayahs)) {
    const [surah, ayah] = key.split(':').map(Number);
    if (!surah || !ayah) continue;
    const last = rec.lastPractised ? new Date(rec.lastPractised).getTime() : 0;
    const daysSince = last ? Math.floor((now.getTime() - last) / 86400000) : 999;
    if (rec.lastPeekAt) out.push({ surah, ayah, reason: 'peeked', daysSince });
    else if (mistakeAyahs.has(key)) out.push({ surah, ayah, reason: 'mistakes', daysSince });
    else if (rec.status === 'memorised' && daysSince >= staleDays) {
      out.push({ surah, ayah, reason: 'stale', daysSince });
    }
  }
  const rank = { peeked: 0, mistakes: 1, stale: 2 } as const;
  return out
    .sort((a, b) => rank[a.reason] - rank[b.reason] || b.daysSince - a.daysSince)
    .slice(0, limit);
}

/* ---------------- share codes (family / leagues) ---------------- */

/** A share snapshot: what a student/member chooses to send. No
 *  audio, no email, no account — the code IS the data, carried by
 *  the user (WhatsApp etc.), so it works guest-first and offline.
 *  A checksum catches copy/paste damage. */
export interface ShareSnapshot {
  v: 1;
  kind: 'family' | 'league';
  name: string;
  streak: number;
  memorised: number;
  learning: number;
  mistakes: number;
  points: number;
  /** League name when kind === 'league'. */
  league?: string;
  date: string;
}

function checksum(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeShareCode(snap: ShareSnapshot): string {
  const body = toBase64Url(JSON.stringify(snap));
  return `ILI1.${body}.${checksum(body)}`;
}

export function decodeShareCode(raw: string): ShareSnapshot | null {
  try {
    const text = raw.trim();
    // Accept a full link carrying ?code=… as well as the bare code.
    const match = text.match(/ILI1\.[A-Za-z0-9_-]+\.[a-z0-9]+/);
    if (!match) return null;
    const [, body, sum] = match[0].split('.');
    if (!body || checksum(body) !== sum) return null;
    const snap = JSON.parse(fromBase64Url(body)) as ShareSnapshot;
    if (snap.v !== 1 || (snap.kind !== 'family' && snap.kind !== 'league')) return null;
    if (typeof snap.name !== 'string' || !snap.name.trim()) return null;
    for (const k of ['streak', 'memorised', 'learning', 'mistakes', 'points'] as const) {
      if (typeof snap[k] !== 'number' || !Number.isFinite(snap[k]) || snap[k] < 0) return null;
    }
    return { ...snap, name: snap.name.trim().slice(0, 40) };
  } catch {
    return null;
  }
}

/** League/family points: same honest formula as the global board
 *  (10 per memorised ayah + 5 per streak day). */
export function practicePoints(memorised: number, streak: number): number {
  return Math.max(0, memorised) * 10 + Math.max(0, streak) * 5;
}

/* ---------------- mutashabihat quiz ---------------- */

/** Deterministic pick (seeded) so a quiz round is stable per day. */
export function seededPick<T>(items: T[], seed: number, count: number): T[] {
  const arr = [...items];
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, count);
}
