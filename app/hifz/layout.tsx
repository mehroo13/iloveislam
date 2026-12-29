// app/hifz/layout.tsx — hub wrapper. Shared treatment for /hifz/*:
// emerald-wash gradient pages (v1.9 colour system),
// centred reading column, skippable onboarding, theme + language
// application (see AppShell / lib/i18n). There is no bottom tab bar
// and no floating mode pill in this shell: Tarteel has neither — mode
// switching lives in the reader (bottom bar + mic orb), and the
// reader's hamburger drawer carries the navigation for the
// destinations the old tabs used to serve (drawer worker's scope).
import type { Metadata } from 'next';
import { Onboarding, ThemeApplier } from './components/AppShell';
import SyncWatcher from './components/SyncWatcher';
import ReaderFontPreloads from '../components/ReaderFontPreloads';

export const metadata: Metadata = {
  metadataBase: new URL('https://www.iloveislam.life'),
};

// Runs before first paint: apply the saved theme + language straight from
// localStorage so a returning user never flashes the light LTR default.
// Same logic as lib/i18n syncPrefsFromStorage, duplicated here on purpose
// — React hasn't hydrated yet when this runs. No CSP header blocks inline
// scripts on this site (next.config.ts sets no Content-Security-Policy).
const PREFS_SCRIPT = `(function(){try{var s=JSON.parse(localStorage.getItem('ili_hifz_settings_v1')||'null');var th=s?s.theme:null;var d=null;try{d=JSON.parse(localStorage.getItem('ili_display_v1')||'null')}catch(e){}if(d){var sk=d.theme==='high-contrast'?'contrast':d.theme;var bases={emerald:'dark',medina:'light',parchment:'sepia',midnight:'dark',amoled:'dark',contrast:'light',system:'auto'};if(sk==='original'||Object.prototype.hasOwnProperty.call(bases,sk)){document.documentElement.dataset.iliSkin=sk;if(bases[sk])th=bases[sk];else if(d.before)th=d.before;}var perf=d.perf;if(perf!=='smooth'&&perf!=='battery'&&perf!=='light'){perf='smooth';try{if(navigator.connection&&navigator.connection.saveData)perf='battery';else if((navigator.deviceMemory||8)<=2||(navigator.hardwareConcurrency||8)<=2)perf='light'}catch(e){}}document.documentElement.dataset.iliPerf=perf;if(d.hand==='left'||d.hand==='right')document.documentElement.dataset.iliHand=d.hand;if(d.reduceMotion||perf==='battery'||perf==='light')document.documentElement.setAttribute('data-ili-reduce','');}if(th==='auto'){try{th=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch(e){th='light'}}if(th==='dark'||th==='sepia'){document.documentElement.setAttribute('data-theme',th)}var tc=th==='dark'?'#071410':th==='sepia'?'#F3E7CB':'#EAF4EC';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',tc);var lang=s&&s.language;if(lang){document.documentElement.lang=lang;document.documentElement.dir=(lang==='ar'||lang==='ur')?'rtl':'ltr'}}catch(e){}})();`;

export default function HifzLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen text-[#1C2420]" style={{ background: 'var(--page-grad)' }}>
      <ReaderFontPreloads />
      <script dangerouslySetInnerHTML={{ __html: PREFS_SCRIPT }} />
      <ThemeApplier />
      <SyncWatcher />
      <Onboarding />
      {children}
    </div>
  );
}
