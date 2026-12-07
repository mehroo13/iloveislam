'use client';

/**
 * app/hifz/components/ShareCard.tsx — shareable progress card.
 *
 * A card drawn on-device with an HTML canvas from the user's REAL
 * progress only (never invented numbers), then shared through the
 * Web Share API (navigator.share with files) or downloaded as a PNG.
 * Nothing is uploaded anywhere: the image is drawn in this browser
 * from the local progress document, and leaves the device only
 * through the share target the user picks — the same privacy design
 * as ShareAudio.tsx.
 *
 * Honesty rules (the derivation lives in buildShareCardData):
 *   - "I memorised Surah X today" names the surah with the most
 *     ayahs that are memorised AND were practised today (lastPractised
 *     today, same day convention as activityByDate in progress.ts).
 *     The count is the real count, not a rounded claim.
 *   - With memorised ayahs but none practised today, the headline
 *     falls back to the memorised-ayah total — no day is claimed.
 *   - With nothing memorised yet, the card says "I started
 *     memorising the Quran" and shows no stats row at all — zero
 *     progress is never dressed up as an achievement.
 *   - The stats row shows only non-zero stats (ayahs memorised,
 *     day streak, surahs completed).
 *
 * Art is text + brand gradient + the mosque silhouette
 * (public/mosque-silhouette.svg) + the logo (public/logo.png).
 * No faces, no images of people.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  completedSurahs,
  currentStreakCount,
  localDateString,
  type HifzProgress,
} from '../progress';
import { ALL_SURAHS, getSurahById } from '../surahs';
import { useT } from '../lib/i18n';

/* ------------------------------------------------------------------ */
/*  Data — pure derivation from the stored progress document.          */
/* ------------------------------------------------------------------ */

export interface ShareCardTodaySurah {
  id: number;
  /** Transliterated name, e.g. "Al-Mulk". */
  name: string;
  /** Arabic name, e.g. "الملك". */
  arabic: string;
  /** Memorised ayahs of this surah practised today. */
  ayahsToday: number;
}

export interface ShareCardData {
  /** All ayahs with status 'memorised'. */
  memorisedTotal: number;
  /** Live streak (0 when it has lapsed — currentStreakCount). */
  streak: number;
  /** Surahs where every ayah is memorised. */
  completedSurahCount: number;
  /** Memorised ayahs practised today, across all surahs. */
  todayMemorised: number;
  /** Surah with the most memorised ayahs practised today, or null. */
  todaySurah: ShareCardTodaySurah | null;
  /** YYYY-MM-DD local date the card was built for. */
  date: string;
}

/** Derive the card's numbers from real progress — nothing invented. */
export function buildShareCardData(
  progress: HifzProgress,
  now: Date = new Date(),
): ShareCardData {
  const today = localDateString(now);
  let memorisedTotal = 0;
  const perSurahToday = new Map<number, number>();
  for (const [key, a] of Object.entries(progress.ayahs)) {
    if (a.status !== 'memorised') continue;
    memorisedTotal += 1;
    // Same day convention as activityByDate / ayahsPractisedOn in
    // progress.ts: the stored stamp's first 10 chars are the day.
    if (a.lastPractised !== null && a.lastPractised.slice(0, 10) === today) {
      const surah = Number(key.split(':')[0]);
      perSurahToday.set(surah, (perSurahToday.get(surah) ?? 0) + 1);
    }
  }
  let todaySurah: ShareCardTodaySurah | null = null;
  // Most ayahs today wins; ties break to the lowest surah number so
  // the pick is deterministic.
  for (const [surahId, count] of [...perSurahToday.entries()].sort((a, b) => a[0] - b[0])) {
    if (todaySurah === null || count > todaySurah.ayahsToday) {
      const s = getSurahById(surahId);
      if (!s) continue;
      todaySurah = { id: s.id, name: s.name, arabic: s.arabic, ayahsToday: count };
    }
  }
  const todayMemorised = [...perSurahToday.values()].reduce((a, b) => a + b, 0);
  return {
    memorisedTotal,
    streak: currentStreakCount(progress.streak, today),
    completedSurahCount: completedSurahs(progress, ALL_SURAHS).length,
    todayMemorised,
    todaySurah,
    date: today,
  };
}

