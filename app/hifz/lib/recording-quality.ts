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
import { t as translate, formatNumber, getUiLocale } from './i18n';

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
  const locale = getUiLocale();
  const sampleRateDetail =
    sampleRate === null
      ? translate('qual.notMeasured')
      : trackSampleRate !== null && trackSampleRate !== sampleRate
        ? translate('qual.rateReports').replace('{rate}', formatNumber(sampleRate, locale)).replace('{track}', formatNumber(trackSampleRate, locale))
        : translate('qual.rate').replace('{rate}', formatNumber(sampleRate, locale));
  return [
    {
      id: 'level',
      label: translate('qual.level'),
      status: !tested ? 'not-tested' : peakDb <= QUALITY_SILENT_PEAK_DBFS ? 'check' : 'pass',
      detail: !tested
        ? translate('qual.notMeasuredSpeak')
        : peakDb <= QUALITY_SILENT_PEAK_DBFS
          ? translate('qual.silent')
          : translate('qual.peak').replace('{peak}', peakDb.toFixed(0)).replace('{frames}', formatNumber(framesSeen, locale)),
    },
    {
      id: 'clipping',
      label: translate('qual.clipping'),
      status: !tested ? 'not-tested' : clipFrames > 0 ? 'check' : 'pass',
      detail: !tested
        ? translate('qual.notMeasuredSpeak')
        : clipFrames > 0
          ? translate('qual.clipFrames').replace('{n}', formatNumber(clipFrames, locale)).replace('{clip}', String(CLIP_PEAK_DBFS))
          : translate('qual.noClipping'),
    },
    {
      id: 'noise-floor',
      label: translate('qual.noise'),
      status: floorDb === null ? 'not-tested' : floorDb > NOISY_FLOOR_DBFS ? 'check' : 'pass',
      detail:
        floorDb === null
          ? translate('qual.notMeasuredRoom')
          : floorDb > NOISY_FLOOR_DBFS
            ? translate('qual.noisyRoom').replace('{floor}', floorDb.toFixed(1))
            : translate('qual.quietRoom').replace('{floor}', floorDb.toFixed(1)),
    },
    {
      id: 'sample-rate',
      label: translate('qual.sampleRate'),
      status:
        sampleRate === null ? 'not-tested' : STANDARD_SAMPLE_RATES.includes(sampleRate) ? 'pass' : 'check',
      detail:
        sampleRate === null
          ? translate('qual.notMeasured')
          : STANDARD_SAMPLE_RATES.includes(sampleRate)
            ? translate('qual.standardRate').replace('{detail}', sampleRateDetail)
            : translate('qual.unusualRate').replace('{detail}', sampleRateDetail),
    },
    {
      id: 'bismillah-lock',
      label: translate('qual.bismillah'),
      status: !engineTested ? 'not-tested' : engineLocked ? 'pass' : 'check',
      detail: !engineTested
        ? translate('qual.notTestedEngine')
        : engineLocked
          ? translate('qual.locked').replace('{n}', formatNumber(engineWordsFollowed, locale))
          : translate('qual.noLock'),
    },
  ];
}
