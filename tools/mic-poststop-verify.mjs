/**
 * tools/mic-poststop-verify.mjs — PROOF script for the post-stop
 * re-analysis mic fix (2026-12-07). NOT shipped to production.
 *
 * Run: `node tools/mic-poststop-verify.mjs [--case fatihah|kursi|debt|headgap|headgap-skip|silence|all]`
 *
 * Drives the REAL adapter — app/hifz/lib/tilawa.ts compiled to
 * /tmp/adapter-test with the repo's own tsc, then createSession()
 * fed REAL Alafasy audio through the node Tilawa engine — and the
 * REAL post-stop re-analysis (runPostStopReanalysis +
 * mergeReanalysisResult, the same functions stop() calls).
 *
 * What it proves:
 *  - REGRESSION: a clean full take (Fatihah 29/29, 2:255 50/50,
 *    2:282 128/128) scores the same after re-analysis — the second
 *    pass never takes credit away and never invents a mistake.
 *  - HEAD-GAP: a live take whose opening 2 s never reached the
 *    engine (the cold-tap loss: listen() started late / the tap
 *    buffer was lost) leaves the head words unreached — and the
 *    post-stop re-analysis of the FULL take recording credits them
 *    in the final result. Before/after numbers are printed.
 *  - CONTROL: when the recitation genuinely SKIPS an ayah, the
 *    re-analysis does NOT credit the skipped words — it only
 *    credits words that are actually in the recording.
 *  - SILENCE: re-analysis of silence changes nothing.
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
      'app/hifz/lib/pcm-wav.ts',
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
const { createSession, runPostStopReanalysis, mergeReanalysisResult } = require(join(ADAPTER_DIR, 'tilawa.js'));

const now = () => performance.now();

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchPassage(surah, fromAyah, toAyah) {
  const perPage = toAyah - fromAyah + 1;
  const page = Math.ceil(fromAyah / perPage);
  const data = await fetchJson(
    `https://api.quran.com/api/v4/verses/by_chapter/${surah}?fields=text_uthmani&audio=7&per_page=${perPage}&page=${page}`,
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

/** Float32 [-1,1] samples -> Int16 PCM (the take recorder's format). */
function toPcm16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
  }
  return out;
}

/** Silence the first `ms` of a Float32 sample array (in place, on a copy). */
function silenceHead(samples, ms, sampleRate) {
  const copy = Float32Array.from(samples);
  const n = Math.min(copy.length, Math.floor((ms / 1000) * sampleRate));
  copy.fill(0, 0, n);
  return copy;
}

/**
 * One take through the REAL adapter + the REAL post-stop re-analysis.
 * `liveParts`: audio the live session is fed (degraded for head-gap).
 * `fullParts`: the take recording — the full audio the re-analysis gets.
 */
async function runTake(tilawa, label, { surah, fromAyah, toAyah, expected, liveParts, fullParts }) {
  console.log(`\n--- ${label} ---`);
  const live = [];
  const sessionOpts = {
    surah,
    fromAyah,
    toAyah,
    expected: expected.map((v) => ({ surah: v.surah, ayah: v.ayah, text: v.text, uthmaniText: v.text })),
    onWord: (e) => live.push(`${e.surah}:${e.ayah}:${e.word}=${e.status}`),
    onLevel: () => {},
  };
  const session = createSession(tilawa, sessionOpts);
  let liveAudioSec = 0;
  for (const part of liveParts) {
    const { samples, sampleRate } = await readWav(part.wav);
    liveAudioSec += samples.length / sampleRate;
    const fed = part.silenceHeadMs ? silenceHead(samples, part.silenceHeadMs, sampleRate) : samples;
    for (let i = 0; i < fed.length; i += 4800) {
      await session.pushAudio(fed.subarray(i, i + 4800), sampleRate);
    }
  }
  // stop() on a file-driven session has no take recording, so its own
  // re-analysis skips with 'no-recording' — the live result is what
  // the user would have seen without the fix.
  const liveRes = await session.stop();
  console.log(`live stop: reanalysis skipped=${liveRes.reanalysis?.skippedReason ?? 'n/a'}`);
  // The post-stop pass, exactly as stop() runs it on a mic take: the
  // FULL take recording (all parts, unmodified) as 16 kHz Int16 PCM.
  const fullPcm = [];
  let fullAudioSec = 0;
  for (const part of fullParts) {
    const { samples, sampleRate } = await readWav(part.wav);
    fullAudioSec += samples.length / sampleRate;
    fullPcm.push(toPcm16(samples));
  }
  const totalSamples = fullPcm.reduce((n, p) => n + p.length, 0);
  const fullInt16 = new Int16Array(totalSamples);
  let off = 0;
  for (const p of fullPcm) {
    fullInt16.set(p, off);
    off += p.length;
  }
  const tRe0 = now();
  const reRes = await runPostStopReanalysis(tilawa, sessionOpts, fullInt16, 16000);
  const reMs = Math.round(now() - tRe0);
  session.dispose();
  if (!reRes) {
    console.log('re-analysis returned null (no audio / engine failure) — live result stands');
    return { liveRes, merged: liveRes, upgradedKeys: [], reRes: null, reMs };
  }
  const { result: merged, upgradedKeys } = mergeReanalysisResult(liveRes, reRes);
  const fmt = (r) => `correct=${r.correctCount}/${r.words.length} reached=${r.reachedCount} missed=${r.missedCount} uncertain=${r.uncertainCount} unclear=${r.unclear} anchor=${r.anchorKey}`;
  console.log(`audio: live=${liveAudioSec.toFixed(2)}s full=${fullAudioSec.toFixed(2)}s | re-analysis took ${reMs}ms`);
  console.log(`BEFORE (live only): ${fmt(liveRes)}`);
  console.log(`RE-ANALYSIS pass:  ${fmt(reRes)}`);
  console.log(`AFTER (merged):    ${fmt(merged)}`);
  console.log(`upgraded ${upgradedKeys.length} words: ${upgradedKeys.length ? upgradedKeys.join(', ') : 'none'}`);
  const nonCorrect = merged.words.filter((w) => w.status !== 'correct');
  if (nonCorrect.length) {
    console.log('non-correct words after merge:', nonCorrect.map((w) => `${w.surah}:${w.ayah}:${w.word} "${w.display}"=${w.status}`).join(' | '));
  }
  return { liveRes, merged, upgradedKeys, reRes, reMs };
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
  results.fatihah = await runTake(tilawa, 'A: Al-Fatihah 1:1-7 clean — REGRESSION (expect 29/29 before and after)', { surah: 1, fromAyah: 1, toAyah: 7, expected: verses, liveParts: parts, fullParts: parts });
}

