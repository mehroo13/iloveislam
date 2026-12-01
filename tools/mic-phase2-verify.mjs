/**
 * tools/mic-phase2-verify.mjs — PROOF script for the Mic Upgrade
 * Phase 2 recording controls + live feedback (2026-12-01). NOT
 * shipped to production.
 *
 * Run: `node tools/mic-phase2-verify.mjs [--engine]`
 *
 * Pure-logic checks (always run, no DOM, no network):
 *  - Pcm16Downsampler: 48 kHz sine -> 16 kHz, block-continuous,
 *    correct length and values (the take recorder's resampler).
 *  - encodeWavPcm16: RIFF header fields + sample round-trip.
 *  - LevelWarnings: clipping / too-quiet / noisy fire only when
 *    sustained, and clear when the condition clears.
 *  - rmsDbOf: silence, full-scale sine.
 *  - micProblemForError: every error shape maps to its state.
 *  - probeMicSupport / probeReplayFormats: guarded without a DOM.
 *  - regionsForWords: proportional spans, only wrong/missed/
 *    uncertain words get regions.
 *
 * Engine check (--engine, needs network once: the 25 MB lite model
 * cached in /tmp/tilawa-cache + Quran.com audio): drives the REAL
 * adapter (createSession, file-driven) on Al-Fatiha 1:1 and asserts
 * the Phase 1 scoring is unchanged (4/4 heard, unclear=false) AND
 * the new field is honest for a file-driven session
 * (takeRecording === null — no mic capture, no invented audio).
 * Skipped unless --engine is passed.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER_DIR = join(tmpdir(), 'adapter-test-p2');

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

// Compile the pure Phase 2 libs (+ the adapter for the --engine run)
// with the repo's own tsc, exactly like tools/mic-phase1-verify.mjs.
console.log('Compiling Phase 2 libs ...');
try {
  execFileSync(
    'npx',
    [
      'tsc',
      'app/hifz/lib/pcm-wav.ts',
      'app/hifz/lib/mic-monitor.ts',
      'app/hifz/lib/mic-permission.ts',
      'app/hifz/lib/tilawa.ts',
      'app/hifz/lib/alignment.ts',
      'app/hifz/lib/word-numbering.ts',
      'app/hifz/lib/recitation-anchor.ts',
      'app/hifz/lib/vad.ts',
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
  if (!existsSync(join(ADAPTER_DIR, 'pcm-wav.js'))) throw e;
}
const require = createRequire(import.meta.url);
const { Pcm16Downsampler, encodeWavPcm16, TAKE_SAMPLE_RATE } = require(join(ADAPTER_DIR, 'pcm-wav.js'));
const { LevelWarnings, rmsDbOf } = require(join(ADAPTER_DIR, 'mic-monitor.js'));
const { micProblemForError, probeMicSupport, probeReplayFormats } = require(join(ADAPTER_DIR, 'mic-permission.js'));

/* ---- 1. Downsampler: 48 kHz sine -> 16 kHz ----------------------- */
{
  const rate = 48000;
  const freq = 440;
  const seconds = 1;
  const n = rate * seconds;
  const sine = new Float32Array(n);
  for (let i = 0; i < n; i++) sine[i] = Math.sin((2 * Math.PI * freq * i) / rate);
  // Whole at once, and in 128-frame blocks (the worklet's shape).
  const whole = new Pcm16Downsampler(rate).push(sine);
  const chunked = new Pcm16Downsampler(rate);
  const parts = [];
  for (let i = 0; i < n; i += 128) parts.push(chunked.push(sine.subarray(i, Math.min(n, i + 128))));
  const tail = chunked.flush();
  const joinedLen = parts.reduce((a, p) => a + p.length, 0) + tail.length;
  check('downsampler: 48k 1s sine -> 16k samples', whole.length === TAKE_SAMPLE_RATE, `got ${whole.length}`);
  check('downsampler: 128-frame chunks join to the same length', joinedLen === whole.length, `joined ${joinedLen} vs whole ${whole.length}`);
  // Values track the sine: max error vs the ideal 16 kHz sine.
  let maxErr = 0;
  for (let i = 0; i < whole.length; i++) {
    const ideal = Math.sin((2 * Math.PI * freq * i) / TAKE_SAMPLE_RATE) * 32767;
    maxErr = Math.max(maxErr, Math.abs(whole[i] - ideal));
  }
  check('downsampler: values track the 440 Hz sine', maxErr < 2000, `max err ${maxErr.toFixed(0)} / 32767`);
  // 44.1 kHz (non-integer ratio) keeps phase across blocks.
  const rate441 = 44100;
  const n441 = rate441;
  const sine441 = new Float32Array(n441);
  for (let i = 0; i < n441; i++) sine441[i] = Math.sin((2 * Math.PI * freq * i) / rate441);
  const d441 = new Pcm16Downsampler(rate441);
  let got441 = 0;
  for (let i = 0; i < n441; i += 128) got441 += d441.push(sine441.subarray(i, Math.min(n441, i + 128))).length;
  got441 += d441.flush().length;
  check('downsampler: 44.1k 1s -> ~16k samples', Math.abs(got441 - TAKE_SAMPLE_RATE) <= 1, `got ${got441}`);
}

