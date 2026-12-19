// app/hifz/components/ReciteClient.tsx — the Recite with Coach screen
// (rebuilt 2026-11-27). ONE simple white screen, ONE job: recite.
// The surah + ayah are picked in the header sheet; the coach below
// does Listen → Hide → mic → result. No picker page, no redirect to
// the surah page. Reciter and translation come from Settings.
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { API, KHATTAB_TRANSLATION_ID, cleanIndopak, cleanUthmani } from '../../quran/lib';
import { ALL_SURAHS, getSurahById, type HifzSurah } from '../surahs';
import {
  loadMistakes,
  loadSettings,
  markWordMistakesCorrectedByWord,
  saveMistakes,
  type MistakeEntry,
} from '../progress';
import { lastReadSlug } from '../lib/mode';
import { audioSpokenKeys } from '../lib/reader-words';
import { offlineEntriesForSurah } from '../lib/offline-word-audio';
import { isNonSpokenToken, splitWords } from '../lib/alignment';
import { alignWordLists, refAndDisplayLists } from '../lib/word-numbering';
import { useT } from '../lib/i18n';
import { useModalBackHandler } from './HifzShared';
import type { AudioSegment, CoachAyah } from './RecitationCoach';

const RecitationCoach = dynamic(() => import('./RecitationCoach'), { ssr: false });

interface VersePayload {
  verse_key: string;
  verse_number: number;
  text_indopak?: string;
  text_uthmani?: string;
  translations?: { text?: string }[];
  audio?: { url?: string; segments?: AudioSegment[] };
  words?: { text_uthmani?: string; char_type_name?: string }[];
}

// Param-only resolution (no localStorage): the useState initializers
// below must use this — the server has no localStorage and always
// renders Al-Fatihah, so a first client render of e.g. Al-Baqarah
// (from the saved last-read surah) is a hydration mismatch
// (React error #418). The saved last-read surah is applied after
// mount by the URL-follow effect (resolveSurah), which runs after
// hydration. Returns null when the param names no surah.
function resolveSurahFromParam(param: string | undefined): HifzSurah | null {
  if (!param) return null;
  const bySlug = ALL_SURAHS.find((s) => s.slug === param);
  if (bySlug) return bySlug;
  const id = Number(param);
  if (Number.isFinite(id)) {
    const byId = getSurahById(id);
    if (byId) return byId;
  }
  return null;
}

/** Param first, then the saved last-read surah (localStorage). Only
 *  call from effects / event handlers — never during render. */
function resolveSurah(param: string | undefined): HifzSurah {
  return resolveSurahFromParam(param) ?? ALL_SURAHS.find((s) => s.slug === lastReadSlug()) ?? ALL_SURAHS[0];
}

/** One weak word to drill: surah + ayah + the 0-based SPOKEN word
 *  rank when known (null for legacy entries without wordIndex). */
export interface DrillItem {
  surah: number;
  ayah: number;
  wordIndex: number | null;
}

/** Parse `?drill=2:255:7,3:12:0` — compact surah:ayah:wordIndex
 *  triples, comma-joined, no Arabic text in the URL. Bad triples
 *  are skipped, never crash. Capped at 10, matching the overview. */
function parseDrillParam(raw: string | undefined): DrillItem[] {
  if (!raw) return [];
  const out: DrillItem[] = [];
  for (const part of raw.split(',')) {
    const [s, a, w] = part.split(':');
    const surah = getSurahById(Number(s));
    if (!surah) continue;
    const ayahNum = Number(a);
    const ayah = Number.isFinite(ayahNum) ? Math.max(1, Math.min(ayahNum, surah.ayahCount)) : 1;
    const wi = w === '' || w === undefined ? null : Number(w);
    out.push({ surah: surah.id, ayah, wordIndex: Number.isFinite(wi) ? wi : null });
  }
  return out.slice(0, 10);
}

/** The coach's spoken words for one ayah text (same merge rule as
 *  RecitationCoach: a standalone pause mark rides on the previous
 *  spoken word, never becomes an entry of its own). */
