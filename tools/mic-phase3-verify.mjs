/**
 * tools/mic-phase3-verify.mjs — PROOF script for the Mic Upgrade
 * Phase 3 silence detection + quality test (2026-12-01). NOT shipped
 * to production.
 *
 * Run: `node tools/mic-phase3-verify.mjs [--engine]`
 *
 * Pure-logic checks (always run, no DOM, no network):
 *  - chunkPcm16ToFrames: tap-shaped 42-sample Int16 blocks chunk
 *    into whole 512-sample Float32 frames, values scaled /32768,
 *    leftover carried across calls.
 *  - qualityChecks: every row is not-tested before any test runs;
 *    the pass case passes; silent input, clipping, noisy room, odd
 *    sample rate, and a no-lock Bismillah test each land on 'check'
 *    with honest copy (never a score).
 *  - Pinned model file: public/vad/silero_vad_v5.onnx exists and its
 *    sha256 matches SILERO_VAD_MODEL_SHA256 in lib/silero-vad.ts.
 *
 * Model check (--engine, needs the pinned onnx file + the real 1:1
 * recitation wav from the Phase 2 run, /tmp/tilawa-test-audio/
 * phase2-1-1.wav): drives the REAL Silero v5 model (via
 * onnxruntime-node) through the REAL vad-web FrameProcessor with the
 * Phase 3 options (redemptionMs 5000, preSpeechPadMs 1000) on
 * [recitation][2 s silence][recitation][6 s silence], and asserts
 * the Quranic-pause behaviour: no SpeechEnd across the 2 s pause
 * (one segment, not two), exactly one SpeechEnd after ~5 s of
 * silence, and no SpeechStart on 3 s of digital silence.
 * Skipped unless --engine is passed.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER_DIR = join(tmpdir(), 'adapter-test-p3');
const WITH_ENGINE = process.argv.includes('--engine');

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

// Compile the pure Phase 3 libs with the repo's own tsc, exactly
// like tools/mic-phase2-verify.mjs.
console.log('Compiling Phase 3 libs ...');
mkdirSync(ADAPTER_DIR, { recursive: true });
try {
  execFileSync(
    'npx',
    [
      'tsc',
      'app/hifz/lib/silero-vad.ts',
      'app/hifz/lib/recording-quality.ts',
      'app/hifz/lib/mic-monitor.ts',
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
  if (!existsSync(join(ADAPTER_DIR, 'silero-vad.js'))) throw e;
}
const require = createRequire(import.meta.url);
const { chunkPcm16ToFrames, SILERO_VAD_MODEL_SHA256, SILERO_VAD_FRAME_SAMPLES } = require(join(ADAPTER_DIR, 'silero-vad.js'));
const { qualityChecks } = require(join(ADAPTER_DIR, 'recording-quality.js'));

/* ---- 1. Frame chunking: tap-shaped blocks -> 512-sample frames ---- */
{
  const rate = 16000;
  const seconds = 1;
  const n = rate * seconds;
  const sine = new Int16Array(n);
  for (let i = 0; i < n; i++) sine[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 20000);
  // The tap delivers ~42 Int16 samples per 128-frame block at 48 kHz.
  let pending = new Float32Array(0);
  let frames = 0;
  let firstFrame = null;
  for (let i = 0; i < n; i += 42) {
    const out = chunkPcm16ToFrames(sine.subarray(i, Math.min(n, i + 42)), pending);
    pending = out.pending;
    frames += out.frames.length;
    if (!firstFrame && out.frames.length > 0) firstFrame = out.frames[0];
  }
  check('chunking: 1 s @16k -> 31 whole frames', frames === 31, `got ${frames}`);
  check('chunking: leftover is 16000 - 31*512 = 128 samples', pending.length === 128, `got ${pending.length}`);
  check('chunking: frames are 512 samples', firstFrame?.length === SILERO_VAD_FRAME_SAMPLES, `got ${firstFrame?.length}`);
  check(
    'chunking: values are Int16/32768',
    firstFrame !== null && Math.abs(firstFrame[1] - sine[1] / 32768) < 1e-6,
    `got ${firstFrame?.[1]}`,
  );
  // A second second continues from the leftover without dropping or duplicating.
  let frames2 = 0;
  for (let i = 0; i < n; i += 42) {
    const out = chunkPcm16ToFrames(sine.subarray(i, Math.min(n, i + 42)), pending);
    pending = out.pending;
    frames2 += out.frames.length;
  }
  check('chunking: second second joins continuously (31 more frames)', frames2 === 31, `got ${frames2}`);
  check('chunking: empty input yields no frames', chunkPcm16ToFrames(new Int16Array(0), new Float32Array(0)).frames.length === 0);
}

