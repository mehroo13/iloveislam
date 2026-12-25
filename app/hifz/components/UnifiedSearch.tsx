// app/hifz/components/UnifiedSearch.tsx — THE search (2026-11-30
// rebuild: the hub, the reader overlay and voice search are ONE
// component now, used by both the /hifz/search route and the
// reader's search overlay).
//
// Layout (390px, top to bottom): header row (back arrow + "Search")
// → search pill STICKY at the top under the header (magnifier +
// input + green mic INSIDE the pill; the magnifier is the visible
// submit button) → live suggestions as you type → empty state
// (Recent searches + Quick links) or, after submit, one result list.
//
// THE JUMP RULE — one rule, both variants (documented here so the
// two call sites never drift apart):
//   ayah / range  → hub: the recitation coach, opened ON the ayah
//                   (/hifz/recite?surah=<slug>&ayah=<N> — the coach
//                   starts on that ayah, so the landing IS the ayah);
//                   overlay: the reader jumps to the ayah's page in
//                   the current edition, ANCHORED on the ayah
//                   (jumpToPage(page, surahId, "S:A")) — never the
//                   top of the page.
//   surah         → hub: the surah page; overlay: its first page,
//                   anchored on "S:1".
//   page          → hub: the continuous reader at that page
//                   (/hifz/mushaf?page=N); overlay: that page.
//   juz           → hub: the juz page; overlay: its first page,
//                   anchored on the Juz's first ayah.
// A surah-name query shows the surah card AND the ayah results —
// the name never hijacks the word search.
//
// Jumps (surah names/aliases, references, Ayatul Kursi, page/juz,
// Arabic/Urdu-script names) resolve from the local index in
// lib/search-jump.ts — fully offline, no fetch. Word search is the
// one backend (/api/quran/word-search): Arabic +
// English, diacritic-insensitive, exact-match-first, translations
// on Arabic results, capped at 20 with a truthful count ("Showing
// 20 of 2,156 matches" — there is no Load more because Quran.com's
// search ignores `page`, so a page 2 would repeat page 1).
//
// BACK RESTORES RESULTS (2026-11-30 fix): the hub keeps the submitted
// query in the URL (/hifz/search?q=…) — every submit syncs it, and
// every jump tap leaves it in history before leaving for the coach —
// so browser Back lands on a URL that re-runs the search instead of
// the empty state. The reader overlay does the same on its own param
// (/?search=…, 2026-11-30 overlay redesign): push at open (bare
// /?search), push at submit (/?search=<q>), and at tap push the
// search entry first and then the jumped reader (bare /) — the tap
// MUST produce two entries, in order, or Back has nothing to land
// on. The restore never pushes (a restore that pushes corrupts the
// Back chain). Same-route Back/Forward (one search to another)
// re-runs from the ?q= / initialQuery prop. No intermediate URL
// redirects forward again — there is no loop.
//
// Overlong queries (route answers `tooLong`, never a 400) show an
// honest "too long" message and are never recorded as recents.
//
// Voice stays on the Web Speech API (prior decision, not
// re-litigated): the mic lives in the pill and searches in place.
// Interim transcripts fill the input as you speak; final
// alternatives appear as tappable chips. On iOS (no
// SpeechRecognition) the mic shows a one-line "type instead" hint
// under the pill — never a dead button, never a fake result.
//
// Recent searches: the one shared store, one recording rule —
// record on submit AND on result tap, only when the search found
// something; failed / 0-result queries are never recorded; entries
// truncate at 60 characters.
//
// No Tarteel branding. The hub's first
// viewport keeps the Tarteel-minimal look (header + empty middle +
// pill) — the pill is sticky at the top now instead of docked at
// the bottom, per the rebuild plan.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getSurahById } from '../surahs';
import { JUZ_PAGES } from '../juz';
import {
  deadEndFor,
  parseSearchJump,
  type SearchJump,
} from '../lib/search-jump';
import { editionPageForVerse } from '../lib/mushaf-page-ranges';
import {
  juzFirstPageForEdition,
  surahFirstPageForEdition,
  surahsOnMushafPageForEdition,
} from '../lib/mushaf-surah-pages';
import {
  DEFAULT_MUSHAF_EDITION,
  editionFromSettings,
  type MushafEditionId,
} from '../lib/mushaf-edition';
import { getScriptPref } from '../lib/script';
import { loadSettings, DEFAULT_TRANSLATION_ID } from '../progress';
import { KHATTAB_TRANSLATION_ID } from '../../quran/lib';
import {
  RECENT_SEARCHES_EVENT,
  clearRecentSearches as clearRecentSearchesStore,
  loadRecentSearches,
  recordRecentSearch,
} from '../lib/recent-searches';
import { useT } from '../lib/i18n';

export interface UnifiedSearchProps {
  variant: 'hub' | 'overlay';
  initialQuery?: string;
  /** Scope word search and "ayah N" to this surah (opened from a
   *  surah page — /hifz/search?surah=N). */
  surahScopeId?: number | null;
  /** The surah the overlay was opened from (the reader's current
   *  surah) — what a bare "ayah N" resolves against. */
  contextSurahId?: number | null;
  /** The print edition for ayah→page resolution. The overlay passes
   *  the reader's; the hub reads it from settings. */
  edition?: MushafEditionId;
  /** Overlay only: close the overlay. */
  onClose?: () => void;
  /** Overlay only: jump the reader. `ayah` is the "S:A" anchor. */
  onSelectPage?: (page: number, surahId?: number, ayah?: string | null) => void;
  /** Overlay only: focus the input when the overlay finishes fading in. */
  autoFocus?: boolean;
}

interface WordResult {
  verse_key: string;
  surah: number;
  surahName: string;
  ayah: number;
  page: number;
  text: string;
  translation: string;
}

interface JumpAction {
  key: string;
  label: string;
  sub: string;
  /** "Did you mean …" note above the label (fuzzy surah match). */
  note?: string;
  go: () => void | Promise<void>;
}

function stripHtml(s: string): string {
  return s
    .replace(/<sup[^>]*>.*?<\/sup>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** First ~80 characters of an ayah, cut at a word boundary. */
function ayahSnippet(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  let out = '';
  for (const w of words) {
    if (out.length > 0 && out.length + 1 + w.length > 80) break;
    out += (out ? ' ' : '') + w;
  }
  return out.length < text.length ? `${out} …` : out;
}

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }>> & {
          [index: number]: ArrayLike<{ transcript: string }> & { isFinal?: boolean };
        };
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as SpeechRecognitionCtor | undefined;
  return typeof Ctor === 'function' ? Ctor : null;
}

