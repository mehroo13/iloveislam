'use client';

// app/features/FeaturesNav.tsx — top tab nav for /features. Client
// component only so the labels follow the interface language (the
// page itself stays a server component for metadata); the directory
// below already translated, this nav used to stay English.
import Link from 'next/link';
import { useT } from '../hifz/lib/i18n';

export default function FeaturesNav() {
  const t = useT();
  return (
    <nav aria-label={t('feat.title')} className="flex items-center gap-5 border-b border-hairline pb-1">
      <Link href="/?dashboard=1" prefetch={false} className="flex min-h-[48px] items-center text-[15px] font-medium text-muted">
        {t('rb.dash.tabDashboard')}
      </Link>
      <Link href="/features" aria-current="page" className="flex min-h-[48px] items-center border-b-2 border-current text-[15px] font-bold" style={{ color: 'var(--t-accent-text)' }}>
        {t('feat.tab')}
      </Link>
      <Link href="/hifz/goals" prefetch={false} className="flex min-h-[48px] items-center text-[15px] font-medium text-muted">
        {t('rb.dash.tabGoals')}
      </Link>
    </nav>
  );
}