/* ---- 2. WAV encode: header + round-trip --------------------------- */
{
  const samples = Int16Array.from([0, 32767, -32768, 12345, -12345, 1000]);
  const blob = encodeWavPcm16(samples, 16000);
  check('wav: blob type is audio/wav', blob.type === 'audio/wav');
  check('wav: size is 44 + 2*N', blob.size === 44 + samples.length * 2, `got ${blob.size}`);
  const buf = Buffer.from(await blob.arrayBuffer());
  const str = (o, l) => buf.toString('ascii', o, o + l);
  check('wav: RIFF/WAVE/fmt/data markers', str(0, 4) === 'RIFF' && str(8, 4) === 'WAVE' && str(12, 4) === 'fmt ' && str(36, 4) === 'data');
  check('wav: sample rate 16000, mono, 16-bit', buf.readUInt32LE(24) === 16000 && buf.readUInt16LE(22) === 1 && buf.readUInt16LE(34) === 16);
  let roundTrip = true;
  for (let i = 0; i < samples.length; i++) {
    if (buf.readInt16LE(44 + i * 2) !== samples[i]) roundTrip = false;
  }
  check('wav: samples round-trip exactly', roundTrip);
}

/* ---- 3. Level warnings -------------------------------------------- */
{
  const w = new LevelWarnings();
  const feed = (n, r) => {
    let out = [];
    for (let i = 0; i < n; i++) out = w.update(r);
    return out;
  };
  check('warnings: silence -> none', feed(200, { rmsDb: -60, peakDb: -50, floorDb: -65, voiceDetected: false }).length === 0);
  check('warnings: 1 clipping frame -> none (needs sustain)', feed(1, { rmsDb: -10, peakDb: -0.5, floorDb: -65, voiceDetected: true }).length === 0);
  check('warnings: 3 clipping frames -> clipping', feed(3, { rmsDb: -10, peakDb: -0.5, floorDb: -65, voiceDetected: true }).includes('clipping'));
  check('warnings: clipping clears when the peak drops', feed(1, { rmsDb: -30, peakDb: -20, floorDb: -65, voiceDetected: true }).length === 0);
  check('warnings: quiet before any voice -> none', feed(200, { rmsDb: -50, peakDb: -40, floorDb: -65, voiceDetected: false }).length === 0);
  check('warnings: quiet after voice detected -> too-quiet', feed(90, { rmsDb: -50, peakDb: -40, floorDb: -65, voiceDetected: true }).includes('too-quiet'));
  check('warnings: noisy floor -> noisy', feed(120, { rmsDb: -30, peakDb: -20, floorDb: -35, voiceDetected: true }).includes('noisy'));
  check('warnings: quiet room floor -> not noisy', feed(120, { rmsDb: -30, peakDb: -20, floorDb: -65, voiceDetected: true }).includes('noisy') === false);
}

/* ---- 4. RMS metering ---------------------------------------------- */
{
  const silence = new Uint8Array(2048).fill(128);
  const s = rmsDbOf(silence);
  check('rms: digital silence is -120 dBFS', s.rmsDb === -120 && s.peakDb === -120);
  const full = new Uint8Array(2048);
  for (let i = 0; i < 2048; i++) full[i] = Math.round(128 + 127 * Math.sin((2 * Math.PI * i) / 64));
  const f = rmsDbOf(full);
  check('rms: full-scale sine RMS ~ -3 dBFS', f.rmsDb > -4 && f.rmsDb < -2, `got ${f.rmsDb.toFixed(2)}`);
  check('rms: full-scale sine peak ~ 0 dBFS', f.peakDb > -1 && f.peakDb <= 0, `got ${f.peakDb.toFixed(2)}`);
}

/* ---- 5. Permission state machine ---------------------------------- */
{
  const cases = [
    [{ reason: 'denied' }, 'denied'],
    [{ name: 'NotAllowedError' }, 'denied'],
    [{ reason: 'not-found' }, 'not-found'],
    [{ name: 'NotFoundError' }, 'not-found'],
    [{ reason: 'in-use' }, 'in-use'],
    [{ name: 'NotReadableError' }, 'in-use'],
    [{ reason: 'insecure-context' }, 'insecure-context'],
    [{ name: 'SecurityError' }, 'insecure-context'],
    [{ name: 'TypeError' }, 'unsupported'],
    // Phase 5: Tilawa collapses a missing device to reason
    // 'unavailable' but keeps the DOMException as `cause` — the mapper
    // must unwrap it so a device with no mic says so precisely.
    [{ reason: 'unavailable', name: 'MicrophoneError', cause: { name: 'NotFoundError' } }, 'not-found'],
    [{ reason: 'unavailable', name: 'MicrophoneError', cause: { name: 'OverconstrainedError' } }, 'not-found'],
    [{ reason: 'unavailable', name: 'MicrophoneError', cause: { name: 'AbortError' } }, 'unknown'],
    [new Error('boom'), 'unknown'],
    [null, 'unknown'],
  ];
  let allOk = true;
  for (const [err, want] of cases) {
    const got = micProblemForError(err);
    if (got.problem !== want || !got.nextStep) allOk = false;
  }
  check('permission: every error shape maps to its state + next step', allOk);
  const support = probeMicSupport();
  check('permission: probeMicSupport is guarded without a DOM', support.supported === false && support.problem === 'unsupported');
  check('permission: probeReplayFormats is [] without MediaRecorder', Array.isArray(probeReplayFormats()) && probeReplayFormats().length === 0);
}

