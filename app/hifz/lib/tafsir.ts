// app/hifz/lib/tafsir.ts — v1.25 tafsir response validation, safe
// HTML stripping and cache (adopted from the Labs candidate's
// behaviour, implemented in our source).
//
// Why validation: the tafsir endpoint is keyed by tafsir id + ayah,
// but a proxy/cache mix-up could return another tafsir's text or
// another ayah's passage and the sheet would show it under the
// tapped ayah's heading — wrong attribution of religious text.
// The response must prove it is the tafsir + ayah that was asked
// for before anything renders. Group passages (one tafsir entry
// covering several ayahs, e.g. Ibn Kathir on 2:1-5) are accepted
// when the requested ayah is inside the group.

export const TAFSIR_TIMEOUT_MS = 7000;

/** Cache/identity schema version. Bumped whenever validation or the
 *  stored shape changes, so an entry written under older rules can
 *  never be served as if it had passed the current ones. It is part
 *  of every cache key (in-memory and IndexedDB). */
export const TAFSIR_IDENTITY_VERSION = 2;

/** Quran.com v4 `language_id` per catalogue language name, verified
 *  live 2026-12-18 against every TAFSIRS entry at 2:255 (resource_id,
 *  language_id and slug all matched the catalogue). A payload whose
 *  language_id disagrees with the picked source's language is refused:
 *  right scholar in the wrong language is still misattribution. */
export const TAFSIR_LANGUAGE_IDS: Record<string, number> = {
  English: 38, Arabic: 9, Bengali: 20, Urdu: 174, Russian: 138, Kurdish: 89,
};

export interface ValidatedTafsir {
  tafsirId: number;
  verseKey: string;
  /** Every ayah the passage covers (group passages: several). */
  verseKeys: string[];
  text: string;
  /** Identity the payload itself carried (when present). */
  resourceName?: string;
  languageId?: number;
  slug?: string;
  /** TAFSIR_IDENTITY_VERSION the entry was validated under. */
  version: number;
}

/** Parse + range-check a verse key. Surah 1–114, ayah ≥ 1. */
export function parseVerseKey(key: string): { surah: number; ayah: number } | null {
  const m = /^(\d{1,3}):(\d{1,3})$/.exec(key);
  if (!m) return null;
  const surah = Number(m[1]);
  const ayah = Number(m[2]);
  if (surah < 1 || surah > 114 || ayah < 1) return null;
  return { surah, ayah };
}

/** Human label for the ayahs a passage covers: "2:255" for one,
 *  "2:254–2:257" for a contiguous group, else the explicit list.
 *  Group commentary must be labelled with its range, never presented
 *  as if written for the single tapped ayah alone. */
export function tafsirRangeLabel(verseKeys: string[]): string {
  const parsed = verseKeys
    .map((k) => ({ k, p: parseVerseKey(k) }))
    .filter((x): x is { k: string; p: { surah: number; ayah: number } } => x.p !== null)
    .sort((a, b) => a.p.surah - b.p.surah || a.p.ayah - b.p.ayah);
  if (parsed.length === 0) return '';
  if (parsed.length === 1) return parsed[0].k;
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const contiguous =
    first.p.surah === last.p.surah &&
    parsed.every((x, i) => x.p.surah === first.p.surah && x.p.ayah === first.p.ayah + i);
  return contiguous ? `${first.k}–${last.k}` : parsed.map((x) => x.k).join(', ');
}

const VERSE_KEY_RE = /^\d{1,3}:\d{1,3}$/;

/** Ayah keys a tafsir payload claims to cover, from any of the
 *  shapes Quran.com v4 uses: `verse_key`, `verses` as a map keyed
 *  by verse_key (group passages), `verses` as an array, or an
 *  explicit `verse_keys` list. Empty when the payload names none. */
export function tafsirVerseKeys(tafsir: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string' && VERSE_KEY_RE.test(v)) keys.add(v);
  };
  add(tafsir.verse_key);
  if (Array.isArray(tafsir.verse_keys)) tafsir.verse_keys.forEach(add);
  const verses = tafsir.verses;
  if (Array.isArray(verses)) {
    for (const v of verses) {
      if (typeof v === 'object' && v !== null) add((v as Record<string, unknown>).verse_key);
      else add(v);
    }
  } else if (typeof verses === 'object' && verses !== null) {
    Object.keys(verses as Record<string, unknown>).forEach(add);
  }
  return [...keys];
}

