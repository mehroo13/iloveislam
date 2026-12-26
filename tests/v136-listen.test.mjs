// tests/v136-listen.test.mjs — tap-to-LISTEN correction + exact word play.
//
// Mehran 2026-12-18: screen tap is for LISTENING (qari voice), never
// the mic. Green Listening ON/OFF button gates it. Long-press must
// play exactly the held word, never the next one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, readI18nSource } from './helpers.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
// next-env.d.ts supplies Next's fetch `next` option typing (v117 pattern).
const outDir = mkdtempSync(join(tmpdir(), 'ili-v136-'));
try {
  execFileSync(join(repoRoot, 'node_modules', '.bin', 'tsc'), [
    join(repoRoot, 'next-env.d.ts'),
    join(repoRoot, 'app/hifz/lib/reader-words.ts'),
    join(repoRoot, 'app/hifz/lib/line-tap.ts'),
    join(repoRoot, 'app/hifz/lib/recitation-studio.ts'),
    '--outDir', outDir, '--rootDir', repoRoot,
    '--module', 'commonjs', '--target', 'es2020',
    '--lib', 'es2020,dom', '--skipLibCheck',
  ], { cwd: repoRoot, stdio: 'pipe' });
} catch (err) {
  if (!existsSync(join(outDir, 'app/hifz/lib/reader-words.js'))) throw err;
}
try { symlinkSync(join(repoRoot, 'node_modules'), join(outDir, 'node_modules'), 'dir'); } catch {}
const require2 = createRequire(join(outDir, 'x.cjs'));
const load = (rel) => require2(join(outDir, rel.replace(/\.ts$/, '.js')));
const cleanup = () => {};
const words = load('app/hifz/lib/reader-words.ts');
const lineTap = load('app/hifz/lib/line-tap.ts');
const studio = load('app/hifz/lib/recitation-studio.ts');
process.on('exit', cleanup);

test('tapListen pref: default ON, OFF remembered, legacy tapRecite ignored', () => {
  assert.equal(studio.resolveStudioPrefs(null).tapListen, true);
  assert.equal(studio.resolveStudioPrefs({ tapListen: false }).tapListen, false);
  assert.equal(studio.resolveStudioPrefs({ tapRecite: true }).tapListen, true);
  assert.equal('tapRecite' in studio.resolveStudioPrefs({ tapRecite: true }), true); // spread keeps unknown, unused
});

test('reader: no tap-to-recite anywhere; tap handlers never start mic', () => {
  const rs = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(!rs.includes('tapRecite'), 'tapRecite removed');
  assert.ok(!rs.includes('reader-tap-recite'), 'pill removed');
  assert.match(rs, /data-testid="reader-tap-listen"/);
  assert.match(rs, /tapListen \? t\('reader\.tapListenOn'\) : t\('reader\.tapListenOff'\)/);
  // playFromVerse / playFromLineWord bodies contain no startMic.
  const pv = rs.slice(rs.indexOf('const playFromVerse'), rs.indexOf('const playWord'));
  assert.ok(!pv.includes('startMic'), 'tap handlers never start mic');
  assert.match(pv, /if \(!force && !tapListenRef\.current\) return;/);
  assert.match(pv, /if \(!tapListenRef\.current\) return;/);
});

