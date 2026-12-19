// tests/banner-reserve.test.mjs — v1.12 banner-overlap guard.
//
// Bug (Mehran's phone): the gift overlay's fixed "START LEARNING
// NOW" action area sat under the native AdMob test banner. Root
// cause class: a bottom-anchored element that pads for the gesture
// bar (safe-area-inset-bottom) but not for the banner reserve
// (--ili-ad-banner-h, set by AdBanner.tsx; 0px on the website, and
// added ON TOP of the safe-area inset because the plugin adds the
// gesture inset itself). The audit found the same gap in the
// mistakes sheet, the reader tafsir sheet, the cookie-consent
// banner, the practice shell and the mushaf-reader scroll end.
//
// These source-level assertions keep the contract: every fixed /
// absolute bottom bar or bottom sheet in app/ must reserve banner
// height (directly via the var, or via the safe-pb-* / safe-bottom-*
// / sheet-panel utilities that embed it). They scan class strings,
// not layout, so they stay robust to restyling — a genuinely
// decorative bottom-0 element with no tappable content would need
// an explicit exemption entry below, with the reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

function tsxFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const RESERVE = /--ili-ad-banner-h|safe-pb-\d+|safe-bottom-\d+|sheet-panel/;
// Files whose bottom-anchored element is exempt, with the reason:
// - Immersive.tsx: the hint only shows in immersive reading, where
//   AdBanner hides the native banner (reserve is kept, but nothing
//   is painted over the hint).
const EXEMPT = new Map([
  ['app/hifz/components/Immersive.tsx', 'banner hidden in immersive'],
]);

test('guard: every fixed/absolute bottom bar reserves banner height', () => {
  const offenders = [];
  for (const file of tsxFiles(join(repoRoot, 'app'))) {
    const rel = relative(repoRoot, file);
    if (EXEMPT.has(rel)) continue;
    const src = readFileSync(file, 'utf8');
    // className strings (plain or template) only — comments and
    // prose mentioning a class must not count either way.
    const classStrings = src.match(/className=(?:"[^"]*"|\{`[^`]*`\})/g) ?? [];
    const bottomAnchored = classStrings.some(
      (c) =>
        (/\bfixed\b/.test(c) && /\bbottom-0\b/.test(c)) ||
        (/\babsolute\b/.test(c) && /\binset-x-0\b/.test(c) && /\bbottom-0\b/.test(c)) ||
        // Full-screen sheet backdrop (panel pinned to the bottom).
        // Bare items-end is also chart-row alignment — not a sheet.
        (/\binset-0\b/.test(c) && /\bitems-end\b/.test(c)),
    );
    if (bottomAnchored && !RESERVE.test(src)) offenders.push(rel);
  }
  assert.deepEqual(
    offenders,
    [],
    `bottom-anchored UI without banner reserve: ${offenders.join(', ')}`,
  );
});

test('guard: no paddingBottom clears the gesture bar but not the banner', () => {
  const offenders = [];
  for (const file of tsxFiles(join(repoRoot, 'app'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/paddingBottom:\s*\n?\s*'([^']*)'/g)) {
      if (m[1].includes('safe-area-inset-bottom') && !m[1].includes('--ili-ad-banner-h')) {
        offenders.push(`${relative(repoRoot, file)}: ${m[1]}`);
      }
    }
  }
  assert.deepEqual(offenders, [], offenders.join('\n'));
});

test('gift overlay: CTA and scroll end both clear the reserve', () => {
  const src = read('app/hifz/components/ReaderGift.tsx');
  assert.match(
    src,
    /paddingBottom:\s*\n?\s*'calc\(14px \+ env\(safe-area-inset-bottom, 0px\) \+ var\(--ili-ad-banner-h, 0px\)\)'/,
    'gift CTA padding must add the banner reserve',
  );
  assert.match(
    src,
    /paddingBottom: 'calc\(150px \+ var\(--ili-ad-banner-h, 0px\)\)'/,
    'gift scroll padding must grow with the raised CTA',
  );
});

test('audited gaps stay fixed', () => {
  assert.match(
    read('app/hifz/components/ReaderMistakes.tsx'),
    /paddingBottom:\s*\n?\s*'calc\(env\(safe-area-inset-bottom, 0px\) \+ var\(--ili-ad-banner-h, 0px\)\)'/,
    'mistakes sheet',
  );
  assert.match(
    read('app/components/CMPConsent.tsx'),
    /calc\(0\.75rem \+ env\(safe-area-inset-bottom, 0px\) \+ var\(--ili-ad-banner-h, 0px\)\)/,
    'cookie consent banner',
  );
  assert.match(
    read('app/hifz/components/PracticeClient.tsx'),
    /paddingBottom: 'calc\(7rem \+ var\(--ili-ad-banner-h, 0px\)\)'/,
    'practice shell scroll end',
  );
  assert.match(
    read('app/hifz/components/MushafReader.tsx'),
    /className="safe-pb-24 [^"]*"/,
    'mushaf reader scroll end',
  );
  // Reader tafsir sheet: v1.35 dedicated TafsirCompare view; its
  // scroller reserves safe-area + banner height.
  const reader = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(reader.indexOf('<TafsirCompare') > 0, 'tafsir sheet present');
  assert.match(
    read('app/hifz/components/TafsirCompare.tsx'),
    /safe-area-inset-bottom[\s\S]{0,80}--ili-ad-banner-h/,
    'tafsir sheet panel must reserve banner height',
  );
});

test('website cookie consent never runs in the packaged app', () => {
  // Audit 2026-12-19: CMPConsent was not gated out of Capacitor, so
  // the app showed "cookies for advertising (Google AdSense)" and
  // Accept loaded AdSense + GA in the WebView. App ads are AdMob/UMP
  // (privacy §7); the gate must stay before any show/load path.
  const src = read('app/components/CMPConsent.tsx');
  assert.match(src, /import \{ isCapacitorApp \} from '\.\.\/hifz\/lib\/mic-state'/);
  const gate = src.indexOf('if (isCapacitorApp()) return;');
  assert.ok(gate > 0, 'native gate present');
  assert.ok(gate < src.indexOf('setShowBanner(true)'), 'gate before banner can show');
  assert.ok(gate < src.indexOf('loadAds();'), 'gate before AdSense can load');
});
