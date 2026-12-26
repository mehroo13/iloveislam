// v1.32: settings unification, candidate hide fully wired,
// studio on dashboard home, tafsir whole/compare/bookmark/note,
// vault password controls, faster result finalisation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot, readI18nSource } from './helpers.mjs';
const c = compileTs('app/hifz/lib/recitation-studio.ts');
const S = c.load('app/hifz/lib/recitation-studio.ts');
test.after(() => c.cleanup());
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('hide: 7 options incl alternate, reveal-as-recite, space preserved', () => {
  const base = S.resolveStudioPrefs(null);
  assert.equal(S.resolveStudioPrefs({ hide: 'alternate' }).hide, 'alternate');
  const e = (position) => ({ verseKey: '1:1', position });
  assert.equal(S.isMasked({ ...base, hide: 'alternate' }, e(1), { hidden: true, lit: false, weak: false }), false);
  assert.equal(S.isMasked({ ...base, hide: 'alternate' }, e(2), { hidden: true, lit: false, weak: false }), true);
  assert.equal(S.isMasked({ ...base, hide: 'alternate' }, e(2), { hidden: true, lit: true, weak: false }), false);
  for (const hide of ['all', 'alternate', 'first', 'letter', 'weak', 'ayah', 'pick']) {
    assert.equal(S.resolveStudioPrefs({ hide }).hide, hide);
  }
  const fixed = read('app/hifz/components/MushafFixedPage.tsx');
  assert.match(fixed, /word-mask/);
  assert.match(fixed, /isMasked\(maskPrefs/);
  assert.match(fixed, /visibility: 'hidden'/);
  assert.match(read('app/hifz/components/ReaderPage.tsx'), /hideMode=\{hideVerses \? 'word-mask'/);
  assert.match(read('app/hifz/components/SettingsScreens.tsx'), /settings-hide-option-/);
});

test('settings unified: one surface, duplicate deleted', () => {
  assert.equal(existsSync(join(repoRoot, 'app/hifz/components/SettingsClient.tsx')), false);
  assert.match(read('app/hifz/settings/page.tsx'), /SettingsStandalone/);
  assert.match(read('app/hifz/components/SettingsStandalone.tsx'), /<ReaderSettings/);
  assert.match(read('app/hifz/components/ReaderSettings.tsx'), /data-testid="settings-unified"/);
  assert.match(read('app/hifz/components/ReaderDashboard.tsx'), /onOpenSettings/);
  // 25 Dec redesign: settings opens from the dashboard gear
  // (onOpenSettings) and the account row links to the account
  // settings page; there is no grouped href list in the dashboard.
  assert.match(read('app/hifz/components/ReaderDashboard.tsx'), /href="\/hifz\/settings\/account"/);
  const screens = read('app/hifz/components/SettingsScreens.tsx');
  assert.match(screens, /settings-vault-link/);
  assert.match(screens, /<PlannerLaunch \/>/);
  assert.match(screens, /<StudioButton \/>/);
});

test('studio reachable: Features registry + settings, not dashboard home', () => {
  // 25 Dec redesign removed the studio card from the dashboard home;
  // Studio is a first-class Features-registry destination and keeps
  // its Settings entry. Guard reachability, not the old placement.
  const dash = read('app/hifz/components/ReaderDashboard.tsx');
  assert.ok(!dash.includes('<PlannerLaunch')); // Features v2
  const registry = read('app/hifz/lib/features-registry.ts');
  assert.match(registry, /f\('studio', 'studio\.coach'/);
  assert.match(read('app/hifz/components/SettingsScreens.tsx'), /<StudioButton \/>/);
});

test('tafsir: whole save/remove, compare picker, separate bookmark/note, library', () => {
  const t = read('app/hifz/components/TafsirBlock.tsx');
  assert.match(t, /tafsirWhole/);
  assert.match(t, /6236/);
  assert.match(t, /<TafsirCompare/, 'compare opens dedicated view');
  assert.match(t, /studio\.bookmark/);
  assert.match(t, /studio\.noteSave/);
  assert.match(t, /tafsirLibrary/);
});

test('vault password: confirm, show, copy, paste restore', () => {
  const d = read('app/hifz/settings/DetailContent.tsx');
  assert.match(d, /vaultPw2/);
  assert.match(d, /vaultMismatch/);
  assert.match(d, /vaultShow/);
  assert.match(d, /vaultCopy/);
  assert.match(d, /vaultPaste/);
  assert.match(read('app/hifz/lib/backup-vault.ts'), /PBKDF2/);
});

test('result finalisation plan: skip tail, window bounded span, full otherwise', () => {
  const words = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  // already complete
  assert.equal(S.planReanalysisFeed({ totalMs: 30000, words: words(10, () => ({ status: 'correct', clipEndMs: 1000 })) }).action, 'skip');
  // tail not recited
  const tail = words(10, (i) => i < 5
    ? { status: 'correct', clipStartMs: i * 1000, clipEndMs: i * 1000 + 900 }
    : { status: 'not-reached' });
  assert.equal(S.planReanalysisFeed({ totalMs: 5400, words: tail }).reason, 'tail-not-recited');
  // interior uncertain bounded by marks -> window smaller than take
  const interior = words(40, (i) => i === 20
    ? { status: 'uncertain' }
    : { status: 'correct', clipStartMs: i * 1000, clipEndMs: i * 1000 + 900 });
  const plan = S.planReanalysisFeed({ totalMs: 40000, words: interior });
  assert.equal(plan.action, 'window');
  assert.ok(plan.endMs - plan.startMs < 40000 * 0.7);
  // checkGap never upgradable
  assert.equal(S.planReanalysisFeed({ totalMs: 10000, words: [{ status: 'uncertain', checkGap: true }] }).action, 'skip');
  const tilawa = read('app/hifz/lib/tilawa.ts');
  assert.match(tilawa, /planReanalysisFeed/);
  assert.match(tilawa, /REANALYSIS_CHUNK_SAMPLES = 48000/);
});

test('new i18n keys x13; defaults preserved', () => {
  const i18n = readI18nSource();
  for (const k of ['studio.alternate', 'studio.tafsirWhole', 'studio.vaultMismatch', 'studio.vaultPaste']) {
    assert.equal(i18n.split(`'${k}'`).length - 1, 13, k);
  }
  assert.equal(S.STUDIO_DEFAULTS.engine, 'lite');
  assert.equal(S.STUDIO_DEFAULTS.mode, 'memory');
});