function spokenWords(text: string): { engineIndex: number; display: string }[] {
  const out: { engineIndex: number; display: string }[] = [];
  for (const w of splitWords(text)) {
    if (isNonSpokenToken(w.display)) {
      if (out.length > 0) out[out.length - 1].display += w.display;
      continue;
    }
    out.push({ engineIndex: out.length, display: w.display });
  }
  return out;
}

/**
 * Translate a canonical Uthmani SPOKEN rank (MistakeEntry.wordIndex)
 * to the display (Indo-Pak) spoken rank for this ayah, through the
 * REF->display alignment (word-numbering fix 2a/2d, 2026-11-30).
 * Returns the first display partner, or null when the REF word has
 * no display partner at all (then the caller falls back to text
 * match). Identity when the scripts agree or uthmaniText is absent.
 */
function displayRankForRef(coachAyah: CoachAyah | null, refRank: number): number | null {
  if (!coachAyah || refRank < 0) return null;
  const { ref, display } = refAndDisplayLists(coachAyah.text, coachAyah.uthmaniText);
  if (refRank >= ref.length) return null;
  const alignment = alignWordLists(ref, display);
  const direct = alignment.refToSpoken.get(refRank);
  if (direct !== null && direct !== undefined) return direct;
  return alignment.displayPartners.get(refRank)?.[0] ?? null;
}

/** Display word for a canonical Uthmani SPOKEN rank on this ayah. */
function displayWordForRef(
  coachAyah: CoachAyah | null,
  refRank: number,
): { display: string; wordIndex0: number } | undefined {
  if (!coachAyah) return undefined;
  const displayRank = displayRankForRef(coachAyah, refRank);
  if (displayRank === null) return undefined;
  const display = spokenWords(coachAyah.text)[displayRank]?.display;
  return display ? { display, wordIndex0: displayRank } : undefined;
}

/** Drill-end panel (below the coach — ReciteClient owns the queue):
 *  one row per drilled word with its outcome, a Mark corrected
 *  button for anything still to fix, and the way back. The coach
 *  already auto-marks an ayah corrected on a clean take, so most
 *  words arrive cleared. */