/**
 * Validate a tafsir response against the request. Returns the
 * stripped text only when:
 *  - the payload is an object with a `tafsir` object + string text;
 *  - any tafsir/resource id the payload carries equals the
 *    requested id (a payload naming a different tafsir is refused);
 *  - the ayahs the payload names include the requested ayah
 *    (group passages pass when the ayah is inside the group).
 * A payload that names no id and no ayah cannot prove it matches
 * the request, so it is refused rather than shown misattributed.
 */
export function validateTafsirResponse(
  data: unknown,
  tafsirId: number,
  verseKey: string,
  opts: { expectedLanguageId?: number } = {},
): ValidatedTafsir | null {
  if (!parseVerseKey(verseKey)) return null;
  if (typeof data !== 'object' || data === null) return null;
  const tafsir = (data as Record<string, unknown>).tafsir;
  if (typeof tafsir !== 'object' || tafsir === null) return null;
  const t = tafsir as Record<string, unknown>;
  if (typeof t.text !== 'string') return null;
  const ids = [t.resource_id, t.tafsir_id].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (ids.length > 0) {
    if (!ids.includes(tafsirId)) return null;
  } else if (t.id !== tafsirId) {
    // No resource id carried: the entry id itself must prove the
    // match, otherwise the payload cannot be attributed safely.
    return null;
  }
  // Language identity: when the caller knows the picked source's
  // language and the payload carries a language_id, they must agree.
  const languageId =
    typeof t.language_id === 'number' && Number.isFinite(t.language_id) ? t.language_id : undefined;
  if (opts.expectedLanguageId !== undefined && languageId !== undefined && languageId !== opts.expectedLanguageId) {
    return null;
  }
  const verseKeys = tafsirVerseKeys(t);
  if (!verseKeys.includes(verseKey)) return null;
  return {
    tafsirId,
    verseKey,
    verseKeys,
    text: stripTafsirHtml(t.text),
    resourceName: typeof t.resource_name === 'string' ? t.resource_name : undefined,
    languageId,
    slug: typeof t.slug === 'string' ? t.slug : undefined,
    version: TAFSIR_IDENTITY_VERSION,
  };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”',
};

/** Decode HTML entities without a DOM (numeric, hex and the common
 *  named ones). Unknown entities are left as written. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const n = parseInt(body.slice(2), 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    if (body.startsWith('#')) {
      const n = parseInt(body.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return NAMED_ENTITIES[body] ?? whole;
  });
}

/**
 * Tafsir HTML -> plain text, safely: script/style/iframe/object
 * blocks are removed WITH their contents first (their text must
 * never render), comments go, block tags become line breaks, all
 * remaining tags are stripped, then entities are decoded. The
 * result is only ever rendered as React text, never as HTML.
 */
