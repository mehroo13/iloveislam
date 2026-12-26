// tests/v116-mushaf.test.mjs — v1.16 mushaf correction regressions:
// recalibrated geometry, justification caps/centring, zoom/pan edge
// reachability (incl. RTL), QPC glyph scheme, Indo-Pak Nastaleeq
// alignment, pack metadata, edition normalisation, and source
// guards for the architecture (no CSS justify, virtualisation,
// lazy Tilawa, spacer placeholders, tap suppression).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs(
  'app/hifz/lib/mushaf-zoom.ts',
  'app/hifz/lib/kashida.ts',
  'app/hifz/lib/qpc-glyphs.ts',
  'app/hifz/lib/indopak-nastaleeq.ts',
  'app/hifz/lib/mushaf-fixed-layout.ts',
  'app/hifz/lib/mushaf-edition.ts',
  'app/hifz/lib/mushaf-packs.ts',
);
const zoom = load('app/hifz/lib/mushaf-zoom.ts');
const kashida = load('app/hifz/lib/kashida.ts');
const glyphs = load('app/hifz/lib/qpc-glyphs.ts');
const nast = load('app/hifz/lib/indopak-nastaleeq.ts');
const layout = load('app/hifz/lib/mushaf-fixed-layout.ts');
const edition = load('app/hifz/lib/mushaf-edition.ts');
const packs = load('app/hifz/lib/mushaf-packs.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

/* ---------------- geometry ---------------- */

test('specs are frozen singletons (stable identity for memo/deps)', () => {
  assert.equal(layout.mushafDesignSpec('madani-1421'), layout.mushafDesignSpec('madani-1421'));
  assert.ok(Object.isFrozen(layout.mushafDesignSpec('indopak')));
});

test('recalibrated geometry: columns, glyph sizes, rendered font px', () => {
  const expected = {
    'madani-1405': { col: 748, glyph: 0 },
    'madani-1421': { col: 748, glyph: 41.5 },
    'madani-1441': { col: 748, glyph: 44 },
    indopak: { col: 758, glyph: 0 },
    'indopak-13': { col: 688, glyph: 0 },
    'indopak-16': { col: 748, glyph: 0 },
  };
  for (const [ed, { col, glyph }] of Object.entries(expected)) {
    const spec = layout.mushafDesignSpec(ed);
    assert.equal(layout.mushafColumnWidth(spec), col, ed);
    assert.equal(spec.glyphFontSize, glyph, ed);
    assert.equal(spec.paddingX, 16, ed);
    // Rendered text font at phone widths (v1.19: v1.16 sizes
    // restored with measured justification; glyph mode renders
    // pre-justified).
    for (const w of [360, 390, 412]) {
      const rendered = spec.fontSize * zoom.fitWidthScale(w, spec.designWidth);
      assert.ok(rendered >= 16, `${ed} @${w}: ${rendered.toFixed(1)}px`);
    }
  }
});

test('short-line candidates: surah-final + opening pages only', () => {
  const verses = [
    { verse_key: '2:17', words: [{ line_number: 1, char_type_name: 'word', position: 1 }] },
    { verse_key: '2:18', words: [{ line_number: 2, char_type_name: 'word', position: 1 }] },
    { verse_key: '2:19', words: [{ line_number: 3, char_type_name: 'word', position: 1 }] },
    { verse_key: '3:1', words: [{ line_number: 6, char_type_name: 'word', position: 1 }] },
  ];
  const fixed = layout.buildFixedSlots(4, verses, 15);
  const short = layout.shortLineCandidates(fixed);
  assert.ok(!short.has(1) && !short.has(2), 'mid-surah lines never centre');
  assert.ok(short.has(3), 'last line before heading may centre');
  const opening = layout.buildFixedSlots(1, verses, 15);
  assert.ok(layout.shortLineCandidates(opening).has(1), 'opening page lines may centre');
});

/* ---------------- justification ---------------- */

test('v1.17: no artificial justification — natural width, printed-short centre only', () => {
  // The v1.16 tatweel/word-spacing fillDecision/splitShortfall API is
  // gone; alignment is the only decision left.
  assert.equal(kashida.fillDecision, undefined);
  assert.equal(kashida.splitShortfall, undefined);
  assert.equal(kashida.lineAlignment(true), 'center');
  assert.equal(kashida.lineAlignment(false), 'start');
});

/* ---------------- zoom / pan ---------------- */

test('scaledBox: both edges reachable at every zoom, never centred-oversized', () => {
  for (const availW of [360, 390, 412]) {
    for (const z of [0.5, 1, 1.5, 2, 3]) {
      const box = zoom.scaledBox(availW, 780, 1176, z);
      assert.ok(box.innerW >= box.scaledW, 'inner covers page');
      assert.ok(box.offsetX >= 0, 'left edge inside content');
      assert.ok(box.offsetX + box.scaledW <= box.innerW + 0.001, 'right edge inside content');
      if (box.scaledW > availW) {
        assert.equal(box.offsetX, zoom.ZOOM_GUTTER, 'zoomed page starts at gutter');
        assert.ok(box.innerW - availW >= box.scaledW - availW, 'max scroll reaches right edge');
      }
    }
  }
});

test('fit-page zoom shows the whole page; fit-width fills width', () => {
  const z = zoom.fitPageUserZoom(390, 574, 780, 1176);
  const box = zoom.scaledBox(390, 780, 1176, z);
  assert.ok(box.scaledH <= 574 + 1, `scaledH ${box.scaledH}`);
  assert.ok(box.scaledW <= 390, `scaledW ${box.scaledW}`);
  const w = zoom.scaledBox(390, 780, 1176, 1);
  assert.ok(Math.abs(w.scaledW - (390 - 12)) < 0.001, 'fit-width = width minus gutters');
});

test('RTL scrollLeft conversions round-trip; focal anchoring clamps', () => {
  const el = { scrollWidth: 1200, clientWidth: 390 };
  for (const fromLeft of [0, 200, 810]) {
    assert.equal(
      zoom.scrollFromLeft({ ...el, scrollLeft: zoom.scrollLeftFor(fromLeft, el, true) }, true),
      fromLeft,
    );
    assert.equal(
      zoom.scrollFromLeft({ ...el, scrollLeft: zoom.scrollLeftFor(fromLeft, el, false) }, false),
      fromLeft,
    );
  }
  const t = zoom.focalScroll(100, 200, 195, 287, 2);
  assert.equal(t.fromLeft, (100 + 195) * 2 - 195);
  assert.equal(t.top, (200 + 287) * 2 - 287);
  assert.equal(zoom.clampUserZoom(9), 3);
  assert.equal(zoom.clampUserZoom(0.1), 0.5);
});

/* ---------------- QPC glyphs ---------------- */

test('code_v2 sequential: internal spaces + offset starts are real (v1.18)', () => {
  const seq = (n, start = 0xfc41) =>
    Array.from({ length: n }, (_, i) => String.fromCodePoint(start + i));
  assert.ok(glyphs.glyphsAreSequential(seq(10)));
  // p100 4:135:1 internal space: FC41 0020 FC42.
  const codes = [String.fromCodePoint(0xfc41) + ' ' + String.fromCodePoint(0xfc42),
    String.fromCodePoint(0xfc43)];
  assert.ok(glyphs.glyphsAreSequential(codes));
  // p145 offset start (head of page omitted from the response).
  assert.ok(glyphs.glyphsAreSequential(seq(5, 0xfc4c)), 'offset start accepted');
  assert.ok(!glyphs.glyphsAreSequential([seq(3).join(''), String.fromCodePoint(0xfc50)]), 'gap rejected');
  assert.ok(!glyphs.glyphsAreSequential([...seq(3), String.fromCodePoint(0xfc41)]), 'reset rejected');
});

/* ---------------- Indo-Pak Nastaleeq ---------------- */

test('nastaleeq split merges waqf tokens; end marker splits off', () => {
  const toks = nast.splitNastaleeqVerse('بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِیْمِ ۟');
  assert.equal(toks.length, 4);
  const { word, marker } = nast.splitEndMarker(toks[3]);
  assert.ok(word.length > 0 && !word.includes(''));
  assert.ok(marker.includes(''));
  const plain = nast.splitEndMarker('الْحَمْدُ');
  assert.equal(plain.marker, '');
});

/* ---------------- packs / editions ---------------- */

test('pack sizes and CDN URLs are the documented QF ones', () => {
  assert.equal(packs.PACK_INFO['madani-1421'].fontBytes, 97_750_000);
  assert.equal(packs.PACK_INFO['madani-1441'].fontBytes, 50_880_000);
  assert.equal(
    packs.qpcFontUrl('madani-1421', 208),
    'https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p208.woff2',
  );
  assert.equal(
    packs.qpcFontUrl('madani-1441', 208),
    'https://verses.quran.foundation/fonts/quran/hafs/v4/colrv1/woff2/p208.woff2',
  );
  assert.equal(packs.DATA_CACHE_MAX_AGE_MS, 7 * 24 * 60 * 60 * 1000);
});

test('bundled Nastaleeq font present at measured size', () => {
  const p = join(repoRoot, 'public/fonts/indopak-nastaleeq.woff2');
  assert.ok(existsSync(p));
  assert.equal(statSync(p).size, 83_560);
});

test('Qudratullah 13/849 cannot resurrect; stored settings preserved', () => {
  assert.equal(edition.normalizeMushafEditionId('qudratullah-13'), 'indopak-13');
  assert.equal(edition.normalizeMushafEditionId('indopak-13-849'), 'indopak-13');
  assert.equal(edition.normalizeMushafEditionId('indopak-9'), 'indopak');
  assert.equal(edition.normalizeMushafEditionId('madani-1441'), 'madani-1441');
  assert.equal(
    edition.editionFromSettings({ mushafEdition: 'madani-1421' }, 'uthmani'),
    'madani-1421',
  );
  assert.equal(
    edition.editionFromSettings({ mushafEdition: 'indopak', mushafLinesPerPage: 13 }, 'indopak'),
    'indopak-13',
  );
});

/* ---------------- architecture source guards ---------------- */

test('no residual CSS justification anywhere', () => {
  const css = read('app/globals.css');
  assert.ok(!css.includes('text-align-last: justify'));
  assert.ok(!css.includes('text-justify: inter-character'));
  assert.ok(css.includes("font-family: 'IndoPakNastaleeq'"));
  assert.ok(!css.includes('html:has([data-mushaf-reader])'), 'no document H-scroll exception');
});

test('home reader: virtualised <=4 mounted, pinch direct-style, lazy tilawa', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('pg.page >= visiblePage - 1 && pg.page <= visiblePage + 2'),
    'mount window visible-1..+2 pre-rendered ahead (v1.20)');
  assert.ok(s.includes('data-page-placeholder'), 'exact-height placeholders');
  assert.ok(s.includes('applyDirect'), 'pinch applies style directly, no re-render per move');
  assert.ok(s.includes('suppressWordTaps'), 'zoom gestures suppress word taps');
  assert.ok(s.includes('data-mushaf-inner'), 'explicit scaled container');
  assert.ok(s.includes('data-testid="mushaf-fit"'), 'single Fit control');
  assert.ok(!s.includes('mushaf-fit-page'), 'separate Page button removed (v1.19)');
  // v1.16 P1 (mic cold-start): idle warm replaces fully-lazy, but
  // only through the guarded scheduler — never eager, never on tap.
  assert.ok(s.includes('scheduleIdleWarm'), 'tilawa warms via idle scheduler only');
  assert.ok(s.includes('idleWarmDecision'), 'idle warm decision guards applied');
  assert.ok(!s.includes("addEventListener('pointerdown', kick"), 'not warmed on any tap');
});

