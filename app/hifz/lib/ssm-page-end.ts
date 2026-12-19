/**
 * app/hifz/lib/ssm-page-end.ts — UI-side helpers for Sabaq/Sabqi/
 * Manzil that lib/ssm.ts deliberately does not import: the Madani
 * page ranges (40 KB data, only needed by the daily screen and the
 * dashboard card chunks) and display labels.
 */
import { editionPageForVerse, firstVerseOfEditionPage } from './mushaf-page-ranges';
import { parseKey, type SsmOptions } from './ssm';
import { ALL_SURAHS, getSurahById } from '../surahs';
import type { MistakeEntry } from '../progress';

/** Last ayah key of the Madani (1405) page containing `key`. */
export function ssmPageEndForKey(key: string): string | null {
  if (!parseKey(key)) return null;
  const page = editionPageForVerse('madani-1405', key);
  const nextFirst = firstVerseOfEditionPage('madani-1405', page + 1);
  if (!nextFirst) return '114:6'; // last page of the mushaf
  const p = parseKey(nextFirst);
  if (!p) return null;
  if (p.ayah > 1) return `${p.surah}:${p.ayah - 1}`;
  const prev = ALL_SURAHS[p.surah - 2];
  return prev ? `${prev.id}:${prev.ayahCount}` : nextFirst;
}

/** "surah:ayah" keys with uncorrected mistakes (manzil ordering/weak count). */
export function uncorrectedMistakeKeys(mistakes: MistakeEntry[]): string[] {
  return [
    ...new Set(
      mistakes.filter((m) => !m.corrected).map((m) => `${m.surah}:${m.ayah}`),
    ),
  ];
}

/** Options every SSM surface passes to refreshSsm/completePortion. */
export function ssmOptions(mistakes: MistakeEntry[]): SsmOptions {
  return {
    mistakeKeys: uncorrectedMistakeKeys(mistakes),
    pageEndForKey: ssmPageEndForKey,
  };
}

/** Human range for a portion, e.g. "Al-Fatihah 1:1–5" or "Al-Fil 105:1 … Quraysh 106:2". */
export function portionRangeLabel(keys: string[]): string {
  if (keys.length === 0) return '';
  // Portions may be ordered by lesson day (sabqi), not Quran order — label by min/max.
  const parsed = keys.map(parseKey).filter((p): p is { surah: number; ayah: number } => !!p);
  if (parsed.length === 0) return keys[0];
  const ord = (p: { surah: number; ayah: number }) => p.surah * 1000 + p.ayah;
  const first = parsed.reduce((a, b) => (ord(b) < ord(a) ? b : a));
  const last = parsed.reduce((a, b) => (ord(b) > ord(a) ? b : a));
  const firstName = getSurahById(first.surah)?.name ?? `Surah ${first.surah}`;
  if (keys.length === 1) return `${firstName} ${first.surah}:${first.ayah}`;
  if (first.surah === last.surah) {
    return `${firstName} ${first.surah}:${first.ayah}–${last.ayah}`;
  }
  const lastName = getSurahById(last.surah)?.name ?? `Surah ${last.surah}`;
  return `${firstName} ${first.surah}:${first.ayah} … ${lastName} ${last.surah}:${last.ayah}`;
}