test('i18n: tapListen keys x13, tapRecite keys gone', () => {
  const i18n = readI18nSource();
  for (const k of ['reader.tapListen', 'reader.tapListenOn', 'reader.tapListenOff', 'reader.tapListenHint']) {
    assert.equal((i18n.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, k);
  }
  assert.ok(!i18n.includes('reader.tapRecite'));
});

test('long-press exact word: position lookup first/last/split/pause-mark', () => {
  // 18:56 shape: raw word 6 carries a pause mark (2 tokens).
  const full = 'w1 w2 w3 w4 w5 وَمُنذِرِينَ ۚ w7 w8';
  const verseWords = [1, 2, 3, 4, 5, 6, 7, 8].map((position) => ({
    text_uthmani: position === 6 ? 'وَمُنذِرِينَ ۚ' : `w${position}`,
    char_type_name: 'word',
    position,
  }));
  const segments = verseWords.map((w, i) => [i, w.position, i * 1000, i * 1000 + 900]);
  // Every position resolves to its OWN segment, never the next.
  for (const w of verseWords) {
    const seg = segments.find((s) => s[1] === w.position);
    assert.equal(seg[1], w.position);
    assert.equal(seg[2], (w.position - 1) * 1000);
  }
  // Display entries carry the raw position through (mushaf + alt).
  const entries = words.displayEntriesForLine(
    verseWords.map((w) => ({
      text: w.text_uthmani, keyText: w.text_uthmani, isEnd: false,
      verseKey: '18:56', position: w.position,
      tokenSeed: words.tokenIndexForRawPosition(full, w.position) ?? undefined,
    })),
    new Map(), (t) => t, new Map(),
  );
  assert.deepEqual(entries.map((e) => e.position), [1, 2, 3, 4, 5, 6, 7, 8]);
  // Alt-view words keep position + token-seeded keys on a subset.
  const subset = words.verseDisplayWords({
    verse_key: '18:56', text_uthmani: full,
    words: verseWords.slice(6),
  });
  assert.deepEqual(subset.map((w) => w.position), [7, 8]);
  assert.deepEqual(subset.map((w) => w.keys), [['18:56:8'], ['18:56:9']]);
  // audioDisplayKeys padding is token-correct: segment 6's key is
  // token 6, segment 7's is token 8 — a pressed token key can no
  // longer match the next segment.
  const segKeys = words.audioDisplayKeys({
    verse_key: '18:56', text_uthmani: full, words: verseWords.slice(6),
  });
  assert.equal(segKeys[5], '18:56:6');
  assert.equal(segKeys[6], '18:56:8');
  assert.equal(segKeys[7], '18:56:9');
});

test('word tap exact position + continuation + suppression guards', () => {
  const rs = read('app/hifz/components/ReaderScreen.tsx');
  const fp = read('app/hifz/components/MushafFixedPage.tsx');
  const alt = read('app/hifz/components/ReaderAltViews.tsx');
  // Word tap seeks the tapped word, then continues.
  assert.match(fp, /onPlayFromVerse\(g\.verseKey, page, \{ position: g\.position, keys: g\.keys \}\)/);
  // Long-press binds raw position in both renderers.
  assert.match(fp, /wordLongPress\.bind\(g\.verseKey, g\.keys, g\.position\)/);
  assert.match(alt, /longPress\.bind\(verse\.verse_key, w\.keys, w\.position\)/);
  // playWord exact-position segment, no neighbour fallback.
  assert.match(rs, /item\.segments\.findIndex\(\(seg\) => seg\[1\] === position\)/);
  // Release refreshes click suppression (long hold cannot fire tap).
  assert.match(alt, /if \(p\.fired\) markWordLongPress\(\);/);
  // Continuation: whole-surah queue + next-surah roll-over.
  assert.match(rs, /words=true&word_fields=text_uthmani,position,char_type_name/);
  assert.match(rs, /playExtendRef\.current = \(surah: number\) => loadPlayItems\(surah, visiblePage\)/);
  assert.match(rs, /last < 114/);
  // Exact tapped ayah, never silent later ayah.
  assert.match(rs, /items\.findIndex\(\(it\) => it\.ayah === fromAyah\)/);
  // Ayah menu Play is explicit (force), bypasses tap gate only.
  const menu = read('app/hifz/components/AyahActionsMenu.tsx');
  assert.match(menu, /onPlayFromVerse\(verseKey, page, undefined, true\)/);
});

test('segment seek exactness for line/word targets', () => {
  const segs = [[0, 1, 40, 980], [1, 2, 980, 1500], [2, 3, 1500, 2100]];
  assert.equal(lineTap.segmentSeekForPosition(segs, 1).startMs, 40);
  assert.equal(lineTap.segmentSeekForPosition(segs, 3).startMs, 1500);
});
