/**
 * app/hifz/lib/recording-quality.ts — the Diagnostics recording
 * quality test, as pure logic (Phase 3, mic upgrade §4.4 row 5).
 *
 * The Diagnostics page already measured capture (level, peak, VAD)
 * and recognition (the 1:1 engine test) separately; this module turns
 * those measurements into one clear pass / check list. It is pure —
 * no DOM, no mic — so the Node proof harness can test every verdict
 * without a browser.
 *
 * HONEST WORDING, NOT A SCORE: there is no 0–100 grade and no
 * "your mic is 87% good". Each row is pass (the measurement is in
 * the good range), check (the measurement says something to look
 * at, with what to do), or not-tested (that test has not run yet).
 * A row can only pass on a real measurement — nothing defaults to
 * pass.
 *
 * Thresholds are shared with the live meter (lib/mic-monitor.ts) so
 * the coach, the reader, and this page agree: clipping is a peak at
 * or above -1 dBFS, a noisy room is a noise floor above -40 dBFS.
 * Digital silence is a peak at or below -110 dBFS after frames have
 * flowed (the same SILENT_DBFS line the adapter uses).
 */

import { CLIP_PEAK_DBFS, NOISY_FLOOR_DBFS } from './mic-monitor';

/** Digital silence: a peak at or below this means no sound reached the app. */
export const QUALITY_SILENT_PEAK_DBFS = -110;
/** Sample rates a phone / desktop mic normally reports. Anything else is worth a look. */
export const STANDARD_SAMPLE_RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000];

export type QualityStatus = 'pass' | 'check' | 'not-tested';

export interface QualityCheck {
  id: 'level' | 'clipping' | 'noise-floor' | 'sample-rate' | 'bismillah-lock';
  label: string;
  status: QualityStatus;
  detail: string;
}

export interface QualityCheckInput {
  /** Analyser frames seen in the capture test (0 = test not run). */
  framesSeen: number;
  /** Loudest level seen in the capture test, dBFS. */
  peakDb: number;
  /** Frames whose peak reached the clipping line. */
  clipFrames: number;
  /** Adaptive noise floor (room tone), dBFS — null before any reading. */
  floorDb: number | null;
  /** AudioContext sample rate, Hz — null before the test runs. */
  sampleRate: number | null;
  /** Mic track's own sample rate, Hz — null when unknown. */
  trackSampleRate: number | null;
  /** True once the engine ("say Bismillah") test has produced a result. */
  engineTested: boolean;
  /** True when the engine locked onto a word of 1:1 in that test. */
  engineLocked: boolean;
  /** Words the engine followed in that test (0 when it locked onto none). */
  engineWordsFollowed: number;
}

export function qualityChecks(input: QualityCheckInput): QualityCheck[] {
  const { framesSeen, peakDb, clipFrames, floorDb, sampleRate, trackSampleRate, engineTested, engineLocked, engineWordsFollowed } = input;
  const tested = framesSeen > 0;
  const sampleRateDetail =
    sampleRate === null
      ? 'Not measured yet — run the microphone test.'
      : trackSampleRate !== null && trackSampleRate !== sampleRate
        ? `${sampleRate} Hz (microphone reports ${trackSampleRate} Hz)`
        : `${sampleRate} Hz`;
  return [
    {
      id: 'level',
      label: 'Live level',
      status: !tested ? 'not-tested' : peakDb <= QUALITY_SILENT_PEAK_DBFS ? 'check' : 'pass',
      detail: !tested
        ? 'Not measured yet — run the microphone test and speak.'
        : peakDb <= QUALITY_SILENT_PEAK_DBFS
          ? 'The microphone is open but silent — check it is not muted or covered, then try again.'
          : `Peak ${peakDb.toFixed(0)} dBFS over ${framesSeen} frames — the microphone is hearing sound.`,
    },
    {
      id: 'clipping',
      label: 'Clipping',
      status: !tested ? 'not-tested' : clipFrames > 0 ? 'check' : 'pass',
      detail: !tested
        ? 'Not measured yet — run the microphone test and speak.'
        : clipFrames > 0
          ? `${clipFrames} frame${clipFrames === 1 ? '' : 's'} hit ${CLIP_PEAK_DBFS} dBFS — move the phone a little further away.`
          : 'No clipping heard — the loudest sounds stayed below the clipping line.',
    },
    {
      id: 'noise-floor',
      label: 'Background noise',
      status: floorDb === null ? 'not-tested' : floorDb > NOISY_FLOOR_DBFS ? 'check' : 'pass',
      detail:
        floorDb === null
          ? 'Not measured yet — run the microphone test in the room you recite in.'
          : floorDb > NOISY_FLOOR_DBFS
            ? `Room noise floor ${floorDb.toFixed(1)} dBFS — a quieter room will help the checker follow you.`
            : `Room noise floor ${floorDb.toFixed(1)} dBFS — quiet enough for the checker.`,
    },
    {
      id: 'sample-rate',
      label: 'Sample rate',
      status:
        sampleRate === null ? 'not-tested' : STANDARD_SAMPLE_RATES.includes(sampleRate) ? 'pass' : 'check',
      detail:
        sampleRate === null
          ? 'Not measured yet — run the microphone test.'
          : STANDARD_SAMPLE_RATES.includes(sampleRate)
            ? `${sampleRateDetail} — a standard rate, the checker can use it.`
            : `${sampleRateDetail} — an unusual rate for a phone microphone; if recognition struggles, try another input.`,
    },
    {
      id: 'bismillah-lock',
      label: 'Say “Bismillah” — engine lock',
      status: !engineTested ? 'not-tested' : engineLocked ? 'pass' : 'check',
      detail: !engineTested
        ? 'Not tested yet — load the engine and recite Al-Fatihah 1:1 in the test below.'
        : engineLocked
          ? `The engine locked onto the words (${engineWordsFollowed} word${engineWordsFollowed === 1 ? '' : 's'} followed) — recognition works on this device.`
          : 'The engine heard sound but did not lock onto the words — try again, a little louder and slower.',
    },
  ];
}
