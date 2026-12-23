// app/hifz/components/AyahClient.tsx — the per-ayah study page island (spec §4.3).
// Server page fetches the verse + word-by-word; this island owns translation
// picking, audio, tafsir (TafsirBlock only in Tafsir mode; the default
// tafsir text is always in the DOM, hidden outside Tafsir mode) and word
// display. The coach
// lives on ONE screen (/hifz/recite) — every recite entry here navigates
// there; no inline coach is mounted on this page (the old green inline
// coach was deleted 2026-11-30).
'use client';

import {V150} from '../lib/study150';
import {jsx as jsx150} from 'react/jsx-runtime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  API, AUDIO_BASE, TRANSLATIONS, RECITERS, TAFSIRS, TAFSIR_ID, KHATTAB_TRANSLATION_ID, groupByLanguage, cleanTranslationText, verseText, translationLangDir, translationLangTag,
  type Verse,
} from '../../quran/lib';
import type { HifzSurah } from '../surahs';
import { loadProgress, saveProgress, loadSettings, saveSettings, setAyahMemorised } from '../progress';
import { useScriptPref, SCRIPT_LABELS } from '../lib/script';
import ToolIcon from '../../components/ToolIcon';
import TafsirBlock from './TafsirBlock';
import SearchablePicker from './SearchablePicker';
import SimilarVerses, { type SimilarPartner } from './SimilarVerses';
import { useT } from '../lib/i18n';
import type { WordInfo } from '../lib/fetch';
import { pairWords } from '../lib/fetch';
import { MODE_EVENT, saveMode, type HifzMode } from '../lib/mode';
import { validateVerseByKey, isValidReciterId, isValidTranslationId, type StudyStatus } from '../lib/study-fetch';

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
  const [wordsState, setWordsState] = useState<WordInfo[]>(initialWords);
  const [translationId, setTranslationId] = useState(KHATTAB_TRANSLATION_ID);
  const [reciterId, setReciterId] = useState(7);
  const [tafsirId, setTafsirId] = useState(TAFSIR_ID);
  // v1.27 study status + loaded-audio identity (play disabled
  // while loaded reciter != selected reciter).
  const [studyStatus, setStudyStatus] = useState<StudyStatus>(initialVerse.text_indopak ? 'ready' : 'loading');
  const [loadedReciterId, setLoadedReciterId] = useState<number | null>(initialVerse.text_indopak ? 7 : null);
  const studyGenRef = useRef(0);
  const studyAbortRef = useRef<AbortController | null>(null);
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
  const words = pairWords(verse.text_indopak, wordsState);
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
      // v1.27: validated by_key fetch — ids checked, verse_key
      // must match the request, translation picked by
      // resource_id, abort + stale-generation guard, status
      // machine with localized retry below.
      if (!isValidTranslationId(tId) || !isValidReciterId(rId)) {
        setStudyStatus('failed');
        return;
      }
      const generation = ++studyGenRef.current;
      studyAbortRef.current?.abort();
      const controller = new AbortController();
      studyAbortRef.current = controller;
      setStudyStatus('loading');
      try {
        const res = await fetch(
          `${API}/verses/by_key/${key}?fields=text_indopak,text_uthmani&translations=${tId === KHATTAB_TRANSLATION_ID ? 20 : tId}&audio=${rId}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: unknown = await res.json();
        const rawVerse = (data as { verse?: Verse }).verse;
        if (tId === KHATTAB_TRANSLATION_ID && rawVerse) {
          try {
            const kRes = await fetch(
              `/api/quran/khattab/${key.split(':')[0]}`,
              { signal: controller.signal },
            );
            if (kRes.ok) {
              const kData = (await kRes.json()) as { translations?: Record<number, string> };
              const text = kData.translations?.[rawVerse.verse_number];
              rawVerse.translations =
                typeof text === 'string' && text.trim() ? [{ text }] : [];
            }
          } catch (err) {
            if (controller.signal.aborted) throw err;
          }
        }
        if (studyGenRef.current !== generation) return; // stale
        const checked = validateVerseByKey(data, key, tId);
        setStudyStatus(checked.status);
        if (checked.status === 'ready' && checked.verse) {
          setVerse(checked.verse);
          setLoadedReciterId(rId);
        }
      } catch {
        if (studyGenRef.current !== generation) return;
        setStudyStatus(controller.signal.aborted ? 'cancelled' : 'failed');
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

  // CAPACITOR (packaged app, static export): the server page prerenders
  // this screen as a shell (empty initial verse text), so fetch the verse
  // + words on mount. Same API-proxy paths as refetch — never the direct
  // upstream host (it fails on some networks).
  useEffect(() => {
    if (initialVerse.text_indopak) return;
    let alive = true;
    (async () => {
      try {
        const st = loadSettings();
        const tId = TRANSLATIONS.some((x) => x.id === st.translationId) ? st.translationId : KHATTAB_TRANSLATION_ID;
        const rId = RECITERS.some((r) => r.id === st.reciterId) ? st.reciterId : 7;
        await refetch(tId, rId);
      } catch { /* keep placeholder; the picker-change effect retries */ }
      try {
        const res = await fetch(`${API}/verses/by_key/${key}?fields=text_indopak,text_uthmani&words=true`);
        if (res.ok) {
          const data = await res.json();
          const raw = (data as { verse?: { words?: Record<string, unknown>[] } } | null)?.verse?.words;
          if (Array.isArray(raw) && alive) {
            setWordsState(
              raw
                .filter((w) => w.char_type_name === 'word')
                .map((w) => ({
                  position: Number(w.position ?? 0),
                  translation: String((w.translation as { text?: string } | undefined)?.text ?? ''),
                  transliteration: String((w.transliteration as { text?: string } | undefined)?.text ?? ''),
                  audioUrl: typeof w.audio_url === 'string' ? w.audio_url : undefined,
                })),
            );
          }
        }
      } catch { /* keep empty words; the wbw section shows "unavailable" */ }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          ? t('bookmark.removed').replace('{name}', surah.name).replace('{ref}', `${surah.id}:${ayah}`)
          : t('bookmark.added').replace('{name}', surah.name).replace('{ref}', `${surah.id}:${ayah}`),
      );
    } catch {
      /* ignore */
    }
  };

  const toggleMemorised = () => {
    try {
      // setAyahMemorised preserves learnedAt/peek history (SSM v1.12).
      const next = setAyahMemorised(loadProgress(), surah.id, ayah, !memorised);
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
          className="safe-bottom-4 fixed left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 rounded-full bg-[#102E26] px-4 py-2.5 text-center text-sm font-semibold text-white shadow-lg"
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
            disabled={!verse.audio?.url || loadedReciterId !== reciterId || studyStatus === 'loading'}
            className="min-h-12 min-w-12 rounded-full bg-[#15803D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#102E26] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
          >
            {playing ? t('wbw.playing') : `${t('ayah.listen')} ${reciterName}`}
          </button>
          {(studyStatus === 'missing' || studyStatus === 'failed') && (
            <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-sm text-red-700">
              {studyStatus === 'missing' ? t('reader.translationFailed') : t('surah.reloadError')}
              <button
                type="button"
                onClick={() => void refetch(translationId, reciterId)}
                className="min-h-12 rounded-full border border-red-200 px-4 py-2 font-semibold hover:border-red-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                {t('common.retry')}
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={toggleBookmark}
            aria-pressed={bookmarked}
            className="min-h-11 rounded-full border border-[#E5E7EB] px-3.5 py-2 text-sm font-semibold hover:border-[#15803D]"
          >
            {bookmarked ? t('ayah.bookmarked') : t('ayah.bookmark')}
          </button>
          <button
            type="button"
            onClick={toggleMemorised}
            aria-pressed={memorised}
            className={`min-h-11 rounded-full border px-3.5 py-2 text-sm font-semibold ${memorised ? 'border-[#15803D] bg-[#E4FFF2] text-[#15803D]' : 'border-[#E5E7EB] hover:border-[#15803D]'}`}
          >
            {memorised ? t('ayah.memorisedUnmark') : t('ayah.markMemorised')}
          </button>
          <Link
            href={`/hifz/recite?surah=${surah.slug}&ayah=${ayah}&from=ayah%3A${surah.slug}%3A${ayah}`}
            className="inline-flex min-h-11 items-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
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
                className={`min-h-11 rounded-full px-3 py-1.5 text-sm font-semibold ${viewMode === id ? 'bg-[#102E26] text-white' : 'border border-[#E5E7EB] hover:border-[#15803D]'}`}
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
              <p className="text-xs font-bold uppercase tracking-wide text-[#15803D]">Tafsir Ibn Kathir (Abridged)</p>
              <div lang="en" dir="ltr" className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#1C2420]/85">{V150.english(jsx150,169,initialTafsir,initialTafsir)}</div>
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
              className="min-h-11 rounded-full bg-[#15803D] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#102E26] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#15803D]"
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
                      // v1.24: single-word audio shares wbwAudioRef so
                      // a rapid second tap stops the first word —
                      // never two word clips overlapping.
                      stopWbwSeq();
                      const audio = new Audio(`${AUDIO_BASE}${w.audioUrl}`);
                      wbwAudioRef.current = audio;
                      setPlayingWord(i);
                      audio.play().catch(() => { if (wbwAudioRef.current === audio) setPlayingWord(null); });
                      audio.addEventListener('ended', () => { if (wbwAudioRef.current === audio) setPlayingWord(null); }, { once: true });
                    }}
                    className="mt-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#15803D] hover:underline"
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
        className="min-h-11 mt-6 inline-flex items-center gap-2 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D]"
      >
        <ToolIcon name="mic" className="h-4 w-4" /> {t('ayah.reciteWithCoach')}
      </Link>

      {/* Prev / next ayah */}
      <nav aria-label={t('ayah.prevNext')} className="mt-8 flex flex-wrap justify-between gap-2">
        {prevKey ? (
          <Link href={`/hifz/${surah.slug}/${prevKey.replace(':', '-')}`} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold hover:border-[#15803D]">
            ← {t('ayah.prevAyah')} ({prevKey})
          </Link>
        ) : (
          <span />
        )}
        {nextKey ? (
          <Link href={`/hifz/${surah.slug}/${nextKey.replace(':', '-')}`} className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold hover:border-[#15803D]">
            {t('ayah.nextAyah')} ({nextKey}) →
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </div>
  );
}
