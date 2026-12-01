/**
 * tools/mic-phase1-verify.mjs — PROOF script for the Mic Upgrade Phase 1
 * scoring fix (2026-12-01). NOT shipped to production.
 *
 * Run: `node tools/mic-phase1-verify.mjs [--case fatihah|single|ikhlas|nas|skip|silence|wrong|all]`
 *
 * Unlike tools/test-tilawa.mjs (which MIRRORS buildResult's rules in the
 * script), this drives the REAL adapter — app/hifz/lib/tilawa.ts compiled
 * to /tmp/adapter-test with the repo's own tsc, then createSession() fed
 * REAL Alafasy audio through the node Tilawa engine. What it proves:
 *  - the live lights and the stop verdict agree (per-word statuses are
 *    collected live via onWord AND at stop via buildResult);
 *  - a perfect short recitation (1:1, 112:1, 114:1) scores as heard;
 *  - a confirmed skip is reported precisely as missed (not swallowed);
 *  - silence / wrong-ayah still report unclear (nothing heard / elsewhere).
 *
 * Requires: network (tilawa.dev model once, ~25 MB lite, cached in
 * /tmp/tilawa-cache; Quran.com audio), ffmpeg, Node >= 20.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createTilawa, readWav } from '@tilawa/core/node';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(tmpdir(), 'tilawa-cache');
const WORK_DIR = join(tmpdir(), 'tilawa-test-audio');
const ADAPTER_DIR = join(tmpdir(), 'adapter-test');
mkdirSync(WORK_DIR, { recursive: true });

const args = process.argv.slice(2);
const caseArg = (args.find((a) => a.startsWith('--case=')) ?? '--case=all').split('=')[1];

// Compile the real adapter (and its pure-TS deps) to CJS with the repo's
// own tsc. The @tilawa/core/web type-only import errors under node10
// resolution — harmless (erased at compile); the JS still emits.
console.log('Compiling app/hifz/lib/tilawa.ts (+ alignment, word-numbering, recitation-anchor) ...');
try {
  execFileSync(
    'npx',
    [
      'tsc',
      'app/hifz/lib/tilawa.ts',
      'app/hifz/lib/alignment.ts',
      'app/hifz/lib/word-numbering.ts',
      'app/hifz/lib/recitation-anchor.ts',
      '--outDir',
      ADAPTER_DIR,
      '--module',
      'commonjs',
      '--target',
      'es2022',
      '--moduleResolution',
      'node',
      '--skipLibCheck',
      '--declaration',
      'false',
    ],
    { cwd: REPO, stdio: 'pipe' },
  );
} catch (e) {
  // tsc exits non-zero on the type-only web import; the JS files are
  // still emitted — verify they exist instead of trusting the exit code.
  if (!existsSync(join(ADAPTER_DIR, 'tilawa.js'))) throw e;
}
const require = createRequire(import.meta.url);
const { createSession } = require(join(ADAPTER_DIR, 'tilawa.js'));

const now = () => performance.now();

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchPassage(surah, fromAyah, toAyah) {
  const data = await fetchJson(
    `https://api.quran.com/api/v4/verses/by_chapter/${surah}?fields=text_uthmani&audio=7&per_page=${toAyah - fromAyah + 1}&page=1`,
  );
  const verses = (data.verses ?? []).filter(
    (v) => v.verse_number >= fromAyah && v.verse_number <= toAyah,
  );
  if (verses.length !== toAyah - fromAyah + 1) {
    throw new Error(`Expected ${toAyah - fromAyah + 1} verses for ${surah}:${fromAyah}-${toAyah}, got ${verses.length}`);
  }
  return verses.map((v) => ({
    surah,
    ayah: v.verse_number,
    key: v.verse_key,
    text: v.text_uthmani,
    audioUrl: `https://verses.quran.com/${v.audio.url}`,
  }));
}

async function mp3ToWav(url, outName) {
  const mp3 = join(WORK_DIR, `${outName}.mp3`);
  const wav = join(WORK_DIR, `${outName}.wav`);
  if (!existsSync(mp3)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
  }
  if (!existsSync(wav)) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', mp3, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { stdio: 'pipe' });
  }
  return { wav };
}

/** One take through the REAL adapter: live events + stop result. */
async function runTake(tilawa, label, { surah, fromAyah, toAyah, expected, audioParts }) {
  console.log(`\n--- ${label} ---`);
  const live = [];
  const session = createSession(tilawa, {
    surah,
    fromAyah,
    toAyah,
    expected: expected.map((v) => ({ surah: v.surah, ayah: v.ayah, text: v.text, uthmaniText: v.text })),
    onWord: (e) => live.push(`${e.surah}:${e.ayah}:${e.word}=${e.status}`),
    onLevel: () => {},
  });
  let totalAudioSec = 0;
  for (const part of audioParts) {
    const { samples, sampleRate } = await readWav(part.wav);
    totalAudioSec += samples.length / sampleRate;
    for (let i = 0; i < samples.length; i += 4800) {
      await session.pushAudio(samples.subarray(i, i + 4800), sampleRate);
    }
  }
  const res = await session.stop();
  session.dispose();
  const byStatus = {};
  for (const w of res.words) byStatus[w.status] = (byStatus[w.status] ?? 0) + 1;
  const liveGreen = new Set(live.filter((s) => s.endsWith('=correct')).map((s) => s.slice(0, s.lastIndexOf('='))));
  const stopGreen = new Set(res.words.filter((w) => w.status === 'correct').map((w) => `${w.surah}:${w.ayah}:${w.word}`));
  const greenLost = [...liveGreen].filter((k) => !stopGreen.has(k));
  const greenGained = [...stopGreen].filter((k) => !liveGreen.has(k));
  console.log(`audio: ${totalAudioSec.toFixed(2)}s | words: total=${res.words.length} correct=${res.correctCount} reached=${res.reachedCount} missed=${res.missedCount} uncertain=${res.uncertainCount}`);
  console.log(`unclear=${res.unclear} noSpeech=${res.noSpeech} trackedElsewhere=${res.trackedElsewhere} micHeardAudio=${res.micHeardAudio} anchor=${res.anchorIndex} (${res.anchorKey}) durationMs=${res.durationMs}`);
  console.log(`live green: ${liveGreen.size} words | stop green: ${stopGreen.size} words | green LOST at stop: ${greenLost.length ? greenLost.join(', ') : 'none'} | green GAINED at stop: ${greenGained.length ? greenGained.join(', ') : 'none'}`);
  const nonCorrect = res.words.filter((w) => w.status !== 'correct');
  if (nonCorrect.length) {
    console.log('non-correct words:', nonCorrect.map((w) => `${w.surah}:${w.ayah}:${w.word} "${w.display}"=${w.status}`).join(' | '));
  }
  if (res.mistakes.length) {
    console.log('confirmed mistakes:', JSON.stringify(res.mistakes.map((m) => ({ class: m.errorClass, loc: m.location, conf: m.confidence?.toFixed(2) }))));
  }
  return { res, liveGreen, stopGreen, greenLost, greenGained };
}

