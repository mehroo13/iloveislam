'use client';

/**
 * app/hifz/components/TakeReplay.tsx — replay a saved take through
 * WaveSurfer.js with Regions marking the mistake spans (Phase 2, mic
 * upgrade §4.2-3 + §4.4 row 3).
 *
 * WaveSurfer.js 7.12.12 (BSD 3-Clause, verified in
 * node_modules/wavesurfer.js/package.json + LICENSE.md) renders the
 * saved WAV and the Regions plugin marks the spans. Wrong/missed
 * words are red, uncertain words amber — the same colours as the
 * feedback chips. The component is loaded with a dynamic import
 * inside the effect, so WaveSurfer never enters the first-paint
 * bundle.
 *
 * REGIONS ARE APPROXIMATE (said plainly under the player): observed
 * clips are preferred, with interpolation for missing timestamps. It shows roughly where in the take
 * the word falls, never a claimed timestamp.
 *
 * When there is no recording (opted out, or the take captured
 * none), the player is replaced by an honest note — never a broken
 * player.
 */

import { useEffect, useRef, useState } from 'react';
import { reviewWindows } from '../lib/resume-evidence';
import type WaveSurfer from 'wavesurfer.js';
import type RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.js';
import { useT } from '../lib/i18n';

export interface TakeReplayRegion {
  startSec: number;
  endSec: number;
  status: 'wrong' | 'missed' | 'uncertain';
  label: string;
}

const REGION_COLORS: Record<TakeReplayRegion['status'], string> = {
  wrong: 'rgba(220, 38, 38, 0.28)',
  missed: 'rgba(220, 38, 38, 0.28)',
  uncertain: 'rgba(245, 158, 11, 0.35)',
};

/**
 * Regions for a take's mistake/uncertain words, placed by word order
 * over the take's duration (see the header note — approximate).
 * `words` is the take's word list in passage order; only
 * wrong/missed/uncertain words get regions.
 */
export function regionsForWords(
  words: Array<{ status: 'correct' | 'wrong' | 'missed' | 'extra' | 'not-reached' | 'uncertain' | 'self-corrected' | 'provisional' | 'withdrawn' | 'tracking'; display: string;clipStartMs?:number;clipEndMs?:number }>,
  durationSec: number,
): TakeReplayRegion[] {
  if (words.length === 0 || !(durationSec > 0)) return [];
  const regions: TakeReplayRegion[] = [];
  const times=reviewWindows(words,durationSec);
  for (let i = 0; i < times.length; i++) {
    const w = words[i];
    if (w.status !== 'wrong' && w.status !== 'missed' && w.status !== 'uncertain') continue;
    regions.push({
      ...times[i],
      status: w.status,
      label: w.display,
    });
  }
  return regions;
}

