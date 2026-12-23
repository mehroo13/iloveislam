'use client';

// app/components/LocaleSync.tsx — v1.24: apply the saved interface
// language on EVERY route (root layout), including deep links and
// standalone pages outside /hifz/* (about/privacy/guides/…). Before
// this, only ReaderScreen (/) and the /hifz shell synced prefs, so a
// deep route could paint English chrome. useSyncUiPrefs also releases
// the pre-paint locale hold (data-locale-pending) once React has the
// saved language, so English static HTML never flashes.
import { useEffect } from 'react';
import { useSyncUiPrefs, useT } from '../hifz/lib/i18n';
import { applyDisplayFromStorage } from '../hifz/lib/display-apply';

export default function LocaleSync() {
  useSyncUiPrefs();
  useEffect(() => { applyDisplayFromStorage(); }, []);
  return null;
}

export function SkipLink() {
  const t = useT();
  return (
    <a href="#main-content" onClick={e=>{
        const target=document.querySelector<HTMLElement>('#main-content,main:not([inert]),[role=main]');
        if(target){e.preventDefault();if(!target.hasAttribute('tabindex'))target.tabIndex=-1;target.focus({preventScroll:true});}
      }} className="sr-only-focusable absolute top-2 left-2 z-50 bg-white text-sm px-3 py-2 rounded-md shadow">
      {t('common.skipToContent')}
    </a>
  );
}