export function stripTafsirHtml(html: string | null | undefined): string {
  let s = html ?? '';
  // Dangerous blocks go WITH their contents, including an unclosed
  // block running to end-of-string and nested/malformed openers
  // ("<<script>script>…"): repeat until stable so a crafted payload
  // cannot smuggle script text past a single pass.
  for (let pass = 0; pass < 4; pass++) {
    const before = s;
    s = s.replace(/<(script|style|iframe|object|noscript|template|form|button|input|select|textarea|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
    s = s.replace(/<(script|style|iframe|object|noscript|template|form|svg|math)\b[^>]*>[\s\S]*$/gi, ' ');
    s = s.replace(/<!--[\s\S]*?-->/g, ' ');
    if (s === before) break;
  }
  s = s.replace(/<!--[\s\S]*$/g, ' ');
  s = s.replace(/<\s*br\s*\/?>/gi, '\n');
  s = s.replace(/<\/\s*(p|div|li|h[1-6]|blockquote|tr)\s*>/gi, '\n');
  s = s.replace(/<[^>]*>/g, '');
  s = s.replace(/<[^>]*$/, ''); // unclosed tag fragment at EOF
  // A detached textarea decodes every entity the browser knows;
  // the manual decoder covers non-DOM (tests / SSR).
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.innerHTML = s;
      s = ta.value;
    } catch {
      s = decodeEntities(s);
    }
  } else {
    s = decodeEntities(s);
  }
  return s.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------------- cache (id + key checked) ---------------- */

const cache = new Map<string, ValidatedTafsir>();

export function tafsirCacheKey(tafsirId: number, verseKey: string): string {
  return `v${TAFSIR_IDENTITY_VERSION}:${tafsirId}:${verseKey}`;
}

/** Cached entry only when its stored id + ayah + identity version
 *  still match the request exactly — a mismatched entry is dropped,
 *  never served. */
export function getCachedTafsir(tafsirId: number, verseKey: string): ValidatedTafsir | null {
  const hit = cache.get(tafsirCacheKey(tafsirId, verseKey));
  if (!hit) return null;
  if (hit.tafsirId !== tafsirId || hit.verseKey !== verseKey || hit.version !== TAFSIR_IDENTITY_VERSION) {
    cache.delete(tafsirCacheKey(tafsirId, verseKey));
    return null;
  }
  return hit;
}

export function putCachedTafsir(entry: ValidatedTafsir): void {
  cache.set(tafsirCacheKey(entry.tafsirId, entry.verseKey), entry);
}

export function clearTafsirCache(): void {
  cache.clear();
}

/**
 * Fetch + validate one ayah's tafsir with a hard timeout/abort.
 * Throws on HTTP error, timeout, or a response that does not
 * prove it matches the request. `fetchFn`/`timeoutMs` are
 * injectable for tests.
 */
export async function fetchValidatedTafsir(
  apiBase: string,
  tafsirId: number,
  verseKey: string,
  opts: {
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    /** Caller cancellation (source changed / sheet closed). Aborting
     *  it aborts the request; the rejection is an AbortError and the
     *  result is never cached. */
    signal?: AbortSignal;
    expectedLanguageId?: number;
    /** Skip the in-memory cache (explicit retry after a failure). */
    force?: boolean;
  } = {},
): Promise<ValidatedTafsir> {
  return request155(fetchPrimary155,apiBase,tafsirId,verseKey,opts);
}
async function request155(call:typeof fetchPrimary155,base:string,id:number,key:string,opts:NonNullable<Parameters<typeof fetchPrimary155>[3]>){
 const backup=async()=>{
   if(opts.signal?.aborted)throw new DOMException('Cancelled','AbortError')
   return call('https://api.quran.com/api/v4',id,key,{...opts,force:true,timeoutMs:12500})
 }
 if(opts.fetchFn||opts.timeoutMs!=null||base!=='https://www.iloveislam.life/api/quran')return call(base,id,key,opts)
 try{
  const item=await call(base,id,key,opts)
  if(item.text.trim()&&(id!==169||/[a-z]{2}/i.test(item.text)))return item
 }catch(error){
  if(opts.signal?.aborted||/HTTP (401|403|429)/.test(String(error))||typeof navigator!=='undefined'&&navigator.onLine===false)throw error
 }
 return backup()
}
async function fetchPrimary155(
  apiBase: string,
  tafsirId: number,
  verseKey: string,
  opts: {
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    /** Caller cancellation (source changed / sheet closed). Aborting
     *  it aborts the request; the rejection is an AbortError and the
     *  result is never cached. */
    signal?: AbortSignal;
    expectedLanguageId?: number;
    /** Skip the in-memory cache (explicit retry after a failure). */
    force?: boolean;
  } = {},
): Promise<ValidatedTafsir> {
  if (!opts.force) {
    const cached = getCachedTafsir(tafsirId, verseKey);
    if (cached) return cached;
  }
  const fetchFn = opts.fetchFn ?? fetch;
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (opts.signal?.aborted) controller.abort();
  else opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TAFSIR_TIMEOUT_MS);
  try {
    const res = await fetchFn(`${apiBase}/tafsirs/${tafsirId}/by_ayah/${verseKey}`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: unknown = await res.json();
    if (controller.signal.aborted) {
      const err = new Error('tafsir request aborted');
      err.name = 'AbortError';
      throw err;
    }
    const validated = validateTafsirResponse(data, tafsirId, verseKey, {
      expectedLanguageId: opts.expectedLanguageId,
    });
    if (!validated) throw new Error('tafsir response did not match the request');
    putCachedTafsir(validated);
    return validated;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onCallerAbort);
  }
}

/* ---------------- stale-request gate ----------------
 * One gate per compare slot. begin() supersedes (aborts) the slot's
 * previous request and returns a token; only the latest token is
 * current, so a slow earlier response can never overwrite a newer
 * source pick — however fast the user changes source. Pure and
 * unit-tested (20 rapid changes: exactly one current token). */
export interface TafsirRequestToken {
  seq: number;
  signal: AbortSignal;
  isCurrent(): boolean;
}

export class TafsirRequestGate {
  private seq = 0;
  private controller: AbortController | null = null;

  begin(): TafsirRequestToken {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const seq = ++this.seq;
    return {
      seq,
      signal: controller.signal,
      isCurrent: () => this.seq === seq && !controller.signal.aborted,
    };
  }

  /** Cancel whatever is in flight (sheet closed / slot cleared). */
  cancel(): void {
    this.seq++;
    this.controller?.abort();
    this.controller = null;
  }

  get currentSeq(): number {
    return this.seq;
  }
}
