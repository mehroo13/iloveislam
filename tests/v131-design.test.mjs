import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource, skipUnlessPresent } from './helpers.mjs';
const c1 = compileTs('app/hifz/lib/v130-core.ts'); const V = c1.load('app/hifz/lib/v130-core.ts');
const c2 = compileTs('app/hifz/lib/practice-planner.ts'); const P = c2.load('app/hifz/lib/practice-planner.ts');
test.after(() => { c1.cleanup(); c2.cleanup(); });
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('skin bases match candidate; high-contrast migrates; hand default', () => {
  assert.deepEqual({ ...V.THEME_MAP }, {
    original: null, emerald: 'dark', medina: 'light', parchment: 'sepia',
    midnight: 'dark', amoled: 'dark', contrast: 'light', system: 'auto',
  });
  assert.equal(V.resolveDisplayPrefs({ theme: 'high-contrast' }).theme, 'contrast');
  assert.equal(V.resolveDisplayPrefs({}).hand, 'default');
  assert.equal(V.resolveDisplayPrefs({ hand: 'left' }).hand, 'left');
  assert.equal(V.resolveDisplayPrefs({ theme: 'nope' }).theme, 'original');
});

test('original restores before; skin remembers prior base; reduce semantics', () => {
  const cur = V.resolveDisplayPrefs({ theme: 'original' });
  const next = V.nextDisplayPrefs(cur, { theme: 'midnight' }, 'sepia');
  assert.equal(next.before, 'sepia');
  assert.equal(V.skinBaseTheme(next, 'light'), 'dark');
  assert.equal(V.skinBaseTheme({ ...next, theme: 'original' }, 'light'), 'sepia');
  assert.equal(V.skinBaseTheme({ ...next, theme: 'system' }, 'light'), 'auto');
  assert.equal(V.effectiveReduceMotion({ ...cur, reduceMotion: false }, 'smooth'), false);
  assert.equal(V.effectiveReduceMotion({ ...cur, reduceMotion: false }, 'battery'), true);
  assert.equal(V.effectiveReduceMotion({ ...cur, reduceMotion: true }, 'smooth'), true);
});

test('globals: 8 skins exact values, reader extension, perf kill scope', () => {
  const css = read('app/globals.css');
  for (const frag of [
    'data-ili-skin="emerald"', '--p33:#03251e', '--a33:#71efb3',
    'data-ili-skin="medina"', '--p33:#eff8f8', '--a33:#006563',
    'data-ili-skin="parchment"', '--p33:#f2e3c3',
    'data-ili-skin="midnight"', '--p33:#071124', '--a33:#8edffd',
    'data-ili-skin="amoled"', '--p33:#000000',
    'data-ili-skin="contrast"', '--a33:#00392c',
    '--reader-bg:var(--p33)', '--reader-card:var(--c33)',
    'data-ili-hand="left"', 'data-ili-hand="right"',
    '--ili-pattern:url("data:image/svg+xml;base64,', '--ili-book:url("data:image/svg+xml;base64,',
    '.dash-root .dash-hero::before', '.ili-launch', '.ili-planner .b4',
    '.ili-display', '.ayah-action-list>button', '.ili-tafsir-btn',
    'rgba(35,149,238,.16)', 'linear-gradient(145deg,#10815f,#074d3c)',
    '@media (max-width:409px)', '@media (max-height:450px)',
  ]) assert.ok(css.includes(frag), frag);
  // Kill-switch must not include smooth; reduce is presence attribute.
  assert.ok(!css.includes('data-ili-perf="smooth"] *{scroll-behavior'));
  assert.ok(!css.includes('data-ili-reduce="1"'));
  assert.ok(css.includes('html[data-ili-reduce],html[data-ili-reduce] *'));
  // Non-colour word cues kept.
  assert.ok(css.includes('underline dashed #e17a11'));
});

