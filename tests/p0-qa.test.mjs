// tests/p0-qa.test.mjs — QA/QC programme P0 regressions (2026-12-15):
// word identity across page continuation, headings/Bismillah every
// transition, line-tap home, mic extra category, mic cleanup guards,
// Indo-Pak bookmarks >604, backup completeness, clear-all awaited.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'next-env.d.ts',
  'app/hifz/lib/reader-words.ts',
  'app/hifz/lib/bookmarks.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/progress.ts',
);
const words = load('app/hifz/lib/reader-words.ts');
const bookmarks = load('app/hifz/lib/bookmarks.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const progress = load('app/hifz/progress.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('P0-1 word identity continues across page split (2:13 words 18-19)', () => {
  const entries = words.displayEntriesForLine(
    [
      { text: 'a', keyText: 'a', isEnd: false, verseKey: '2:13', position: 18 },
      { text: 'b', keyText: 'b', isEnd: false, verseKey: '2:13', position: 19 },
      { text: '13', isEnd: true, verseKey: '2:13', position: 20 },
    ],
    new Map(),
    (t) => t,
    new Map(),
  );
  assert.deepEqual(entries[0].keys, ['2:13:18']);
  assert.deepEqual(entries[1].keys, ['2:13:19']);
  assert.equal(entries[0].verseWordIdx, 17);
  assert.equal(entries[1].verseWordIdx, 18);
});

test('P0-2 headings+Bismillah exactly once, every edition transition', () => {
  const files = {
    'madani-1421': ['mushaf-v2-layout.json', 15],
    'madani-1441': ['mushaf-v4-layout.json', 15],
    indopak: ['mushaf-indopak-layout.json', 15],
    'indopak-13': ['mushaf-indopak13-layout.json', 13],
    'indopak-16': ['mushaf-indopak16-layout.json', 16],
  };
  for (const [ed, [file, lpp]] of Object.entries(files)) {
    const data = JSON.parse(readFileSync(join(repoRoot, 'app/hifz/data', file), 'utf8'));
    let headings = 0;
    for (let s = 1; s <= 114; s++) {
      const [page, line] = data.words[`${s}:1`][0];
      // Build the page verses the way the API regroup does.
      const verses = [];
      for (const [key, positions] of Object.entries(data.words)) {
        const ws = positions
          .map(([p, l], i) => ({ p, l, i }))
          .filter((w) => w.p === page)
          .map((w) => ({
            position: w.i + 1, page_number: page, line_number: w.l,
            char_type_name: 'word', text_uthmani: 'x', text_indopak: 'x',
          }));
        if (ws.length) verses.push({ verse_key: key, words: ws });
      }
      verses.sort((a, b) => {
        const [sa, aa] = a.verse_key.split(':').map(Number);
        const [sb, ab] = b.verse_key.split(':').map(Number);
        return sa - sb || aa - ab;
      });
      const fixed = layout.buildFixedSlots(page, verses, lpp);
      const hs = fixed.slots.filter((x) => x.kind === 'heading' && x.surah === s);
      assert.equal(hs.length, 1, `${ed} surah ${s} heading once (p${page})`);
      headings++;
      const separate = fixed.slots.some((x) => x.kind === 'bismillah' && x.surah === s);
      if (s === 1 || s === 9) {
        assert.ok(!separate && !hs[0].withBismillah, `${ed} surah ${s} no Bismillah`);
      } else {
        assert.ok(separate !== !!hs[0].withBismillah, `${ed} surah ${s} Bismillah exactly once`);
      }
      assert.ok(hs[0].line < line || page <= 2, `${ed} surah ${s} heading before text`);
    }
    assert.equal(headings, 114, ed);
  }
  // Named case: An-Nisa Madani 1421 p77 (text line 2, shared slot),
  // 1441 p77 (text line 3, separate Bismillah).
  const v2 = JSON.parse(readFileSync(join(repoRoot, 'app/hifz/data/mushaf-v2-layout.json'), 'utf8'));
  assert.deepEqual(v2.words['4:1'][0], [77, 2]);
  const v4 = JSON.parse(readFileSync(join(repoRoot, 'app/hifz/data/mushaf-v4-layout.json'), 'utf8'));
  assert.deepEqual(v4.words['4:1'][0], [77, 3]);
});

test('P0-3 home line-tap recitation, no gesture double-fire', () => {
  const rp = read('app/hifz/components/ReaderPage.tsx');
  assert.ok(rp.includes('onLineTap={onPlayFromLineWord || onPlayFromVerse ? onLineTap : undefined}'));
  const fp = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok((fp.match(/e\.stopPropagation\(\)/g) || []).length >= 3, 'word/rosette/mistake stop propagation');
  assert.ok(fp.includes('wordTapsSuppressed()'), 'zoom gestures suppress line tap');
});

test('P0-4 mic extra category distinct from missed', () => {
  const t = read('app/hifz/lib/tilawa.ts');
  assert.ok(t.includes("'extra'"), 'CoachWordStatus extra');
  assert.ok(t.includes("ev.errorClass === 'added_word' ? 'extra'"));
  assert.ok(t.includes("flag.errorClass === 'added_word' ? 'extra'"));
  assert.ok(t.includes('extraCount'), 'extra counted separately');
  const rm = read('app/hifz/lib/reader-mistakes.ts');
  assert.ok(rm.includes("'extra'") && rm.includes('Extra word'));
  // uncertain never a confirmed mistake; resolved -> self-corrected
  // (v1.17: resolved must never fall back to uncertain).
  assert.ok(t.includes("ev.state === 'resolved'"));
  assert.ok(!t.includes("ev.state === 'resolved' || ev.state === 'uncertain'"));
});

test('P0-5 mic cleanup on unmount/back/mode paths', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('guard.invalidate()'), 'unmount invalidates take');
  assert.ok(s.includes('prepared?.release()'), 'prepared capture released');
  assert.ok(s.includes('s.dispose()'), 'session disposed');
  assert.ok(s.includes('setMicBackHandler'), 'back stops take');
  const c = read('app/hifz/components/RecitationCoach.tsx');
  assert.ok(c.includes('preparedCaptureRef.current?.release()'));
  assert.ok(c.includes('s.dispose()'));
});