/** The short text that goes with the card (share sheet / clipboard). */
export function buildShareText(data: ShareCardData, t: (key: string) => string): string {
  if (data.todaySurah) {
    return t('shareCard.textSurah').replace('{name}', data.todaySurah.name);
  }
  if (data.memorisedTotal > 0) {
    return t('shareCard.textTotal').replace('{n}', String(data.memorisedTotal));
  }
  return t('shareCard.textStarted');
}

/** File name for the downloaded PNG, e.g. hifz-progress-20261207.png. */
export function shareCardFileName(data: ShareCardData): string {
  return `hifz-progress-${data.date.replaceAll('-', '')}.png`;
}

/* ------------------------------------------------------------------ */
/*  Canvas rendering — 1080 x 1350 (portrait, WhatsApp / social).     */
/* ------------------------------------------------------------------ */

const CARD_W = 1080;
const CARD_H = 1350;

const COLOURS = {
  dark: '#102E26',
  deep: '#0B3D2C',
  green: '#1FA36B',
  lightGreen: '#E4FFF2',
  amber: '#FFB800',
  gold: '#C9A227',
  white: '#FFFFFF',
  muted: 'rgba(255, 255, 255, 0.72)',
};

function loadImage(src: string, timeoutMs = 5000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Draw the card and return a PNG blob. The logo and mosque silhouette
 * are same-origin images, so the canvas stays untainted; a failed
 * image load just draws without that piece — the card never fails
 * because an asset is missing.
 */
export async function renderShareCardBlob(
  data: ShareCardData,
  t: (key: string) => string,
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Background: dark-to-deep-green gradient + a soft green glow at top.
  const bg = ctx.createLinearGradient(0, 0, 0, CARD_H);
  bg.addColorStop(0, COLOURS.dark);
  bg.addColorStop(0.55, '#0E4433');
  bg.addColorStop(1, COLOURS.deep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const glow = ctx.createRadialGradient(CARD_W / 2, 120, 40, CARD_W / 2, 120, 520);
  glow.addColorStop(0, 'rgba(31, 163, 107, 0.35)');
  glow.addColorStop(1, 'rgba(31, 163, 107, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, 560);

  const [logo, mosque] = await Promise.all([
    loadImage('/logo.png'),
    loadImage('/mosque-silhouette.svg'),
  ]);

  // Logo mark, centred.
  if (logo) {
    const size = 150;
    ctx.drawImage(logo, (CARD_W - size) / 2, 78, size, size);
  }
  // Brand name, letterspaced by hand (ctx.letterSpacing is not in
  // every TS lib.dom — plain spaces are safe everywhere).
  ctx.fillStyle = COLOURS.white;
  ctx.font = '700 40px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('I  L O V E  I S L A M', CARD_W / 2, 292);

  // Gold rule.
  ctx.fillStyle = COLOURS.gold;
  ctx.fillRect((CARD_W - 120) / 2, 330, 120, 4);

  // Headline — surah today, memorised total, or the honest starter.
  let headline: string;
  if (data.todaySurah) {
    headline = t('shareCard.headlineSurah').replace('{name}', data.todaySurah.name);
  } else if (data.memorisedTotal > 0) {
    headline = t('shareCard.headlineTotal').replace('{n}', String(data.memorisedTotal));
  } else {
    headline = t('shareCard.headlineStarted');
  }
  ctx.fillStyle = COLOURS.white;
  ctx.font = '700 74px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const headlineLines = wrapLines(ctx, headline, 920);
  const lineHeight = 94;
  let y = 470;
  for (const line of headlineLines) {
    ctx.fillText(line, CARD_W / 2, y);
    y += lineHeight;
  }
  // Arabic surah name under the headline, in gold.
  if (data.todaySurah) {
    ctx.fillStyle = COLOURS.gold;
    ctx.font = '600 56px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(data.todaySurah.arabic, CARD_W / 2, y + 22);
    y += 84;
  }

  // Stats row — only non-zero stats, centred as a group.
  const stats: { value: string; label: string }[] = [];
  if (data.memorisedTotal > 0) {
    stats.push({
      value: String(data.memorisedTotal),
      label:
        data.memorisedTotal === 1
          ? t('shareCard.statAyahOne')
          : t('shareCard.statAyahs'),
    });
  }
  if (data.streak > 0) {
    stats.push({
      value: String(data.streak),
      label:
        data.streak === 1 ? t('shareCard.statDayOne') : t('shareCard.statDays'),
    });
  }
  if (data.completedSurahCount > 0) {
    stats.push({
      value: String(data.completedSurahCount),
      label:
        data.completedSurahCount === 1
          ? t('shareCard.statSurahOne')
          : t('shareCard.statSurahs'),
    });
  }
  if (stats.length > 0) {
    const slot = CARD_W / stats.length;
    const statsY = 900;
    stats.forEach((s, i) => {
      const cx = slot * (i + 0.5);
      ctx.fillStyle = COLOURS.amber;
      ctx.font = '800 84px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(s.value, cx, statsY);
      ctx.fillStyle = COLOURS.muted;
      ctx.font = '600 29px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(s.label.toUpperCase(), cx, statsY + 72);
    });
  }

  // Mosque silhouette along the bottom — cropped to the domes +
  // minarets (source y 0–168 of 260). The full art's base line and
  // doorway run to y=232, which would strike through the footer
  // text below it; the cropped skyline ends cleanly and leaves the
  // footer band empty.
  if (mosque) {
    ctx.drawImage(mosque, 0, 0, 640, 168, (CARD_W - 880) / 2, 1008, 880, 231);
  }

  // Footer — site + free note, in the clean band below the skyline.
  ctx.fillStyle = COLOURS.white;
  ctx.font = '700 46px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('iloveislam.life', CARD_W / 2, 1282);
  ctx.fillStyle = COLOURS.muted;
  ctx.font = '400 30px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(t('shareCard.freeNote'), CARD_W / 2, 1326);

  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        // toBlob can return null in rare cases; fall back to a data URL.
        try {
          const dataUrl = canvas.toDataURL('image/png');
          const bin = atob(dataUrl.split(',')[1]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          resolve(new Blob([bytes], { type: 'image/png' }));
        } catch {
          resolve(null);
        }
      },
      'image/png',
    );
  });
}

