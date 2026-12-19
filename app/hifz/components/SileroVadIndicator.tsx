'use client';

/**
 * app/hifz/components/SileroVadIndicator.tsx — the Silero VAD
 * "listening / paused" indicator + pause markers (Phase 3, mic
 * upgrade §4.2-4, §4.4 row 6).
 *
 * Shared by the coach and the reader, rendered next to the Phase 2
 * live feedback panel (MicLiveFeedback). The indicator is a HINT
 * ONLY: it never stops, truncates, or submits a take — manual Stop
 * stays authoritative (REPORT §4.1-4). If the VAD fails to load or
 * inference throws, the pill hides itself (`unavailable`) and the
 * take carries on — a missing hint is never shown as an error.
 *
 * The hook owns one SileroVad per take: `attach(prepared)` subscribes
 * to the take's 16 kHz tap PCM (the same audio Tilawa hears) and
 * starts the lazy model load; `detach()` unsubscribes and releases
 * the ONNX session. Callers wire `detach` into their existing
 * clearLiveMonitor choke point, so abort / retry / stop all end the
 * hint with the take.
 *
 * The indicator has four visible states:
 *  - loading — the model is still loading (first take only, ~1 s);
 *  - listening — ready, no speech heard yet in this take;
 *  - speaking — Silero hears speech (a Quranic pause shorter than
 *    the 5 s redemption does NOT leave this state);
 *  - paused — silence longer than the 5 s redemption after speech.
 * The pause count is the number of gaps between speech segments so
 * far — a display-only marker, never persisted.
 */

import { useCallback, useRef, useState } from 'react';
import { SileroVad, type SileroVadUiState } from '../lib/silero-vad';
import { subscribeTakePcm16, type PreparedMicCapture } from '../lib/tilawa';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

export function useSileroVadTake(): {
  /** Current indicator state for this take. */
  uiState: SileroVadUiState;
  /** Pauses (gaps between speech segments) so far in this take. */
  pauseCount: number;
  /** Start the hint on a prepared capture (call after startMic succeeds). */
  attach: (capture: PreparedMicCapture) => void;
  /** End the hint (call from clearLiveMonitor — stop / abort / retry). */
  detach: () => void;
} {
  const vadRef = useRef<SileroVad | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const [uiState, setUiState] = useState<SileroVadUiState>('loading');
  const [pauseCount, setPauseCount] = useState(0);

  const detach = useCallback(() => {
    try {
      unsubscribeRef.current?.();
    } catch {
      /* already unsubscribed */
    }
    unsubscribeRef.current = null;
    const vad = vadRef.current;
    vadRef.current = null;
    if (vad) void vad.destroy();
    setUiState('loading');
    setPauseCount(0);
  }, []);

  const attach = useCallback(
    (capture: PreparedMicCapture) => {
      // Defensive: a previous take's hint must never survive into a
      // new one (callers detach on stop, but retry-then-abort races
      // have happened before — see the abort guard in the coach).
      detach();
      const vad = new SileroVad((e) => {
        if (e.type === 'state') setUiState(e.state);
        else if (e.type === 'segment') setPauseCount(vad.pauseCount);
      });
      vadRef.current = vad;
      setUiState('loading');
      setPauseCount(0);
      unsubscribeRef.current = subscribeTakePcm16(capture, (samples) => vad.feed(samples));
      // Lazy load: the dynamic imports (ONNX runtime + v5 model
      // fetch) run now, inside the take — never in first paint.
      // A failure lands as 'unavailable' inside the class; the take
      // is never rejected for it.
      void vad.load();
    },
    [detach],
  );

  return { uiState, pauseCount, attach, detach };
}

export default function SileroVadIndicator({
  state,
  pauseCount,
}: {
  state: SileroVadUiState;
  pauseCount: number;
}) {
  const t = useT();
  const locale = useUiLocale();
  // A missing hint is not an error: hide it and let the take speak
  // for itself (the tracker lights + the live meter are still there).
  if (state === 'unavailable') return null;
  const dot =
    state === 'speaking'
      ? 'bg-[#15803D]'
      : state === 'paused'
        ? 'bg-[#D97706]'
        : 'bg-[#5b6b62]';
  const label =
    state === 'speaking'
      ? t('vad.speaking')
      : state === 'paused'
        ? t('vad.paused')
        : state === 'loading'
          ? t('vad.loading')
          : t('vad.listening');
  return (
    <p role="status" className="mt-1 flex items-center justify-center gap-2 text-center text-xs text-[#5b6b62]">
      <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${dot} ${state === 'speaking' ? 'animate-pulse' : ''}`} />
      <span>
        {label}
        {state === 'paused' && pauseCount > 0
          ? t(pauseCount === 1 ? 'vad.pausesOne' : 'vad.pausesMany').replace('{n}', formatNumber(pauseCount, locale))
          : ''}
      </span>
    </p>
  );
}