test('P0-6 Indo-Pak bookmarks beyond 604 preserved with edition', () => {
  const out = bookmarks.normaliseBookmarks([
    { kind: 'page', page: 847, edition: 'indopak-13', addedAt: 1 },
    { kind: 'page', page: 610, edition: 'indopak', addedAt: 2 },
    { kind: 'page', page: 604, addedAt: 3 },
    { kind: 'page', page: 848, addedAt: 4 },
  ]);
  assert.equal(out.length, 3, '848 rejected, 847/610 kept');
  assert.equal(out[0].edition, 'indopak-13');
  assert.equal(bookmarks.bookmarkKey(out[0]), 'page:indopak-13:847');
  assert.equal(bookmarks.bookmarkKey(out[2]), 'page:604');
});

test('P0-7 backup round-trip: bookmarks>604, goals, position', () => {
  const json = progress.exportProgress(
    progress.createDefaultProgress(),
    [],
    progress.createDefaultSettings(),
    {
      bookmarks: [{ kind: 'page', page: 847, edition: 'indopak-13', addedAt: 1 }],
      challenges: [],
      goals: [{ id: 'g1', name: 'Goal' }],
      readerPosition: { page: 847, mode: 'continuous', zoom: 1, frac: 0, edition: 'indopak-13' },
    },
  );
  const back = progress.importProgress(json);
  assert.ok(back.ok);
  assert.equal(back.bookmarks[0].page, 847);
  assert.equal(back.bookmarks[0].edition, 'indopak-13');
  assert.equal(back.goals.length, 1);
  assert.equal(back.readerPosition.page, 847);
  // Older export without extras still imports.
  const old = progress.importProgress(
    progress.exportProgress(progress.createDefaultProgress(), [], progress.createDefaultSettings()),
  );
  assert.ok(old.ok && old.goals.length === 0 && old.readerPosition === null);
});

test('P0-8 clear-all awaited on every path, caches cleared', () => {
  for (const f of [
    'app/hifz/settings/DetailContent.tsx',
    'app/hifz/components/AccountSection.tsx',
  ]) {
    const s = read(f);
    assert.ok(s.includes('await deleteAllLocalData()'), f);
    // P1: central predicate (covers ili- auth key too), not per-site
    // prefixes. v1.24 Phase 2: the wipe itself is centralised in
    // wipePersonalLocalStorage (store.ts) so every path also
    // preserves the non-personal Tilawa model flags.
    assert.ok(s.includes('isPersonalStorageKey(k)') || s.includes('wipePersonalLocalStorage(localStorage)'), f);
    assert.ok(!s.includes('void deleteAllLocalData()'), f);
  }
  const store = read('app/hifz/lib/store.ts');
  // v1.17: personal caches enumerated + deletion verified before success.
  assert.ok(store.includes("'ili-reader-pages-v1'"));
  assert.ok(store.includes("'ili-mushaf-data-v1'"));
  assert.ok(store.includes('personalStorageIsEmpty'));
});
