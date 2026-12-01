// app/hifz/components/ReaderMistakes.tsx — the "Mistakes" modal
// (Phase 5). Opens from the Mistakes pill in the reader's bottom bar.
//
// REAL DATA ONLY, two sections:
//   A. The CURRENT take's mistakes, as confirmed by the Tilawa
//      checker (wrong_word / omitted_word / skipped_passage) or by
//      the final per-word result. The Phase 1 mock entries are gone.
//   B. The SAVED mistake log (loadMistakes(), the same log the coach
//      writes and /hifz/mistakes shows), most recent first, capped
//      at 20 — so a user with saved mistakes is never told to
//      "recite first" when the log already knows them. Reader takes
//      are persisted into that log at stop (ReaderScreen), so Section
//      B is truthful for reader users too.
//
// Tashkeel (diacritic) mistakes are NOT listed here: the
// FastConformer pass that could detect them is not wired up (see
// the Phase 5 report). No "tajweed" wording anywhere — this is
// word accuracy only.

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { surahName } from '../lib/reader-sessions';
import { mistakeTypeLabel, type ReaderMistake } from '../lib/reader-mistakes';
import TakeReplay, { type TakeReplayRegion } from './TakeReplay';
import type { SharedRecording } from './ShareAudio';
import { isValidMistakeEntry, loadMistakes, type MistakeEntry } from '../progress';
import { getSurahById } from '../surahs';
import { formatMistakeDate, mistakeTypeLabelT, practiseHref } from './MistakeAudioButton';
import { useT } from '../lib/i18n';

const INK = 'var(--reader-ink)';
const MUTED = 'var(--reader-muted)';