if (caseArg === 'all' || caseArg === 'kursi') {
  const verses = await fetchPassage(2, 255, 255);
  const parts = [await mp3ToWav(verses[0].audioUrl, 'kursi-2-255')];
  results.kursi = await runTake(tilawa, 'B: Ayat al-Kursi 2:255 clean — REGRESSION (expect 50/50 before and after)', { surah: 2, fromAyah: 255, toAyah: 255, expected: verses, liveParts: parts, fullParts: parts });
}

if (caseArg === 'all' || caseArg === 'debt') {
  const verses = await fetchPassage(2, 282, 282);
  const parts = [await mp3ToWav(verses[0].audioUrl, 'debt-2-282')];
  results.debt = await runTake(tilawa, 'C: 2:282 clean — REGRESSION (expect 128/128 before and after)', { surah: 2, fromAyah: 282, toAyah: 282, expected: verses, liveParts: parts, fullParts: parts });
}

if (caseArg === 'all' || caseArg === 'headgap') {
  const verses = await fetchPassage(1, 1, 7);
  const parts = [];
  for (const v of verses) parts.push(await mp3ToWav(v.audioUrl, `fatihah-1-${v.ayah}`));
  // The cold-tap loss: the live engine never receives the opening
  // 2 s (listen() started late / the tap buffer was lost), while the
  // take recording holds the full audio. The first part is fed with
  // its head silenced; the re-analysis gets every part whole.
  const liveParts = parts.map((p, i) => (i === 0 ? { ...p, silenceHeadMs: 2000 } : p));
  results.headgap = await runTake(tilawa, 'D: HEAD-GAP — live feed loses opening 2 s, re-analysis gets full take (expect head words recovered)', { surah: 1, fromAyah: 1, toAyah: 7, expected: verses, liveParts, fullParts: parts });
}

if (caseArg === 'all' || caseArg === 'headgap-skip') {
  const verses = await fetchPassage(1, 1, 7);
  const parts = [];
  for (const v of verses) parts.push(await mp3ToWav(v.audioUrl, `fatihah-1-${v.ayah}`));
  // CONTROL: the reciter genuinely skips 1:2 (audio has no 1:2) AND
  // the live feed loses the opening 2 s. The re-analysis must recover
  // the 1:1 head words but must NOT credit any 1:2 word.
  const liveParts = parts
    .filter((_, i) => i !== 1)
    .map((p, i) => (i === 0 ? { ...p, silenceHeadMs: 2000 } : p));
  const fullParts = parts.filter((_, i) => i !== 1);
  results.headgapSkip = await runTake(tilawa, 'E: HEAD-GAP + SKIP CONTROL — 1:2 genuinely skipped (expect 1:2 words NEVER upgraded to correct)', { surah: 1, fromAyah: 1, toAyah: 7, expected: verses, liveParts, fullParts });
}

if (caseArg === 'all' || caseArg === 'silence') {
  const verses = await fetchPassage(1, 1, 1);
  const silenceWav = join(WORK_DIR, 'silence.wav');
  if (!existsSync(silenceWav)) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '2', '-c:a', 'pcm_s16le', silenceWav], { stdio: 'pipe' });
  }
  results.silence = await runTake(tilawa, 'F: silence (expect unclear=true before and after, 0 upgraded)', { surah: 1, fromAyah: 1, toAyah: 1, expected: verses, liveParts: [{ wav: silenceWav }], fullParts: [{ wav: silenceWav }] });
}

await tilawa.dispose();
console.log('\n=== SUMMARY (real adapter + real post-stop re-analysis) ===');
for (const [k, r] of Object.entries(results)) {
  const { liveRes, merged } = r;
  console.log(`${k}: BEFORE correct=${liveRes.correctCount}/${liveRes.words.length} unclear=${liveRes.unclear} | AFTER correct=${merged.correctCount}/${merged.words.length} unclear=${merged.unclear} | upgraded=${r.upgradedKeys.length} | re-analysis ${r.reMs}ms`);
}
console.log('DONE');
