// app/hifz/components/MushafPageFrame.tsx — one mushaf page for the
// secondary readers (/hifz/mushaf continuous, /hifz/mushaf/[page]
// single-page, Settings preview). Since v1.15 this is a thin wrapper
// over the fixed-layout engine (MushafFixedPage): the page is laid
// out once at its edition's intrinsic design width in a fixed
// linesPerPage slot grid; the caller scales the whole page with CSS
// zoom. The old frame rendered wrapping <p> lines in a 970px box and
// re-ran the kashida fill on zoom — both gone.

'use client';

import type { LineTapInfo } from '../lib/line-tap';
import type { QuranScript } from '../lib/script';
import type { MushafVerse } from '../lib/fetch';
import type { MushafEditionId, MushafLinesPerPage } from '../lib/mushaf-edition';
import {
  mushafDesignSpec,
  mushafDesignSpecFor,
} from '../lib/mushaf-fixed-layout';
import { useT } from '../lib/i18n';
import MushafFixedPage, { type MushafPageStatus } from './MushafFixedPage';

/** @deprecated v1.15: design width is per edition
 *  (lib/mushaf-fixed-layout). Kept only so stale imports fail loudly
 *  at review, not silently at runtime — do not use. */
export const MUSHAF_PAGE_WIDTH = 780;

export interface MushafPageFrameProps {
  page: number;
  verses: MushafVerse[];
  script: QuranScript;
  /** The print being read, when the caller knows it (selects the
   *  exact design geometry). Falls back to script + lines. */
  edition?: MushafEditionId;
  linesPerPage?: MushafLinesPerPage;
  compactText: boolean;
  hidden: boolean;
  revealed: number;
  frequentMistakes: ReadonlySet<string>;
  mistakeMarkingOn: boolean;
  hideMarkers?: boolean;
  similarWords?: ReadonlyMap<string, ReadonlySet<string>>;
  tajweedOn?: boolean;
  activeWord?: { verseKey: string; wordIndex: number } | null;
  onLineTap?: (info: LineTapInfo) => void;
  onWeakCount?: (n: number) => void;
  onPageStatus?: (status: MushafPageStatus | null) => void;
}

export default function MushafPageFrame({
  page,
  verses,
  script,
  edition,
  linesPerPage,
  compactText,
  hidden,
  revealed,
  frequentMistakes,
  mistakeMarkingOn,
  hideMarkers = false,
  similarWords,
  tajweedOn = false,
  activeWord = null,
  onLineTap,
  onWeakCount,
  onPageStatus,
}: MushafPageFrameProps) {
  const t = useT();
  const spec = edition
    ? mushafDesignSpec(edition)
    : mushafDesignSpecFor(script, linesPerPage ?? 15);
  return (
    <MushafFixedPage
      page={page}
      verses={verses}
      spec={spec}
      tajweedOn={tajweedOn}
      compactText={compactText}
      hideMode={hidden ? 'word-rules' : 'none'}
      revealedCount={revealed}
      frequentMistakes={frequentMistakes}
      mistakeMarkingOn={mistakeMarkingOn}
      hideMarkers={hideMarkers}
      similarWords={similarWords}
      activeWord={activeWord}
      onLineTap={onLineTap}
      onWeakCount={onWeakCount}
      onPageStatus={onPageStatus}
      emptyState={
        <div className="flex flex-col items-center justify-center px-16 py-24 text-center">
          <span className="flex h-[120px] w-[120px] items-center justify-center rounded-full bg-mintwash text-[#15803D]" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-14 w-14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 6.5C10.5 5 8.5 4.5 5 4.5v14c3.5 0 5.5.5 7 2 1.5-1.5 3.5-2 7-2v-14c-3.5 0-5.5.5-7 2Z" />
              <path d="M12 6.5v14" />
            </svg>
          </span>
          <p className="mt-10 max-w-[640px] text-[40px] font-semibold leading-snug text-ink">{t('rb.mpf.pageFailed')}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-10 flex min-h-[104px] items-center justify-center rounded-full bg-brand px-16 text-[36px] font-semibold text-deep"
          >
            {t('common.retry')}
          </button>
        </div>
      }
    />
  );
}