const tLoad0 = now();
console.log('Loading Tilawa engine (tier=lite, cache=/tmp/tilawa-cache) ...');
const tilawa = await createTilawa({ tier: 'lite', cacheDir: CACHE_DIR, onProgress: (p) => {
  process.stdout.write(`\r  load ${p.stage}: ${(p.fraction * 100).toFixed(0)}% (${p.loaded}/${p.total} bytes${p.fromCache ? ', cached' : ''})   `);
} });
console.log(`\nENGINE LOADED in ${((now() - tLoad0) / 1000).toFixed(1)}s — model=${tilawa.model.id} version=${tilawa.model.version} tier=${tilawa.model.tier}`);

const results = {};

if (caseArg === 'all' || caseArg === 'fatihah') {
  const verses = await fetchPassage(1, 1, 7);
  const parts = [];
  for (const v of verses) parts.push(await mp3ToWav(v.audioUrl, `fatihah-1-${v.ayah}`));
  results.fatihah = await runTake(tilawa, 'A: Al-Fatihah 1:1-7 clean (expect 0 false flags, unclear=false)', { surah: 1, fromAyah: 1, toAyah: 7, expected: verses, audioParts: parts });
}

if (caseArg === 'all' || caseArg === 'single') {
  const verses = await fetchPassage(1, 1, 1);
  const plain = await mp3ToWav(verses[0].audioUrl, 'fatihah-1-1');
  results.single = await runTake(tilawa, 'F: 1:1 alone (Phase 1 acceptance: perfect recitation must score as heard)', { surah: 1, fromAyah: 1, toAyah: 1, expected: verses, audioParts: [plain] });
}

