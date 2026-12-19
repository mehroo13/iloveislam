'use client';

// app/hifz/components/MushafDeepLink.tsx — v1.24 legacy-route
// consolidation. Server pages (surah / juz / Juz Amma) cannot read
// the saved Mushaf edition, so their old links hard-coded Madani
// (604) first pages and opened the legacy /hifz/mushaf/[page]
// shell — wrong page in every Indo-Pak print, and a dead shell
// past page 604. This client link resolves the CURRENT edition
// (shared settings + script pref, same rule as every reader),
// computes the surah/juz first page in that edition, and opens
// the standalone edition-aware reader (/hifz/mushaf?page=N),
// which shares MushafFixedPage with the primary reader and
// honours continuous/one-page + Fit exactly. Memorize intent
// (?memorize=1, hide verses) is preserved.
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { loadSettings } from '../progress';
import { editionFromSettings, totalPagesForEdition, type MushafEditionId } from '../lib/mushaf-edition';
import { getScriptPref } from '../lib/script';
import { juzFirstPageForEdition, surahFirstPageForEdition } from '../lib/mushaf-surah-pages';
import { convertEditionPage } from '../lib/mushaf-page-ranges';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

export function currentEdition(): MushafEditionId {
  try {
    return editionFromSettings(loadSettings(), getScriptPref());
  } catch {
    return 'madani-1405';
  }
}

/** Edition-aware href for a surah/juz/page target. `page` is a page
 *  number in `fromEdition` (default: current edition); it is
 *  converted by ayah when the prints differ. */
export function mushafHref(opts: {
  surah?: number;
  juz?: number;
  page?: number;
  fromEdition?: MushafEditionId;
  memorize?: boolean;
  edition?: MushafEditionId;
}): string {
  const edition = opts.edition ?? currentEdition();
  let page = 1;
  if (opts.surah) page = surahFirstPageForEdition(edition)[opts.surah] ?? 1;
  else if (opts.juz) page = juzFirstPageForEdition(edition)[opts.juz] ?? 1;
  else if (opts.page) {
    page = opts.fromEdition && opts.fromEdition !== edition
      ? convertEditionPage(opts.fromEdition, opts.page, edition)
      : opts.page;
  }
  page = Math.min(totalPagesForEdition(edition), Math.max(1, page));
  return `/hifz/mushaf?page=${page}${opts.memorize ? '&memorize=1' : ''}`;
}

export default function MushafDeepLink({
  surah,
  juz,
  memorize,
  className,
  labelKey,
  showPageMeta,
}: {
  surah?: number;
  juz?: number;
  memorize?: boolean;
  className?: string;
  labelKey: string;
  /** Also render "Page N of TOTAL · {edition}" for the current print. */
  showPageMeta?: boolean;
}) {
  const t = useT();
  const locale = useUiLocale();
  const [edition, setEdition] = useState<MushafEditionId>('madani-1405');
  useEffect(() => { setEdition(currentEdition()); }, []);
  const page = surah
    ? surahFirstPageForEdition(edition)[surah] ?? 1
    : juz
      ? juzFirstPageForEdition(edition)[juz] ?? 1
      : 1;
  return (
    <>
      <Link href={mushafHref({ surah, juz, memorize, edition })} className={className}>
        {t(labelKey)}
      </Link>
      {showPageMeta && (
        <span className="text-sm text-[#5b6b62]">
          {t('deep.pageMeta')
            .replace('{page}', formatNumber(page, locale))
            .replace('{total}', formatNumber(totalPagesForEdition(edition), locale))}
        </span>
      )}
    </>
  );
}
