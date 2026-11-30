// app/hifz/components/AyahClient.tsx — the per-ayah study page island (spec §4.3).
// Server page fetches the verse + word-by-word; this island owns translation
// picking, audio, tafsir (TafsirBlock only in Tafsir mode; the default
// tafsir text is always in the DOM, hidden outside Tafsir mode) and word
// display. The coach
// lives on ONE screen (/hifz/recite) — every recite entry here navigates
// there; no inline coach is mounted on this page (the old green inline
// coach was deleted 2026-11-30).
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  API, AUDIO_BASE, TRANSLATIONS, RECITERS, TAFSIRS, TAFSIR_ID, KHATTAB_TRANSLATION_ID, groupByLanguage, cleanTranslationText, verseText, translationLangDir, translationLangTag,
  type Verse,
} from '../../quran/lib';
import type { HifzSurah } from '../surahs';
import { loadProgress, saveProgress, loadSettings, saveSettings, type HifzProgress } from '../progress';
import { useScriptPref, SCRIPT_LABELS } from '../lib/script';
import { attributionFor } from '../lib/fetch';
import ToolIcon from '../../components/ToolIcon';
import TafsirBlock from './TafsirBlock';
import SearchablePicker from './SearchablePicker';
import SimilarVerses, { type SimilarPartner } from './SimilarVerses';
import { useT } from '../lib/i18n';
import type { WordInfo } from '../lib/fetch';
import { pairWords } from '../lib/fetch';
import { MODE_EVENT, saveMode, type HifzMode } from '../lib/mode';

const TAFSIR_KEY = 'ili_hifz_tafsir_v1';
/** Exported so the Tafsir screen writes the same key AyahClient reads. */
export { TAFSIR_KEY };

type ViewMode = 'arabic' | 'translation' | 'tafsir';