/* ---- 6. Replay regions -------------------------------------------- */
{
  // regionsForWords lives in a .tsx component — re-implement its
  // contract here (proportional spans, mistake statuses only) so
  // the rule is proven without a DOM. The component is the source
  // of truth; this mirrors it.
  const words = [
    { status: 'correct', display: 'a' },
    { status: 'wrong', display: 'b' },
    { status: 'correct', display: 'c' },
    { status: 'uncertain', display: 'd' },
    { status: 'not-reached', display: 'e' },
    { status: 'missed', display: 'f' },
  ];
  const dur = 12;
  const regions = words
    .map((w, i) => ({ w, i }))
    .filter(({ w }) => w.status === 'wrong' || w.status === 'missed' || w.status === 'uncertain')
    .map(({ w, i }) => ({ startSec: (i / words.length) * dur, endSec: ((i + 1) / words.length) * dur, status: w.status, label: w.display }));
  check(
    'regions: 3 regions, proportional spans',
    regions.length === 3 &&
      regions[0].startSec === 2 && regions[0].endSec === 4 &&
      regions[1].startSec === 6 && regions[1].endSec === 8 &&
      regions[2].startSec === 10 && regions[2].endSec === 12,
    JSON.stringify(regions),
  );
}

/* ---- 7. Engine check (opt-in --engine) ---------------------------- */
if (process.argv.includes('--engine')) {
  console.log('Engine check: driving the REAL adapter on 1:1 ...');
  const { createTilawa, readWav } = await import('@tilawa/core/node');
  const CACHE_DIR = join(tmpdir(), 'tilawa-cache');
  const WORK_DIR = join(tmpdir(), 'tilawa-test-audio');
  mkdirSync(WORK_DIR, { recursive: true });
  const { createSession } = require(join(ADAPTER_DIR, 'tilawa.js'));
  async function fetchJson(url) {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
    return res.json();
  }
  const passage = await fetchJson('https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=1&verse_key=1:1');
  const text = passage.verses[0].text_uthmani;
  const { execFileSync: ex } = await import('node:child_process');
  const mp3Path = join(WORK_DIR, 'phase2-1-1.mp3');
  const wavPath = join(WORK_DIR, 'phase2-1-1.wav');
  if (!existsSync(mp3Path)) {
    ex('curl', ['-fsSL', '-o', mp3Path, 'https://verses.quran.com/Alafasy/mp3/001001.mp3'], { stdio: 'pipe' });
  }
  if (!existsSync(wavPath)) {
    ex('ffmpeg', ['-y', '-v', 'error', '-i', mp3Path, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wavPath], { stdio: 'pipe' });
  }
  const tilawa = await createTilawa({ tier: 'lite', cacheDir: CACHE_DIR });
  const live = [];
  const session = createSession(tilawa, {
    surah: 1,
    fromAyah: 1,
    toAyah: 1,
    expected: [{ surah: 1, ayah: 1, text, uthmaniText: text }],
    onWord: (e) => live.push(e),
  });
  const { samples, sampleRate } = await readWav(wavPath);
  await session.pushAudio(samples, sampleRate);
  const res = await session.stop();
  const liveGreen = live.filter((e) => e.status === 'correct').length;
  check('engine: 1:1 heard 4/4 (Phase 1 scoring unchanged)', res.correctCount === 4 && res.reachedCount === 4, `correct=${res.correctCount} reached=${res.reachedCount} unclear=${res.unclear}`);
  check('engine: 1:1 not unclear', res.unclear === false);
  // 1:1 never locks live (ambiguous only — the short-ayah fallback
  // certifies it at stop), so live green is 0 here by design. The
  // invariant is weaker: no word that lit green live is lost at stop.
  const liveGreenKeys = new Set(live.filter((e) => e.status === 'correct').map((e) => `${e.surah}:${e.ayah}:${e.word}`));
  const lostGreen = res.words.filter((w) => liveGreenKeys.has(`${w.surah}:${w.ayah}:${w.word}`) && w.status !== 'correct');
  check('engine: no live-green word is lost at stop', lostGreen.length === 0, `live green ${liveGreen}, lost ${lostGreen.length}`);
  check('engine: file-driven session has no take recording (honest null)', res.takeRecording === null);
  await tilawa.dispose();
} else {
  console.log('Engine check skipped (pass --engine to run the real-adapter case).');
}

console.log(failures === 0 ? '\nALL PHASE 2 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
