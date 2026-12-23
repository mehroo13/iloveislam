'use client';

/**
 * app/hifz/components/MicLiveFeedback.tsx — live waveform + level
 * meter + warnings (Phase 2, mic upgrade §4.4 rows 2 + 9).
 *
 * Shared by the coach and the reader. Everything drawn here is the
 * REAL mic stream, never an animation: the canvas is a scrolling
 * waveform of the AnalyserNode time-domain frames (one min/max
 * column per frame, ~3 s of history), and the level bar is the live
 * RMS. The monitor (lib/mic-monitor.ts) reads a COPY of the stream;
 * the recognition stream sent to Tilawa is untouched.
 *
 * The live waveform is drawn on a canvas, not by WaveSurfer: the
 * Record plugin would open a SECOND getUserMedia capture (its
 * startMic() calls getUserMedia itself), which competes with the
 * take's capture on mobile — so the live feed is the AnalyserNode
 * canvas, and WaveSurfer is used for replay with Regions
 * (TakeReplay.tsx), the split REPORT §4.4 row 2 allows ("core +
 * own AnalyserNode feed").
 *
 * While paused the canvas freezes on its last frame (the suspended
 * context pulls no frames) and the bar holds — the take has not lost
 * its place.
 */

import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  levelWarningCopy,
  LevelWarnings,
  type LevelWarning,
  type MicMonitor,
} from '../lib/mic-monitor';
import { useT } from '../lib/i18n';

/** Columns of waveform history kept (~3 s at 60 fps). */
const MAX_COLUMNS = 180;

export default function MicLiveFeedback({
  monitor,
  paused,
  active,
  floorDbRef,
  voiceDetectedRef,
  compact,
}: {
  /** Live monitor for this take (null until the take starts). */
  monitor: MicMonitor | null;
  /** True while the take is paused (context suspended). */
  paused: boolean;
  /** True while a take is live (recording or paused). */
  active: boolean;
  /** Caller-owned AdaptiveVad noise floor, updated in onLevel. */
  floorDbRef: RefObject<number>;
  /** Caller-owned voice-detected latch, updated in onLevel. */
  voiceDetectedRef: RefObject<boolean>;
  /** Compact mode (collapsed pill): only the live level bar, no
   *  canvas, no caption, no warnings shown. The rAF loop below still
   *  runs and feeds the bar from the same monitor. */
  compact?: boolean;
}) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const barFillRef = useRef<HTMLDivElement | null>(null);
  const columnsRef = useRef<Array<{ min: number; max: number }>>([]);
  const warningsRef = useRef(new LevelWarnings());
  const [warnings, setWarnings] = useState<LevelWarning[]>([]);
  const warningsKeyRef = useRef('');

  useEffect(() => {
    if (!active || !monitor) return;
    // The canvas is absent in compact mode (collapsed pill) — the
    // level bar and warnings still update from the same monitor; only
    // the waveform drawing is skipped (guarded in draw()).
    const canvas = canvasRef.current;
    const ctx = canvas ? canvas.getContext('2d') : null;
    let raf = 0;
    let destroyed = false;
    const resize = () => {
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };
    resize();
    window.addEventListener('resize', resize);
    // A new take starts with a clean canvas and no stale warnings.
    // The sentinel forces the first frame to push the (empty)
    // warning set into state through the normal rAF path below.
    columnsRef.current = [];
    warningsRef.current.reset();
    warningsKeyRef.current = '__reset__';
    let lastDraw = -Infinity;
    const draw = (now:number) => {
      if (destroyed || paused) return;
      raf = requestAnimationFrame(draw);
      if (now-lastDraw < 32) return;
      lastDraw=now;
      const reading = monitor.read();
      if (!reading) return;
      // Level bar (direct DOM write — no React re-render at 60 fps).
      const pct = Math.max(0, Math.min(100, ((reading.rmsDb + 60) / 60) * 100));
      if (barFillRef.current) {
        barFillRef.current.style.width = `${pct.toFixed(1)}%`;
        barFillRef.current.style.backgroundColor =
          reading.peakDb >= -1 ? '#DC2626' : reading.rmsDb > -12 ? '#D97706' : '#1C2420';
      }
      // Live warnings, from the same reading + the caller's noise floor.
      const live = warningsRef.current.update({
        nowMs: performance.now(),
        rmsDb: reading.rmsDb,
        peakDb: reading.peakDb,
        floorDb: floorDbRef.current ?? -60,
        voiceDetected: voiceDetectedRef.current ?? false,
      });
      const key = live.join(',');
      if (key !== warningsKeyRef.current) {
        warningsKeyRef.current = key;
        setWarnings(live);
      }
      // Scrolling waveform (full mode only — compact has no canvas).
      if (!canvas || !ctx) return;
      // One waveform column per frame: the min/max of this frame's
      // real time-domain samples.
      let min = 1;
      let max = -1;
      for (let i = 0; i < reading.timeDomain.length; i++) {
        const v = (reading.timeDomain[i] - 128) / 128;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const cols = columnsRef.current;
      cols.push({ min, max });
      if (cols.length > MAX_COLUMNS) cols.shift();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(28,36,32,0.15)';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      const colW = w / MAX_COLUMNS;
      ctx.strokeStyle = '#1C2420';
      ctx.lineWidth = Math.max(1, colW * 0.7);
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        const x = w - (cols.length - i) * colW + colW / 2;
        const yTop = ((1 - c.max) / 2) * h;
        const yBot = ((1 - c.min) / 2) * h;
        ctx.beginPath();
        ctx.moveTo(x, Math.max(0, yTop));
        ctx.lineTo(x, Math.min(h, Math.max(yTop + 1, yBot)));
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [active, monitor, paused, floorDbRef, voiceDetectedRef]);

  if (!active) return null;
  // Compact mode (collapsed pill): just the live level bar — the same
  // RMS bar as the full panel, fed by the same rAF loop above. No
  // canvas, no caption, no warnings shown (warnings keep updating in
  // state and appear when the banner is expanded).
  if (compact) {
    return (
      <div ref={barRef} className="h-1.5 w-12 overflow-hidden rounded-full bg-[#E5E7EB]" aria-hidden="true">
        <div ref={barFillRef} className="h-full rounded-full bg-[#1C2420]" style={{ width: '0%' }} />
      </div>
    );
  }
  return (
    <div className="w-full max-w-[390px]">
      <canvas
        ref={canvasRef}
        aria-label={paused ? t('mic.pausedWaveform') : t('mic.liveWaveform')}
        className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white"
      />
      <div ref={barRef} className="mt-1 h-1 overflow-hidden rounded-full bg-[#E5E7EB]" aria-hidden="true">
        <div ref={barFillRef} className="h-full rounded-full bg-[#1C2420]" style={{ width: '0%' }} />
      </div>
      <p role="status" className="mt-0.5 text-center text-xs text-[#5b6b62]">
        {paused ? t('mic.pausedResume') : t('mic.liveLevel')}
      </p>
      {warnings.map((w) => (
        <p key={w} role="alert" className="mt-0.5 text-center text-xs font-semibold text-[#1C2420]">
          {levelWarningCopy(w)}
        </p>
      ))}
    </div>
  );
}
