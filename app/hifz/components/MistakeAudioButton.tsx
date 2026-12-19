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
import { DEFAULT_RECITER_ID, loadSettings, localDayOfIso, type MistakeEntry, type MistakeType } from '../progress';
import { audioSpokenKeys } from '../lib/reader-words';
import { offlineEntriesForSurah } from '../lib/offline-word-audio';
import { normalizeArabic, splitSpokenWords, splitWords } from '../lib/alignment';
import {
  segmentForSpokenRank,
  spokenRankOfToken,
  spokenWordMatches,
} from '../lib/word-numbering';
import { loadSessionAudio } from '../lib/store';
import type { CoachSessionRecord } from '../lib/session-records';
import { useT, localeTag } from '../lib/i18n';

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
  const day = localDayOfIso(m.date);
  let best: CoachSessionRecord | null = null;
  let anyMatch = false;
  for (const s of sessions) {
    if (typeof s.date !== 'string' || typeof s.range !== 'string') continue;
    if (localDayOfIso(s.date) !== day) continue;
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
    d.toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' })
  );
}

/* ------------------------------------------------------------------ */
/*  Practise link — straight to the coach, skipping the surah-page     */
/*  redirect. `word` is the 0-based spoken rank when known; when it    */
/*  is not (legacy entries), the word text rides along so the coach    */
/*  can still find it by text match. `from` is the coach's back        */
/*  destination — 'mistakes' unless the caller hosts the link          */
/*  elsewhere (My Progress passes 'my-progress', 2026-12-01).          */
/* ------------------------------------------------------------------ */

export function practiseHref(
  slug: string,
  ayah: number,
  wordIndex?: number | null,
  word?: string,
  from: string = 'mistakes',
): string {
  let href = `/hifz/recite?surah=${slug}&ayah=${ayah}`;
  if (typeof wordIndex === 'number') href += `&word=${wordIndex}`;
  else if (word) href += `&wordText=${encodeURIComponent(word)}`;
  return `${href}&from=${encodeURIComponent(from)}`;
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
          <Link href="/hifz/settings" className="font-semibold text-[#15803D] underline">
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
      className="font-semibold text-[#15803D] underline disabled:opacity-50"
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
/*  WRONG after pause-mark words — then the containing/preceding       */
/*  segment (lib/word-numbering.ts segmentForSpokenRank). A word with  */
/*  no segment of its own at source plays the passage around it, and   */
/*  the UI says so; offline / no segment = an honest "no audio"       */
/*  state, never a fake player. One by_chapter request per surah,      */
/*  cached for the session.                                            */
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
    // v1.6 FIX 5 — offline pack: bundled MP3s + segments for the
    // most-recited ayahs (Fatihah, Ayat al-Kursi, 109-114), default
    // reciter only. Offline entries win for packed ayahs; the network
    // still supplies every other ayah of the surah.
    const offlineMap = new Map<number, SurahVerseAudio>();
    for (const e of offlineEntriesForSurah(surah, reciter)) {
      offlineMap.set(e.ayah, {
        text: e.text,
        url: e.url,
        segments: e.segments,
        segKeys: audioSpokenKeys({ verse_key: `${e.surah}:${e.ayah}`, words: e.words }),
        words: e.words,
      });
    }
    try {
      const res = await fetch(
        `https://www.iloveislam.life/api/quran/verses/by_chapter/${surah}?fields=text_uthmani&words=true&word_fields=text_uthmani&audio=${reciter}&per_page=all`,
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
      for (const [ayah, entry] of offlineMap) out.set(ayah, entry);
      return out;
    } catch (err) {
      // Offline or the API failed: packed ayahs still work from the
      // bundled pack instead of failing the whole tap.
      if (offlineMap.size > 0) return offlineMap;
      throw err;
    }
  })();
  surahAudioCache.set(key, p);
  // A failed fetch must not poison the cache — a retry can succeed.
  p.catch(() => {
    if (surahAudioCache.get(key) === p) surahAudioCache.delete(key);
  });
  return p;
}

/** D-09 (v1.7): cache-first single-ayah lookup. When the bundled
 *  offline pack covers this ayah, its entry resolves at once —
 *  the tap no longer waits on a cold whole-surah by_chapter fetch
 *  before showing the mistake detail. The full-surah fetch still
 *  runs in the background to warm the cache for the next ayah.
 *  Unpacked ayahs fall through to the whole-surah fetch as before. */
