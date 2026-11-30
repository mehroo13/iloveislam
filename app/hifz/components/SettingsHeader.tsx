// app/hifz/components/SettingsHeader.tsx — Settings top bar, Tarteel-style:
// back arrow in a circle (start side) + bold screen title (end side).
// No breadcrumb, no big heading + description. Client component only so
// the title follows the interface language; the pages stay server
// components (metadata lives there).
//
// Back is always a FIXED destination, never router.back(): the browser
// history back looped Settings -> Account -> Settings (the user came
// from the Account page, so "back" returned there instead of Home).
// The main Settings page goes to the Features menu (the reader with
// the Dashboard open, "/?dashboard=1"); detail screens pass
// backHref="/hifz/settings". The button itself is BackToReader, so a
// panel open in SettingsClient unwinds one level first (registered
// handler — see HifzShared); detail screens register no handler, so
// their back stays the fixed backHref.

'use client';

import { BackToReader } from './HifzShared';
import { useT } from '../lib/i18n';

export default function SettingsHeader({ title, backHref }: { title?: string; backHref?: string }) {
  const t = useT();
  const label = title ?? t('set.title');
  // No backHref = the main Settings page: back goes to the Features menu.
  return (
    <div className="flex items-center justify-between">
      <BackToReader href={backHref} />
      <h1 className="text-xl font-bold text-[#111827]">{label}</h1>
    </div>
  );
}