const QUICK_LINKS: { labelKey: string; query: string }[] = [
  { labelKey: 'search.quickJuz30', query: 'juz 30' },
  { labelKey: 'search.quickKursi', query: '2:255' },
  { labelKey: 'search.quickMulk', query: 'Al-Mulk' },
  { labelKey: 'search.quickKahf', query: 'Al-Kahf' },
];

export default function UnifiedSearch({
  variant,
  initialQuery,
  surahScopeId,
  contextSurahId,
  edition: editionProp,
  onClose,
  onSelectPage,
  autoFocus,
}: UnifiedSearchProps) {
  const router = useRouter();
  const t = useT();
  const isHub = variant === 'hub';
  const [edition, setEdition] = useState<MushafEditionId>(editionProp ?? DEFAULT_MUSHAF_EDITION);
  const [q, setQ] = useState(initialQuery ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestJumps, setSuggestJumps] = useState<JumpAction[] | null>(null);
  const [suggestDeadEnd, setSuggestDeadEnd] = useState<string | null>(null);
  const [suggestWords, setSuggestWords] = useState<WordResult[]>([]);
  const [resultsJumps, setResultsJumps] = useState<JumpAction[] | null>(null);
  const [resultsWords, setResultsWords] = useState<WordResult[]>([]);
  const [resultsTotal, setResultsTotal] = useState(0);
  const [resultsTotalMatches, setResultsTotalMatches] = useState(0);
  const [resultsDeadEnd, setResultsDeadEnd] = useState<string | null>(null);
  const [resultsTooLong, setResultsTooLong] = useState(false);
  // v1.34 offline: word search could not run (no connection) but the
  // local jump result stands — a calm note, never a red error.
  const [resultsOfflineNote, setResultsOfflineNote] = useState(false);
  const [ayahCardText, setAyahCardText] = useState<{ text: string; translation: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // v1.27 search race guard: every run takes an epoch; stale
  // async results/errors/loading from older runs are discarded.
  const searchEpochRef = useRef(0); const searchAbortRef=useRef<AbortController|null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initialRanRef = useRef(false);

  // Voice state (Web Speech API, in the pill).
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceAlternatives, setVoiceAlternatives] = useState<string[]>([]);
  const recogRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  const scopeSurah = surahScopeId != null ? getSurahById(surahScopeId) : undefined;
  const ctxSurahId = surahScopeId ?? contextSurahId ?? undefined;

  // Latest-query ref, so the ?q= restore effect below can compare
  // the incoming prop against what is already on screen without
  // re-running on every keystroke (q changes as you type).
  const qRef = useRef(q);
  qRef.current = q;

  /** Hub only: the URL that re-runs this query (the surah scope
   *  rides along, so a scoped search restores scoped). */
  const searchUrlFor = useCallback(
    (query: string) => {
      const scope = scopeSurah ? `&surah=${scopeSurah.id}` : '';
      return `/hifz/search?q=${encodeURIComponent(query)}${scope}`;
    },
    [scopeSurah],
  );

  /** Hub only: put the submitted query in the URL (a real history
   *  entry, via router.push — never replace, so Back walks one
   *  search to the previous one). No-op when the URL already
   *  carries this query (the ?q= deep link, or a Back/Forward
   *  restore re-running it). Overlay never calls this. */
  const syncSearchUrl = useCallback(
    (query: string) => {
      if (!isHub || typeof window === 'undefined') return;
      const cur = new URLSearchParams(window.location.search).get('q') ?? '';
      if (cur === query) return;
      void router.push(searchUrlFor(query));
    },
    [isHub, router, searchUrlFor],
  );

  /** Hub only: leave the search URL in history before leaving the
   *  search for `dest` (coach / surah / page / juz), so Back from
   *  there restores this query's results. Covers taps that bypass
   *  runSearch (suggestion jumps, word rows, quick links): a submit
   *  already synced the URL, so this is a no-op then and the tap
   *  goes straight to its destination. The search URL goes in as a
   *  REAL router navigation — not history.pushState (verified
   *  2026-11-30: pushState's restore is superseded by the
   *  destination push before its payload is cached, and Back then
   *  lands on a stale bare-search render with ?q= in the URL but
   *  the empty state on screen) — and the destination push waits
   *  until that navigation has committed (the live URL carries the
   *  query, which means its payload is cached), so Back restores
   *  from the cache. The 1.5s cap is a fallback only: the tap
   *  still leaves for its destination rather than stranding the
   *  user if the search navigation ever stalls. */
  const leaveSearchFor = useCallback(
    (query: string, dest: string) => {
      if (!isHub) {
        router.push(dest);
        return;
      }
      if (typeof window !== 'undefined') {
        const cur = new URLSearchParams(window.location.search).get('q') ?? '';
        if (cur === query) {
          router.push(dest);
          return;
        }
        router.push(searchUrlFor(query));
        const started = Date.now();
        const goWhenLanded = () => {
          const landed =
            new URLSearchParams(window.location.search).get('q') === query;
          if (landed || Date.now() - started > 1500) {
            router.push(dest);
            return;
          }
          window.setTimeout(goWhenLanded, 50);
        };
        window.setTimeout(goWhenLanded, 50);
        return;
      }
      router.push(dest);
    },
    [isHub, router, searchUrlFor],
  );

  /** Overlay only: the URL that re-opens this query's results. */
  const overlaySearchUrlFor = useCallback(
    // Same reader route the overlay sits on (/, /hifz/mushaf, …):
    // a search jump must never unmount the reader to go home.
    (query: string) =>
      `${window.location.pathname}?search=${encodeURIComponent(query)}`,
    [],
  );

  /** Overlay only: make sure a search entry for this query sits in
   *  history BEFORE the jumped entry (see the header note). No-op
   *  when the URL already carries this query (a submit already
   *  pushed it). Waits for the navigation to commit — the same 50ms
   *  poll / 1.5s cap as leaveSearchFor, for the same reason
   *  (2026-11-30 lesson: a destination push can supersede a search
   *  push before its entry is usable). Resolves on the cap
   *  regardless, so a stall never strands the tap. */
  const ensureOverlaySearchEntry = useCallback(
    (query: string): Promise<void> => {
      if (isHub || typeof window === 'undefined') return Promise.resolve();
      if (new URLSearchParams(window.location.search).get('search') === query) return Promise.resolve();
      void router.push(overlaySearchUrlFor(query), { scroll: false });
      return new Promise((resolve) => {
        const started = Date.now();
        const checkCommitted = () => {
          if (
            new URLSearchParams(window.location.search).get('search') === query ||
            Date.now() - started > 1500
          ) {
            resolve();
            return;
          }
          window.setTimeout(checkCommitted, 50);
        };
        window.setTimeout(checkCommitted, 50);
      });
    },
    [isHub, router, overlaySearchUrlFor],
  );

  // Edition: the overlay passes the reader's; the hub reads the
  // saved edition from settings (with the script-pref migration).
  useEffect(() => {
    if (editionProp) {
      setEdition(editionProp);
      return;
    }
    try {
      setEdition(editionFromSettings(loadSettings(), getScriptPref()));
    } catch {
      setEdition(DEFAULT_MUSHAF_EDITION);
    }
  }, [editionProp]);

  useEffect(() => {
    setRecentSearches(loadRecentSearches());
    const onChange = (e: Event) => {
      const next = (e as CustomEvent<string[]>).detail;
      if (Array.isArray(next)) setRecentSearches(next);
    };
    window.addEventListener(RECENT_SEARCHES_EVENT, onChange);
    return () => window.removeEventListener(RECENT_SEARCHES_EVENT, onChange);
  }, []);

  useEffect(() => {
    setSpeechSupported(getSpeechRecognition() !== null);
    return () => {
      try {
        recogRef.current?.stop();
      } catch {
        // Already stopped.
      }
    };
  }, []);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const recordFound = useCallback((query: string) => {
    setRecentSearches(recordRecentSearch(query, true));
  }, []);

  /** The user's translation (settings; Khattab by default) — the
   *  search shows the same translation as the coach, never a
   *  hardcoded one. Read fresh on every search, so a change in
   *  Settings applies without a reload. */
  const getTranslationId = useCallback((): number => {
    try {
      const id = loadSettings().translationId;
      return Number.isInteger(id) && id >= 1 ? id : DEFAULT_TRANSLATION_ID;
    } catch {
      return DEFAULT_TRANSLATION_ID;
    }
  }, []);

  /** Resolve an ayah's own page in the current edition (for overlay
   *  jumps — the hub goes to the coach and needs no page). Local page
   *  ranges, no network: an ayah jump lands on its real page offline
   *  too (v1.34; this used to fetch and fall back to the surah's
   *  first page when offline). */
  const resolveAyahPage = useCallback(
    (surahId: number, ayah: number): number =>
      editionPageForVerse(edition, `${surahId}:${ayah}`),
    [edition],
  );

  /** Turn a parsed jump into tappable actions. `query` is the typed
   *  query, recorded on tap (the search found something — the tap
   *  proves it). */
  const jumpActions = useCallback(
    (jump: SearchJump, query: string): JumpAction[] => {
      const go = (fn: () => void | Promise<void>) => () => {
        recordFound(query);
        return fn();
      };
      if (jump.kind === 'ayah' || jump.kind === 'ayahRange') {
        const s = jump.surah;
        const ayah = jump.kind === 'ayah' ? jump.ayah : jump.from;
        const label =
          jump.kind === 'ayah'
            ? `${s.name} ${s.id}:${ayah}`
            : `${s.name} ${s.id}:${jump.from}–${jump.to}`;
        const sub =
          jump.kind === 'ayah'
            ? t('search.ayahSub').replace('{ref}', `${s.id}:${ayah}`).replace('{n}', String(s.ayahCount))
            : t('search.rangeSub').replace('{range}', `${s.id}:${jump.from}–${jump.to}`).replace('{ref}', `${s.id}:${ayah}`);
        return [
          {
            key: `ayah-${s.id}:${ayah}`,
            label,
            sub,
            go: go(() => {
              if (isHub) {
                // The coach's back arrow returns to these results:
                // carry the query as from=search:<query> (encoded —
                // the query itself may contain & or =).
                leaveSearchFor(query, `/hifz/recite?surah=${s.slug}&ayah=${ayah}&from=search:${encodeURIComponent(query)}`);
              } else if (onSelectPage) {
                return (async () => {
                  const page = resolveAyahPage(s.id, ayah);
                  // Overlay: search entry first (no-op if the submit
                  // already pushed it), then the jumped-reader entry,
                  // then the in-place jump. The `/` push is what makes
                  // Back land on the search entry instead of leaving
                  // the reader — without it the tap jumps in place on
                  // the search entry and Back pops the search itself.
                  await ensureOverlaySearchEntry(query);
                  void router.push(window.location.pathname, { scroll: false });
                  onSelectPage(page, s.id, `${s.id}:${ayah}`);
                })();
              }
            }),
          },
        ];
      }
      if (jump.kind === 'surahs') {
        const firstPage = surahFirstPageForEdition(edition);
        return jump.surahs.map((s) => ({
          key: `surah-${s.id}`,
          label: t('search.surahLabel').replace('{name}', s.name),
          sub: t('search.surahSub').replace('{n}', String(s.ayahCount)).replace('{page}', String(firstPage[s.id] ?? '?')),
          note: jump.fuzzy ? t('search.didYouMean').replace('{s}', t('search.surahLabel').replace('{name}', s.name)) : undefined,
          go: go(async () => {
            if (isHub) {
              leaveSearchFor(query, `/hifz/${s.slug}`);
            } else if (onSelectPage) {
              await ensureOverlaySearchEntry(query);
              void router.push(window.location.pathname, { scroll: false });
              onSelectPage(firstPage[s.id] ?? 1, s.id, `${s.id}:1`);
            }
          }),
        }));
      }
      if (jump.kind === 'page') {
        const n = jump.page;
        const names = surahsOnMushafPageForEdition(n, edition)
          .map((id) => getSurahById(id)?.name)
          .filter(Boolean)
          .join(', ');
        return [
          {
            key: `pg-${n}`,
            label: t('search.pageLabel').replace('{n}', String(n)),
            sub: names || t('search.pageSub'),
            go: go(async () => {
              if (isHub) {
                leaveSearchFor(query, `/hifz/mushaf?page=${n}`);
              } else if (onSelectPage) {
                await ensureOverlaySearchEntry(query);
                void router.push(window.location.pathname, { scroll: false });
                onSelectPage(n);
              }
            }),
          },
        ];
      }
      const n = jump.juz;
      const firstPage = juzFirstPageForEdition(edition)[n] ?? 1;
      const juzInfo = JUZ_PAGES[n - 1];
      const seg = juzInfo?.segments[0];
      return [
        {
          key: `juz-${n}`,
          label: t('search.juzLabel').replace('{n}', String(n)),
          sub: juzInfo ? t('search.juzSub').replace('{n}', String(juzInfo.totalAyahs)).replace('{page}', String(firstPage)) : t('search.openJuz'),
          go: go(async () => {
            if (isHub) {
              leaveSearchFor(query, `/hifz/juz/${n}`);
            } else if (onSelectPage) {
              await ensureOverlaySearchEntry(query);
              void router.push(window.location.pathname, { scroll: false });
              onSelectPage(firstPage, undefined, seg ? `${seg.surahId}:${seg.fromAyah}` : null);
            }
          }),
        },
      ];
    },
    [edition, isHub, leaveSearchFor, onSelectPage, recordFound, resolveAyahPage, t, ensureOverlaySearchEntry, router],
  );

  /** Word search through the one backend. Returns the rows, the
   *  returned count and the upstream match total — plus `tooLong`
   *  when the route refused an overlong query with an honest 200
   *  (never a 400): the caller shows "too long", records nothing.
   *  The rows come back in the user's translation (the coach's),
   *  via ?translation=. */
  const fetchWords = useCallback(
    async (query: string, limit: number): Promise<{ results: WordResult[]; totalMatches: number; tooLong: boolean } | null> => {
      const scope = scopeSurah ? `&surah=${scopeSurah.id}` : '';
      const translation = getTranslationId();
      const res = await fetch(
        `/api/quran/word-search?q=${encodeURIComponent(query)}&edition=${edition}&limit=${limit}&translation=${translation}${scope}`,
      );
      if (!res.ok) return null;
      const d = (await res.json()) as {
        total?: number;
        totalMatches?: number;
        results?: WordResult[];
        error?: string;
        tooLong?: boolean;
      };
      if (typeof d.error === 'string') return null;
      return {
        results: Array.isArray(d.results) ? d.results : [],
        totalMatches: typeof d.totalMatches === 'number' ? d.totalMatches : 0,
        tooLong: d.tooLong === true,
      };
    },
    [edition, scopeSurah, getTranslationId],
  );

  /** Full search (submit): jump card first, then ayah rows. */
  const runSearch = useCallback(
    async (query: string, opts?: { fromRestore?: boolean }) => {
      const queryTrim = query.trim();
      if (!queryTrim) return;
      searchAbortRef.current?.abort(); searchAbortRef.current=new AbortController(); const signal=searchAbortRef.current.signal;
      const epoch = ++searchEpochRef.current;
      const stale = () => searchEpochRef.current !== epoch;
      // Hub: the submitted query goes in the URL, so Back from the
      // coach lands on a URL that re-runs it (see the header note).
      syncSearchUrl(queryTrim);
      // Overlay: push the submitted query, so Back from the tap
      // lands on it. Skipped on restore calls (mount / ?q= effect):
      // restoring must never push, and the guard below already skips
      // when the URL carries it. PUSH, not replace, mirroring the
      // hub: Back then walks one search to the previous one instead
      // of skipping earlier queries.
      if (!isHub && !opts?.fromRestore && typeof window !== 'undefined' &&
          new URLSearchParams(window.location.search).get('search') !== queryTrim) {
        void router.push(overlaySearchUrlFor(queryTrim), { scroll: false });
      }
      setLoading(true);
      setError(null);
      setSubmitted(true);
      setSuggestJumps(null);
      setSuggestWords([]);
      setSuggestDeadEnd(null);
      setResultsJumps(null);
      setResultsWords([]);
      setResultsTotal(0);
      setResultsTotalMatches(0);
      setResultsDeadEnd(null);
      setResultsTooLong(false);
      setResultsOfflineNote(false);
      setAyahCardText(null);
      setVoiceAlternatives([]);

      // Overlong: refuse locally (the route's cap is 200 chars) so
      // the honest message shows offline too, with no fetch at all.
      if (queryTrim.length > 200) {
        setResultsTooLong(true);
        setLoading(false);
        return;
      }
      const jump = parseSearchJump(queryTrim, ctxSurahId, edition);
      if (jump) {
        const actions = jumpActions(jump, queryTrim);
        setResultsJumps(actions);
        // An ayah jump card shows the ayah itself (best-effort —
        // the card still works without it).
        if (jump.kind === 'ayah' || jump.kind === 'ayahRange') {
          const s = jump.surah;
          const ayah = jump.kind === 'ayah' ? jump.ayah : jump.from;
          try {
            // The card shows the USER'S translation (the coach's):
            // Khattab is not a v4 resource, so fetch v4 with the
            // Saheeh fallback and substitute Khattab from the same
            // route the coach uses — exactly like ReciteClient.
            const translationId = getTranslationId();
            const vres = await fetch(
              `/api/quran/verses/by_key/${s.id}:${ayah}?fields=text_uthmani&translations=${translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId}&language=en`, {signal},
            );
            if (vres.ok) {
              const vdata = await vres.json();
              const verse = (vdata as { verse?: { verse_key?: string; text_uthmani?: string; translations?: { resource_id?: number; text?: string }[] } })?.verse;
              // v1.27: verse_key must match the request and the
              // translation is picked by resource_id, not [0].
              const picked =
                verse?.verse_key === `${s.id}:${ayah}`
                  ? verse.translations?.find(
                      (e) => e.resource_id === (translationId === KHATTAB_TRANSLATION_ID ? 20 : translationId),
                    ) ?? (verse.translations?.length === 1 && verse.translations[0].resource_id === undefined ? verse.translations[0] : undefined)
                  : undefined;
              let translation =
                typeof picked?.text === 'string' ? stripHtml(picked.text) : '';
              if (translationId === KHATTAB_TRANSLATION_ID) {
                try {
                  const kRes = await fetch(`/api/quran/khattab/${s.id}`,{signal});
                  if (kRes.ok) {
                    const kData = (await kRes.json()) as { translations?: Record<number, string> };
                    const text = kData.translations?.[ayah];
                    if (typeof text === 'string' && text.length > 0) translation = stripHtml(text);
                  }
                } catch {
                  /* keep the v4 text as the fallback */
                }
              }
              if (!stale()) {
                setAyahCardText({
                  text: typeof verse?.text_uthmani === 'string' ? verse.text_uthmani : '',
                  translation,
                });
              }
            }
          } catch {
            /* card without text — the link still works */
          }
        }
        // A surah name shows the card AND the ayah results — the
        // name never hijacks the word search.
        if (jump.kind === 'surahs') {
          try {
            const words = await fetchWords(queryTrim, 20);
            if (words && !stale()) {
              setResultsWords(words.results);
              setResultsTotal(words.results.length);
              setResultsTotalMatches(words.totalMatches);
              setResultsTooLong(words.tooLong);
            }
          } catch {
            // Offline: the surah card above is the result; word rows
            // are the only part that needs a connection.
            if (!stale()) setResultsOfflineNote(true);
          }
        }
        if (!stale()) {
          setLoading(false);
          recordFound(queryTrim);
        }
        return;
      }

      const dead = deadEndFor(queryTrim, ctxSurahId, edition);
      if (dead) {
        setResultsDeadEnd(dead);
        setLoading(false);
        return;
      }

      try {
        const words = await fetchWords(queryTrim, 20);
        if (stale()) return;
        if (!words) {
          setError(t('search.error'));
          setResultsWords([]);
        } else {
          setResultsWords(words.results);
          setResultsTotal(words.results.length);
          setResultsTotalMatches(words.totalMatches);
          // Overlong query: honest "too long", never recorded, never
          // a fake result — the route already refused cleanly.
          setResultsTooLong(words.tooLong);
          // The one recents rule: record only when the search found
          // something — a 0-result query is never recorded.
          if (words.results.length > 0) recordFound(queryTrim);
        }
      } catch {
        // Network failure: clear offline empty state (jump queries
        // still work — say so) instead of a generic error.
        if (!stale()) {
          setResultsOfflineNote(true);
          setResultsWords([]);
        }
      } finally {
        if (!stale()) setLoading(false);
      }
    },
    [ctxSurahId, edition, fetchWords, getTranslationId, jumpActions, recordFound, syncSearchUrl, t, overlaySearchUrlFor, router],
  );

  // Live suggestions as you type (debounced): jump cards, reference
  // cards and word matches — tap to go immediately, no separate
  // "results" step for jumps.
  useEffect(() => {
    const trimmed = q.trim();
    setVoiceAlternatives([]);
    if (!trimmed || submitted) {
      setSuggestJumps(null);
      setSuggestWords([]);
      setSuggestDeadEnd(null);
      setSuggesting(false);
      return;
    }
    setSuggesting(true);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const jump = parseSearchJump(trimmed, ctxSurahId, edition);
      if (!cancelled) {
        setSuggestJumps(jump ? jumpActions(jump, trimmed) : null);
        setSuggestDeadEnd(jump ? null : deadEndFor(trimmed, ctxSurahId, edition));
      }
      // Word suggestions run for plain words AND for surah names
      // (card + ayah results) — never for pure references or dead
      // ends. A failed fetch leaves the jump cards standing.
      const wantsWords =
        !jump || jump.kind === 'surahs';
      const isDead = !jump && deadEndFor(trimmed, ctxSurahId, edition) !== null;
      if (!wantsWords || isDead) {
        if (!cancelled) {
          setSuggestWords([]);
          setSuggesting(false);
        }
        return;
      }
      fetchWords(trimmed, 5)
        .then((words) => {
          if (!cancelled && words) setSuggestWords(words.results);
        })
        .catch(() => {
          /* suggestions stay jump-only */
        })
        .finally(() => {
          if (!cancelled) setSuggesting(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [q, submitted, ctxSurahId, edition, fetchWords, jumpActions]);

  // A ?q= deep link (mistake sheet, shared link) runs once on mount.
  // The same effect also handles Back/Forward WITHIN the search:
  // the URL is the source of truth, so when ?q= changes to a query
  // that is not the one on screen, re-run it — and when it changes
  // to empty (Back to the bare /hifz/search entry), clear back to
  // the empty state. The guard against re-running the query already
  // on screen is what stops the URL sync in runSearch from looping:
  // syncing pushes ?q=<the query just run>, which arrives here with
  // next === q and is skipped. (There is deliberately NO separate
  // "last prop value" guard: the effect only runs when initialQuery
  // changes, and the on-screen query is the comparison that matters
  // — a prop-only guard would treat '' as unchanged and leave stale
  // results on the bare entry after Back, 2026-11-30.) The overlay
  // receives the same prop as initialQuery from ReaderScreen's
  // ?search= restore, so this effect is the overlay's Back/Forward
  // restore too — with fromRestore so a restore never pushes (a
  // restore that pushes would corrupt the Back chain).
  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  useEffect(() => {
    const next = (initialQuery ?? '').trim();
    if (!next) {
      if (qRef.current.trim() === '') return;
      setQ('');
      setSubmitted(false);
      setResultsJumps(null);
      setResultsWords([]);
      setResultsTotal(0);
      setResultsTotalMatches(0);
      setResultsDeadEnd(null);
      setResultsTooLong(false);
      setResultsOfflineNote(false);
      setAyahCardText(null);
      setError(null);
      return;
    }
    if (next === qRef.current.trim()) return;
    setQ(next);
    void runSearchRef.current(next, { fromRestore: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  useEffect(() => {
    if (initialRanRef.current) return;
    initialRanRef.current = true;
    if (initialQuery && initialQuery.trim()) void runSearch(initialQuery.trim(), { fromRestore: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognition();
    if (!Ctor) {
      setVoiceNotice(t('voice.noSpeech'));
      return;
    }
    try {
      recogRef.current?.stop();
    } catch {
      // Nothing running.
    }
    const recog = new Ctor();
    recogRef.current = recog;
    recog.lang = 'ar-SA';
    recog.interimResults = true;
    recog.maxAlternatives = 3;
    let gotResult = false;
    let gotError = false;
    recog.onresult = (event) => {
      const res = event.results?.[0];
      if (!res) return;
      const finalEntry = res as ArrayLike<{ transcript: string }> & { isFinal?: boolean };
      const transcript = (finalEntry[0]?.transcript ?? '').trim();
      if (!transcript) return;
      if (finalEntry.isFinal) {
        gotResult = true;
        // The recogniser's other candidates, as tappable chips —
        // a misheard word is one tap away from the right search.
        const alts: string[] = [];
        for (let i = 1; i < res.length; i++) {
          const alt = (res[i]?.transcript ?? '').trim();
          if (alt && alt !== transcript && !alts.includes(alt)) alts.push(alt);
        }
        setVoiceAlternatives(alts.slice(0, 3));
        setQ(transcript);
        void runSearch(transcript);
      } else {
        // Interim: show the words as they arrive, without searching.
        setQ(transcript);
      }
    };
    recog.onerror = (event) => {
      setListening(false);
      gotError = true;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceNotice(t('voice.micBlocked'));
      } else if (event.error === 'no-speech') {
        setVoiceNotice(t('voice.noSpeechHeard'));
      } else if (event.error === 'network') {
        setVoiceNotice(t('voice.networkError'));
      } else if (event.error === 'audio-capture') {
        setVoiceNotice(t('voice.audioCaptureError'));
      } else if (event.error === 'aborted') {
        setVoiceNotice(null);
      } else {
        setVoiceNotice(t('voice.recogProblem'));
      }
    };
    recog.onend = () => {
      setListening(false);
      if (!gotResult && !gotError) setVoiceNotice(t('voice.noSpeechHeard'));
    };
    setVoiceNotice(null);
    setListening(true);
    try {
      recog.start();
    } catch {
      setListening(false);
      setVoiceNotice(t('voice.couldNotStart'));
    }
  }, [runSearch, t]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  const shareResult = async (r: WordResult) => {
    const text = `${r.text}\n${r.surah}:${r.ayah}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else await copyText(text, r.verse_key);
    } catch {
      /* share cancelled */
    }
  };

  /** One ayah row's jump (the same rule as the jump cards). */
  const goToAyah = useCallback(
    async (r: WordResult) => {
      const query = q.trim();
      if (query) recordFound(query);
      if (isHub) {
        const surah = getSurahById(r.surah);
        // The coach's back arrow returns to these results:
        // carry the query as from=search:<query>.
        leaveSearchFor(query, `/hifz/recite?surah=${surah?.slug ?? r.surah}&ayah=${r.ayah}&from=search:${encodeURIComponent(query)}`);
      } else if (onSelectPage) {
        // Overlay: search entry first, then the jumped-reader entry,
        // then the in-place jump (see the ayah jump card above).
        await ensureOverlaySearchEntry(query);
        void router.push(window.location.pathname, { scroll: false });
        onSelectPage(r.page, r.surah, `${r.surah}:${r.ayah}`);
      }
    },
    [isHub, leaveSearchFor, onSelectPage, q, recordFound, ensureOverlaySearchEntry, router],
  );

  const clearRecentSearches = useCallback(() => {
    setRecentSearches(clearRecentSearchesStore());
  }, []);

  const onQueryChange = (value: string) => {
    setQ(value);
    setSubmitted(false);
    setError(null);
  };

  const showingSuggestions = !submitted && q.trim() !== '' && (suggestJumps !== null || suggestWords.length > 0 || suggestDeadEnd !== null || suggesting);
  const showingResults = submitted;
  const showingEmpty = !submitted && q.trim() === '';

  // --- per-variant chrome (same layout, hub palette vs reader vars) ---
  const bg = isHub ? 'bg-page' : '';
  const ink = isHub ? 'text-[#111827]' : 'text-[var(--reader-ink)]';
  const muted = isHub ? 'text-[#6B7280]' : 'text-[var(--reader-muted)]';
  const card = isHub
    ? 'rounded-2xl border border-[#E8EAED] bg-white shadow-sm'
    : 'rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]';
  const rowBorder = isHub ? 'border-[#E8EAED]' : 'border-[#E5E7EB]';
  const pillBg = isHub ? 'bg-[#E8EAED]' : 'bg-[#E5E7EB]';
  const containerBg = isHub ? 'bg-page' : 'bg-[var(--reader-bg)]';

  const renderJumpList = (actions: JumpAction[]) => (
    <ul className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-card shadow-card">
      {actions.map((a) => (
        <li key={a.key}>
          <button
            type="button"
            onClick={() => void a.go()}
            className="press flex min-h-[56px] w-full items-center gap-3 px-5 py-3 text-left"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-5 w-5 shrink-0 ${muted}`} aria-hidden="true">
              <path d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
            </svg>
            <span className="min-w-0 flex-1">
              {a.note && <span className={`block text-[12px] font-semibold text-[#15803D]`}>{a.note}</span>}
              <span className={`block truncate text-[15px] font-bold ${ink}`}>{a.label}</span>
              <span className={`block text-[12px] ${muted}`}>{a.sub}</span>
              {ayahCardText && a.key.startsWith('ayah-') && (
                <>
                  {ayahCardText.text && (
                    <span dir="rtl" lang="ar" className={`mt-1 block truncate text-right text-[15px] leading-relaxed ${ink}`}>
                      {ayahSnippet(ayahCardText.text)}
                    </span>
                  )}
                  {ayahCardText.translation && (
                    <span className={`mt-0.5 block text-[13px] leading-relaxed ${muted}`}>{ayahCardText.translation}</span>
                  )}
                </>
              )}
            </span>
            <span aria-hidden="true" className="shrink-0 font-bold text-[#15803D]">→</span>
          </button>
        </li>
      ))}
    </ul>
  );

  const renderWordRows = (rows: WordResult[]) => (
    <ul className="mt-4 space-y-5">
      {rows.map((r) => {
        const surah = getSurahById(r.surah);
        return (
          <li key={r.verse_key} className={`border-b ${rowBorder} pb-5 last:border-0 last:pb-0`}>
            <button
              type="button"
              onClick={() => void goToAyah(r)}
              className="block w-full text-left"
            >
              <span className="flex items-center gap-2 text-sm">
                <span className={`rounded-md border ${rowBorder} px-2 py-0.5 text-xs font-bold ${ink}`}>{r.verse_key}</span>
                <span className={`font-bold ${ink}`}>{surah ? surah.name : t('search.surahLabel').replace('{name}', String(r.surah))}</span>
                <span className={`ml-auto text-xs ${muted}`}>{t('chapter.pageN').replace('{n}',String(r.page))}</span>
              </span>
              {r.text && (
                <span dir="rtl" lang="ar" translate="no" className={`font-quran mt-3 block text-right text-2xl leading-loose ${ink}`}>
                  {ayahSnippet(r.text)}
                </span>
              )}
              {r.translation && (
                <span lang="en" translate="no" className={`mt-2 block text-sm leading-relaxed ${ink} opacity-85`}>{r.translation}</span>
              )}
            </button>
            {isHub && (
              <span className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void shareResult(r)}
                  className={`min-h-11 rounded-full border ${rowBorder} px-3.5 py-1.5 text-sm font-semibold ${ink} hover:border-[#15803D]`}
                >
                  {t('search.share')}
                </button>
                <button
                  type="button"
                  onClick={() => void copyText(`${r.text} (${r.verse_key})`, r.verse_key)}
                  className={`min-h-11 rounded-full border ${rowBorder} px-3.5 py-1.5 text-sm font-semibold ${ink} hover:border-[#15803D]`}
                >
                  {copied === r.verse_key ? t('search.copied') : t('search.copy')}
                </button>
                <button
                  type="button"
                  onClick={() => void goToAyah(r)}
                  className={`ml-auto text-sm font-semibold text-[#15803D]`}
                >
                  {t('search.openInCoach')} →
                </button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div
      className={
        isHub
          ? `${bg} ili-search flex min-h-[100dvh] flex-col`
          : // Overlay: fill the absolute inset-0 shell (not 100dvh —
            // a taller child would overflow it with nowhere to
            // scroll); the content <main> below owns the scroll.
            'ili-search flex min-h-0 flex-1 flex-col'
      }
    >
      {/* Header: back arrow left + "Search" title right. Hub back is
          a fixed destination (the Features menu) — never
          router.back(), which can loop or leave the app. */}
      <div className="safe-pt-4 safe-px-3 flex shrink-0 items-center gap-3 px-3 sm:px-5">
        {isHub ? (
          <Link
            href="/?dashboard=1"
            aria-label={t('rb.search.goBack')}
            className="press flex h-11 w-11 items-center justify-center rounded-full border border-hairline bg-card text-ink"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
              <path d="M15.75 19.5 8.25 12l7.5-7.5" />
            </svg>
          </Link>
        ) : (
          <button
            type="button"
            aria-label={t('rb.search.goBack')}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#D1D5DB] bg-white"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
              <path d="M14.5 5.5L8 12l6.5 6.5" />
            </svg>
          </button>
        )}
        <h2 className={`text-xl font-semibold ${ink}`}>{t('common.search')}</h2>
      </div>

      {/* Search pill — STICKY at the top under the header (not docked
          at the bottom): magnifier + input + green mic INSIDE the
          pill. The magnifier is the visible submit button; Enter and
          tapping a suggestion/result also submit. */}
      {/* Hub (window scroll): the pill sticks to the top, so its
          top padding must clear the status bar (safe-pt-3 = the
          same 0.75rem + inset; 0 inset on desktop). The overlay
          variant sits under an already-safe header in a fixed
          shell, so it keeps plain pt-3 — no double padding. */}
      <div className={`sticky top-0 z-10 ${containerBg} px-3 pb-2 sm:px-5 ${isHub ? 'safe-pt-3' : 'pt-3'}`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(q);
          }}
        >
          <div className={`flex items-center gap-2 rounded-full border border-transparent ${pillBg} py-1.5 pl-2 pr-1.5 shadow-sm focus-within:border-[#15803D] focus-within:bg-white`}>
            <button
              type="submit"
              aria-label={t('common.search')}
              disabled={loading || !q.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6B7280] hover:text-[#15803D] disabled:opacity-50"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                <path d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
            </button>
            <label htmlFor={isHub ? 'hifz-search' : 'reader-search'} className="sr-only">
              {t('search.label')}
            </label>
            <input
              ref={inputRef}
              id={isHub ? 'hifz-search' : 'reader-search'}
              type="search"
              inputMode="search"
              dir="auto"
              value={q}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={t('rb.search.example')}
              className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-[#9CA3AF]"
            />
            <button
              type="button"
              onClick={startListening}
              aria-label={t('rb.search.voiceSearch')}
              aria-pressed={listening}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-sm hover:brightness-105 ${listening ? 'animate-pulse bg-[#DC2626] text-white' : 'bg-brand text-deep'}`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                <path d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 0 3-3V4.5a3 3 0 1 0-6 0v8.25a3 3 0 0 0 3 3Z" />
              </svg>
            </button>
          </div>
        </form>
        {/* One-line voice state under the pill: listening, an error,
            or — when this browser has no speech recognition at all —
            the honest "type instead" hint. No separate voice card,
            no How-it-works on this screen. */}
        {listening ? (
          <p role="status" className="px-2 pt-2 text-[13px] font-semibold text-[#15803D]">{t('voice.listeningNow')}</p>
        ) : voiceNotice ? (
          <p role="status" className="px-2 pt-2 text-[13px] text-[#5b6b62]">{voiceNotice}</p>
        ) : !speechSupported ? (
          <p className="px-2 pt-2 text-[13px] text-[#5b6b62]">{t('search.voiceHint')}</p>
        ) : null}
        {/* Recited alternatives — a misheard word is one tap away. */}
        {voiceAlternatives.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-2 pt-2">
            <span className={`text-[13px] font-semibold ${muted}`}>{t('search.heardAs')}</span>
            {voiceAlternatives.map((alt) => (
              <button
                key={alt}
                type="button"
                dir="auto"
                onClick={() => {
                  setQ(alt);
                  void runSearch(alt);
                }}
                className="min-h-9 rounded-full border border-[#E8EAED] bg-white px-3 py-1 text-[13px] font-semibold text-[#111827] hover:border-[#15803D]"
              >
                {alt}
              </button>
            ))}
          </div>
        )}
        {/* Scoped search: searching within one surah, from its page. */}
        {scopeSurah && (
          <div className="flex items-center gap-2 px-2 pt-2">
            <span className={`text-[13px] font-semibold ${muted}`}>
              {t('search.searchWithin').replace('{s}', scopeSurah.name)}
            </span>
            {isHub && (
              <Link href="/hifz/search" className="rounded-full px-2 py-1 text-[13px] font-semibold text-[#15803D] hover:bg-white">
                {t('search.clearScope')}
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Content: suggestions, results, or the empty state. The hub
          scrolls with the page; the overlay scrolls this <main>. */}
      <main
        className={
          isHub
            ? 'safe-pb-10 flex-1 px-3 pt-2 sm:px-5'
            : 'safe-pb-10 min-h-0 flex-1 overflow-y-auto px-3 pt-2 sm:px-5'
        }
      >
        {error && (
          <p role="alert" className="px-2 text-sm text-red-700">{error}</p>
        )}

        {showingSuggestions && (
          <section aria-label={t('search.suggestions')}>
            {suggestDeadEnd && (
              <p className={`px-2 text-sm ${muted}`}>{suggestDeadEnd}</p>
            )}
            {suggestJumps !== null && renderJumpList(suggestJumps)}
            {suggestWords.length > 0 && (
              <div className={suggestJumps !== null ? 'mt-4' : ''}>
                {renderWordRows(suggestWords)}
              </div>
            )}
            {suggesting && suggestJumps === null && suggestWords.length === 0 && !suggestDeadEnd && (
              <p className={`px-2 text-sm ${muted}`}>{t('search.searching')}</p>
            )}
          </section>
        )}

        {showingResults && (
          <section aria-label={t('search.resultsLabel')} className={isHub ? card + ' p-5 sm:p-6' : ''}>
            {isHub && <h2 className={`text-xl font-bold ${ink}`}>{t('search.results')}</h2>}
            {resultsDeadEnd && (
              <p className={`mt-3 text-sm ${muted}`}>{resultsDeadEnd}</p>
            )}
            {resultsJumps !== null && (
              <div className={isHub ? 'mt-4' : ''}>{renderJumpList(resultsJumps)}</div>
            )}
            {resultsWords.length > 0 && (
              <>
                {resultsJumps !== null && resultsTotalMatches > resultsTotal ? (
                  <p dir="auto" className={`mt-4 text-sm ${muted}`}>
                    {t('search.showingMore').replace('{n}', String(resultsTotal)).replace('{m}', String(resultsTotalMatches))}
                  </p>
                ) : resultsJumps === null && (
                  <p dir="auto" className={`mt-1 text-sm ${muted}`}>
                    {t('search.forQuery').replace('{q}', q.trim()).replace('{n}', String(resultsTotal)).replace('{ayahWord}', resultsTotal === 1 ? t('common.ayah') : t('common.ayahs'))}
                    {resultsTotalMatches > resultsTotal &&
                      ` — ${t('search.showingMore').replace('{n}', String(resultsTotal)).replace('{m}', String(resultsTotalMatches))}`}
                  </p>
                )}
                {renderWordRows(resultsWords)}
              </>
            )}
            {resultsTooLong && (
              <p className={`mt-3 text-sm ${muted}`}>{t('search.tooLong')}</p>
            )}
            {resultsOfflineNote && !loading && (
              <p role="status" className={`mt-3 text-sm ${muted}`}>{t('search.offlineWords')}</p>
            )}
            {resultsJumps === null && resultsWords.length === 0 && !loading && !resultsDeadEnd && !resultsTooLong && !resultsOfflineNote && !error && (
              <p className={`mt-3 text-sm ${muted}`}>{t('search.nothingFound')}</p>
            )}
            {loading && (
              <p className={`mt-3 text-sm ${muted}`}>{t('search.searching')}</p>
            )}
          </section>
        )}

        {showingEmpty && (
          <>
            {/* Recent searches — one presentation everywhere: rows
                with a magnifier icon, Clear all. Tapping a row
                re-runs that query. */}
            {recentSearches.length > 0 && (
              <section aria-label={t('search.recentSearches')} className={isHub ? card + ' mb-4 p-5 sm:p-6' : 'mt-2'}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className={`text-sm font-bold ${ink}`}>{t('search.recentSearches')}</h2>
                  <button
                    type="button"
                    onClick={clearRecentSearches}
                    className="min-h-11 rounded-full px-3 py-1.5 text-sm font-semibold text-[#15803D] hover:bg-[#F1F2F4]"
                  >
                    {t('sheet.clear')}
                  </button>
                </div>
                <ul className={isHub ? 'mt-3 space-y-2' : 'mt-2 flex flex-col gap-2'}>
                  {recentSearches.map((item) => (
                    <li key={item}>
                      <button
                        type="button"
                        dir="auto"
                        onClick={() => {
                          setQ(item);
                          void runSearch(item);
                        }}
                        className="press flex min-h-[56px] w-full items-center gap-3 text-left"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-[18px] w-[18px] shrink-0 ${muted}`} aria-hidden="true">
                          <circle cx="11" cy="11" r="6.5" />
                          <path d="M16 16l4.5 4.5" />
                        </svg>
                        <span className={`min-w-0 flex-1 truncate text-[15px] font-semibold ${ink}`}>{item}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {/* Quick links — the empty state's only other content. */}
            <section aria-label={t('search.quickLinks')} className={isHub ? card + ' p-5 sm:p-6' : 'mt-5'}>
              <h2 className={`text-sm font-bold ${ink}`}>{t('search.quickLinks')}</h2>
              <ul className="mt-2 divide-y divide-hairline">
                {QUICK_LINKS.map((ql) => {
                  const jump = parseSearchJump(ql.query, ctxSurahId, edition);
                  const actions = jump ? jumpActions(jump, ql.query) : [];
                  const a = actions[0];
                  if (!a) return null;
                  return (
                    <li key={ql.query}>
                      <button
                        type="button"
                        onClick={() => void a.go()}
                        className="press flex min-h-[56px] w-full items-center gap-3 text-left"
                      >
                        <span className={`min-w-0 flex-1 truncate text-[15px] font-semibold ${ink}`}>{t(ql.labelKey)}</span>
                        <span aria-hidden="true" className="shrink-0 font-bold text-[#15803D]">→</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
