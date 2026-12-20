import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import CMPConsent from './components/CMPConsent';
import PWAProvider from './components/PWAProvider';
import CapacitorBackHandler from './hifz/components/CapacitorBackHandler';
import AdBanner from './hifz/components/AdBanner';
import { ReaderAdSlot } from './components/AdSlot';
import LocaleSync, { SkipLink } from './components/LocaleSync';
import './globals.css';
import ScrollRestorer from './ScrollRestorer';
import InstallPrompt from './components/InstallPrompt';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  /* v1.7 (item 37/G9): viewport-fit=cover so env(safe-area-inset-*)
     is live in the WebView — EdgeToEdge is on in MainActivity and
     content draws under the status/gesture bars. The themeColor
     here is only the first-paint value; reader-theme.ts
     (applyThemeColor) and the pre-paint script in app/hifz/layout.tsx
     keep the meta in step with the resolved light/dark/sepia theme. */
  viewportFit: 'cover',
  themeColor: '#102E26',
};

export const SITE_TITLE = 'I Love Islam — Memorise the Quran with AI';
export const SITE_DESCRIPTION =
  'Free AI Quran memorisation coach: recite aloud and get instant word-by-word feedback. Memorise all 114 surahs and 30 juz with 7-day and 30-day hifz plans. Everything works as a guest with no sign-up; an optional account adds cloud backup and sync.';

