// tests/offline-pack.test.mjs — offline reciter-audio pack (E-06, H-09).
//
// Locks in app/hifz/lib/offline-word-audio.ts: 37 entries, every MP3
// present under public/offline-audio/7/, no unreferenced MP3s, and —
// the E-06 regression — no entry text with a leading or trailing
// space (the API returns one for the first ayah of surahs 109–114;
// a stray space is an exact-match hazard in the text-match fallback
// and a visible indent in the offline "Hear the correct word" view).
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/offline-word-audio.ts');
const { OFFLINE_WORD_AUDIO, OFFLINE_RECITER_ID } = load('app/hifz/lib/offline-word-audio.ts');

test('offline pack: 37 entries for reciter 7, unique surah:ayah', () => {
  assert.equal(OFFLINE_RECITER_ID, 7);
  assert.equal(OFFLINE_WORD_AUDIO.length, 37);
  const keys = OFFLINE_WORD_AUDIO.map((e) => `${e.surah}:${e.ayah}`);
  assert.equal(new Set(keys).size, 37, 'no duplicate entries');
  const expected = [
    ...[1, 2, 3, 4, 5, 6, 7].map((a) => `1:${a}`),
    '2:255',
    ...[1, 2, 3, 4, 5, 6].map((a) => `109:${a}`),
    ...[1, 2, 3].map((a) => `110:${a}`),
    ...[1, 2, 3, 4, 5].map((a) => `111:${a}`),
    ...[1, 2, 3, 4].map((a) => `112:${a}`),
    ...[1, 2, 3, 4, 5].map((a) => `113:${a}`),
    ...[1, 2, 3, 4, 5, 6].map((a) => `114:${a}`),
  ];
  assert.deepEqual([...keys].sort(), [...expected].sort());
});

test('offline pack: no entry text has a leading or trailing space (E-06)', () => {
  for (const e of OFFLINE_WORD_AUDIO) {
    assert.equal(e.text, e.text.trim(), `${e.surah}:${e.ayah} text has stray whitespace`);
    assert.ok(e.text.length > 0, `${e.surah}:${e.ayah} text is empty`);
  }
});

test('offline pack: every entry URL resolves to a bundled MP3, no orphans', () => {
  const dir = join(repoRoot, 'public/offline-audio/7');
  const referenced = new Set();
  for (const e of OFFLINE_WORD_AUDIO) {
    assert.ok(e.url.startsWith('/offline-audio/7/'), `${e.surah}:${e.ayah} url`);
    assert.ok(e.url.endsWith('.mp3'), `${e.surah}:${e.ayah} url`);
    const file = join(repoRoot, 'public', e.url);
    assert.ok(existsSync(file), `${e.surah}:${e.ayah} missing file ${e.url}`);
    assert.ok(e.segments.length > 0, `${e.surah}:${e.ayah} has no segments`);
    assert.ok(e.words.length > 0, `${e.surah}:${e.ayah} has no words`);
    referenced.add(e.url.split('/').pop());
  }
  const onDisk = readdirSync(dir).filter((f) => f.endsWith('.mp3'));
  assert.equal(onDisk.length, 37, 'unexpected MP3 count on disk');
  for (const f of onDisk) {
    assert.ok(referenced.has(f), `unreferenced MP3 on disk: ${f}`);
  }
});
