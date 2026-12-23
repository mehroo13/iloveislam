/**
 * app/hifz/lib/mic-monitor.ts — live level meter + warnings (Phase 2,
 * mic upgrade §4.4 rows 2 + 9).
 *
 * An AnalyserNode on a COPY of the mic stream: the recognition stream
 * sent to Tilawa is untouched (REPORT §4.4 row 7 — the meter and the
 * waveform read a copy, never a gate). The node is fed from the same
 * prepared capture the take uses, so no second getUserMedia is ever
 * opened. Like the tap buffer, the analyser reaches the destination
 * through a muted gain — some browsers only pull a node that reaches
 * the destination — so it stays silent.
 *
 * WARNINGS (live, during the take — never a post-hoc failure):
 *  - clipping: peak at/above -1 dBFS sustained (~3 frames)
 *  - too quiet: RMS below -45 dBFS sustained ~1.5 s after the voice
 *    was detected (silence before the user starts does not count)
 *  - noisy background: the AdaptiveVad noise floor above -40 dBFS
 *    sustained ~2 s (the floor is the room tone, so steady noise
 *    alone raises it — reusing the vad.ts idea)
 * `LevelWarnings` is pure logic (no DOM) and unit-testable in Node.
 */

import { t as translate } from './i18n';

export type LevelWarning = 'clipping' | 'too-quiet' | 'noisy';

/** Peak at/above this is clipping (dBFS). */
export const CLIP_PEAK_DBFS = -1;
/** RMS below this, sustained after speech started, is too quiet (dBFS). */
export const LOW_RMS_DBFS = -45;
/** Adaptive noise floor above this, sustained, is a noisy room (dBFS). */
export const NOISY_FLOOR_DBFS = -40;
/** Frames a condition must hold before its warning shows. */
const CLIP_FRAMES = 3;
const QUIET_FRAMES = 90;
const NOISY_FRAMES = 120;

export const LEVEL_WARNING_KEYS: Record<LevelWarning, string> = {
  clipping: 'mic.warn.clipping',
  'too-quiet': 'mic.warn.tooQuiet',
  noisy: 'mic.warn.noisy',
};
export function levelWarningCopy(w: LevelWarning): string {
  return translate(LEVEL_WARNING_KEYS[w]);
}

/**
 * Sustained-condition warnings from one level reading per animation
 * frame (~60/s). Feed `update()` every frame; it returns the warnings
 * live right now. A warning clears the moment its condition clears.
 */
export class LevelWarnings {
  private sampleTime?: number;
  private clipFrames = 0;
  private quietFrames = 0;
  private noisyFrames = 0;

  update(opts: { rmsDb: number; peakDb: number; floorDb: number; voiceDetected: boolean; nowMs?:number }): LevelWarning[] {
    const dt=opts.nowMs===undefined||this.sampleTime===undefined?undefined:opts.nowMs-this.sampleTime;
    if(dt!==undefined&&(dt<0||dt>300))this.reset();
    const frames=opts.nowMs===undefined?1:this.sampleTime===undefined?0:Math.max(0,dt??0)*0.06;
    this.sampleTime=opts.nowMs;
    if (opts.peakDb >= CLIP_PEAK_DBFS) this.clipFrames+=frames;
    else this.clipFrames = 0;
    if (opts.voiceDetected && opts.rmsDb < LOW_RMS_DBFS) this.quietFrames+=frames;
    else this.quietFrames = 0;
    if (opts.floorDb > NOISY_FLOOR_DBFS) this.noisyFrames+=frames;
    else this.noisyFrames = 0;
    const out: LevelWarning[] = [];
    if (this.clipFrames >= CLIP_FRAMES) out.push('clipping');
    if (this.quietFrames >= QUIET_FRAMES) out.push('too-quiet');
    if (this.noisyFrames >= NOISY_FRAMES) out.push('noisy');
    return out;
  }

  reset(): void {
    this.sampleTime=undefined;
    this.clipFrames = 0;
    this.quietFrames = 0;
    this.noisyFrames = 0;
  }
}

export interface LevelReading {
  /** RMS level, dBFS. */
  rmsDb: number;
  /** Peak level, dBFS. */
  peakDb: number;
  /** Raw time-domain bytes (0..255, 128 = silence) — the waveform feed. */
  timeDomain: Uint8Array;
}

/** dBFS of one time-domain frame (linear RMS → dB, floor at -120). */
export function rmsDbOf(timeDomain: Uint8Array): { rmsDb: number; peakDb: number } {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < timeDomain.length; i++) {
    const v = (timeDomain[i] - 128) / 128;
    sumSq += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, timeDomain.length));
  return {
    rmsDb: rms <= 0 ? -120 : Math.max(-120, 20 * Math.log10(rms)),
    peakDb: peak <= 0 ? -120 : Math.max(-120, 20 * Math.log10(peak)),
  };
}

/**
 * Live level monitor for one take. Owns its source + analyser nodes;
 * destroy() disconnects them. The context is the take's prepared
 * context — suspending it (pause) freezes the readings, which is
 * exactly what the UI shows while paused. The AdaptiveVad noise floor
 * the warnings need lives with the caller (coach/reader feed their
 * vad from onLevel) and is passed in per frame — the monitor owns no
 * second VAD.
 */
export class MicMonitor {
  private readonly analyser: AnalyserNode;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly mute: GainNode;
  private readonly timeDomain: Uint8Array<ArrayBuffer>;

  constructor(stream: MediaStream, context: AudioContext) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.timeDomain = new Uint8Array(this.analyser.fftSize);
    this.source = context.createMediaStreamSource(stream);
    this.mute = context.createGain();
    this.mute.gain.value = 0;
    this.source.connect(this.analyser);
    this.analyser.connect(this.mute);
    this.mute.connect(context.destination);
  }

  /** One live reading from the real mic stream, or null when the context is gone. */
  read(): LevelReading | null {
    try {
      this.analyser.getByteTimeDomainData(this.timeDomain);
    } catch {
      return null;
    }
    const { rmsDb, peakDb } = rmsDbOf(this.timeDomain);
    return { rmsDb, peakDb, timeDomain: this.timeDomain };
  }

  destroy(): void {
    try {
      this.source.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      this.analyser.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      this.mute.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}
