// app/components/ReaderFontPreloads.tsx — Arabic font preloads for
// reader routes only (speed audit 2026-12-29).
//
// These five preloads used to live in the root layout, so EVERY
// route — Features, guides, blog, privacy — downloaded ~480 KB of
// Arabic fonts before first paint, even though only reader/coach
// screens render Mushaf text. On /features the fonts were 64% of
// the whole cold transfer. They now render only on the home reader
// (app/page.tsx) and /hifz/* (app/hifz/layout.tsx); other routes
// still get the same fonts on demand via @font-face unicode-range
// if they render Arabic. No visual change anywhere.
//
// Priority: UthmanicHafs + sura-names paint the default Madani
// Mushaf first screen, so they keep default (high) priority.
// Scheherazade / Amiri (ayah + translation views) and the Indo-Pak
// Nastaleeq (only when that edition is chosen) are fetchPriority
// low so they never compete with JS/CSS/first-paint fonts on a
// slow connection; they still arrive well before those views open.
export default function ReaderFontPreloads() {
  return (
    <>
      <link rel="preload" href="/fonts/uthmanic-hafs.woff2?v=20261220" as="font" type="font/woff2" crossOrigin="anonymous" />
      <link rel="preload" href="/fonts/sura-names.woff2?v=20261220" as="font" type="font/woff2" crossOrigin="anonymous" />
      <link rel="preload" href="/fonts/scheherazade-new-arabic-400.woff2?v=20261220" as="font" type="font/woff2" crossOrigin="anonymous" fetchPriority="low" />
      <link rel="preload" href="/fonts/amiri-arabic-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous" fetchPriority="low" />
      <link rel="preload" href="/fonts/indopak-nastaleeq.woff2?v=20261220" as="font" type="font/woff2" crossOrigin="anonymous" fetchPriority="low" />
    </>
  );
}
