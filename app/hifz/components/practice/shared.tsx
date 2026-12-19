'use client';

/* Shared shell pieces for the v1.11 practice tools. Split out of
 * PracticeClient (v1.12 smoothness) so each tool is its own lazy
 * chunk: opening one tool no longer parses all twelve. */
import { useEffect, useState } from 'react';
import { API, AUDIO_BASE, cleanIndopak, cleanUthmani } from '../../../quran/lib';
import { ALL_SURAHS } from '../../surahs';
import { loadMistakes, loadProgress, loadSettings, type MistakeEntry } from '../../progress';
import { audioSpokenKeys } from '../../lib/reader-words';
import { practicePoints, type ShareSnapshot } from '../../lib/practice';
import type { CoachAyah } from '../RecitationCoach';
import { t as translate, useT } from '../../lib/i18n';

export const INK = 'var(--t-ink)'; // v1.16 P3: theme var, was hardcoded #1C2420 (unreadable in dark)
export const MUTED = 'var(--t-muted)'; // v1.16 P3: theme var, was hardcoded #5B6B62

export function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-hairline bg-card p-4 shadow-card">{children}</section>
  );
}

export function PrimaryBtn({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="press min-h-11 rounded-full bg-gradient-to-r from-emerald-700 to-teal-700 px-5 text-sm font-semibold text-white shadow disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function GhostBtn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press min-h-11 rounded-full border border-hairline bg-card px-4 text-sm font-semibold"
      style={{ color: INK }}
    >
      {children}
    </button>
  );
}

export function SurahSelect({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
}) {
  const t = useT();
  return (
    <label className="block text-xs font-semibold" style={{ color: MUTED }}>
      {label}
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 min-h-11 w-full rounded-xl border border-hairline bg-card px-3 text-sm"
        style={{ color: INK }}
      >
        {ALL_SURAHS.map((s) => (
          <option key={s.id} value={s.id}>
            {t('practice.surahAyahs').replace('{id}', String(s.id)).replace('{name}', s.name).replace('{n}', String(s.ayahCount))}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface VersePayload {
  verse_key: string;
  text_indopak?: string;
  text_uthmani?: string;
  translations?: { text?: string }[];
  audio?: { url?: string; segments?: CoachAyah['segments'] };
  words?: { text_uthmani?: string; char_type_name?: string }[];
}

export async function fetchCoachAyah(surah: number, ayah: number): Promise<CoachAyah> {
  let reciterId = 7;
  try {
    reciterId = loadSettings().reciterId;
  } catch {
    /* default */
  }
  const res = await fetch(
    `${API}/verses/by_key/${surah}:${ayah}?fields=text_indopak,text_uthmani&words=true&word_fields=text_uthmani&translations=20&audio=${reciterId}`,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { verse?: VersePayload };
  const verse = data.verse;
  if (!verse?.text_indopak && !verse?.text_uthmani) throw new Error('No verse');
  return {
    surah,
    ayah,
    text: cleanIndopak(verse.text_indopak ?? verse.text_uthmani ?? ''),
    uthmaniText: verse.text_uthmani ? cleanUthmani(verse.text_uthmani) : undefined,
    translation: (verse.translations?.[0]?.text ?? '').replace(/<[^>]*>/g, '').trim() || undefined,
    audioUrl: verse.audio?.url,
    segments: verse.audio?.segments,
    segKeys: audioSpokenKeys(verse),
  };
}

export function audioSrc(url?: string): string | null {
  if (!url) return null;
  if (url.startsWith('http') || url.startsWith('/')) return url;
  return AUDIO_BASE + url;
}

export function useProgressData() {
  const [data, setData] = useState<{ progress: ReturnType<typeof loadProgress>; mistakes: MistakeEntry[] } | null>(null);
  useEffect(() => {
    try {
      setData({ progress: loadProgress(), mistakes: loadMistakes() });
    } catch {
      setData(null);
    }
  }, []);
  return data;
}

export function mySnapshot(kind: 'family' | 'league', name: string, league?: string): ShareSnapshot | null {
  try {
    const p = loadProgress();
    const mistakes = loadMistakes().filter((m) => !m.corrected).length;
    let memorised = 0;
    let learning = 0;
    for (const rec of Object.values(p.ayahs)) {
      if (rec.status === 'memorised') memorised++;
      else if (rec.status === 'learning') learning++;
    }
    return {
      v: 1,
      kind,
      name: name.trim().slice(0, 40) || translate('practice.student'),
      streak: p.streak.count,
      memorised,
      learning,
      mistakes,
      points: practicePoints(memorised, p.streak.count),
      ...(league ? { league } : {}),
      date: new Date().toISOString().slice(0, 10),
    };
  } catch {
    return null;
  }
}

export async function shareText(title: string, text: string): Promise<string> {
  try {
    if (navigator.share) {
      await navigator.share({ title, text });
      return translate('practice.shared');
    }
  } catch {
    /* fall through to copy */
  }
  try {
    await navigator.clipboard.writeText(text);
    return translate('practice.copied');
  } catch {
    return translate('practice.copyCode');
  }
}

/* ---------------- 1. Talqin: listen & repeat ---------------- */
