'use client';

/**
 * app/hifz/components/MicBannerPill.tsx — the collapsed mic banner.
 *
 * One row, 40px tall: live dot + elapsed timer (paused is announced
 * to screen readers only, the timer stays) + a compact live level
 * bar + Pause/Resume and Retry icon buttons + an expand button
 * that opens the full banner. Shared by the coach and the reader.
 *
 * The level bar is the same MicMonitor RMS bar as the full panel —
 * it moves in real time from the take's mic stream, it is not a
 * static icon (MicLiveFeedback's compact mode keeps its rAF loop
 * running while the waveform canvas is hidden). Expanding, collapsing,
 * pausing and retrying from the pill never touch the take itself:
 * the monitor, the session and the handlers all live in the parent.
 */

import type { RefObject } from 'react';
import MicLiveFeedback from './MicLiveFeedback';
import type { MicMonitor } from '../lib/mic-monitor';
import { useT } from '../lib/i18n';

export function IconChevronUp() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <path d="M6 14.5l6-6 6 6" />
    </svg>
  );
}

export function IconChevronDown() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <path d="M6 9.5l6 6 6-6" />
    </svg>
  );
}

export default function MicBannerPill({
  monitor,
  paused,
  active,
  floorDbRef,
  voiceDetectedRef,
  timerText,
  speaking,
  onPauseResume,
  onRetry,
  onExpand,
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
  /** Elapsed take time, "m:ss" — the parent owns the clock. */
  timerText: string;
  /** True while the VAD hears speech (the dot pulses). */
  speaking: boolean;
  onPauseResume: () => void;
  onRetry: () => void;
  onExpand: () => void;
}) {
  const t = useT();
  return (
    <div data-testid="mic-banner-pill" dir="ltr" className="flex h-10 w-fit max-w-[calc(100vw-2rem)] items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-2 shadow-lg">
      {/* Live dot: red while recording, amber while paused; it pulses
          while the VAD hears speech. */}
      <span
        aria-hidden="true"
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${paused ? 'bg-[#D97706]' : 'bg-[#DC2626]'} ${speaking && !paused ? 'animate-pulse' : ''}`}
      />
      <span className="shrink-0 text-[13px] font-bold tabular-nums text-[#1C2420]">
        {timerText}
        {paused && <span className="sr-only">{t('mic.paused')}</span>}
      </span>
      {/* Compact live level bar — same MicMonitor RMS feed as the full
          panel; it keeps moving while the banner is collapsed. */}
      <MicLiveFeedback
        compact
        monitor={monitor}
        paused={paused}
        active={active}
        floorDbRef={floorDbRef}
        voiceDetectedRef={voiceDetectedRef}
      />
      <button
        type="button"
        onClick={onPauseResume}
        aria-label={paused ? t('mic.resumeReciting') : t('mic.pauseReciting')}
        className="hit-48-40 flex min-h-10 shrink-0 items-center justify-center rounded-full px-2 text-[13px] font-bold text-[#1C2420] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {paused ? <path d="M6 3v18l15-9z" /> : <path d="M5 4h5v16H5zM14 4h5v16h-5z" />}
        </svg>
      </button>
      <button
        type="button"
        onClick={onRetry}
        aria-label={t('mic.retryTake')}
        className="hit-48-40 flex min-h-10 shrink-0 items-center justify-center rounded-full px-2 text-[13px] font-bold text-[#1C2420] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8" />
        </svg>
      </button>
      <button
        type="button"
        onClick={onExpand}
        aria-label={t('mic.showDetails')}
        className="hit-48-40 flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full text-[#1C2420] hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
      >
        <IconChevronUp />
      </button>
    </div>
  );
}
