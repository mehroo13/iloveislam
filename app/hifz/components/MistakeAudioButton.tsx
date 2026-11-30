// app/hifz/components/MistakeAudioButton.tsx — shared mistake-row
// audio + labels (extracted from MyProgressClient, 2026-11-30).
//
// Everything here is REAL data only: a mistake with no recording
// honestly says so (with the reason, when known), and the reciter
// word button plays the ayah's MP3 seeked to the word's Quran.com
// segment — never a fake clip. Row players stop each other: starting
// one pauses any other row audio (own recitation or reciter word).

'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AUDIO_BASE } from '../../quran/lib';
import { DEFAULT_RECITER_ID, loadSettings, type MistakeEntry, type MistakeType } from '../progress';
import { audioSpokenKeys } from '../lib/reader-words';
import { normalizeArabic } from '../lib/alignment';
import { loadSessionAudio } from '../lib/store';
import type { CoachSessionRecord } from '../lib/session-records';
import { useT } from '../lib/i18n';

export type AudioSegment = [number, number, number, number];

/* ------------------------------------------------------------------ */
/*  Row-audio registry — one player at a time.                        */
/* ------------------------------------------------------------------ */

const rowAudios = new Set<HTMLAudioElement>();

function registerRowAudio(a: HTMLAudioElement): void {
  rowAudios.add(a);
}

function unregisterRowAudio(a: HTMLAudioElement): void {
  rowAudios.delete(a);
}

/** Pause every other row player (own recitation or reciter word). */
function stopOtherRowAudio(except: HTMLAudioElement): void {
  for (const a of rowAudios) {
    if (a !== except) a.pause();
  }
}

/* ------------------------------------------------------------------ */
/*  Translated mistake-type labels (the progress.ts taxonomy, in the   */
/*  interface language). The reader's labels ("Wrong word" /          */
/*  "Skipped word") are different and must NOT be used on the          */
/*  overview or the saved-log rows.                                    */
/* ------------------------------------------------------------------ */

export function mistakeTypeLabelT(type: MistakeType | undefined, t: (key: string) => string): string {
  switch (type) {
    case 'incorrect':
      return t('mistake.typeIncorrect');
    case 'extra':
      return t('mistake.typeExtra');
    case 'repeated':
      return t('mistake.typeRepeated');
    case 'sequence':
      return t('mistake.typeSequence');
    case 'skipped':
      return t('mistake.typeSkipped');
    case 'missed':
    default:
      return t('coach.missed');
  }
}

/* ------------------------------------------------------------------ */
/*  Linking a mistake to its session recording.                       */
/* ------------------------------------------------------------------ */

/**
 * Why a mistake row has no playable recording:
 * - 'no-session': no same-day session covers the ayah at all.
 * - 'not-saved': a session covers it, but no audio was saved for it
 *   (recording was off in Settings, or the save failed).
 * - 'gone' is detected at play time instead: the session id exists
 *   but the blob is no longer in the store (deleted via Settings).
 */
export type MistakeAudioStatus =
  | { kind: 'ready'; sessionId: string }
  | { kind: 'no-session' }
  | { kind: 'not-saved' };

export function audioStatusForMistake(
  m: MistakeEntry,
  sessions: CoachSessionRecord[],
): MistakeAudioStatus {
  if (m.sessionId) return { kind: 'ready', sessionId: m.sessionId };
  if (typeof m.date !== 'string') return { kind: 'no-session' };
  const day = m.date.slice(0, 10);
  let best: CoachSessionRecord | null = null;
  let anyMatch = false;
  for (const s of sessions) {
    if (typeof s.date !== 'string' || typeof s.range !== 'string') continue;
    if (s.date.slice(0, 10) !== day) continue;
    // The reader prefixes the range with the surah name
    // ("Al-Fatihah 1:1–7") — strip leading non-digit text before the
    // `^(\d+)` match, or reader sessions never match.
    const rangeText = s.range.trim().replace(/^[^\d]+/, '');
    const match = /^(\d+):(\d+)(?:[–-](\d+))?$/.exec(rangeText);
    if (!match) continue;
    const surah = Number(match[1]);
    const from = Number(match[2]);
    const to = match[3] ? Number(match[3]) : from;
    if (surah !== m.surah || m.ayah < from || m.ayah > to) continue;
    anyMatch = true;
    if (!s.audioId) continue;
    if (!best || s.date > best.date) best = s;
  }
  if (best?.audioId) return { kind: 'ready', sessionId: best.audioId };
  return { kind: anyMatch ? 'not-saved' : 'no-session' };
}

