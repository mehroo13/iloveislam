// app/hifz/components/LocalizedText.tsx — v1.24: tiny client islands
// for server-component pages whose visible chrome must follow the
// interface language (headings, links, meta lines with placeholders).
'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatNumber, useT, useUiLocale } from '../lib/i18n';

/** Inline translated text; {n} is locale-formatted when n is given. */
export function T({ k, n }: { k: string; n?: number }) {
  const t = useT();
  const locale = useUiLocale();
  const s = t(k);
  return <>{n === undefined ? s : s.replace('{n}', formatNumber(n, locale))}</>;
}

/** Translated link label. */
export function TLink({
  k,
  href,
  className,
  n,
}: {
  k: string;
  href: string;
  className?: string;
  n?: number;
}) {
  return (
    <Link href={href} className={className}>
      <T k={k} n={n} />
    </Link>
  );
}

/** Surah meta line: meaning · N ayahs · revelation, all localized.
 *  Meaning/revelation come from keys when present, else the stored
 *  English data value (surah meanings are content data). */
export function SurahMeta({
  meaning,
  ayahCount,
  revelation,
  className,
}: {
  meaning: string;
  ayahCount: number;
  revelation: string;
  className?: string;
}) {
  const t = useT();
  const locale = useUiLocale();
  const revKey = revelation === 'Makki' ? 'surah.makki' : revelation === 'Madani' ? 'surah.madani' : null;
  return (
    <p className={className}>
      {meaning} · {t('surah.ayahCount').replace('{n}', formatNumber(ayahCount, locale))}
      {revKey ? ` · ${t(revKey)}` : ''}
    </p>
  );
}

export function THeading({
  k,
  id,
  className,
  level = 2,
  children,
}: {
  k?: string;
  id?: string;
  className?: string;
  level?: 1 | 2 | 3;
  children?: ReactNode;
}) {
  const Tag = (`h${level}`) as 'h1' | 'h2' | 'h3';
  return (
    <Tag id={id} className={className}>
      {k ? <T k={k} /> : children}
    </Tag>
  );
}

/** Translated text with {name}/{n} placeholders (prev/next surah links). */
export function TNamed({ k, name, n }: { k: string; name?: string; n?: number }) {
  const t = useT();
  const locale = useUiLocale();
  let s = t(k);
  if (name !== undefined) s = s.replace('{name}', name);
  if (n !== undefined) s = s.replace('{n}', formatNumber(n, locale));
  return <>{s}</>;
}

/** Juz page meta: N ayahs · M surah(s) · Part N of 30. */
export function JuzMeta({ ayahs, surahs, part, className }: { ayahs: number; surahs: number; part: number; className?: string }) {
  const t = useT();
  const locale = useUiLocale();
  const s = t('juz.meta')
    .replace('{ayahs}', formatNumber(ayahs, locale))
    .replace('{surahs}', formatNumber(surahs, locale))
    .replace('{part}', formatNumber(part, locale));
  return <p className={className}>{s}</p>;
}

/** Segment range: all N ayahs / ayah N / ayahs A–B. */
export function SegmentRange({ from, to, total }: { from: number; to: number; total: number }) {
  const t = useT();
  const locale = useUiLocale();
  if (from === 1 && to === total)
    return <>{t('juz.rangeAll').replace('{n}', formatNumber(total, locale))}</>;
  if (from === to) return <>{t('juz.rangeOne').replace('{n}', formatNumber(from, locale))}</>;
  return (
    <>
      {t('juz.rangeMany')
        .replace('{from}', formatNumber(from, locale))
        .replace('{to}', formatNumber(to, locale))}
    </>
  );
}

export function JuzRunsFrom({ n, fromName, fromRef, toName, toRef }: { n: number; fromName: string; fromRef: string; toName: string; toRef: string }) {
  const t = useT();
  const locale = useUiLocale();
  return (
    <>
      {t('juz.runsFrom')
        .replace('{n}', formatNumber(n, locale))
        .replace('{fromName}', fromName)
        .replace('{fromRef}', fromRef)
        .replace('{toName}', toName)
        .replace('{toRef}', toRef)}
    </>
  );
}

/** Nav landmark with localized aria-label (server pages). */
export function TNav({ k, className, children }: { k: string; className?: string; children: ReactNode }) {
  const t = useT();
  return (
    <nav aria-label={t(k)} className={className}>
      {children}
    </nav>
  );
}

export function GuideLabel({index,title,description}:{index:number;title:string;description?:string}){
 const t=useT(),locale=useUiLocale();
 if(locale==='en')return <>{description??title}</>;
 return <>{description?t('deep.original'):t('deep.guideTitles').split('/')[index]??title}</>;
}