/* ---- 2. Quality checklist: honest rows, never a score ---- */
{
  const untested = qualityChecks({
    framesSeen: 0,
    peakDb: -120,
    clipFrames: 0,
    floorDb: null,
    sampleRate: null,
    trackSampleRate: null,
    engineTested: false,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check('quality: 5 rows', untested.length === 5, `got ${untested.length}`);
  check(
    'quality: nothing passes before any test runs',
    untested.every((q) => q.status === 'not-tested'),
    untested.map((q) => `${q.id}=${q.status}`).join(', '),
  );
  const good = qualityChecks({
    framesSeen: 600,
    peakDb: -20,
    clipFrames: 0,
    floorDb: -55,
    sampleRate: 48000,
    trackSampleRate: 48000,
    engineTested: true,
    engineLocked: true,
    engineWordsFollowed: 4,
  });
  check('quality: good measurements all pass', good.every((q) => q.status === 'pass'), good.map((q) => `${q.id}=${q.status}`).join(', '));
  const silent = qualityChecks({
    framesSeen: 600,
    peakDb: -120,
    clipFrames: 0,
    floorDb: -60,
    sampleRate: 48000,
    trackSampleRate: null,
    engineTested: false,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check(
    'quality: silent input is check, not pass',
    silent.find((q) => q.id === 'level')?.status === 'check',
  );
  const clipped = qualityChecks({
    framesSeen: 600,
    peakDb: -0.5,
    clipFrames: 12,
    floorDb: -55,
    sampleRate: 48000,
    trackSampleRate: null,
    engineTested: false,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check(
    'quality: clipping frames are check with the count in the copy',
    clipped.find((q) => q.id === 'clipping')?.status === 'check' &&
      (clipped.find((q) => q.id === 'clipping')?.detail.includes('12') ?? false),
  );
  const noisy = qualityChecks({
    framesSeen: 600,
    peakDb: -20,
    clipFrames: 0,
    floorDb: -30,
    sampleRate: 48000,
    trackSampleRate: null,
    engineTested: false,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check('quality: noise floor above -40 is check', noisy.find((q) => q.id === 'noise-floor')?.status === 'check');
  const oddRate = qualityChecks({
    framesSeen: 600,
    peakDb: -20,
    clipFrames: 0,
    floorDb: -55,
    sampleRate: 12345,
    trackSampleRate: null,
    engineTested: false,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check('quality: odd sample rate is check', oddRate.find((q) => q.id === 'sample-rate')?.status === 'check');
  const noLock = qualityChecks({
    framesSeen: 600,
    peakDb: -20,
    clipFrames: 0,
    floorDb: -55,
    sampleRate: 48000,
    trackSampleRate: null,
    engineTested: true,
    engineLocked: false,
    engineWordsFollowed: 0,
  });
  check(
    'quality: tested-but-not-locked Bismillah is check, not pass',
    noLock.find((q) => q.id === 'bismillah-lock')?.status === 'check',
  );
  check(
    'quality: no row ever carries a numeric score',
    [...good, ...silent].every((q) => !/score|%|out of 100/i.test(q.detail)),
  );
}

/* ---- 3. Pinned model file ---- */
{
  const modelPath = join(REPO, 'public/vad/silero_vad_v5.onnx');
  check('model: public/vad/silero_vad_v5.onnx exists', existsSync(modelPath));
  if (existsSync(modelPath)) {
    const hash = createHash('sha256').update(readFileSync(modelPath)).digest('hex');
    check('model: sha256 matches the pinned constant', hash === SILERO_VAD_MODEL_SHA256, `got ${hash}`);
  }
  const wrapperPkg = JSON.parse(readFileSync(join(REPO, 'node_modules/@ricky0123/vad-web/package.json'), 'utf8'));
  check('licence: wrapper package.json declares ISC', wrapperPkg.license === 'ISC', `got ${wrapperPkg.license}`);
  check(
    'licence: wrapper dist ships the v5 file it was pinned from',
    existsSync(join(REPO, 'node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx')),
  );
}

/* ---- 4. Real v5 model on real recitation audio (--engine) ---- */
if (WITH_ENGINE) {
  console.log('Running real-model VAD checks (onnxruntime-node) ...');
  const wavPath = join(tmpdir(), 'tilawa-test-audio', 'phase2-1-1.wav');
  if (!existsSync(wavPath)) {
    console.log('SKIP  engine checks — fixture missing (run tools/mic-phase2-verify.mjs --engine first to fetch it)');
  } else {
    const { FrameProcessor } = require(join(REPO, 'node_modules/@ricky0123/vad-web/dist/frame-processor.js'));
    const { Silero } = require(join(REPO, 'node_modules/@ricky0123/vad-web/dist/models/silero.js'));
    const { Message } = require(join(REPO, 'node_modules/@ricky0123/vad-web/dist/messages.js'));
    const ort = require(join(REPO, 'node_modules/onnxruntime-node'));
    // Minimal 16-bit PCM wav reader (header 44 bytes, mono 16 kHz).
    const readWav16 = (path) => {
      const buf = readFileSync(path);
      if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('not a wav file');
      const sampleRate = buf.readUInt32LE(24);
      const data = buf.subarray(44);
      const samples = new Float32Array(data.length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(i * 2) / 32768;
      return { samples, sampleRate };
    };
    const { samples: recitation, sampleRate } = readWav16(wavPath);
    check('engine: fixture is 16 kHz mono', sampleRate === 16000, `got ${sampleRate}`);
    const modelFile = readFileSync(join(REPO, 'public/vad/silero_vad_v5.onnx'));
    const modelBuffer = modelFile.buffer.slice(modelFile.byteOffset, modelFile.byteOffset + modelFile.byteLength);
    const model = await Silero.new(ort, () => Promise.resolve(modelBuffer));
    const processor = new FrameProcessor(model.process, model.reset_state, {
      positiveSpeechThreshold: 0.3,
      negativeSpeechThreshold: 0.25,
      redemptionMs: 5000,
      preSpeechPadMs: 1000,
      minSpeechMs: 400,
      submitUserSpeechOnPause: false,
    }, 512 / 16);
    processor.resume();
    // [recitation ~6 s][2 s silence][recitation ~6 s][6 s silence].
    const silence2s = new Float32Array(2 * 16000);
    const silence6s = new Float32Array(6 * 16000);
    const audio = new Float32Array(recitation.length * 2 + silence2s.length + silence6s.length);
    audio.set(recitation, 0);
    audio.set(silence2s, recitation.length);
    audio.set(recitation, recitation.length + silence2s.length);
    audio.set(silence6s, recitation.length * 2 + silence2s.length);
    const events = [];
    const frameProbs = [];
    let frameIndex = 0;
    for (let off = 0; off + 512 <= audio.length; off += 512) {
      const frame = audio.slice(off, off + 512);
      const atFrame = frameIndex;
      await processor.process(frame, (ev) => {
        events.push({ ...ev, frame: atFrame });
        if (ev.msg === Message.FrameProcessed) frameProbs.push({ frame: atFrame, p: ev.probs.isSpeech });
      });
      frameIndex++;
    }
    const starts = events.filter((e) => e.msg === Message.SpeechStart);
    const ends = events.filter((e) => e.msg === Message.SpeechEnd);
    const misfires = events.filter((e) => e.msg === Message.VADMisfire);
    console.log(`  events: ${starts.length} SpeechStart, ${ends.length} SpeechEnd, ${misfires.length} misfire(s)`);
    check('engine: speech is detected (SpeechStart fires)', starts.length >= 1, `got ${starts.length}`);
    // The 2 s pause is inside the 5 s redemption: the two recitations
    // must be ONE segment, not two — exactly one SpeechEnd, and it
    // must come ~5 s after the last actual speech frame (the wav
    // files end with trailing silence, so "speech ends" is measured
    // from the last frame the model itself called speech, not from
    // the file end).
    check('engine: 2 s Quranic pause does NOT end the segment (exactly 1 SpeechEnd)', ends.length === 1, `got ${ends.length}`);
    if (ends.length === 1) {
      const lastSpeech = [...frameProbs].reverse().find((f) => f.p >= 0.3);
      const gapFrames = lastSpeech ? ends[0].frame - lastSpeech.frame : -1;
      check(
        'engine: SpeechEnd lands ~5 s after the last speech frame (redemption)',
        gapFrames >= 140 && gapFrames <= 175,
        lastSpeech ? `gap ${gapFrames} frames (${(gapFrames * 32).toFixed(0)} ms)` : 'no speech frame found',
      );
      check(
        'engine: finished segment audio covers the speech (not clipped)',
        ends[0].audio.length / 16 >= 9000,
        `${(ends[0].audio.length / 16).toFixed(0)} ms of segment audio`,
      );
    }
    // Digital silence alone must not count as speech.
    const processor2 = new FrameProcessor(model.process, model.reset_state, {
      positiveSpeechThreshold: 0.3,
      negativeSpeechThreshold: 0.25,
      redemptionMs: 5000,
      preSpeechPadMs: 1000,
      minSpeechMs: 400,
      submitUserSpeechOnPause: false,
    }, 512 / 16);
    processor2.resume();
    const silenceEvents = [];
    const zeros = new Float32Array(3 * 16000);
    for (let off = 0; off + 512 <= zeros.length; off += 512) {
      await processor2.process(zeros.slice(off, off + 512), (ev) => silenceEvents.push(ev));
    }
    check(
      'engine: 3 s of digital silence is not speech',
      silenceEvents.filter((e) => e.msg === Message.SpeechStart).length === 0,
      `${silenceEvents.length} frames, no SpeechStart`,
    );
    await model.release();
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log('\nAll Phase 3 checks passed.');