export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  metadataBase: new URL('https://www.iloveislam.life'),
  keywords: [
    'memorise quran',
    'hifz',
    'quran memorisation',
    'AI recitation coach',
    'quran mistake detection',
    'surah al-mulk',
    'juz amma',
    'ayat al-kursi',
    'quran test mode',
    'voice search quran',
  ],
  authors: [{ name: 'I Love Islam', url: 'https://www.iloveislam.life' }],
  robots: { index: true, follow: true },
  alternates: {
    canonical: 'https://www.iloveislam.life',
    // Hreflang (SEO audit 2026-11-30, finding T10): the 13 UI locales
    // (en, ar, ur, fr, id, ms, ru, hi, tr, es, de, ha, pt — see SUPPORTED_LOCALES in
    // app/hifz/lib/i18n.ts) are client-side only: one URL per page, no
    // locale-specific URLs exist, so inventing per-locale hreflang
    // URLs would be false. The only honest alternates are the page
    // itself (en, the content language) and x-default.
    languages: {
      en: 'https://www.iloveislam.life',
      'x-default': 'https://www.iloveislam.life',
    },
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: 'https://www.iloveislam.life',
    siteName: 'I Love Islam',
    locale: 'en_US',
    type: 'website',
    images: [
      {
        url: '/optimized/og-image.webp',
        width: 1200,
        height: 630,
        alt: 'I Love Islam — Memorise the Quran with an AI Recitation Coach',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/optimized/og-image.webp'],
  },
  icons: {
    icon: '/favicon.png',
    apple: '/apple-touch-icon.png',
  },
  manifest: '/manifest.json',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" translate="no" className="h-full antialiased">
      <head>
        {/* Never let the browser machine-translate this app: it manages
            its own languages (13 UI locales + its own Quran translation
            picker), and Chrome was turning a picked Urdu translation
            back into English. translate="no" on <html> + this meta is
            the mechanism Chrome honours. The inline script below only
            sets lang/dir from the saved UI language — it never touches
            translate, so this attribute stays put. */}
        <meta name="google" content="notranslate" />
        <link rel="preload" href="/optimized/og-image.webp" as="image" />
        {/* Preload the two Arabic text fonts (2026-11-29 WebKit
            follow-up, item e): Scheherazade New renders the
            Indo-Pak text, Amiri the Madani (Uthmani) text — both
            are font-display: swap, so on a cold cache the fallback
            serif paints first and the swap shifts line heights.
            crossorigin is required: @font-face fetches are CORS,
            and without it the preload is ignored and the font is
            fetched twice. */}
        <link rel="preload" href="/fonts/scheherazade-new-arabic-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/amiri-arabic-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />

        {/* Runs before first paint: apply the saved theme + language straight
            from localStorage so a returning user never flashes the light LTR
            default. Same script as app/hifz/layout.tsx (the hifz layout
            keeps its own copy for /hifz/*); this one covers the homepage and
            every other route. The CSP in next.config.ts allows
            'unsafe-inline' scripts, so this inline script is not
            blocked by it. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=JSON.parse(localStorage.getItem('ili_hifz_settings_v1')||'null');var th=s?s.theme:null;var d=null;try{d=JSON.parse(localStorage.getItem('ili_display_v1')||'null')}catch(e){}if(d){var sk=d.theme==='high-contrast'?'contrast':d.theme;var bases={emerald:'dark',medina:'light',parchment:'sepia',midnight:'dark',amoled:'dark',contrast:'light',system:'auto'};if(sk==='original'||Object.prototype.hasOwnProperty.call(bases,sk)){document.documentElement.dataset.iliSkin=sk;if(bases[sk])th=bases[sk];else if(d.before)th=d.before;}var perf=d.perf;if(perf!=='smooth'&&perf!=='battery'&&perf!=='light'){perf='smooth';try{if(navigator.connection&&navigator.connection.saveData)perf='battery';else if((navigator.deviceMemory||8)<=2||(navigator.hardwareConcurrency||8)<=2)perf='light'}catch(e){}}document.documentElement.dataset.iliPerf=perf;if(d.hand==='left'||d.hand==='right')document.documentElement.dataset.iliHand=d.hand;if(d.reduceMotion||perf==='battery'||perf==='light')document.documentElement.setAttribute('data-ili-reduce','');}if(th==='auto'){try{th=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch(e){th='light'}}if(th==='dark'||th==='sepia'){document.documentElement.setAttribute('data-theme',th)}var lang=s&&s.language;if(lang){document.documentElement.lang=lang;document.documentElement.dir=(lang==='ar'||lang==='ur')?'rtl':'ltr';if(lang!=='en'){document.documentElement.dataset.localePending='1';setTimeout(function(){delete document.documentElement.dataset.localePending},2500)}}}catch(e){}})();`,
          }}
        />

        {/* CAPACITOR v1.3 (2026-12-09): cold-load / refresh / deep-link
            safety net. Capacitor's local server answers every
            extensionless path (/hifz/recite, /hifz/test, …) with the
            home page (index.html) — there is no server-side routing in
            the packaged app. The real page lives at <path>.html in the
            bundle, so a cold load of a feature URL must go there or
            the user lands on home. This runs before first paint and
            only fires for extensionless non-root paths; '/' and any
            path whose last segment has a '.' (.html, .txt, assets)
            are untouched. Query + hash are preserved, and replace()
            keeps the extensionless URL out of Back history. In-app
            taps never trigger this — they are soft navigations. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(!(window.Capacitor||window.location.origin==='https://localhost'))return;var p=window.location.pathname;if(p==='/')return;var last=p.split('/').pop();if(last.indexOf('.')!==-1)return;window.location.replace(p+'.html'+window.location.search+window.location.hash);}catch(e){}})();`,
          }}
        />

        {/* Apple PWA meta tags */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="I Love Islam" />
        <link rel="preload" href="/fonts/uthmanic-hafs.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/indopak-nastaleeq.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/sura-names.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <meta name="mobile-web-app-capable" content="yes" />

        {/* Hreflang alternates are emitted by metadata.alternates.languages
            above (en + x-default only — see the comment there). No
            hardcoded duplicates here. */}

        {/* Google AdSense site verification + ad code (2026-12-20):
            meta tag and script must be in the served HTML head so
            Google's reviewer can verify ownership and, once approved,
            Auto ads can serve. Consent Mode defaults to denied;
            CMPConsent updates it only after the visitor accepts. */}
        <meta name="google-adsense-account" content="ca-pub-2264561932019289" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'});`,
          }}
        />
        <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2264561932019289" crossOrigin="anonymous" />
        {/* Google Analytics is loaded only after user consent via CMPConsent (client-side). */}

        {/* Structured data for site & organization */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@graph': [
                {
                  '@type': 'WebSite',
                  name: 'I Love Islam',
                  url: 'https://www.iloveislam.life',
                  description: SITE_DESCRIPTION,
                  publisher: { '@id': '#organization' },
                },
                {
                  '@type': 'Organization',
                  '@id': '#organization',
                  name: 'I Love Islam',
                  url: 'https://www.iloveislam.life',
                  logo: {
                    '@type': 'ImageObject',
                    url: 'https://www.iloveislam.life/icon-512.png',
                    width: 512,
                    height: 512,
                  },
                  contactPoint: {
                    '@type': 'ContactPoint',
                    contactType: 'customer support',
                    email: 'contact@iloveislam.life',
                  },
                },
                {
                  '@type': 'WebApplication',
                  name: 'I Love Islam — Memorise the Quran with an AI Recitation Coach',
                  description: SITE_DESCRIPTION,
                  url: 'https://www.iloveislam.life',
                  applicationCategory: 'EducationalApplication',
                  operatingSystem: 'Web',
                  browserRequirements: 'Requires JavaScript',
                  offers: {
                    '@type': 'Offer',
                    price: '0',
                    priceCurrency: 'USD',
                  },
                  featureList: 'AI Recitation Coach with live word-by-word mistake detection, Memorization Mode with hidden verses and peeking, Test Mode, Voice Search, Hifz Plans, Streaks, Mistake Review, Activity Heatmaps, Per-Surah Strength, Juz Amma, Tafsir and Translations',
                  screenshot: 'https://www.iloveislam.life/optimized/og-image.webp',
                  author: { '@id': '#organization' },
                  publisher: { '@id': '#organization' },
                },
              ],
            }),
          }}
        />
      </head>

      <body className="min-h-full flex flex-col bg-[var(--t-page)] text-[#1C2420]">
        <SkipLink />
        <ScrollRestorer />
        <CMPConsent />
        <PWAProvider>
          <CapacitorBackHandler />
          {/* v1.9: AdMob bottom banner, packaged app only — renders
              null and fetches nothing on the website. */}
          <AdBanner />
          <ReaderAdSlot />
          {children}
          <LocaleSync />
        </PWAProvider>
              <InstallPrompt />
      </body>
    </html>
  );
}