if (caseArg === 'all' || caseArg === 'ikhlas') {
  const verses = await fetchPassage(112, 1, 1);
  const plain = await mp3ToWav(verses[0].audioUrl, 'ikhlas-112-1');
  results.ikhlas = await runTake(tilawa, 'G: 112:1 alone (Phase 1 acceptance: perfect recitation must score as heard)', { surah: 112, fromAyah: 1, toAyah: 1, expected: verses, audioParts: [plain] });
}

if (caseArg === 'all' || caseArg === 'nas') {
  const verses = await fetchPassage(114, 1, 1);
  const plain = await mp3ToWav(verses[0].audioUrl, 'nas-114-1');
  results.nas = await runTake(tilawa, 'N: 114:1 alone (Phase 1 acceptance: perfect recitation must score as heard)', { surah: 114, fromAyah: 1, toAyah: 1, expected: verses, audioParts: [plain] });
}

if (caseArg === 'all' || caseArg === 'skip') {
  const verses = await fetchPassage(1, 1, 7);
  const parts = [];
  for (const v of verses) {
    if (v.ayah === 2) continue;
    parts.push(await mp3ToWav(v.audioUrl, `fatihah-1-${v.ayah}`));
  }
  results.skip = await runTake(tilawa, 'H: skipped 1:2 (expect the skip reported precisely as missed, unclear=false)', { surah: 1, fromAyah: 1, toAyah: 7, expected: verses, audioParts: parts });
}

if (caseArg === 'all' || caseArg === 'silence') {
  const verses = await fetchPassage(1, 1, 1);
  const silenceWav = join(WORK_DIR, 'silence.wav');
  if (!existsSync(silenceWav)) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '0.5', '-c:a', 'pcm_s16le', silenceWav], { stdio: 'pipe' });
  }
  results.silence = await runTake(tilawa, 'D: silence (expect unclear=true, noSpeech=true)', { surah: 1, fromAyah: 1, toAyah: 1, expected: verses, audioParts: [{ wav: silenceWav }] });
}

if (caseArg === 'all' || caseArg === 'wrong') {
  const verses = await fetchPassage(1, 1, 2);
  const wrongAudio = await mp3ToWav(verses[1].audioUrl, 'fatihah-1-2');
  results.wrong = await runTake(tilawa, 'C: audio of 1:2 vs expected 1:1 (expect trackedElsewhere + unclear — "did not sound like this ayah")', { surah: 1, fromAyah: 1, toAyah: 1, expected: [verses[0]], audioParts: [wrongAudio] });
}

await tilawa.dispose();
console.log('\n=== SUMMARY (real adapter) ===');
for (const [k, r] of Object.entries(results)) {
  const { res } = r;
  console.log(`${k}: correct=${res.correctCount}/${res.words.length} reached=${res.reachedCount} missed=${res.missedCount} uncertain=${res.uncertainCount} unclear=${res.unclear} anchor=${res.anchorKey} liveGreen=${r.liveGreen.size} greenLost=${r.greenLost.length}`);
}
console.log('DONE');
