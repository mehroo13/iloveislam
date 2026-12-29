import type { NextConfig } from "next";

// Enable optional bundle analysis by setting ANALYZE=true in the environment.
// Make the require optional so builds don't break if the devDependency isn't installed.
let withBundleAnalyzer = (c: any) => c;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const createAnalyzer = require('@next/bundle-analyzer');
  withBundleAnalyzer = createAnalyzer({ enabled: process.env.ANALYZE === 'true' });
} catch (e) {
  // package not installed; continue without analyzer
}

const nextConfig: NextConfig = {
  // Single-purpose Hifz app (2026-11-21 refocus): every old tool route is
  // permanently redirected to the Hifz hub. The old route folders stay in
  // the repo (app/quran/lib.ts is shared by the Hifz pages) but no old tool
  // URL can ever be served again — redirects run before routing.
  //
  // Retargets (SEO 2026-12-25, from verified Search Console demand):
  // where a live page genuinely matches the old URL's topic, the blanket
  // /hifz redirect was a mismatch, so those URLs now land on the match:
  //   /kids (+ subpaths) -> /guides/quran-for-kids (11 clicks/304 imp)
  //   /quran             -> / (the homepage is the Quran reader/coach)
  //   /faq               -> /guides
  //   /install           -> /features
  // Subpaths of /quran, /faq and /install keep the retired /hifz rule.
  // Five blog articles are restored at their original URLs (see
  // app/blog/articles.ts); /blog and every non-restored /blog/* URL go
  // to /guides, the closest live equivalent.
  // /qibla (520 impressions, position ~50.8) is NOT restored and NOT
  // retargeted: there is no live equivalent, and a qibla tool's
  // accuracy/maintenance is the owner's decision, still pending. It
  // keeps the /hifz redirect — a known mismatch, documented here and in
  // app/blog/articles.ts, until he decides.
  async redirects() {
    const retired = [
      'compare-religions',
      'dhikr',
      'dua',
      'dua-for-this-moment',
      'eid',
      'eid-adha',
      'hadith',
      'hajj',
      'halal-finance',
      'halal-scanner',
      'hijri',
      'inheritance',
      'kaffarah',
      'mizan',
      'mosque',
      'mosque-finder',
      'names',
      'names-finder',
      'night',
      'prayer-times',
      'qibla',
      'ramadan',
      'sadaqah',
      'travel',
      'will',
      'zakat',
    ];
    // Retired routes whose subpaths still go to /hifz even though the
    // exact URL was retargeted above.
    const retiredSubpathsOnly = ['faq', 'install', 'quran'];
    // The five restored blog slugs — keep in sync with
    // app/blog/articles.ts (tests/seo-technical.test.mjs checks both).
    const restoredBlogSlugs = [
      'islamic-new-year-2026-muharram',
      'dua-before-sleeping-night-adhkar',
      'halal-food-ingredients-complete-guide',
      'islamic-inheritance-mirath-rules',
      'night-recitation-quran-before-sleep',
    ];
    const rules: { source: string; destination: string; permanent: boolean }[] = [
      // Retired voice-search page (SEO 2026-12-25): the route renders
      // null and client-redirects, inheriting the homepage title/
      // canonical with index,follow — an indexable empty duplicate of
      // home. A permanent server redirect is the honest signal. The
      // page component stays for the Capacitor bundle (redirects()
      // does not run in the static export).
      { source: '/hifz/voice-search', destination: '/hifz/search', permanent: true },
      // Topic-matched retargets (see the comment above redirects()).
      { source: '/kids', destination: '/guides/quran-for-kids', permanent: true },
      { source: '/kids/:path*', destination: '/guides/quran-for-kids', permanent: true },
      { source: '/quran', destination: '/', permanent: true },
      { source: '/faq', destination: '/guides', permanent: true },
      { source: '/install', destination: '/features', permanent: true },
      // Blog: the index and every non-restored article go to /guides.
      // The negative lookahead keeps the five restored slugs (exact
      // match only) serving their articles; anything else under /blog,
      // including subpaths of a restored slug, redirects to /guides.
      // Paths with a file extension are excluded: the article
      // illustrations live in public/blog/*.jpg (also the OG images),
      // and redirects run before the filesystem, so without this the
      // images themselves would redirect to /guides.
      { source: '/blog', destination: '/guides', permanent: true },
      {
        source: `/blog/:slug((?!(?:${restoredBlogSlugs.join('|')})$)(?!.*\\.[a-z0-9]+$).+)`,
        destination: '/guides',
        permanent: true,
      },
    ];
    for (const route of retired) {
      rules.push({ source: `/${route}`, destination: '/hifz', permanent: true });
      rules.push({ source: `/${route}/:path*`, destination: '/hifz', permanent: true });
    }
    for (const route of retiredSubpathsOnly) {
      rules.push({ source: `/${route}/:path*`, destination: '/hifz', permanent: true });
    }
    return rules;
  },
  async headers() {
    return [
      {
        // The service worker script itself must never be served from a
        // stale HTTP cache: the browser only installs a new worker when
        // /sw.js bytes change, so a cached copy would hide every update
        // (and every cache purge) from phones. No-cache, always revalidate.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        ],
      },
      {
        source: '/optimized/:all*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/_next/static/:all*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        // Speed audit 2026-12-29: public/ assets were served
        // max-age=0, must-revalidate, so every repeat visit
        // revalidated every font (5 preloads, ~480 KB) and the
        // 2.3 MB Silero VAD model. Fonts and the pinned VAD model
        // change only with a new filename/version query, so 30
        // days fresh + long stale-while-revalidate is safe (a
        // replaced file still refreshes in the background, never
        // immutable-stale). Website only: headers() does not run
        // in the Capacitor static export, Android untouched.
        source: '/fonts/:all*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=31536000' },
        ],
      },
      {
        source: '/vad/:all*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=31536000' },
        ],
      },
      {
        // Similar-verses dataset (1.7 MB): rebuilt only when the
        // canonical text tooling reruns; a week fresh is safe.
        source: '/mutashabihat.json',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' },
        ],
      },
      {
        // Security and SEO headers for all pages
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' },
          // Content-Signal (SEO audit 2026-11-30, finding A4): states
          // the AI-use policy for crawlers. search=yes and ai-input=yes
          // match the current robots posture (everything allowed).
          // ai-train is DELIBERATELY omitted — the owner has not decided
          // the training policy, and no value may be assumed. Do not add
          // ai-train=yes/no here without his decision.
          { key: 'Content-Signal', value: 'search=yes, ai-input=yes' },
          // Content-Security-Policy (SEO audit 2026-11-30, finding T9).
          // CONSERVATIVE on purpose — it must not break the mic, audio
          // or fonts, so it permits every host the app is known to load
          // and keeps 'unsafe-inline' (the root layout's pre-paint theme/
          // language script, the JSON-LD blocks and Next's own inline
          // scripts all need it). Host inventory, verified 2026-11-30
          // from the repo (grep over app/ + node_modules/@tilawa/core):
          //   self — app, fonts (/fonts), OG image, service worker
          //   api.quran.com — Quran text/translation/tafsir (server-side
          //     via the /api/quran proxy; listed so a direct call works)
          //   cdn.jsdelivr.net — Khattab translation text (open dataset)
          //   verses.quran.com (+ *.quran.com) — reciter + word audio
          //   tilawa.dev — Tilawa on-device model + WASM runtime
          //     (assetBase https://tilawa.dev/v1/; 'wasm-unsafe-eval'
          //     lets the WASM compile)
          //   *.supabase.co — optional account auth + cloud backup
          //     (project host comes from NEXT_PUBLIC_SUPABASE_URL)
          //   googletagmanager.com / google-analytics.com — GA, only
          //     after cookie consent (CMPConsent)
          //   pagead2.googlesyndication.com + googleads/tpc hosts —
          //     AdSense loader (no ad units placed yet; allowed so ads
          //     keep working when the owner adds them)
          //   ep1.adtrafficquality.google — Google Ads quality (sodar)
          //     calls; connect-src only (2026-12-01: live verification
          //     proved the CSP blocked these four hosts' fetches).
          //   ep2.adtrafficquality.google — the sodar2.js script itself
          //     (script-src) + its calls (connect-src, added
          //     proactively — same host family as ep1); doubleclick +
          //     tpc in script-src so the AdSense loader can load its
          //     scripts; pagead2 in img-src for the gen_204 beacons.
          //     Second round 2026-12-01, after the Accept path proved
          //     script-src/img-src blocks. No wildcard anywhere.
          //   frame-src adds ep2 + www.google.com (third round
          //     2026-12-01): once sodar2.js loaded it framed those two
          //     origins on every page — proven by live verification.
          //   img-src adds ep1 (fourth round 2026-12-01): the sodar
          //     image beacon (ep1/pagead/sodar) is an <img> load, 1
          //     violation per page on the Accept path.
          //   img-src adds tpc + googleads (2026-12-03, SEO/privacy
          //     audit Part D): both hosts were proven blocked live by
          //     in-page image probes — the first ad would render
          //     broken/blank without them. Same round, consented-session
          //     probe: gtag's image beacon (googletagmanager.com/a?...)
          //     is also img-src-blocked on every Accept (audit
          //     follow-up d, now proven) — same directive, same fix.
          //   formspree.io — contact form posts
          // NOT YET LIVE-VERIFIED: this policy has not been exercised
          // against a running app (mic recitation, audio playback,
          // fonts, consent flows). Verify live after deploy; if
          // anything is blocked, add the missing host here — do not
          // widen to a wildcard.
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://tilawa.dev https://www.googletagmanager.com https://pagead2.googlesyndication.com https://ep2.adtrafficquality.google https://googleads.g.doubleclick.net https://tpc.googlesyndication.com",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https://pagead2.googlesyndication.com https://ep1.adtrafficquality.google https://tpc.googlesyndication.com https://googleads.g.doubleclick.net https://www.googletagmanager.com",
              "font-src 'self' data: https://verses.quran.foundation",
              "connect-src 'self' https://verses.quran.foundation https://api.alquran.cloud https://api.quran.com https://*.quran.com https://cdn.jsdelivr.net https://tilawa.dev https://*.supabase.co https://www.googletagmanager.com https://www.google-analytics.com https://formspree.io https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com",
              "media-src 'self' blob: https://*.quran.com https://cdn.jsdelivr.net",
              "worker-src 'self' blob:",
              "frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://ep2.adtrafficquality.google https://www.google.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self' https://formspree.io",
              "frame-ancestors 'self'",
              'upgrade-insecure-requests',
            ].join('; '),
          },
        ],
      },
    ];
  },
  // Trailing slash consistency — no trailing slashes
  trailingSlash: false,
};

export default withBundleAnalyzer(nextConfig as any);