function DrillEndPanel({
  queue,
  resolvedWords,
  onRestart,
}: {
  queue: DrillItem[];
  /** Word display text, keyed `surah:ayah:wordIndex`, resolved from
   *  the ayah text as each item was visited. */
  resolvedWords: Record<string, string>;
  onRestart: () => void;
}) {
  const t = useT();
  const [log, setLog] = useState<MistakeEntry[]>(() => {
    try {
      return loadMistakes();
    } catch {
      return [];
    }
  });
  const [undoPrev, setUndoPrev] = useState<MistakeEntry[] | null>(null);
  const [undoMsg, setUndoMsg] = useState(false);

  // The word text for one item: the resolved display, else the log
  // entry at that surah/ayah/wordIndex.
  const wordFor = (item: DrillItem): string | undefined => {
    if (item.wordIndex !== null) {
      const key = `${item.surah}:${item.ayah}:${item.wordIndex}`;
      if (resolvedWords[key]) return resolvedWords[key];
    }
    const entry = log.find(
      (m) =>
        m.surah === item.surah &&
        m.ayah === item.ayah &&
        (item.wordIndex === null || m.wordIndex === item.wordIndex),
    );
    return entry?.word;
  };

  const markItem = (item: DrillItem, word: string | undefined) => {
    if (!word) return;
    setUndoPrev(log);
    setUndoMsg(false);
    const next = markWordMistakesCorrectedByWord(log, word);
    saveMistakes(next);
    setLog(next);
  };

  const undoLast = () => {
    if (!undoPrev) return;
    saveMistakes(undoPrev);
    setLog(undoPrev);
    setUndoPrev(null);
    setUndoMsg(true);
  };

  return (
    <div className="mt-4 rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
      <p className="text-base font-bold text-[#1C2420]">{t('mistakes.drillDoneTitle')}</p>
      {undoMsg && (
        <p role="status" className="mt-2 text-sm font-semibold text-[#15803D]">
          {t('mistakes.undone')}
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {queue.map((item) => {
          const surah = getSurahById(item.surah);
          const word = wordFor(item);
          const entries = log.filter(
            (m) =>
              m.surah === item.surah &&
              m.ayah === item.ayah &&
              (word ? m.word === word : item.wordIndex === null || m.wordIndex === item.wordIndex),
          );
          const cleared = entries.length > 0 && entries.every((m) => m.corrected);
          return (
            <li key={`${item.surah}:${item.ayah}:${item.wordIndex ?? ''}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F4F5F7] px-3 py-2 text-sm">
              {word ? (
                <span dir="rtl" lang="ar" className="font-quran text-lg">{word}</span>
              ) : (
                <span className="font-semibold text-[#1C2420]">
                  {t('rb.dash.wordNum').replace('{n}', String((item.wordIndex ?? 0) + 1))}
                </span>
              )}
              <span className="text-[#5b6b62]">
                {surah ? surah.name : `${t('common.surah')} ${item.surah}`} {item.surah}:{item.ayah}
              </span>
              {cleared ? (
                <span className="ml-auto rounded-full bg-[#E4FFF2] px-2 py-0.5 text-xs font-bold text-[#15803D]">
                  ✓ {t('mistakes.drillCleared')}
                </span>
              ) : (
                <>
                  <span className="ml-auto text-xs font-semibold text-[#6B7280]">{t('mistakes.drillStillToFix')}</span>
                  {word && (
                    <button
                      type="button"
                      onClick={() => markItem(item, word)}
                      className="inline-flex min-h-9 items-center justify-center rounded-full border border-[#15803D] px-3 py-1 text-xs font-semibold text-[#15803D] hover:bg-[#E4FFF2]"
                    >
                      {t('mistakes.markCorrected')}
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRestart}
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
        >
          {t('mistakes.drillAgain')}
        </button>
        <Link
          href="/hifz/mistakes"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420]"
        >
          {t('mistakes.viewOverview')}
        </Link>
        {undoPrev && (
          <button
            type="button"
            onClick={undoLast}
            className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420]"
          >
            {t('prog.undo')}
          </button>
        )}
      </div>
    </div>
  );
}

export default function ReciteClient({
  initialSurah,
  initialAyah,
  initialFrom,
  initialWordIndex,
  initialWordText,
  initialDrill,
}: {
  /** ?surah= slug or id, from the page's search params. */
  initialSurah?: string;
  /** ?ayah= number, from the page's search params. */
  initialAyah?: number;
  /** ?from= back destination, from the page's search params:
   *  'home' (Practice Mode on the reader) → back goes to /;
   *  'surah:<slug>' (a surah page) → back goes to that surah page;
   *  'ayah:<slug>:<n>' (an ayah page) → back goes to that ayah page;
   *  'juz:<n>' (a Juz page) → back goes to that Juz page;
   *  'mistakes' (the mistakes overview / drill) → back goes to
   *  /hifz/mistakes; 'memorize', 'my-progress', 'test',
   *  'challenges', 'plans', 'juz-amma', 'ayat-al-kursi', 'hub',
   *  'goals' → back goes to that feature page; anything else / absent →
   *  back goes to the Features menu. */
  initialFrom?: string;
  /** ?word= 0-based spoken word rank to practise, from the mistakes
   *  overview. */
  initialWordIndex?: number;
  /** ?wordText= the word itself (legacy entries without a rank) —
   *  the coach finds it by text match. */
  initialWordText?: string;
  /** ?drill= compact surah:ayah:wordIndex triples (weak-words drill). */
  initialDrill?: string;
}) {
  const t = useT();
  const router = useRouter();
  // CAPACITOR (packaged app, static export): the server page no longer
  // passes ?surah=/?ayah=/?from=/?word=/?drill= as props, so read them
  // client-side. useSearchParams updates on back/forward, so the
  // URL-follow effect below keeps following the URL exactly as before.
  const sp = useSearchParams();
  const effSurah = sp.get('surah') ?? initialSurah;
  const effAyah = (() => {
    const raw = sp.get('ayah');
    const n = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : initialAyah;
  })();
  const effFrom = sp.get('from') ?? initialFrom;
  const effWordIndex = (() => {
    const raw = sp.get('word');
    const n = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : initialWordIndex;
  })();
  const effWordText = sp.get('wordText') ?? initialWordText;
  const effDrill = sp.get('drill') ?? initialDrill;
  // Initial state is param-only (resolveSurahFromParam): it must match
  // the server render (Al-Fatihah when no ?surah=). The saved
  // last-read surah is applied after mount by the URL-follow effect.
  const [surah, setSurah] = useState<HifzSurah>(() => resolveSurahFromParam(effSurah) ?? ALL_SURAHS[0]);
  const [ayah, setAyah] = useState<number>(() => {
    const s = resolveSurahFromParam(effSurah) ?? ALL_SURAHS[0];
    const a = effAyah ?? 1;
    return Math.max(1, Math.min(a, s.ayahCount));
  });
  const [from, setFrom] = useState<string | undefined>(effFrom);
  const [wordIndex, setWordIndex] = useState<number | null>(() => effWordIndex ?? null);
  const [wordText, setWordText] = useState<string | undefined>(effWordText);
  const [drillParam, setDrillParam] = useState<string | undefined>(effDrill);
  const [drillQueue, setDrillQueue] = useState<DrillItem[]>(() => parseDrillParam(effDrill));
  const [drillPos, setDrillPos] = useState(0);
  const [drillDone, setDrillDone] = useState(false);
  /** Word display text per drill item, resolved from the ayah text
   *  as each item is visited (the drill URL carries no Arabic). */
  const [drillWords, setDrillWords] = useState<Record<string, string>>({});
  const lastDrillRef = useRef<string | undefined>(effDrill);
  const [coachAyah, setCoachAyah] = useState<CoachAyah | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // v1.8 (item 6): system Back closes the surah/ayah sheet first.
  useModalBackHandler(sheetOpen, () => {
    setSheetOpen(false);
    return true;
  });
  const [sheetSurah, setSheetSurah] = useState<HifzSurah>(surah);
  const [sheetAyah, setSheetAyah] = useState(ayah);
  const runRef = useRef(0);

  // Follow the URL when it changes under us (browser back/forward,
  // or a link from the surah page) — the state is otherwise the source
  // of truth and the URL is kept in step by navigation below.
  useEffect(() => {
    const next = resolveSurah(effSurah);
    const nextAyah = Math.max(1, Math.min(effAyah ?? 1, next.ayahCount));
    setSurah((prev) => (prev.id === next.id ? prev : next));
    setAyah((prev) => (prev === nextAyah ? prev : nextAyah));
    setFrom((prev) => (prev === effFrom ? prev : effFrom));
    setWordIndex(effWordIndex ?? null);
    setWordText(effWordText);
    // A new drill string means a fresh drill (a link in, or
    // back/forward to another drill); the same string carried by
    // goTo must NOT reset the position mid-drill.
    if (effDrill !== lastDrillRef.current) {
      lastDrillRef.current = effDrill;
      setDrillParam(effDrill);
      setDrillQueue(parseDrillParam(effDrill));
      setDrillPos(0);
      setDrillDone(false);
      setDrillWords({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effSurah, effAyah, effFrom, effWordIndex, effWordText, effDrill]);

  // Back destination (2026-11-28, Issue 2; extended 2026-12-01):
  // the coach returns to where the user came from — Home (/) from
  // Practice Mode, the surah page from a surah-page entry, the ayah
  // page from an ayah-page entry (`from=ayah:<slug>:<n>`), the Juz
  // page from a Juz entry (`from=juz:<n>`), the mistakes overview
  // from a practise / drill entry, the search results from a search
  // entry (`from=search:<query>`, URL-encoded by UnifiedSearch),
  // the feature page from a feature entry (memorize, my-progress,
  // test, challenges, plans, juz-amma, ayat-al-kursi, hub, goals), the
  // Features menu otherwise. The `from` value comes from the URL, so
  // only these exact shapes are honoured; anything else falls back
  // to the Features menu. href and label travel together — deriving
  // the label from the href prefix mislabels feature pages as
  // "Back to surah".
  const back = ((): { href: string; label: string } => {
    if (from === 'home') return { href: '/', label: t('recite.back.home') };
    if (from === 'mistakes') return { href: '/hifz/mistakes', label: t('recite.back.mistakes') };
    if (from === 'memorize') return { href: '/hifz/memorize', label: t('recite.back.memorize') };
    if (from === 'my-progress') return { href: '/hifz/my-progress', label: t('recite.back.myProgress') };
    if (from === 'test') return { href: '/hifz/test', label: t('recite.back.test') };
    if (from === 'challenges') return { href: '/hifz/challenges', label: t('recite.back.challenges') };
    if (from === 'plans') return { href: '/hifz/plans', label: t('recite.back.plans') };
    if (from === 'juz-amma') return { href: '/hifz/juz-amma', label: t('recite.back.juzAmma') };
    if (from === 'ayat-al-kursi') return { href: '/hifz/ayat-al-kursi', label: t('recite.back.kursi') };
    if (from === 'hub') return { href: '/hifz', label: t('recite.back.hifz') };
    if (from === 'goals') return { href: '/hifz/goals', label: t('recite.back.goals') };
    if (from?.startsWith('search:')) {
      const raw = from.slice('search:'.length);
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded) return { href: `/hifz/search?q=${encodeURIComponent(decoded)}`, label: t('recite.back.search') };
      } catch {
        /* malformed — fall through to the bare search page */
      }
      return { href: '/hifz/search', label: t('recite.back.search') };
    }
    if (from?.startsWith('surah:')) {
      const slug = from.slice('surah:'.length);
      if (/^[a-z0-9-]+$/.test(slug) && ALL_SURAHS.some((s) => s.slug === slug))
        return { href: `/hifz/${slug}`, label: t('recite.back.surah') };
    }
    if (from?.startsWith('ayah:')) {
      const [slug, n] = from.slice('ayah:'.length).split(':');
      const num = Number(n);
      const s = ALL_SURAHS.find((x) => x.slug === slug);
      // The ayah page route is /hifz/<slug>/<surahId>-<ayah> — a bare
      // /hifz/<slug>/<ayah> 404s ([ref] must match /^\d+-\d+$/).
      if (s && /^[a-z0-9-]+$/.test(slug) && Number.isInteger(num) && num >= 1 && num <= s.ayahCount)
        return { href: `/hifz/${slug}/${s.id}-${num}`, label: t('recite.back.ayah') };
    }
    if (from?.startsWith('juz:')) {
      const n = Number(from.slice('juz:'.length));
      if (Number.isInteger(n) && n >= 1 && n <= 30)
        return { href: `/hifz/juz/${n}`, label: t('recite.back.juz') };
    }
    return { href: '/?dashboard=1', label: t('recite.back.features') };
  })();
  const backHref = back.href;
  const backLabel = back.label;

  const fetchAyah = useCallback(async (s: HifzSurah, a: number) => {
    const run = runRef.current + 1;
    runRef.current = run;
    setLoading(true);
    setLoadFailed(false);
    let reciterId = 7;
    let translationId = 20;
    try {
      const st = loadSettings();
      reciterId = st.reciterId;
      translationId = st.translationId;
    } catch {
      /* defaults */
    }
    try {
      const res = await fetch(
        `${API}/verses/by_key/${s.id}:${a}?fields=text_indopak,text_uthmani&words=true&word_fields=text_uthmani&translations=${translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId}&audio=${reciterId}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { verse?: VersePayload };
      const verse = data.verse;
      if (!verse?.text_indopak && !verse?.text_uthmani) throw new Error('No verse');
      let translation = verse.translations?.[0]?.text ?? '';
      if (translationId === KHATTAB_TRANSLATION_ID) {
        // Khattab (131) is not a v4 resource: substitute its text from
        // the same route the ayah page uses.
        try {
          const kRes = await fetch(`https://www.iloveislam.life/api/quran/khattab/${s.id}`);
          if (kRes.ok) {
            const kData = (await kRes.json()) as { translations?: Record<number, string> };
            const text = kData.translations?.[a];
            if (typeof text === 'string' && text.length > 0) translation = text;
          }
        } catch {
          /* keep the default translation as the fallback */
        }
      }
      if (runRef.current !== run) return;
      setCoachAyah({
        surah: s.id,
        ayah: a,
        text: cleanIndopak(verse.text_indopak ?? verse.text_uthmani ?? ''),
        // Uthmani side for the engine + the REF->display alignment
        // (word-numbering fix 2a): the coach's display text is
        // Indo-Pak, the engine's numbering is Uthmani spoken.
        uthmaniText: verse.text_uthmani ? cleanUthmani(verse.text_uthmani) : undefined,
        translation: translation.replace(/<[^>]*>/g, '').trim() || undefined,
        // v1.6 FIX 5 — offline pack: a packed ayah with the default
        // reciter plays the bundled MP3 (instant, works offline) instead
        // of the network one. Other reciters / ayahs keep the API URL.
        audioUrl: (() => {
          const packed = offlineEntriesForSurah(s.id, reciterId).find((e) => e.ayah === a);
          return packed ? packed.url : verse.audio?.url;
        })(),
        segments: verse.audio?.segments,
        // Spoken numbering (audioSpokenKeys), not the reader's
        // token-numbered audioDisplayKeys: the coach's word list is
        // the spoken list, so a segment's key must be the engine's
        // word number — after a pause-mark word the two numberings
        // diverge (18:56) and a token-numbered key would name the
        // wrong segment.
        segKeys: audioSpokenKeys(verse),
      });
    } catch {
      if (runRef.current !== run) return;
      setLoadFailed(true);
      setCoachAyah(null);
    } finally {
      if (runRef.current === run) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAyah(surah, ayah);
  }, [surah, ayah, fetchAyah]);

  const goTo = useCallback(
    (s: HifzSurah, a: number, opts?: { wordIndex?: number | null; wordText?: string; keepDrill?: boolean }) => {
      const clamped = Math.max(1, Math.min(a, s.ayahCount));
      setSurah(s);
      setAyah(clamped);
      // The target word belongs to the landing ayah only — a plain
      // move drops it (the next ayah has a different word).
      const wi = opts?.wordIndex ?? null;
      setWordIndex(wi);
      setWordText(opts?.wordText);
      if (!opts?.keepDrill) {
        setDrillQueue([]);
        setDrillParam(undefined);
        setDrillPos(0);
        setDrillDone(false);
      }
      try {
        localStorage.setItem(
          'ili_last_read_v1',
          JSON.stringify({ surah: s.id, name: s.name, slug: s.slug, at: Date.now() }),
        );
      } catch {
        /* storage unavailable */
      }
      // Keep ?from= so the back destination survives navigation inside
      // the coach (Next ayah, sheet Go), and ?drill= while drilling.
      const params = new URLSearchParams();
      params.set('surah', s.slug);
      params.set('ayah', String(clamped));
      if (wi !== null) params.set('word', String(wi));
      else if (opts?.wordText) params.set('wordText', opts.wordText);
      if (opts?.keepDrill && drillParam) params.set('drill', drillParam);
      if (from) params.set('from', from);
      router.push(`/hifz/recite?${params.toString()}`);
    },
    [router, from, drillParam],
  );

  const nextSurah = ALL_SURAHS.find((s) => s.id === surah.id + 1) ?? null;
  const hasNext = ayah < surah.ayahCount || nextSurah !== null;
  const drilling = drillQueue.length > 0;
  const goNext = useCallback(() => {
    if (drilling) {
      // The drill owns the queue: advance through it, then show the
      // drill-end panel instead of the next surah.
      if (drillPos < drillQueue.length - 1) {
        const next = drillQueue[drillPos + 1];
        const ns = getSurahById(next.surah) ?? surah;
        setDrillPos(drillPos + 1);
        goTo(ns, next.ayah, { wordIndex: next.wordIndex, keepDrill: true });
      } else {
        setDrillDone(true);
      }
      return;
    }
    if (ayah < surah.ayahCount) goTo(surah, ayah + 1);
    else if (nextSurah) goTo(nextSurah, 1);
  }, [drilling, drillPos, drillQueue, goTo, surah, ayah, nextSurah]);

  // Resolve each drilled word's display text from the ayah once it
  // loads (the drill URL carries no Arabic text).
  useEffect(() => {
    if (!drilling || drillDone) return;
    const item = drillQueue[drillPos];
    if (!item || item.surah !== surah.id || item.ayah !== ayah || !coachAyah) return;
    if (item.wordIndex === null) return;
    const key = `${item.surah}:${item.ayah}:${item.wordIndex}`;
    if (drillWords[key]) return;
    const display = displayWordForRef(coachAyah, item.wordIndex)?.display;
    if (display) setDrillWords((prev) => ({ ...prev, [key]: display }));
  }, [drilling, drillDone, drillQueue, drillPos, surah, ayah, coachAyah, drillWords]);

  // The coach's target word: the current drill item (when it matches
  // the ayah on screen), else the single-word landing (?word= /
  // ?wordText=). The display is resolved from the fetched ayah text.
  const drillItem = drilling && !drillDone ? drillQueue[drillPos] ?? null : null;
  const targetWord = useMemo((): { display: string; wordIndex0: number | null } | undefined => {
    // A canonical REF rank resolves to a display word + display rank.
    // When it does not (out of range for this ayah, or a split/merge
    // with no display partner), fall back to the stored word TEXT from
    // the mistake log: the coach then text-matches it — and shows the
    // honest "couldn't find that word" note when even that fails
    // (word-numbering fix 2c). A silent plain ayah is never the
    // answer when the log knows which word was missed.
    const targetForRefRank = (refRank: number): { display: string; wordIndex0: number | null } | undefined => {
      const resolved = displayWordForRef(coachAyah, refRank);
      if (resolved) return resolved;
      try {
        const entry = loadMistakes().find(
          (m) => m.surah === surah.id && m.ayah === ayah && m.wordIndex === refRank,
        );
        if (entry?.word) return { display: entry.word, wordIndex0: null };
      } catch {
        /* log unreadable — no target */
      }
      return undefined;
    };
    if (drillItem && drillItem.surah === surah.id && drillItem.ayah === ayah) {
      if (drillItem.wordIndex !== null) {
        // Stored wordIndex is the canonical Uthmani SPOKEN rank —
        // translate it to the display rank for the coach to highlight
        // (word-numbering fix 2a). The cached drill display is a
        // fallback when the ayah text is not loaded yet.
        const resolved = displayWordForRef(coachAyah, drillItem.wordIndex);
        if (resolved) return resolved;
        const key = `${drillItem.surah}:${drillItem.ayah}:${drillItem.wordIndex}`;
        const display = drillWords[key];
        if (display) return { display, wordIndex0: null };
        return targetForRefRank(drillItem.wordIndex);
      }
      return undefined;
    }
    if (wordIndex !== null) return targetForRefRank(wordIndex);
    if (wordText) return { display: wordText, wordIndex0: null };
    return undefined;
  }, [drillItem, drillWords, coachAyah, surah, ayah, wordIndex, wordText]);

  const openSheet = () => {
    setSheetSurah(surah);
    setSheetAyah(ayah);
    setSheetOpen(true);
  };

  return (
    <div className="safe-pt-4 safe-pb-16 safe-px-4 mx-auto w-full max-w-xl px-4">
      {/* Header: back to where the user came from (Home, a surah page,
          or the Features menu — see backHref above), and the surah/ayah
          picker. */}
      <div className="flex items-center gap-2">
        <Link
          href={backHref}
          aria-label={backLabel}
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-card text-ink"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 rtl:-scale-x-100" aria-hidden="true"><path d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
        </Link>
        <button
          type="button"
          onClick={openSheet}
          aria-haspopup="dialog"
          className="min-h-11 flex-1 rounded-full border border-[#E5E7EB] bg-white px-4 py-2.5 text-left text-[15px] font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
        >
          {surah.name} · Ayah {ayah}
          <span aria-hidden="true" className="float-right text-[#5b6b62]">⌄</span>
        </button>
      </div>

      {/* The coach. */}
      <div className="mt-4">
        {loading && !coachAyah && (
          <div className="rounded-2xl border border-hairline bg-card p-5 shadow-card" aria-busy="true" aria-label={t('recite.loadingAyah')}>
            <div className="skeleton-bar ml-auto h-8 w-3/4 animate-pulse" />
            <div className="skeleton-bar mt-4 h-4 w-2/3 animate-pulse" />
            <div className="skeleton-bar mx-auto mt-6 h-20 w-20 animate-pulse" />
          </div>
        )}
        {loadFailed && (
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm">
            <p role="alert" className="text-sm text-[#1C2420]">
              {t('recite.loadFailed')}
            </p>
            <button
              type="button"
              onClick={() => void fetchAyah(surah, ayah)}
              className="mt-3 min-h-11 rounded-full border border-[#E5E7EB] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
            >
              {t('recite.tryAgain')}
            </button>
          </div>
        )}
        {coachAyah && (
          <RecitationCoach
            key={`${surah.id}:${ayah}:${drilling ? drillPos : ''}`}
            surah={surah.id}
            surahName={surah.name}
            ayahs={[coachAyah]}
            initialAyahIndex={0}
            onNextAyah={goNext}
            hasNextAyah={drilling ? true : hasNext}
            onSettingsChange={() => void fetchAyah(surah, ayah)}
            targetWord={targetWord}
            drillMode={drilling}
            nextLabel={drilling ? (drillPos < drillQueue.length - 1 ? t('recite.nextWord') : t('recite.finishDrill')) : undefined}
          />
        )}
        {drilling && drillDone && (
          <DrillEndPanel
            queue={drillQueue}
            resolvedWords={drillWords}
            onRestart={() => {
              const first = drillQueue[0];
              if (!first) return;
              setDrillPos(0);
              setDrillDone(false);
              goTo(getSurahById(first.surah) ?? surah, first.ayah, { wordIndex: first.wordIndex, keepDrill: true });
            }}
          />
        )}
      </div>


      {/* Surah + ayah sheet. */}
      {sheetOpen && (
        <div
          role="dialog"
          aria-label={t('recite.chooseSurahAyah')}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
          onClick={() => setSheetOpen(false)}
        >
          <div
            className="max-h-[80vh] w-full max-w-xl overflow-hidden rounded-t-2xl border border-[#E5E7EB] bg-white shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-4 py-3">
              <p className="text-base font-bold text-[#1C2420]">{t('recite.chooseSurahAyah')}</p>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label={t('common.close')}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E5E7EB] text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
              >
                ✕
              </button>
            </div>
            <div className="flex items-center gap-3 px-4 py-3">
              <label className="flex items-center gap-2 text-sm font-semibold text-[#1C2420]">
                {t('common.ayahCap')}
                <select
                  value={sheetAyah}
                  onChange={(e) => setSheetAyah(Number(e.target.value))}
                  className="min-h-11 rounded-lg border border-[#E5E7EB] bg-white px-2 py-2 text-sm"
                >
                  {Array.from({ length: sheetSurah.ayahCount }, (_, i) => i + 1).map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => {
                  setSheetOpen(false);
                  goTo(sheetSurah, sheetAyah);
                }}
                className="min-h-11 rounded-full border border-[#1C2420] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C2420] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
              >
                {t('common.go')}
              </button>
            </div>
            <ul className="safe-pb-4 max-h-[55vh] overflow-y-auto px-2">
              {ALL_SURAHS.map((s) => (
                <li key={s.slug}>
                  <button
                    type="button"
                    onClick={() => {
                      setSheetSurah(s);
                      setSheetAyah(1);
                    }}
                    aria-pressed={sheetSurah.id === s.id}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420] ${
                      sheetSurah.id === s.id ? 'font-bold text-[#1C2420]' : 'text-[#1C2420]'
                    }`}
                  >
                    <span>
                      {s.id}. {s.name}
                      <span className="ml-2 font-normal text-[#5b6b62]">{s.meaning}</span>
                    </span>
                    <span className="shrink-0 text-xs text-[#5b6b62]">{s.ayahCount} {t('common.ayahs')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