/** Back-compat wrapper: the session id, or undefined when there is none. */
export function audioIdForMistake(m: MistakeEntry, sessions: CoachSessionRecord[]): string | undefined {
  const st = audioStatusForMistake(m, sessions);
  return st.kind === 'ready' ? st.sessionId : undefined;
}

/* ------------------------------------------------------------------ */
/*  Short date + time label for mistake rows (same shape as the        */
/*  overview's dateLabel).                                             */
/* ------------------------------------------------------------------ */

export function formatMistakeDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return (
    d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  );
}

/* ------------------------------------------------------------------ */
/*  Practise link — straight to the coach, skipping the surah-page     */
/*  redirect. `word` is the 0-based spoken rank when known; when it    */
/*  is not (legacy entries), the word text rides along so the coach    */
/*  can still find it by text match.                                   */
/* ------------------------------------------------------------------ */

export function practiseHref(slug: string, ayah: number, wordIndex?: number | null, word?: string): string {
  let href = `/hifz/recite?surah=${slug}&ayah=${ayah}`;
  if (typeof wordIndex === 'number') href += `&word=${wordIndex}`;
  else if (word) href += `&wordText=${encodeURIComponent(word)}`;
  return `${href}&from=mistakes`;
}

/* ------------------------------------------------------------------ */
/*  "Hear my recitation" — the session's stored blob.                  */
/* ------------------------------------------------------------------ */