test('skin contrast AA (ink/muted/accent on page/card/wash)', () => {
  const lum = (h) => {
    const c = [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const skins = {
    emerald: ['#03251e', '#07372c', '#f1fff6', '#b4e2cd', '#71efb3', '#104a39'],
    medina: ['#eff8f8', '#ffffff', '#10383d', '#406367', '#006563', '#dcf1ed'],
    parchment: ['#f2e3c3', '#fff8e7', '#372410', '#67502d', '#714009', '#ead6ab'],
    midnight: ['#071124', '#101f38', '#f1f6ff', '#b5c6df', '#8edffd', '#193154'],
    amoled: ['#000000', '#000000', '#ffffff', '#cdddd6', '#8af3bf', '#0f1915'],
    contrast: ['#ffffff', '#ffffff', '#000000', '#171717', '#00392c', '#eef5ed'],
  };
  for (const [name, [p, c, i, m, a, w]] of Object.entries(skins)) {
    for (const fg of [i, m, a]) for (const bg of [p, c, w]) {
      assert.ok(cr(fg, bg) >= 4.5, `${name} ${fg} on ${bg} = ${cr(fg, bg).toFixed(2)}`);
    }
  }
});

test('entry points: dashboard launch, settings vault/planner/display/studio', () => {
  assert.ok(!read('app/hifz/components/ReaderDashboard.tsx').includes('<PlannerLaunch')); // Features v2: planner in directory
  const settings = read('app/hifz/components/SettingsScreens.tsx');
  assert.match(settings, /settings-vault-link/);
  assert.match(settings, /<PlannerLaunch \/>/);
  assert.match(settings, /<DisplayButton \/>/);
  assert.match(settings, /<StudioButton \/>/);
  assert.match(read('app/hifz/components/SettingsScreens.tsx'), /<DisplayButton \/>/);
  assert.match(read('app/hifz/components/RecitationStudio.tsx'), /data-testid="planner-launch"/);
  assert.match(read('app/hifz/components/DisplaySheet.tsx'), /data-testid="display-sheet"/);
});

test('first-paint + startup apply skin in both layouts', () => {
  for (const f of ['app/layout.tsx', 'app/hifz/layout.tsx']) {
    const s = read(f);
    assert.ok(s.includes('ili_display_v1'), f);
    assert.ok(s.includes('dataset.iliSkin'), f);
    assert.ok(s.includes('data-ili-reduce'), f);
  }
  assert.match(read('app/components/LocaleSync.tsx'), /applyDisplayFromStorage/);
  assert.match(read('app/hifz/components/AppShell.tsx'), /applyDisplayFromStorage/);
  assert.match(read('app/hifz/lib/display-apply.ts'), /dataset\.iliSkin/);
});

test('planner extras pure logic', () => {
  assert.deepEqual(P.ayahConnectionChain(['1:1', '1:2', '1:3'], '1:1', 1), ['1:1', '1:2']);
  assert.equal(P.ayahConnectionChain(['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7'], '1:1', 5).length, 6);
  const exam = P.surpriseExam(Array.from({ length: 20 }, (_, i) => `1:${i + 1}`), 42, 10);
  assert.equal(exam.length, 10); assert.equal(new Set(exam).size, 10);
  const lists = P.namedLists({ due: ['1:1'], weak: ['1:2'], memorised: ['1:3'], custom: [{ name: 'Teacher', keys: ['1:4'] }] });
  assert.deepEqual(lists.map((l) => l.name), ['prayer', 'ramadan', 'Teacher']);
  assert.equal(P.activityShareText({ 7: { total: 3, clean: 2 } }, 7), '7d: 2/3');
  assert.equal(P.recallBand({ streak: 0, failed: false, total: 0 }), 0);
  assert.equal(P.recallBand({ streak: 6, failed: false, total: 6 }), 4);
  assert.equal(P.recallBand({ streak: 0, failed: true, total: 2 }), 3);
  assert.equal(P.calendarGrid([{ at: 1000 }], 1000).length, 35);
  assert.equal(P.backupDue(null, 30, 1000), true);
  assert.equal(P.backupDue(1000, 0, 999999999), false);
  const prefs = P.resolvePlannerPrefs({ minutes: 999, neverShareRecordings: true, customLists: [{ name: 'x', keys: ['1:1', 'bad'] }] });
  assert.equal(prefs.minutes, 120);
  assert.deepEqual(prefs.customLists[0].keys, ['1:1']);
  assert.equal(P.shareBlocked(prefs, 'recording'), true);
  assert.equal(P.shareBlocked(prefs, 'progress'), false);
  assert.deepEqual(P.pinToggle([], 'planner'), ['planner']);
  assert.deepEqual(P.pinToggle(['planner'], 'planner'), []);
});

test('new i18n keys present in all 13 dictionaries', () => {
  const s = readI18nSource();
  for (const key of ['skin.emerald', 'skin.contrast', 'perf.battery', 'planner.launch',
    'planner.neverShare', 'planner.surpriseExam', 'display.done', 'tafsir.fontLarger']) {
    assert.equal(s.split(`'${key}'`).length - 1, 13, key);
  }
});

test('binding defaults preserved (mic/lite/saveAudio/banner)', { skip: skipUnlessPresent('android') }, () => {
  assert.match(read('app/hifz/progress.ts'), /saveAudio: true/);
  const studio = read('app/hifz/lib/recitation-studio.ts');
  assert.match(studio, /engine: 'lite'/);
  assert.match(read('app/globals.css'), /--ili-ad-banner-h/);
  const gradle = read('android/app/build.gradle');
  assert.ok(gradle.includes('versionCode 58'));
  assert.ok(gradle.includes('versionName "2.0"'));
});
