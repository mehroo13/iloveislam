// app/hifz/components/MushafStatusStrip.tsx — printed-page status
// strip (v1.18). Rendered by each reader shell in normal flow
// OUTSIDE the scaled page frame (between the control strip and
// <main>), so it shrinks the measured viewport and the page
// re-fits — it can never overlap Quran text (the v1.17 chip sat
// absolute inside the frame over the last printed lines).
// Plain language only: no QCF/glyph jargon. The fallback is
// labelled honestly as not the printed layout.

'use client';

import { useEffect, useState } from 'react';
import type { MushafPageStatus } from './MushafFixedPage';
import { writeDownloadOver } from '../lib/download-network';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

export default function MushafStatusStrip({
  status,
}: {
  status: MushafPageStatus | null;
}) {
  const t = useT();
  const locale = useUiLocale();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  // A dismissal belongs to one failure episode: once the page
  // is ready (or no status), forget it, so the same failure
  // later is reported again instead of staying silently hidden.
  const settled = !status || status.state === 'ready';
  useEffect(() => {
    if (settled) setDismissedKey(null);
  }, [settled]);
  if (!status || status.state === 'ready') return null;
  const key = `${status.edition}:${status.page}:${status.state}:${status.reason ?? ''}`;
  if (dismissedKey === key) return null; // Dismiss always closes; fallback stays labelled in reader

  const editionLabel =
    status.edition === 'madani-1421'
      ? 'Madani 1421'
      : status.edition === 'madani-1441'
        ? 'Madani 1441'
        : status.edition;
  const what =
    status.resource === 'nastaleeq'
      ? t('strip.indopakText')
      : status.resource === 'bundled'
        ? t('strip.mushafFont')
        : t('strip.printedPage').replace('{edition}', editionLabel).replace('{page}', formatNumber(status.page, locale));
  const message =
    status.state === 'downloading'
      ? t('strip.downloading')
      : status.state === 'waiting-wifi'
        ? t('strip.waitingWifi').replace('{what}', what)
        : `${t('strip.failed').replace('{what}', what)}${status.error && status.resource !== 'nastaleeq' ? ` ${status.error}` : ''}`;
  // Known config errors do not loop Retry.
  const configError =
    status.reason === 'config' ||
    status.reason === 'config-storage' ||
    status.reason === 'quota' ||
    status.reason === 'validation';

  return (
    <div
      data-mushaf-status-strip
      data-status-state={status.state}
      data-status-reason={status.reason ?? undefined}
      role={status.state === 'failed' ? 'alert' : 'status'}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#E8E8E4] bg-[#FFFBEB] px-3 py-2"
    >
      <p className="min-w-[200px] flex-1 text-[13px] leading-snug text-[#374151]">
        {message}
      </p>
      <span className="flex flex-wrap items-center gap-2">
        {status.state === 'waiting-wifi' && (
          <>
            <button
              type="button"
              data-testid="status-download-now"
              onClick={status.download}
              className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-[13px] font-semibold text-white"
            >
              {t('strip.downloadPage')}
            </button>
            <button
              type="button"
              data-testid="status-change-network"
              onClick={() => {
                writeDownloadOver('any');
                status.download();
              }}
              className="min-h-11 rounded-full border border-[#D1D5DB] bg-white px-4 py-2 text-[13px] font-semibold text-[#111827]"
            >
              {t('strip.allowMobile')}
            </button>
          </>
        )}
        {status.state === 'failed' && !configError && (
          <button
            type="button"
            data-testid="status-retry"
            onClick={status.retry}
            className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-[13px] font-semibold text-white"
          >
            {t('common.retry')}
          </button>
        )}
        <button
          type="button"
          data-testid="status-dismiss"
          onClick={() => setDismissedKey(key)}
          className="min-h-11 rounded-full px-3 py-2 text-[13px] font-semibold text-[#6B7280]"
        >
          {t('common.dismiss')}
        </button>
      </span>
    </div>
  );
}