export default function TakeReplay({
  blob,
  fileName,
  regions,
  noRecordingReason,
}: {
  /** The saved take's WAV blob, or null when there is none. */
  blob: Blob | null;
  /** File name for the download link. */
  fileName: string;
  /** Mistake spans (approximate — see regionsForWords). */
  regions: TakeReplayRegion[];
  /** Shown when blob is null (e.g. recording off in Settings). */
  noRecordingReason?: string;
}) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  /** Download the WAV without keeping an object URL in state. */
  const downloadBlob = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  useEffect(() => {
    if (!blob) return;
    let cancelled = false;
    let ws: WaveSurfer | null = null;
    let regionsPlugin: RegionsPlugin | null = null;
    void (async () => {
      // Reset for the new blob inside the async setup (not the
      // effect body — the player is rebuilt per blob).
      setReady(false);
      setLoadError(null);
      setPlaying(false);
      try {
        const [{ default: WaveSurfer }, { default: RegionsPlugin }] = await Promise.all([
          import('wavesurfer.js'),
          import('wavesurfer.js/dist/plugins/regions.js'),
        ]);
        if (cancelled || !containerRef.current) return;
        ws = WaveSurfer.create({
          container: containerRef.current,
          height: 72,
          waveColor: '#9CA3AF',
          progressColor: '#1C2420',
          cursorColor: '#1C2420',
          barWidth: 2,
          barGap: 1,
          normalize: true,
        });
        wsRef.current = ws;
        regionsPlugin = ws.registerPlugin(RegionsPlugin.create());
        ws.on('ready', () => {
          if (cancelled) return;
          setReady(true);
          if (!regionsPlugin) return;
          for (const r of regions) {
            try {
              // v1.35: no Arabic label inside the waveform region —
              // it overlapped the bars and clipped. Words live in
              // the chip row below the player instead.
              regionsPlugin.addRegion({
                start: r.startSec,
                end: r.endSec,
                color: REGION_COLORS[r.status],
                drag: false,
                resize: false,
              });
            } catch {
              /* one bad region must not break the player */
            }
          }
        });
        ws.on('play', () => {
          if (!cancelled) setPlaying(true);
        });
        ws.on('pause', () => {
          if (!cancelled) setPlaying(false);
        });
        ws.on('finish', () => {
          if (!cancelled) setPlaying(false);
        });
        ws.on('error', () => {
          if (!cancelled) setLoadError(t('replay.playFailed'));
        });
        await ws.loadBlob(blob);
      } catch {
        if (!cancelled) setLoadError(t('replay.playFailed'));
      }
    })();
    return () => {
      cancelled = true;
      try {
        ws?.destroy();
      } catch {
        /* already destroyed */
      }
      wsRef.current = null;
    };
    // Regions are fixed for one blob; a new blob re-creates the player.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob]);

  if (!blob) {
    return (
      <p role="status" className="mt-2 text-sm text-[#5b6b62]">
        {noRecordingReason ?? t('replay.noRecording')}
      </p>
    );
  }

  return (
    <div className="mt-3">
      <div ref={containerRef} className="w-full max-w-[390px] overflow-hidden rounded-lg border border-[#E5E7EB] bg-white" />
      {loadError ? (
        <p role="alert" className="mt-2 text-sm text-[#1C2420]">{loadError}</p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const ws = wsRef.current;
              if (!ws || !ready) return;
              void ws.playPause();
            }}
            disabled={!ready}
            aria-label={playing ? t('replay.pause') : t('replay.playBack')}
            className="min-h-11 rounded-full border border-[#1C2420] bg-white px-5 py-2 text-sm font-semibold text-[#1C2420] hover:bg-[#F4F5F7] disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {playing ? t('replay.pause') : ready ? t('replay.playBack') : t('replay.loading')}
          </button>
          <button
            type="button"
            onClick={downloadBlob}
            className="min-h-11 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-sm font-semibold text-[#1C2420] hover:border-[#1C2420] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420]"
          >
            {t('replay.downloadAudio')}
          </button>
        </div>
      )}
      {regions.length > 0 && (
        <>
          {/* Legend: colour meaning, outside the waveform. */}
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-relaxed text-[#5b6b62]">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: REGION_COLORS.wrong }} />
              {t('replay.legendWrong')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: REGION_COLORS.uncertain }} />
              {t('replay.legendUncertain')}
            </span>
          </p>
          {/* Word chips below the waveform (RTL, Quran font): tap a
              chip to seek to that word's approximate span and play. */}
          <div dir="rtl" className="mt-2 flex flex-wrap gap-2">
            {regions.map((r, i) => (
              <button
                key={`${r.startSec}-${i}`}
                type="button"
                disabled={!ready}
                aria-label={t('replay.seekWord').replace('{word}', r.label)}
                onClick={() => {
                  const ws = wsRef.current;
                  if (!ws || !ready) return;
                  const start=Math.max(0,r.startSec-0.85);
                  const end=Math.min(ws.getDuration(),r.endSec+0.85);
                  if(end>start)void ws.play(start,end).catch(()=>{if(wsRef.current===ws)setLoadError(t('replay.playFailed'))});
                }}
                className={`font-quran min-h-11 rounded-full border px-4 py-1 text-lg leading-[1.9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C2420] disabled:opacity-40 ${
                  r.status === 'uncertain'
                    ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#92400E]'
                    : 'border-[#DC2626] bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                <span lang="ar">{r.label}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#5b6b62]">
            {t('replay.regionsNote')}
          </p>
        </>
      )}
    </div>
  );
}
