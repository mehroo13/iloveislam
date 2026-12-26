// v1.34 — hidden-verse tap reveals the WHOLE ayah (mic frozen).
// Regression: v1.32 word-mask peek revealed only the tapped word,
// replacing the pre-v1.32 tap-to-reveal-the-ayah behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot, readI18nSource } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');
const page = read('app/hifz/components/MushafFixedPage.tsx');

test('masked tap reveals whole ayah, not one word', () => {
  assert.match(page, /revealPeekedAyah\(g\.verseKey\)/);
  assert.match(page, /!peekedAyahs\.has\(g\.verseKey\)/);
  assert.doesNotMatch(page, /peekedWords/);
  assert.doesNotMatch(page, /setPeekedWords/);
});

test('revealed ayah set is shared across mounted pages and clears with hide off', () => {
  assert.match(page, /let peekedAyahsShared/);
  assert.match(page, /useSyncExternalStore/);
  assert.match(page, /hideMode !== 'word-mask'\) clearPeekedAyahs\(\)/);
});

test('peek is logged for the tapped ayah, long-press does not peek', () => {
  assert.match(page, /onRevealLine\?\.\(lineNo, \{ surah: sid, ayah: ayahNum/);
  assert.match(page, /wordMasked \? \(e: React\.MouseEvent\) => \{ e\.stopPropagation\(\); if \(consumeWordLongPress\(\)/);
});

test('reveal-as-recite and hide options unchanged', () => {
  const studio = read('app/hifz/lib/recitation-studio.ts');
  assert.match(studio, /if \(opts\.lit && prefs\.reveal\) return false;/);
  for (const opt of ['alternate', 'first', 'letter', 'weak', 'ayah', 'pick']) {
    assert.match(studio, new RegExp(`case '${opt}':`));
  }
});

test('tap-reveal hint labelled in all 13 languages', () => {
  const i18n = readI18nSource();
  assert.equal((i18n.match(/'studio\.tapRevealAyah':/g) ?? []).length, 13);
  assert.match(read('app/hifz/components/RecitationStudio.tsx'), /t\('studio\.tapRevealAyah'\)/);
});

test('v1.34 fast results: live result surfaces before refining', () => {
  const tilawa = read('app/hifz/lib/tilawa.ts');
  assert.match(tilawa, /onLiveResult\?: \(live: SessionResult\) => void/);
  const liveAt = tilawa.indexOf('stopOpts?.onLiveResult?.(liveResult)');
  const refineAt = tilawa.indexOf('await applyPostStopReanalysis(liveResult, stopOpts)');
  assert.ok(liveAt > 0 && refineAt > liveAt);
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.match(reader, /onLiveResult: \(snapshot\) =>/);
  assert.match(reader, /checking: true/);
});

test('v1.34 re-check window trimmed, check-gap-only skips refining', () => {
  const studio = read('app/hifz/lib/recitation-studio.ts');
  assert.match(studio, /prev\.clipEndMs! - 5000/);
  assert.match(studio, /next\.clipStartMs! \+ 3000/);
  const tilawa = read('app/hifz/lib/tilawa.ts');
  assert.match(tilawa, /!w\.checkGap && \(w\.status === 'not-reached'/);
});

test('v1.34 few-upgradable windows instead of full feed; final greens; fast idle', () => {
  const studio = read('app/hifz/lib/recitation-studio.ts');
  assert.match(studio, /few-upgradable-windows/);
  assert.match(studio, /up\.length <= 6 && totalMs > 20000/);
  const tilawa = read('app/hifz/lib/tilawa.ts');
  assert.match(tilawa, /plan\.action === 'windows'/);
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  // Assert the actual two snapshot replacements, not prose in comments.
  assert.ok(reader.includes('setHighlightedWords(reviewGreens(live, displayKeyForRef))'));
  assert.ok(reader.includes('setHighlightedWords(reviewGreens(result, displayKeyForRef))'));
  assert.ok(reader.includes('const hiddenTest = testTakeRef.current && hideVersesRef.current'));
  assert.ok(reader.includes('hiddenTest && hasGrade(result)'));
  assert.match(reader, /showUnclear \? 4000 : 350/);
});