export function getVerseAudio(
  surah: number,
  ayah: number,
  reciterId?: number,
): Promise<SurahVerseAudio | undefined> {
  const reciter = reciterId ?? DEFAULT_RECITER_ID;
  const packed = offlineEntriesForSurah(surah, reciter).find((e) => e.ayah === ayah);
  if (packed) {
    // Warm the surah cache behind the detail — never blocks the tap.
    void getSurahVerseAudio(surah, reciter).catch(() => {
      /* background warm only */
    });
    return Promise.resolve({
      text: packed.text,
      url: packed.url,
      segments: packed.segments,
      segKeys: audioSpokenKeys({ verse_key: `${packed.surah}:${packed.ayah}`, words: packed.words }),
      words: packed.words,
    });
  }
  return getSurahVerseAudio(surah, reciter).then((byAyah) => byAyah.get(ayah));
}

/** v1.6 FIX 1 — idle prefetch: warm the by_chapter cache for a surah
 *  so tapping a mistake on a mistakes screen shows the ayah text and
 *  the word audio at once instead of waiting on a cold whole-surah
 *  fetch. Never throws and never blocks the caller — a failed prefetch
 *  just means the tap fetches as before. */
export function prefetchSurahAudio(surah: number, reciterId?: number): void {
  try {
    void getSurahVerseAudio(surah, reciterId).catch(() => {
      /* prefetch only — the tap-time fetch retries */
    });
  } catch {
    /* prefetch only */
  }
}

/**
 * The segment sounding this word: segKeys lookup first, then the
 * containing/preceding segment (see lib/word-numbering.ts).
 *
 * `wordIndex` is the 0-based Uthmani SPOKEN rank (REF - 1) — the
 * canonical stored numbering. Legacy entries may carry a TOKEN
 * number instead (reader mistakes stored before the 2026-11-30
 * fix, TestClient entries): the healing path below detects that —
 * the stored word does not normalise-match the Uthmani spoken word
 * at the stored rank — and retries the value as a TOKEN index.
 * The retry is deterministic and logged, so a wrong heal is
 * visible; stored history is never rewritten. When `wordIndex` is
 * unknown, the word text is matched against the Uthmani SPOKEN
 * list (not the raw `verse.words` — the `end` ornament entry would
 * shift indices by ordering accident).
 *
 * The containing fallback means the 8 genuinely-unsegmented words
 * (11:21 idx 2-7, 50:34 idx 3-4, merged at source) play the
 * passage around the word — callers must say so honestly (see
 * `mistakes.wordAudioPassage`), never present it as just the word.
 */
