/**
 * app/hifz/lib/pcm-wav.ts — 16-bit PCM helpers for the mic upgrade
 * (Phase 2). Pure logic, no DOM: unit-testable in Node.
 *
 * The take recorder (lib/tilawa.ts tap buffer) captures the take as
 * PCM via the AudioWorklet — never MediaRecorder on the saturated
 * main thread, which emits zero dataavailable events on a cold first
 * take (§3.9). This module turns that PCM into a replayable WAV blob
 * (16 kHz mono, 16-bit — about 1.9 MB per minute) and downsamples the
 * native-rate tap blocks to 16 kHz on the way in.
 *
 * Nothing here touches the recognition stream: the recorder reads a
 * copy of the mic audio; Tilawa's own resampler is untouched.
 */

/** The take recorder's output rate — the rate Tilawa hears (16 kHz). */
export const TAKE_SAMPLE_RATE = 16000;

/**
 * Streaming downsampler: native-rate Float32 blocks in, 16 kHz Int16
 * blocks out. Linear interpolation between adjacent input samples, so
 * a non-integer ratio (44.1 kHz → 16 kHz = 2.75625) stays in phase
 * across blocks — the leftover tail (the samples the last output
 * still needs) is carried over, never dropped.
 */
export class Pcm16Downsampler {
  private readonly ratio: number;
  /**
   * Global (absolute) float position of the next output sample, in
   * input-sample units. Absolute, not block-local: a block-local
   * position loses the overshoot when the read position lands past
   * the block's end, and the next block then re-emits a sample
   * (measured: 16125 instead of 16000 outputs for 1 s at 48 kHz).
   */
  private nextOut = 0;
  /** Global index of leftover[0] in the input stream. */
  private consumed = 0;
  /** Unconsumed input tail from the previous block: always starts
   * one sample BEFORE floor(nextOut), so the next output's left
   * neighbour is in the buffer. */
  private leftover: Float32Array = new Float32Array(0);

  constructor(inputSampleRate: number, targetSampleRate: number = TAKE_SAMPLE_RATE) {
    this.ratio = inputSampleRate / targetSampleRate;
  }

  /** Downsample one block; returns the 16 kHz Int16 output (possibly empty). */
  push(block: Float32Array): Int16Array {
    if (block.length === 0) return new Int16Array(0);
    const buf = new Float32Array(this.leftover.length + block.length);
    buf.set(this.leftover, 0);
    buf.set(block, this.leftover.length);
    const out: number[] = [];
    // Local position of the next output inside buf.
    let i = this.nextOut - this.consumed;
    while (i + 1 < buf.length) {
      const idx = Math.floor(i);
      const frac = i - idx;
      const v = buf[idx] * (1 - frac) + buf[idx + 1] * frac;
      out.push(Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
      i += this.ratio;
    }
    // Keep the tail from one sample before the next output position
    // onward — the next output interpolates between buf[floor(i)]
    // and buf[floor(i)+1], and floor(i)-1 is its left neighbour.
    const keepFrom = Math.max(0, Math.floor(i) - 1);
    this.nextOut = this.consumed + i;
    this.consumed = this.consumed + keepFrom;
    this.leftover = buf.slice(keepFrom);
    return Int16Array.from(out);
  }

  /**
   * Flush the tail. The loop in push() already emitted every output
   * whose right neighbour exists; a position past the last sample
   * cannot interpolate, so there is nothing left to emit.
   */
  flush(): Int16Array {
    this.leftover = new Float32Array(0);
    return new Int16Array(0);
  }
}

/** Encode 16 kHz mono 16-bit PCM as a WAV blob (playable everywhere). */
export function encodeWavPcm16(samples: Int16Array, sampleRate: number): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  const out = new Uint8Array(buffer, 44);
  for (let i = 0; i < samples.length; i++) {
    out[i * 2] = samples[i] & 0xff;
    out[i * 2 + 1] = (samples[i] >> 8) & 0xff;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