test('secondary readers: spacers not 604 nodes, fixed viewport pan', () => {
  const r = read('app/hifz/components/MushafReader.tsx');
  assert.ok(r.includes('data-page-spacer'));
  assert.ok(!r.includes('PlaceholderSlot'));
  assert.ok(r.includes('overflow-x-auto'));
  const pv = read('app/hifz/components/MushafPageView.tsx');
  assert.ok(pv.includes('fitOnePageScale'), 'measured fit-page viewport (v1.18)');
  assert.ok(pv.includes('scrollLeftFor'), 'RTL-aware focal anchoring');
});

test('fixed page: memo, glyph + nastaleeq modes, short-line context', () => {
  const s = read('app/hifz/components/MushafFixedPage.tsx');
  assert.ok(s.includes('export default memo(MushafFixedPage)'));
  assert.ok(s.includes('data-glyph-line'));
  assert.ok(s.includes('data-short-line'));
  assert.ok(s.includes('getGlyphMapDetailed('), 'edition-keyed glyph fetch');
  assert.ok(s.includes('ensurePageFontDetailed'), 'strict verified font load');
  assert.ok(s.includes('getNastaleeqForVerses'));
  assert.ok(s.includes('wordTapsSuppressed()'));
});

test('packs UI + credits + bundled layouts', () => {
  const ui = read('app/hifz/components/MushafPacks.tsx');
  for (const id of ['download-over-${opt.id}', 'pack-download-', 'pack-delete-', 'pack-verify-']) {
    assert.ok(ui.includes(id), id);
  }
  assert.ok(read('app/hifz/components/MushafTypeScreen.tsx').includes('<MushafPacks />'));
  const fetchTs = read('app/hifz/lib/fetch.ts');
  for (const credit of ['Quran Foundation', 'QUL', 'KFGQPC', 'QuranWBW', 'Ayman Siddiqui']) {
    assert.ok(fetchTs.includes(credit), credit);
  }
  const lc = read('app/hifz/lib/mushaf-layout-client.ts');
  assert.ok(lc.includes("import('../data/mushaf-v2-layout.json')"), 'layouts bundled lazily');
  const cache = read('app/hifz/lib/reader-page-cache.ts');
  assert.ok(cache.includes('constructOfflinePage'));
  assert.ok(cache.includes('trimReaderPageData'));
});

test('explicit ?page= deep link reaches the 847-page edition', () => {
  // Cap is edition-aware in MushafReader now (totalPagesForEdition:
  // 847 for Indo-Pak 13-line, 604 Madani) — stricter than a flat 847.
  const s = read('app/hifz/components/MushafReader.tsx');
  assert.ok(s.includes('qPage <= totalPagesForEdition(ed)'), 'edition-aware page cap');
  assert.ok(!s.includes('qPage <= 610'));
});

test('double-tap zoom toggles once (dblclick cannot toggle back)', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('doubleTapToggleAtRef'), 'tracker stamps toggle time');
  assert.ok(s.includes('Date.now() - doubleTapToggleAtRef.current < 600'), 'dblclick guard');
});

test('cold first mic tap buffer covers lazy engine load', () => {
  const s = read('app/hifz/lib/tilawa.ts');
  assert.ok(s.includes('TAP_BUFFER_MAX_MS = 120000'), '120s tap buffer for lazy-load cold tap');
});