export function segmentForWord(
  verse: SurahVerseAudio,
  surah: number,
  ayah: number,
  wordIndex: number | null,
  word: string,
): AudioSegment | undefined {
  const spoken = splitSpokenWords(verse.text);
  if (wordIndex !== null && wordIndex >= 0) {
    const key = `${surah}:${ayah}:${wordIndex + 1}`;
    // Trust-as-spoken first — but only when the stored word agrees
    // with the Uthmani spoken word at that rank (or there is no
    // stored word to check against).
    if (!word || spokenWordMatches(spoken, wordIndex, word)) {
      const seg = segmentForSpokenRank(verse.segments, verse.segKeys, key);
      if (seg) return seg;
    } else {
      // Mismatch: the stored value is likely a TOKEN number. Heal it.
      const healed = spokenRankOfToken(splitWords(verse.text), wordIndex);
      if (healed !== null && healed !== wordIndex) {
        console.debug('[mistakes] wordIndex healed token->spoken:', {
          surah,
          ayah,
          stored: wordIndex,
          healed,
          word,
        });
        const seg = segmentForSpokenRank(verse.segments, verse.segKeys, `${surah}:${ayah}:${healed + 1}`);
        if (seg) return seg;
      }
    }
  }
  if (word) {
    // Text fallback, against the Uthmani SPOKEN list: first
    // normalised match (a repeated word resolves to its first
    // occurrence, as before — the rank path above is authoritative
    // whenever a wordIndex is stored).
    const norm = normalizeArabic(word);
    const idx = spoken.findIndex((w) => normalizeArabic(w.display) === norm);
    if (idx >= 0) {
      return segmentForSpokenRank(verse.segments, verse.segKeys, `${surah}:${ayah}:${idx + 1}`);
    }
  }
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
  /** True when the last play was a CONTAINING segment (the word has
   *  no segment of its own at source — the audio is the passage
   *  around the word, not just the word; say so honestly). */
  const [playedPassage, setPlayedPassage] = useState(false);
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
      const verse = await getVerseAudio(surah, ayah, reciterId);
      const seg = verse
        ? segmentForWord(verse, surah, ayah, typeof wordIndex === 'number' ? wordIndex : null, word ?? '')
        : undefined;
      if (!verse || !seg) {
        setState('none');
        return;
      }
      // Honest playback: when the segment is a containing one (the
      // word shares its segment with neighbours at source), the
      // audio is the passage around the word — the segment's own
      // word does not match the stored word.
      const segKey = verse.segKeys[seg[1] - 1];
      let passage = false;
      if (segKey && word) {
        const rank = Number(segKey.split(':')[2]) - 1;
        if (!spokenWordMatches(splitSpokenWords(verse.text), rank, word)) passage = true;
      } else if (segKey && typeof wordIndex === 'number') {
        passage = segKey !== `${surah}:${ayah}:${wordIndex + 1}`;
      }
      setPlayedPassage(passage);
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
      audio.src = verse.url.startsWith('/') ? verse.url : `${AUDIO_BASE}${verse.url}`;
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
    <>
      <button
        type="button"
        onClick={play}
        disabled={state === 'loading'}
        className="font-semibold text-[#15803D] underline disabled:opacity-50"
      >
        {state === 'loading'
          ? t('common.loading')
          : state === 'playing'
            ? t('rb.dash.audioPauseRecitation')
            : state === 'error'
              ? t('rb.dash.audioCouldntPlay')
              : t('mistakes.hearCorrectWord')}
      </button>
      {playedPassage && (
        <span className="text-xs text-[#6B7280]">{t('mistakes.wordAudioPassage')}</span>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Ayah text, via the same cached by_chapter fetch (the detail panel  */
/*  shows the ayah the word was missed in — the text is NOT stored in  */
/*  the mistake log). Renders nothing while loading or offline.        */
/* ------------------------------------------------------------------ */

export function AyahText({ surah, ayah }: { surah: number; ayah: number }) {
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  // D-09 (v1.7): a failed load is an explicit state with a retry,
  // not a silently empty panel — the v1.6 code returned null when
  // the text came back '' after a failure.
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Reset for the new ayah/retry — inside the async callback, so
      // the effect body itself sets no state (react-hooks rule).
      setText(null);
      setFailed(false);
      try {
        let reciterId = DEFAULT_RECITER_ID;
        try {
          reciterId = loadSettings().reciterId ?? DEFAULT_RECITER_ID;
        } catch {
          /* default reciter */
        }
        const verse = await getVerseAudio(surah, ayah, reciterId);
        if (!cancelled) {
          if (verse?.text) {
            setText(verse.text);
          } else {
            setText('');
            setFailed(true);
          }
        }
      } catch {
        if (!cancelled) {
          setText('');
          setFailed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [surah, ayah, retryCount]);
  if (text === null) {
    // Still fetching (cold by_chapter on first tap) — say so, so the
    // panel never looks frozen. The v1.6 prefetch usually makes this
    // flash past, not linger.
    return <p className="text-sm text-[#6B7280]">{t('common.loading')}</p>;
  }
  if (!text || failed) {
    return (
      <div className="text-left">
        <p className="text-sm text-[#6B7280]">
          {typeof navigator !== 'undefined' && !navigator.onLine
            ? t('mistake.ayahTextOffline')
            : t('mistake.ayahTextFail')}
        </p>
        <button
          type="button"
          onClick={() => setRetryCount((n) => n + 1)}
          className="mt-2 h-9 rounded-full border border-[#D1D5DB] bg-white px-3 text-[13px] font-bold text-[#111827]"
        >
          {t('coach.tryAgain')}
        </button>
      </div>
    );
  }
  return (
    <p dir="rtl" lang="ar" className="font-quran text-right text-xl leading-loose text-[#111827]">
      {text}
    </p>
  );
}