function IconClose() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="#6B7280" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export default function ReaderMistakes({
  open,
  onClose,
  mistakes,
  hasRecited,
  recording,
  takeAudio,
  takeRegions,
  takeAudioNote,
}: {
  open: boolean;
  onClose: () => void;
  /** The current take's mistakes, in passage order. */
  mistakes: ReaderMistake[];
  /** True once a take has started this visit. */
  hasRecited: boolean;
  /** True while a take is recording (live mistakes may still arrive). */
  recording: boolean;
  /**
   * The just-finished take's recording (Phase 2, mic upgrade), for
   * replay with Regions on the mistake words. Null when the take has
   * no replay — takeAudioNote then says why, honestly.
   */
  takeAudio?: SharedRecording | null;
  /** Mistake spans for the replay (approximate — see TakeReplay). */
  takeRegions?: TakeReplayRegion[];
  /** Honest reason when a finished take has no replay. */
  takeAudioNote?: string | null;
}) {
  const t = useT();
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  /** The saved log, re-read on every open (the modal unmounts 320ms
   *  after close, so this is always fresh). */
  const [saved, setSaved] = useState<MistakeEntry[]>([]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      try {
        // loadMistakes validates JSON only, not rows — filter
        // defensively, same guard as loadFrequentMistakeKeys.
        setSaved(loadMistakes().filter(isValidMistakeEntry));
      } catch {
        setSaved([]);
      }
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const timer = window.setTimeout(() => setRendered(false), 320);
    return () => window.clearTimeout(timer);
  }, [open]);

  const savedRecent = useMemo(
    () =>
      [...saved]
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
        .slice(0, 20),
    [saved],
  );

  if (!rendered) return null;

  return (
    <div className="absolute inset-0 z-40">
      <button
        type="button"
        aria-label="Close mistakes"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 transition-opacity duration-300"
        style={{ opacity: shown ? 1 : 0 }}
      />
      <div
        role="dialog"
        aria-label="Recent mistakes"
        className="absolute inset-x-0 bottom-0 max-h-[82%] overflow-y-auto bg-white shadow-2xl transition-transform duration-300 ease-out"
        style={{
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          transform: shown ? 'translateY(0)' : 'translateY(100%)',
        }}
      >
        <div className="flex items-center justify-between px-5 pt-5">
          <p className="text-[20px] font-bold leading-tight" style={{ color: INK }}>
            Mistakes
          </p>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center"
          >
            <IconClose />
          </button>
        </div>
        <p className="px-5 pt-1 text-[14px] leading-snug" style={{ color: MUTED }}>
          Mistakes from this recitation session.
        </p>

        {/* Replay the just-finished take (Phase 2): the saved WAV
            with Regions on the words to check. Shown only when a
            take just finished with audio (or an honest note when it
            has none) — the saved log below is untouched. */}
        {(takeAudio || takeAudioNote) && !recording && (
          <div className="px-5 pt-3">
            <TakeReplay
              blob={takeAudio?.blob ?? null}
              fileName={takeAudio?.fileName ?? 'hifz-recitation.wav'}
              regions={takeRegions ?? []}
              noRecordingReason={takeAudioNote ?? undefined}
            />
          </div>
        )}

        {mistakes.length === 0 ? (
          <p data-testid="mistakes-empty" className="px-5 pb-8 pt-6 text-center text-[14px] leading-snug" style={{ color: MUTED }}>
            {!hasRecited
              ? 'Tap the mic and recite — any mistakes will appear here.'
              : recording
                ? 'No mistakes so far — keep reciting.'
                : 'No mistakes in this session — well done.'}
          </p>
        ) : (
          <ul className="mt-4 px-5 pb-2">
            {mistakes.map((m) => (
              <li
                key={m.key}
                data-testid={`mistake-row-${m.key.replace(/:/g, '-')}`}
                className="flex items-center gap-3 border-t border-[#F0F0F0] py-3.5"
              >
                <span className="min-w-0 flex-1">
                  <span dir="rtl" lang="ar" className="font-quran-madani block text-right text-[20px] leading-snug" style={{ color: INK }}>
                    {m.display}
                  </span>
                  <span className="block pt-0.5 text-[12.5px] leading-tight" style={{ color: MUTED }}>
                    {surahName(m.surah)} · Ayah {m.ayah}
                  </span>
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                    m.type === 'uncertain' ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#FEF2F2] text-[#DC2626]'
                  }`}
                >
                  {mistakeTypeLabel(m.type)}
                </span>
                <span className="w-14 shrink-0 text-right text-[12.5px]" style={{ color: MUTED }}>
                  Today
                </span>
              </li>
            ))}
          </ul>
        )}

        {/* Section B — the saved log. The heading sticks within the
            sheet so the user never loses place in a long list; the
            sheet keeps its single scroll (no nested scroll area). */}
        <div className="mx-5 border-t border-[#E8EAED]" />
        <div className="sticky top-0 z-10 border-b border-[#F0F0F0] bg-white px-5 py-3">
          <p className="text-[16px] font-bold leading-tight" style={{ color: INK }}>
            {t('mistakes.savedLog')}
          </p>
        </div>
        {savedRecent.length === 0 ? (
          <p className="px-5 pb-2 pt-4 text-[14px] leading-snug" style={{ color: MUTED }}>
            {t('mistakes.savedLogEmpty')}
          </p>
        ) : (
          <ul className="px-5 pb-2">
            {savedRecent.map((m, i) => {
              const surah = getSurahById(m.surah);
              const when = formatMistakeDate(m.date);
              return (
                <li
                  key={`${m.surah}:${m.ayah}:${m.word}:${m.date}:${i}`}
                  data-testid={`saved-mistake-row-${m.surah}-${m.ayah}-${i}`}
                  className="flex items-center gap-3 border-t border-[#F0F0F0] py-3.5"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="rtl" lang="ar" className="font-quran-madani block text-right text-[20px] leading-snug" style={{ color: INK }}>
                      {m.word}
                    </span>
                    <span className="block pt-0.5 text-[12.5px] leading-tight" style={{ color: MUTED }}>
                      {surahName(m.surah)} · Ayah {m.ayah}
                      {when ? ` · ${when}` : ''}
                    </span>
                    <span className="block pt-0.5 text-[12.5px] leading-tight" style={{ color: MUTED }}>
                      ×{m.attempts} · {mistakeTypeLabelT(m.type, t)}
                      {m.corrected ? ` · ✓ ${t('mistakes.correctedLabel')}` : ''}
                    </span>
                  </span>
                  {!m.corrected && surah && (
                    <Link
                      href={practiseHref(surah.slug, m.ayah, m.wordIndex, m.word)}
                      className="shrink-0 text-[13px] font-semibold text-[#1FA36B] underline"
                    >
                      {t('prog.practiseWord')}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="px-5 pb-2 pt-1">
          <Link
            href="/hifz/mistakes"
            onClick={onClose}
            className="flex min-h-11 items-center justify-center rounded-full bg-[#102E26] px-5 py-2 text-sm font-semibold text-white"
          >
            {t('mistakes.viewOverview')}
          </Link>
        </div>

        <p className="px-5 pb-8 pt-1 text-center text-[12.5px] leading-snug" style={{ color: MUTED }}>
          Detected on your device as you recite. Word accuracy only — tap a red word on the page to see what was
          expected. An amber word means the checker was not sure — try it again.
        </p>
      </div>
    </div>
  );
}