/* ------------------------------------------------------------------ */
/*  Share / download / copy — same pattern as ShareAudio.tsx.          */
/* ------------------------------------------------------------------ */

/** True only when this browser can share this PNG via the Web Share API. */
export function canShareCardFile(blob: Blob | null): boolean {
  if (!blob) return false;
  if (typeof navigator === 'undefined') return false;
  if (!('share' in navigator) || !('canShare' in navigator)) return false;
  try {
    const file = new File([blob], 'hifz-progress.png', { type: 'image/png' });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Hand the card to the Web Share sheet. Returns 'cancelled' when the
 * user backs out of the sheet.
 */
export async function shareCardFile(
  blob: Blob,
  fileName: string,
  text: string,
): Promise<'shared' | 'cancelled' | 'unsupported' | 'failed'> {
  if (typeof navigator === 'undefined' || !('share' in navigator)) return 'unsupported';
  if (!canShareCardFile(blob)) return 'unsupported';
  const file = new File([blob], fileName, { type: 'image/png' });
  try {
    await navigator.share({ files: [file], text, title: 'I Love Islam' });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    return 'failed';
  }
}

/** Download the PNG, so the user can send it themselves. */
export function downloadCardBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copy the share text; falls back to a hidden textarea + execCommand
 *  where the async clipboard API is unavailable (older browsers,
 *  non-secure contexts). Returns false only when both paths fail. */
export async function copyShareText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  Section — the share entry point on My Progress (Dashboard tab).    */
/* ------------------------------------------------------------------ */

export default function ShareCardSection({ progress }: { progress: HifzProgress }) {
  const t = useT();
  const data = useMemo(() => buildShareCardData(progress), [progress]);
  const text = useMemo(() => buildShareText(data, t), [data, t]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [shareSupported, setShareSupported] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  // The object URL must be revoked when a new preview replaces it;
  // the ref holds the live one so cleanup never revokes a stale URL.
  const previewRef = useRef<string | null>(null);

  // Render the preview once the card data / locale settles. The blob
  // is kept so Share / Download never re-render the canvas.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = await renderShareCardBlob(data, t);
      if (cancelled) return;
      if (!next) {
        setStatus(t('shareCard.renderFailed'));
        return;
      }
      setBlob(next);
      setShareSupported(canShareCardFile(next));
      const url = URL.createObjectURL(next);
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      previewRef.current = url;
      setPreviewUrl(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [data, t]);

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  return (
    <section
      aria-labelledby="share-card-heading"
      className="rounded-2xl border border-[#E8EAED] bg-white p-5 shadow-sm sm:p-6"
    >
      <h2 id="share-card-heading" className="text-xl font-bold text-[#111827]">
        {t('shareCard.title')}
      </h2>
      <p className="mt-1 text-sm text-[#6B7280]">{t('shareCard.desc')}</p>

      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={previewUrl}
          alt={t('shareCard.previewAlt')}
          width={1080}
          height={1350}
          className="mx-auto mt-4 w-full max-w-[300px] rounded-xl shadow-md"
        />
      ) : (
        <p className="mt-4 text-center text-sm text-[#6B7280]">{t('shareCard.generating')}</p>
      )}

      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {shareSupported && blob && (
          <button
            type="button"
            onClick={() => {
              void (async () => {
                setStatus(null);
                const outcome = await shareCardFile(blob, shareCardFileName(data), text);
                if (outcome === 'shared') {
                  setStatus(t('shareCard.shared'));
                } else if (outcome === 'failed' || outcome === 'unsupported') {
                  setStatus(t('shareCard.failed'));
                }
                // 'cancelled': the user backed out of the share sheet — stay silent.
              })();
            }}
            className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1FA36B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B]"
          >
            {t('shareCard.share')}
          </button>
        )}
        <button
          type="button"
          disabled={!blob}
          onClick={() => {
            if (!blob) return;
            downloadCardBlob(blob, shareCardFileName(data));
            setStatus(t('shareCard.downloaded'));
          }}
          className="min-h-11 rounded-full border border-[#102E26] px-4 py-2 text-sm font-semibold text-[#102E26] hover:bg-[#E4FFF2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B] disabled:opacity-40"
        >
          {t('shareCard.download')}
        </button>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              const ok = await copyShareText(text);
              setStatus(ok ? t('shareCard.copied') : t('shareCard.copyFailed'));
            })();
          }}
          className="min-h-11 rounded-full border border-[#102E26] px-4 py-2 text-sm font-semibold text-[#102E26] hover:bg-[#E4FFF2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1FA36B]"
        >
          {t('shareCard.copyText')}
        </button>
      </div>
      {!shareSupported && blob && (
        <p className="mt-2 text-center text-xs text-[#6B7280]">{t('shareCard.cantShare')}</p>
      )}
      <p className="mt-2 text-center text-xs text-[#6B7280]">{t('shareCard.note')}</p>
      {status && (
        <p role="status" className="mt-2 text-center text-sm font-semibold text-[#1FA36B]">
          {status}
        </p>
      )}
    </section>
  );
}