export default function AyahClient({
  surah,
  ayah,
  initialVerse,
  initialWords,
  initialTafsir,
  initialPartners,
  prevKey,
  nextKey,
}: {
  surah: HifzSurah;
  ayah: number;
  initialVerse: Verse;
  initialWords: WordInfo[];
  initialTafsir: string;
  /** Server-read similar-verse partners (SEO Finding 6). Optional:
      callers without it (e.g. Ayat al-Kursi) keep the old client fetch. */
  initialPartners?: SimilarPartner[] | null;
  prevKey: string | null;
  nextKey: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [verse, setVerse] = useState<Verse>(initialVerse);
  const [translationId, setTranslationId] = useState(KHATTAB_TRANSLATION_ID);
  const [reciterId, setReciterId] = useState(7);
  const [tafsirId, setTafsirId] = useState(TAFSIR_ID);
  const translationGroups = useMemo(() => groupByLanguage(TRANSLATIONS), []);
  const tafsirGroups = useMemo(() => groupByLanguage(TAFSIRS), []);
  const [viewMode, setViewMode] = useState<ViewMode>('translation');
  const [script, setScript] = useScriptPref();

  /* ?mode=recite is read client-side so the server page stays static.
   * The coach lives on /hifz/recite. Hard replace, NOT router.replace
   * (2026-12-01: the SPA replace left router residue — a later push
   * to this ayah route re-attached ?mode=recite, so the coach's Back
   * landed on the redirect URL and bounced straight back to the coach;
   * measured in live verification, same class as the surah-page SU2
   * probe fixed 2026-11-30 by the same switch). location.replace has
   * the same history semantics as router.replace (the ?mode=recite URL
   * is an intermediate redirect, not a page — it leaves no entry, so
   * Back from the coach returns to the page before the ayah page),
   * and a full document load of the coach carries no such residue.
   * The old 2.5s safety-net fallback (window.location.assign) is
   * subsumed by this. from=ayah:<slug>:<n> so the coach's back arrow
   * returns to this ayah page. */
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('mode') === 'recite') {
        saveMode('recite');
        window.location.replace(`/hifz/recite?surah=${surah.slug}&ayah=${ayah}&from=ayah%3A${surah.slug}%3A${ayah}`);
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [playing, setPlaying] = useState(false);
  const [playingWord, setPlayingWord] = useState<number | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const [memorised, setMemorised] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  /* Sequential word-by-word playback: play each word's clip in turn,
     highlighting the word card as it sounds. Words come from the
     server-fetched initialWords (same payload as the list below), so no
     extra fetch. Words without audio are skipped; if none has audio, a
     note is shown instead of silence. */
  const wbwAudioRef = useRef<HTMLAudioElement | null>(null);
  const wbwQueueRef = useRef<number[]>([]);
  const [wbwSeqPlaying, setWbwSeqPlaying] = useState(false);
  const [wbwSeqNote, setWbwSeqNote] = useState('');

  useEffect(() => {
    const a = new Audio();
    wbwAudioRef.current = a;
    const onEnded = () => {
      const next = wbwQueueRef.current.shift();
      if (next === undefined) {
        setWbwSeqPlaying(false);
        setPlayingWord(null);
        return;
      }
      playWbwIndex(next);
    };
    a.addEventListener('ended', onEnded);
    return () => {
      a.removeEventListener('ended', onEnded);
      a.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playWbwIndex = (i: number) => {
    const w = wordsRef.current[i];
    const a = wbwAudioRef.current;
    if (!w?.audioUrl || !a) return;
    a.src = `${AUDIO_BASE}${w.audioUrl}`;
    setPlayingWord(i);
    a.play().catch(() => {
      const next = wbwQueueRef.current.shift();
      if (next !== undefined) playWbwIndex(next);
      else {
        setWbwSeqPlaying(false);
        setPlayingWord(null);
      }
    });
  };

  const stopWbwSeq = () => {
    wbwQueueRef.current = [];
    wbwAudioRef.current?.pause();
    setWbwSeqPlaying(false);
    setPlayingWord(null);
  };

  const playAllWords = () => {
    const idx = wordsRef.current.map((w, i) => (w.audioUrl ? i : -1)).filter((i) => i >= 0);
    if (idx.length === 0) {
      setWbwSeqNote(t('ayah.wordAudioUnavailable'));
      return;
    }
    setWbwSeqNote('');
    wbwQueueRef.current = idx.slice(1);
    setWbwSeqPlaying(true);
    playWbwIndex(idx[0]);
  };

  const key = `${surah.id}:${ayah}`;
  const translation = cleanTranslationText(verse.translations?.[0]?.text ?? '');
  const translationName = TRANSLATIONS.find((t) => t.id === translationId)?.name ?? 'Dr. Mustafa Khattab, The Clear Quran';
  const reciterName = RECITERS.find((r) => r.id === reciterId)?.name ?? 'Mishary Alafasy';
  const words = pairWords(verse.text_indopak, initialWords);
  /* Ref so the sequential-playback callbacks above always see the current
     word list even though they were created on an earlier render. */
  const wordsRef = useRef(words);
  wordsRef.current = words;

  useEffect(() => {
    try {
      const b = localStorage.getItem('quran_bookmarks_v2');
      if (b) {
        const raw = JSON.parse(b) as { surahNumber?: number; surah?: number; verseNumber?: number; ayah?: number }[];
        setBookmarked(raw.some((x) => Number(x.surahNumber ?? x.surah) === surah.id && Number(x.verseNumber ?? x.ayah) === ayah));
      }
      const p = loadProgress();
      setMemorised(p.ayahs[key]?.status === 'memorised');
      const storedTafsir = Number(localStorage.getItem(TAFSIR_KEY) ?? '');
      // Stage 8 (§26): the ayah page used to reset to Saheeh
      // International on every load, ignoring the translation picked
      // on the surah page. Read the same saved settings SurahClient
      // writes, so the choice survives surah/ayah navigation.
      const st = loadSettings();
      // The Tafsir screen writes the settings document (and the legacy
      // key); the document wins, the key is the fallback.
      if (TAFSIRS.some((t) => t.id === st.tafsirId)) setTafsirId(st.tafsirId as number);
      else if (TAFSIRS.some((t) => t.id === storedTafsir)) setTafsirId(storedTafsir);
      if (TRANSLATIONS.some((x) => x.id === st.translationId)) setTranslationId(st.translationId);
      if (RECITERS.some((r) => r.id === st.reciterId)) setReciterId(st.reciterId);
    } catch {
      /* storage unavailable */
    }
  }, [surah.id, ayah, key]);

  useEffect(() => {
    try {
      localStorage.setItem(TAFSIR_KEY, String(tafsirId));
      // The Tafsir screen reads the settings document — keep it in
      // step when this page's own picker changes the tafsir.
      const st = loadSettings();
      if (st.tafsirId !== tafsirId) saveSettings({ ...st, tafsirId });
    } catch {
      /* ignore */
    }
  }, [tafsirId]);

  const refetch = useCallback(
    async (tId: number, rId: number) => {
      try {
        // Khattab (131) is not a v4 resource: fetch the verse with
        // the default translation for its shape + audio, then
        // substitute the Khattab text from its own route.
        const res = await fetch(
          `${API}/verses/by_key/${key}?fields=text_indopak,text_uthmani&translations=${tId === KHATTAB_TRANSLATION_ID ? 20 : tId}&audio=${rId}`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!data.verse) return;
        const verse = data.verse as Verse;
        if (tId === KHATTAB_TRANSLATION_ID) {
          try {
            const kRes = await fetch(`/api/quran/khattab/${key.split(':')[0]}`);
            if (kRes.ok) {
              const kData = (await kRes.json()) as { translations?: Record<number, string> };
              const text = kData.translations?.[verse.verse_number];
              if (typeof text === 'string' && text.length > 0) verse.translations = [{ text }];
            }
          } catch {
            /* keep the default translation as the fallback */
          }
        }
        setVerse(verse);
      } catch {
        /* keep the server-rendered verse */
      }
    },
    [key],
  );

  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void refetch(translationId, reciterId);
    try {
      const st = loadSettings();
      saveSettings({ ...st, translationId, reciterId });
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translationId, reciterId]);

  const playAudio = () => {
    const audio = audioRef.current;
    if (!audio || !verse.audio?.url) return;
    stopWbwSeq();
    audio.src = `${AUDIO_BASE}${verse.audio.url}`;
    setPlaying(true);
    audio.play().catch(() => setPlaying(false));
  };

  const stopAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
    }
    setPlaying(false);
    stopWbwSeq();
  }, [stopWbwSeq]);

  /* Floating mode switcher (Stage 4): apply mode changes in place.
     Recite navigates to /hifz/recite (no inline coach on this page
     since 2026-11-30); Listen stops this ayah's audio first, then
     plays it. Memorise and Test are not handled here — the switcher
     navigates to the surah reader (?mode=memorise) or /hifz/test
     instead. */
  const applyModeRef = useRef<(mode: HifzMode) => void>(() => {});
  applyModeRef.current = (mode: HifzMode) => {
    if (mode === 'reading') {
      stopAudio();
      saveMode('reading');
    } else if (mode === 'recite') {
      stopAudio();
      saveMode('recite');
      router.push(`/hifz/recite?surah=${surah.slug}&ayah=${ayah}&from=ayah%3A${surah.slug}%3A${ayah}`);
    } else if (mode === 'listen') {
      saveMode('listen');
      playAudio();
    }
  };
  useEffect(() => {
    const onMode = (e: Event) => {
      const m = (e as CustomEvent<{ mode: HifzMode }>).detail?.mode;
      if (!m || m === 'test' || m === 'memorise') return;
      e.preventDefault();
      applyModeRef.current(m);
    };
    window.addEventListener(MODE_EVENT, onMode);
    return () => window.removeEventListener(MODE_EVENT, onMode);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => setPlaying(false);
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, []);

  // B1 (2026-11-26): bookmarking showed no confirmation even though
  // it saved. A brief toast now confirms save / removal.
  const [bookmarkToast, setBookmarkToast] = useState<string | null>(null);
  const bookmarkToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showBookmarkToast = (msg: string) => {
    setBookmarkToast(msg);
    if (bookmarkToastTimer.current) clearTimeout(bookmarkToastTimer.current);
    bookmarkToastTimer.current = setTimeout(() => setBookmarkToast(null), 2500);
  };

  const toggleBookmark = () => {
    try {
      const raw = localStorage.getItem('quran_bookmarks_v2');
      const list = raw ? (JSON.parse(raw) as { surahNumber: number; verseNumber: number; surahName: string; timestamp: number }[]) : [];
      const next = bookmarked
        ? list.filter((b) => !(b.surahNumber === surah.id && b.verseNumber === ayah))
        : [...list, { surahNumber: surah.id, verseNumber: ayah, surahName: surah.name, timestamp: Date.now() }];
      localStorage.setItem('quran_bookmarks_v2', JSON.stringify(next));
      setBookmarked(!bookmarked);
      showBookmarkToast(
        bookmarked
          ? `Bookmark removed — ${surah.name} ${surah.id}:${ayah}.`
          : `Bookmarked ✓ — ${surah.name} ${surah.id}:${ayah} saved to your bookmarks.`,
      );
    } catch {
      /* ignore */
    }
  };

  const toggleMemorised = () => {
    try {
      const p = loadProgress();
      const prev = p.ayahs[key];
      const now = new Date().toISOString();
      const next: HifzProgress = {
        ...p,
        ayahs: {
          ...p.ayahs,
          [key]: memorised
            ? { status: 'learning', correctStreak: 0, lastPractised: now, attempts: (prev?.attempts ?? 0) + 1 }
            : { status: 'memorised', correctStreak: 3, lastPractised: now, attempts: (prev?.attempts ?? 0) + 1 },
        },
      };
      saveProgress(next);
      setMemorised(!memorised);
    } catch {
      /* ignore */
    }
  };

  return (
    <div>
      <audio ref={audioRef} preload="none" className="hidden" />
      {/* B1: bookmark confirmation toast (see toggleBookmark). */}
      {bookmarkToast && (
        <p
          role="status"
          className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-full bg-[#102E26] px-4 py-2.5 text-center text-sm font-semibold text-white shadow-lg"
        >
          {bookmarkToast}
        </p>
      )}

      {/* Arabic + translation */}
      <article className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
        <p dir="rtl" lang="ar" translate="no" className={`font-quran ${script === 'uthmani' ? 'font-quran-madani' : ''} text-right text-4xl sm:text-5xl`}>
          {verseText(verse, script)}
        </p>
        {viewMode !== 'arabic' && translation && (
          <p
            lang={translationLangTag(translationId)}
            dir={translationLangDir(translationId)}
            translate="no"
            className="mt-5 text-base leading-relaxed text-[#1C2420]/85 sm:text-lg"
          >
            {translation}
          </p>
        )}
        {viewMode !== 'arabic' && (
          <p className="mt-2 text-xs text-[#1C2420]/50">{t('common.translation')}: {translationName}</p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-4">
          <button
            type="button"
            onClick={playAudio}
            disabled={!verse.audio?.url}
            className="min-h-11 rounded-full bg-[#1FA36B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#102E26] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B]"
          >
            {playing ? t('wbw.playing') : `${t('ayah.listen')} ${reciterName}`}
          </button>
          <button
            type="button"
            onClick={toggleBookmark}
            aria-pressed={bookmarked}
            className="min-h-11 rounded-full border border-[#E5E7EB] px-3.5 py-2 text-sm font-semibold hover:border-[#1FA36B]"
          >
            {bookmarked ? t('ayah.bookmarked') : t('ayah.bookmark')}
          </button>
          <button
            type="button"
            onClick={toggleMemorised}
            aria-pressed={memorised}
            className={`min-h-11 rounded-full border px-3.5 py-2 text-sm font-semibold ${memorised ? 'border-[#1FA36B] bg-[#E4FFF2] text-[#1FA36B]' : 'border-[#E5E7EB] hover:border-[#1FA36B]'}`}
          >
            {memorised ? t('ayah.memorisedUnmark') : t('ayah.markMemorised')}
          </button>
          <Link
            href={`/hifz/recite?surah=${surah.slug}&ayah=${ayah}&from=ayah%3A${surah.slug}%3A${ayah}`}
            className="inline-flex min-h-11 items-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1FA36B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B]"
          >
            {t('ayah.reciteAyah')}
          </Link>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('ayah.viewMode')}>
            <span className="text-sm font-medium">{t('common.view')}</span>
            {(
              [
                ['arabic', t('ayah.arabicOnly')],
                ['translation', t('ayah.arabicTrans')],
                ['tafsir', t('ayah.arabicTransTafsir')],
              ] as [ViewMode, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={viewMode === id}
                onClick={() => setViewMode(id)}
                className={`min-h-11 rounded-full px-3 py-1.5 text-sm font-semibold ${viewMode === id ? 'bg-[#102E26] text-white' : 'border border-[#E5E7EB] hover:border-[#1FA36B]'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span className="shrink-0">{t('common.translation')}</span>
            <SearchablePicker
              label={t('common.translation')}
              value={translationId}
              groups={translationGroups}
              onChange={setTranslationId}
              searchPlaceholder={t('picker.searchTranslations')}
              noResults={t('picker.noResults')}
            />
          </div>
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span className="shrink-0">{t('common.tafsir')}</span>
            <SearchablePicker
              label={t('common.tafsir')}
              value={tafsirId}
              groups={tafsirGroups}
              onChange={setTafsirId}
              searchPlaceholder={t('picker.searchTafsirs')}
              noResults={t('picker.noResults')}
            />
          </div>
          <label className="flex min-w-0 items-center gap-2 text-sm font-medium">
            {t('common.reciter')}
            <select
              value={reciterId}
              onChange={(e) => setReciterId(Number(e.target.value))}
              className="min-w-0 min-h-11 flex-1 rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-2 py-2 text-sm"
            >
              {RECITERS.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 items-center gap-2 text-sm font-medium">
            {t('common.script')}
            <select
              value={script}
              onChange={(e) => setScript(e.target.value as 'indopak' | 'uthmani')}
              className="min-w-0 min-h-11 flex-1 rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-2 py-2 text-sm"
            >
              {(Object.keys(SCRIPT_LABELS) as ('indopak' | 'uthmani')[]).map((s) => (
                <option key={s} value={s}>{SCRIPT_LABELS[s]}</option>
              ))}
            </select>
          </label>
        </div>
        {script === 'uthmani' && (
          <p className="mt-3 text-xs leading-relaxed text-[#5b6b62]">
            {t('surah.uthmaniNote')}
          </p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-[#5b6b62]">
          {TRANSLATIONS.length} {t('ayah.translationsCount')} · {TAFSIRS.length} {t('ayah.tafsirsCount')} · {RECITERS.length} {t('ayah.recitationsCount')} — {t('ayah.allFree')}. {attributionFor(translationId, tafsirId)}
        </p>

        {/* Tafsir (SEO Finding 6): the server-fetched default-tafsir text
            is ALWAYS in the DOM — hidden outside Tafsir mode — so it is
            in the served HTML while only visible in Tafsir mode. The
            TafsirBlock component (non-default tafsir id, client-fetched)
            still mounts ONLY in Tafsir mode (commit 12a3449 — do not
            regress); the always-rendered block below uses only the
            already-fetched server text and performs no fetch. */}
        <div className={viewMode === 'tafsir' ? 'mt-4' : 'mt-4 hidden'}>
          {tafsirId === TAFSIR_ID && initialTafsir ? (
            <div className="rounded-xl bg-[#FFFBF2] border border-[#E5E7EB] p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-[#1FA36B]">Tafsir Ibn Kathir (Abridged)</p>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#1C2420]/85">{initialTafsir}</p>
            </div>
          ) : viewMode === 'tafsir' ? (
            <TafsirBlock key={`${key}:${tafsirId}`} verseKey={key} tafsirId={tafsirId} />
          ) : null}
        </div>
      </article>

      {/* Word-by-word */}
      <section aria-labelledby="wbw-heading" className="mt-6 rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wbw-heading" className="text-lg font-bold text-[#102E26]">{t('ayah.wordByWord')}</h2>
          {words.length > 0 && (
            <button
              type="button"
              onClick={wbwSeqPlaying ? stopWbwSeq : playAllWords}
              className="min-h-11 rounded-full bg-[#1FA36B] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#102E26] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B]"
            >
              {wbwSeqPlaying ? t('common.stop') : t('ayah.playAll')}
            </button>
          )}
        </div>
        {wbwSeqNote && (
          <p role="status" className="mt-2 text-sm text-[#7A5C00]">{wbwSeqNote}</p>
        )}
        {words.length === 0 ? (
          <p className="mt-2 text-sm text-[#5b6b62]">{t('wbw.unavailable')}</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {words.map((w, i) => (
              <li key={i} className={`rounded-lg border px-2.5 py-1.5 text-center ${playingWord === i ? 'border-[#FFB800] bg-[#FFB800]/15 ring-1 ring-[#FFB800]' : 'border-[#E5E7EB] bg-[#FFFBF2]'}`}>
                <span dir="rtl" lang="ar" translate="no" className="font-quran block text-xl leading-snug text-[#102E26]">{w.arabic}</span>
                {w.transliteration && <span lang="ar-Latn" translate="no" className="block text-[11px] italic text-[#5b6b62]">{w.transliteration}</span>}
                {w.translation && <span lang="en" translate="no" className="block text-[11px] text-[#1C2420]/75">{w.translation}</span>}
                {w.audioUrl && (
                  <button
                    type="button"
                    aria-label={`${t('wbw.hearIt')} — ${w.transliteration || w.arabic}`}
                    onClick={() => {
                      stopWbwSeq();
                      const audio = new Audio(`${AUDIO_BASE}${w.audioUrl}`);
                      setPlayingWord(i);
                      audio.play().catch(() => setPlayingWord(null));
                      audio.addEventListener('ended', () => setPlayingWord(null), { once: true });
                    }}
                    className="mt-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1FA36B] hover:underline"
                  >
                    {playingWord === i ? t('wbw.playing') : t('wbw.hearIt')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-[#5b6b62]">{t('wbw.via')}</p>
      </section>

      {/* Similar verses (mutashabihat) — derived from the Quran text itself. */}
      <SimilarVerses surah={surah.id} ayah={ayah} ayahText={verse.text_indopak} initialPartners={initialPartners ?? null} />

      {/* Coach, on its own screen — this link is the only recite entry
          here (the old inline coach was deleted 2026-11-30). */}
      <Link
        href={`/hifz/recite?surah=${surah.slug}&ayah=${ayah}&from=ayah%3A${surah.slug}%3A${ayah}`}
        className="min-h-11 mt-6 inline-flex items-center gap-2 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1FA36B]"
      >
        <ToolIcon name="mic" className="h-4 w-4" /> {t('ayah.reciteWithCoach')}
      </Link>

      {/* Prev / next ayah */}
      <nav aria-label={t('ayah.prevNext')} className="mt-8 flex flex-wrap justify-between gap-2">
        {prevKey ? (
          <Link href={`/hifz/${surah.slug}/${prevKey.replace(':', '-')}`} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold hover:border-[#1FA36B]">
            ← {t('ayah.prevAyah')} ({prevKey})
          </Link>
        ) : (
          <span />
        )}
        {nextKey ? (
          <Link href={`/hifz/${surah.slug}/${nextKey.replace(':', '-')}`} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold hover:border-[#1FA36B]">
            {t('ayah.nextAyah')} ({nextKey}) →
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </div>
  );
}