export function MistakeAudioButton({
  sessionId,
  audioReason,
}: {
  sessionId?: string;
  /** Why there is no recording, when known (see audioStatusForMistake). */
  audioReason?: 'no-session' | 'not-saved';
}) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'none' | 'error'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (audioRef.current) {
        audioRef.current.pause();
        unregisterRowAudio(audioRef.current);
      }
      if (urlRef.current && urlRef.current.startsWith('blob:')) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  if (!sessionId) {
    if (audioReason === 'not-saved') {
      return (
        <span className="text-xs text-[#6B7280]" title={t('share.historyNoAudio')}>
          {t('mistakes.noRecordingOff')}
          {' · '}
          <Link href="/hifz/settings" className="font-semibold text-[#1FA36B] underline">
            {t('mistakes.turnOnInSettings')}
          </Link>
        </span>
      );
    }
    return <span className="text-xs text-[#6B7280]">{t('rb.dash.audioNoRecording')}</span>;
  }
  if (state === 'none') {
    // The session id exists but the blob is gone (deleted via
    // Settings → Privacy, or the save failed) — say so honestly.
    return <span className="text-xs text-[#6B7280]">{t('share.historyAudioGone')}</span>;
  }
  const play = async () => {
    if (state === 'playing') {
      audioRef.current?.pause();
      setState('idle');
      return;
    }
    setState('loading');
    try {
      const entry = await loadSessionAudio(sessionId);
      if (!entry) {
        setState('none');
        return;
      }
      const url = URL.createObjectURL(entry.blob);
      urlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      registerRowAudio(audio);
      audio.onended = () => setState('idle');
      audio.onpause = () => setState('idle');
      audio.onerror = () => setState('error');
      stopOtherRowAudio(audio);
      await audio.play();
      setState('playing');
    } catch {
      setState('error');
    }
  };
  return (
    <button
      type="button"
      onClick={play}
      disabled={state === 'loading'}
      className="font-semibold text-[#1FA36B] underline disabled:opacity-50"
    >
      {state === 'loading'
        ? t('common.loading')
        : state === 'playing'
          ? t('rb.dash.audioPauseRecitation')
          : state === 'error'
            ? t('rb.dash.audioCouldntPlay')
            : t('rb.dash.audioHearRecitation')}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/*  Reciter word audio — the ayah's MP3 seeked to the word's segment.  */
/*                                                                     */
/*  NO standalone word-audio file exists: word playback is the ayah's  */
/*  MP3 seeked to the word's Quran.com segment (startMs → endMs), the  */
/*  same mechanism as the coach's playWord. The segment is found via   */
/*  segKeys (spoken numbering) — a raw segments[wordIndex] lookup is   */
/*  WRONG after pause-mark words. One by_chapter request per surah,    */
/*  cached for the session. Offline / no segment = an honest "no       */
/*  audio" state, never a fake player.                                 */
/* ------------------------------------------------------------------ */

export interface SurahVerseAudio {
  /** Uthmani verse text. */
  text: string;
  /** Quran.com audio path (relative to AUDIO_BASE). */
  url: string;
  segments: AudioSegment[];
  /** Spoken key per segment token position (audioSpokenKeys). */
  segKeys: string[];
  /** Raw API words, for the text-match fallback. */
  words: { text_uthmani?: string; text?: string; char_type_name?: string }[];
}

const surahAudioCache = new Map<string, Promise<Map<number, SurahVerseAudio>>>();

/** One by_chapter fetch per surah + reciter, cached. Throws on failure. */
export function getSurahVerseAudio(surah: number, reciterId?: number): Promise<Map<number, SurahVerseAudio>> {
  const reciter = reciterId ?? DEFAULT_RECITER_ID;
  const key = `${surah}:${reciter}`;
  const hit = surahAudioCache.get(key);
  if (hit) return hit;
  const p = (async () => {
    const res = await fetch(
      `/api/quran/verses/by_chapter/${surah}?fields=text_uthmani&words=true&word_fields=text_uthmani&audio=${reciter}&per_page=all`,
    );
    if (!res.ok) throw new Error(`by_chapter ${surah}: ${res.status}`);
    const d = (await res.json()) as {
      verses?: {
        verse_key: string;
        verse_number: number;
        text_uthmani?: string;
        words?: { text_uthmani?: string; text?: string; char_type_name?: string }[];
        audio?: { url?: string; segments?: AudioSegment[] };
      }[];
    };
    const out = new Map<number, SurahVerseAudio>();
    for (const v of d.verses ?? []) {
      if (!v.audio?.url) continue;
      out.set(v.verse_number, {
        text: v.text_uthmani ?? '',
        url: v.audio.url,
        segments: v.audio.segments ?? [],
        segKeys: audioSpokenKeys(v),
        words: v.words ?? [],
      });
    }
    return out;
  })();
  surahAudioCache.set(key, p);
  // A failed fetch must not poison the cache — a retry can succeed.
  p.catch(() => {
    if (surahAudioCache.get(key) === p) surahAudioCache.delete(key);
  });
  return p;
}

/** The segment sounding this word: segKeys lookup first, then the
 *  coach's positional fallback. wordIndex is the 0-based SPOKEN rank;
 *  when it is unknown, the word text is matched (normalised) against
 *  the verse's raw words. */
export function segmentForWord(
  verse: SurahVerseAudio,
  surah: number,
  ayah: number,
  wordIndex: number | null,
  word: string,
): AudioSegment | undefined {
  let key: string | undefined;
  if (wordIndex !== null && wordIndex >= 0) {
    key = `${surah}:${ayah}:${wordIndex + 1}`;
  } else if (word) {
    const norm = normalizeArabic(word);
    const idx = verse.words.findIndex((w) => w.text_uthmani && normalizeArabic(w.text_uthmani) === norm);
    if (idx >= 0) key = verse.segKeys[idx];
  }
  if (key) {
    const seg = verse.segments.find((s) => verse.segKeys[s[1] - 1] === key);
    if (seg) return seg;
  }
  if (wordIndex !== null && verse.segments[wordIndex]) return verse.segments[wordIndex];
  return undefined;
}

/** "Hear the correct word" — the reciter says just this word. */
export function ReciterWordButton({
  surah,
  ayah,
  wordIndex,
  word,
}: {
  surah: number;
  ayah: number;
  /** 0-based spoken rank, when known. */
  wordIndex?: number | null;
  /** Display word, for the text-match fallback when wordIndex is unknown. */
  word?: string;
}) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'none' | 'error'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAtRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      const a = audioRef.current;
      if (a) {
        a.pause();
        unregisterRowAudio(a);
      }
    },
    [],
  );
  if (state === 'none') {
    return <span className="text-xs text-[#6B7280]">{t('mistakes.noWordAudio')}</span>;
  }
  const play = async () => {
    if (state === 'playing') {
      audioRef.current?.pause();
      setState('idle');
      return;
    }
    setState('loading');
    try {
      let reciterId = DEFAULT_RECITER_ID;
      try {
        reciterId = loadSettings().reciterId ?? DEFAULT_RECITER_ID;
      } catch {
        /* default reciter */
      }
      const byAyah = await getSurahVerseAudio(surah, reciterId);
      const verse = byAyah.get(ayah);
      const seg = verse
        ? segmentForWord(verse, surah, ayah, typeof wordIndex === 'number' ? wordIndex : null, word ?? '')
        : undefined;
      if (!verse || !seg) {
        setState('none');
        return;
      }
      let audio = audioRef.current;
      if (!audio) {
        audio = new Audio();
        audioRef.current = audio;
        registerRowAudio(audio);
      }
      stopOtherRowAudio(audio);
      const startMs = seg[2];
      const endMs = Math.max(seg[3], startMs + 200);
      stopAtRef.current = endMs / 1000;
      audio.onended = () => setState('idle');
      audio.onpause = () => setState('idle');
      audio.onerror = () => setState('error');
      audio.ontimeupdate = () => {
        if (stopAtRef.current !== null && audio && audio.currentTime >= stopAtRef.current) {
          audio.pause();
        }
      };
      audio.src = `${AUDIO_BASE}${verse.url}`;
      audio.load();
      // Seek needs metadata; wait for it (bounded) instead of
      // playing the ayah from the start.
      await new Promise<void>((resolve) => {
        if (!audio || audio.readyState >= 1) return resolve();
        const onMeta = () => {
          audio?.removeEventListener('loadedmetadata', onMeta);
          resolve();
        };
        audio.addEventListener('loadedmetadata', onMeta);
        window.setTimeout(() => {
          audio?.removeEventListener('loadedmetadata', onMeta);
          resolve();
        }, 4000);
      });
      try {
        audio.currentTime = Math.max(0, startMs / 1000);
      } catch {
        /* play anyway — the word may still sound */
      }
      await audio.play();
      setState('playing');
    } catch {
      setState('error');
    }
  };
  return (
    <button
      type="button"
      onClick={play}
      disabled={state === 'loading'}
      className="font-semibold text-[#1FA36B] underline disabled:opacity-50"
    >
      {state === 'loading'
        ? t('common.loading')
        : state === 'playing'
          ? t('rb.dash.audioPauseRecitation')
          : state === 'error'
            ? t('rb.dash.audioCouldntPlay')
            : t('mistakes.hearCorrectWord')}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/*  Ayah text, via the same cached by_chapter fetch (the detail panel  */
/*  shows the ayah the word was missed in — the text is NOT stored in  */
/*  the mistake log). Renders nothing while loading or offline.        */
/* ------------------------------------------------------------------ */

export function AyahText({ surah, ayah }: { surah: number; ayah: number }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let reciterId = DEFAULT_RECITER_ID;
        try {
          reciterId = loadSettings().reciterId ?? DEFAULT_RECITER_ID;
        } catch {
          /* default reciter */
        }
        const byAyah = await getSurahVerseAudio(surah, reciterId);
        if (!cancelled) setText(byAyah.get(ayah)?.text ?? '');
      } catch {
        if (!cancelled) setText('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [surah, ayah]);
  if (!text) return null;
  return (
    <p dir="rtl" lang="ar" className="font-quran text-right text-xl leading-loose text-[#111827]">
      {text}
    </p>
  );
}
