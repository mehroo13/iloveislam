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

import { afterPaint } from '../lib/after-paint';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { surahName } from '../lib/reader-sessions';
import { readerMistakeTypeLabelT, type ReaderMistake } from '../lib/reader-mistakes';
import TakeReplay, { type TakeReplayRegion } from './TakeReplay';
import type { SharedRecording } from './ShareAudio';
import { isValidMistakeEntry, loadMistakes, type MistakeEntry } from '../progress';
import { getSurahById } from '../surahs';
import { formatMistakeDate, mistakeTypeLabelT, practiseHref, prefetchSurahAudio } from './MistakeAudioButton';
import { MISTAKE_BADGE_CLASS, WordDetailPanel } from './MistakesOverviewClient';
import { useModalFocus } from './SharedSheets';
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
  /** v1.6 FIX 1 — the current-take row whose detail panel is open.
   *  Before v1.6 these rows were plain <li> with no tap at all. */
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  /* G10 (v1.7 repair): focus trap + initial focus + restoration for
     the Mistakes modal; Escape closes it. The hook runs before the
     `if (!rendered) return null` below, like MushafTypeScreen. */
  const panelRef = useRef<HTMLDivElement | null>(null);
  useModalFocus(panelRef, open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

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
      const cancelEntrance = afterPaint(() => setShown(true));
      // v1.6 FIX 1 — idle prefetch: warm the by_chapter cache for the
      // surahs in this take, so tapping a row shows its ayah text and
      // word audio at once instead of waiting on a cold fetch.
      const surahs = new Set<number>();
      for (const m of mistakes) surahs.add(m.surah);
      const run = () => {
        for (const surah of surahs) prefetchSurahAudio(surah);
      };
      let idleId: number | undefined;
      let timer: number | undefined;
      if (surahs.size > 0) {
        const idle = window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback?: (id: number) => void;
        };
        if (typeof idle.requestIdleCallback === 'function') {
          idleId = idle.requestIdleCallback(run, { timeout: 3000 });
        } else {
          timer = window.setTimeout(run, 400);
        }
      }
      return () => {
        cancelEntrance();
        if (idleId !== undefined) {
          (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
        }
        if (timer !== undefined) window.clearTimeout(timer);
      };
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
        aria-label={t('mistakes.closeAria')}
        onClick={onClose}
        className="absolute inset-0 bg-black/40 transition-opacity duration-300"
        style={{ opacity: shown ? 1 : 0 }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-label={t('mistakes.recent')}
        className="absolute inset-x-0 bottom-0 max-h-[82%] overflow-y-auto bg-white shadow-2xl transition-transform duration-300 ease-out"
        style={{
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          // v1.8 (item 2): clear the gesture bar at the sheet bottom.
          // v1.12: + the AdMob banner reserve — the sheet is absolute
          // inside the reader root, whose own reserve padding does
          // not shrink an inset-0 overlay, so without this the
          // footer note / overview button sat under the banner.
          paddingBottom:
            'calc(env(safe-area-inset-bottom, 0px) + var(--ili-ad-banner-h, 0px))',
          transform: shown ? 'translateY(0)' : 'translateY(100%)',
        }}
      >
        <div className="flex items-center justify-between px-5 pt-5">
          <p className="text-[20px] font-bold leading-tight" style={{ color: INK }}>
            {t('rb.common.mistakes')}
          </p>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center"
          >
            <IconClose />
          </button>
        </div>
        <p className="px-5 pt-1 text-[14px] leading-snug" style={{ color: MUTED }}>
          {t('mistakes.sessionNote')}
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
              ? t('mistakes.tapToStart')
              : recording
                ? t('mistakes.noneSoFar')
                : t('mistakes.noneSession')}
          </p>
        ) : (
          <ul className="mt-4 px-5 pb-2">
            {mistakes.map((m) => {
              // Peek rows cover a whole verse/line, not one word — there
              // is no single word to hear, so they stay untappable.
              const tappable = m.word > 0 && m.type !== 'peek';
              const isSelected = selectedKey === m.key;
              const surah = getSurahById(m.surah);
              const type = m.type === 'wrong' ? 'incorrect' : m.type === 'missed' ? 'missed' : undefined;
              const row = (
                <>
                  <span className="min-w-0 flex-1">
                    <span dir="rtl" lang="ar" className="font-quran-madani block text-right text-[20px] leading-[1.9]" style={{ color: INK }}>
                      {m.display}
                    </span>
                    <span className="block pt-0.5 text-[12.5px] leading-tight" style={{ color: MUTED }}>
                      {surahName(m.surah)} · {t('common.ayahCap')} {m.ayah}
                    </span>
                  </span>
                  <span
                    className={`${MISTAKE_BADGE_CLASS} text-[12px] ${
                      m.type === 'uncertain' || m.type === 'provisional' ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#FEF2F2] text-[#DC2626]'
                    }`}
                  >
                    {readerMistakeTypeLabelT(m.type, t)}
                  </span>
                  <span className="w-14 shrink-0 text-right text-[12.5px]" style={{ color: MUTED }}>
                    {t('mistakes.today')}
                  </span>
                </>
              );
              return (
                <li
                  key={m.key}
                  data-testid={`mistake-row-${m.key.replace(/:/g, '-')}`}
                  className="border-t border-[#F0F0F0] py-3.5"
                >
                  {tappable ? (
                    <button
                      type="button"
                      aria-expanded={isSelected}
                      onClick={() => setSelectedKey(isSelected ? null : m.key)}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 text-left"
                    >
                      {row}
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{row}</div>
                  )}
                  {tappable && isSelected && (
                    <WordDetailPanel
                      word={m.display}
                      surah={m.surah}
                      ayah={m.ayah}
                      attempts={1}
                      uncorrectedAttempts={1}
                      corrected={false}
                      lastMistake={new Date().toISOString()}
                      type={type}
                      wordIndex={m.word - 1}
                      audioEntry={{
                        surah: m.surah,
                        ayah: m.ayah,
                        word: m.display,
                        expected: m.display,
                        date: new Date().toISOString(),
                        attempts: 1,
                      }}
                      practiseSlug={surah ? surah.slug : null}
                      coachSessions={[]}
                      onMarkCorrected={() => undefined}
                      hideMarkCorrected
                    />
                  )}
                </li>
              );
            })}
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
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#F0F0F0] py-3.5"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="rtl" lang="ar" className="font-quran-madani block text-right text-[20px] leading-[1.9]" style={{ color: INK }}>
                      {m.word}
                    </span>
                    <span className="block pt-0.5 text-[12.5px] leading-tight" style={{ color: MUTED }}>
                      {surahName(m.surah)} · {t('common.ayahCap')} {m.ayah}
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
                      className="shrink-0 text-[13px] font-semibold text-[#15803D] underline"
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
          {t('mistakes.deviceNote')}
        </p>
      </div>
    </div>
  );
}
