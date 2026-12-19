// app/hifz/components/PageHeader.tsx — v1.24: translated standalone
// page header (h1 + intro) for server-component pages, following the
// DiagnosticsHeader pattern. The page keeps its metadata export; the
// visible heading/intro follow the interface language.
'use client';

import { useT } from '../lib/i18n';

export default function PageHeader({
  titleKey,
  introKey,
  titleClassName = 'page-title text-3xl font-bold tracking-tight text-[#102E26] sm:text-4xl',
  introClassName = 'mt-2 text-sm leading-relaxed text-[#5b6b62] sm:text-base',
  headerClassName = 'mt-4',
}: {
  titleKey: string;
  introKey?: string;
  titleClassName?: string;
  introClassName?: string;
  headerClassName?: string;
}) {
  const t = useT();
  return (
    <header className={headerClassName}>
      <h1 className={titleClassName}>{t(titleKey)}</h1>
      {introKey ? <p className={introClassName}>{t(introKey)}</p> : null}
    </header>
  );
}
