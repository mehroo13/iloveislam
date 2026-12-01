/**
 * tools/mic-phase4-verify.mjs — PROOF script for the Mic Upgrade Phase 4
 * reader + diagnostics parity + polish (2026-12-01). NOT shipped to production.
 *
 * Run: `node tools/mic-phase4-verify.mjs`
 *
 * Pure source checks (no engine, no browser): the shared one-wording
 * mic failure copy is the only wording in coach / reader / diagnostics;
 * the dead mic i18n strings are gone from all 8 locales; the reader
 * surfaces TakeReplay after a normal finished take; diagnostics uses
 * the same threshold constants as the live meter; Voice Search and
 * Test Mode are untouched by the phase.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS ' : 'FAIL '} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
}
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const changedFiles = execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: REPO, encoding: 'utf8' })
  .split('\n').filter(Boolean);

const perm = read('app/hifz/lib/mic-permission.ts');
const coach = read('app/hifz/components/RecitationCoach.tsx');
const reader = read('app/hifz/components/ReaderScreen.tsx');
const diag = read('app/hifz/diagnostics/DiagnosticsClient.tsx');
const i18n = read('app/hifz/lib/i18n.ts');
const sessions = read('app/hifz/lib/reader-sessions.ts');

/* ---- 1. One wording per shared mic failure ---- */
check('shared: MIC_LOAD_ERROR defined once in mic-permission.ts',
  (perm.match(/export const MIC_LOAD_ERROR/g) || []).length === 1);
check('shared: MIC_START_ERROR defined once in mic-permission.ts',
  (perm.match(/export const MIC_START_ERROR/g) || []).length === 1);
check('shared: micProblemMessage covers denied/not-found/in-use/insecure/unsupported',
  ['denied', 'not-found', 'in-use', 'insecure-context', 'unsupported'].every((p) => perm.includes(`case '${p}':`)));
for (const [file, src, label] of [[coach, coach, 'coach'], [reader, reader, 'reader'], [diag, diag, 'diagnostics']]) {
  void file;
  check(`${label}: uses MIC_LOAD_ERROR`, src.includes('MIC_LOAD_ERROR'));
  check(`${label}: uses MIC_START_ERROR`, src.includes('MIC_START_ERROR'));
}
const bannedWordings = [
  "Couldn't load the recitation model",
  "Recitation check isn't supported",
  'Microphone permission was denied for the engine test',
  'Please allow microphone access to use this feature',
  'The engine could not open the microphone',
  'No microphone is available on this device for the engine test',
  'This device cannot run the on-device checker',
];
for (const w of bannedWordings) {
  check(`unified: old wording gone — "${w.slice(0, 44)}…"`,
    !coach.includes(w) && !reader.includes(w) && !diag.includes(w));
}
check('unified: coach load literal lives only in mic-permission.ts',
  !coach.includes('The checker could not be loaded.') && perm.includes('The checker could not be loaded.'));
check('unified: could-not-follow is one string (coach.unclear) in coach + reader',
  coach.includes("t('coach.unclear')") && reader.includes("t('coach.unclear')"));
check('unified: dead coach.couldNotFollow still absent',
  !i18n.includes('couldNotFollow') && !coach.includes('couldNotFollow') && !reader.includes('couldNotFollow'));

/* ---- 2. Dead mic i18n strings gone from all locales ---- */
const keyRe = /['"]([a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+)+)['"]\s*:/g;
const keys = new Set();
let m;
while ((m = keyRe.exec(i18n))) keys.add(m[1]);
function collectUsage(dir) {
  let out = '';
  for (const e of readdirSync(join(REPO, dir))) {
    const p = join(REPO, dir, e);
    const st = statSync(p);
    if (st.isDirectory()) out += collectUsage(join(dir, e));
    // Skip the dictionary itself — a definition is not a rendering.
    else if (/\.tsx?$/.test(e) && e !== 'i18n.ts') out += readFileSync(p, 'utf8') + '\n';
  }
  return out;
}
const usage = collectUsage('app');
const scoped = [...keys].filter((k) => k.startsWith('coach.') || k === 'voice.listening' || k === 'diag.engineDownloadFail');
const dead = scoped.filter((k) => !usage.includes(`'${k}'`) && !usage.includes(`"${k}"`));
check('i18n: zero dead coach.* / voice.listening / diag.engineDownloadFail keys', dead.length === 0, dead.join(', ') || `${scoped.length} scoped keys live`);
const liveCoach = ['coach.unclear', 'coach.uncertainWords', 'coach.wordUncertain', 'coach.graceNote', 'coach.noListenAudio', 'coach.listenFailed', 'coach.missed', 'coach.uncertainLabel'];
check('i18n: live coach keys still defined', liveCoach.every((k) => i18n.includes(`'${k}'`) || i18n.includes(`"${k}"`)));

/* ---- 3. Reader replay parity ---- */
check('reader: TakeReplay shown after a normal finished take ("Your take" card)',
  reader.includes('Your take') && reader.includes('lastTakePage === page'));
check('reader: replay card hidden while the test-score popup is up', reader.includes('!testScore'));
check('reader: replay card is page-guarded (no stale take after a page turn)',
  reader.includes('setLastTakePage(pageRef.current)'));
check('reader: replay card dismissible, reset on a new take',
  reader.includes('replayDismissed') && reader.includes('setReplayDismissed(false)'));
check('reader: Mistakes-modal + test-score replay paths kept',
  reader.includes('takeAudio={takeAudio}') && reader.includes('test-score-popup'));

/* ---- 4. Diagnostics parity — same shared core paths ---- */
check('diagnostics: startSession is guarded (try/catch)', /try \{\s*\n\s*session = engine\.startSession/.test(diag));
check('diagnostics: load errors surfaced with stage + detail', diag.includes('Load failed at stage'));
check('diagnostics: engine-test mic errors use the shared helper', diag.includes('engineMicError('));
check('diagnostics: clipping uses CLIP_PEAK_DBFS, not a -1 literal',
  diag.includes('CLIP_PEAK_DBFS') && !diag.includes('>= -1'));
check('diagnostics: silence line uses SILENT_DBFS, not a -110 literal',
  diag.includes('SILENT_DBFS') && !diag.includes('> -110'));
check('diagnostics: live warnings reuse LevelWarnings (same thresholds as coach/reader)',
  diag.includes('new LevelWarnings()'));
check('coach: silence line uses SILENT_DBFS, not a -110 literal',
  coach.includes('SILENT_DBFS') && !coach.includes('> -110'));

/* ---- 5. Phase 5 (live verification, 2026-12-01): saved session must
 * agree with the live feedback. A 2:255 reader take saved mistakes=1
 * with mistakeWords=[2 words] and the button showing "2 Mistakes"
 * (missedCount counts 'missed' only; the UI counts wrong+missed),
 * and saved page=1 for a take on page 42 (stopMic closes over the
 * stale `page` state — its dep array has no `page`). ---- */
check('phase5: saved mistakes counts wrong+missed (mistakeWords.length), not missed-only',
  sessions.includes('mistakes: input.mistakeWords.length + (input.peeks ?? 0)') &&
  !sessions.includes('mistakes: input.missed + (input.peeks ?? 0)'));
check('phase5: saved session page uses pageRef (no stale closure)',
  reader.includes('page: pageRef.current,'));

/* ---- 6. Untouched surfaces ---- */
check('untouched: Voice Search (UnifiedSearch.tsx) not in this phase diff',
  !changedFiles.includes('app/hifz/components/UnifiedSearch.tsx'), changedFiles.join(', '));
check('untouched: Test Mode (TestClient.tsx) not in this phase diff',
  !changedFiles.includes('app/hifz/components/TestClient.tsx'));
check('untouched: sounds.ts not in this phase diff (no interference found — see report)',
  !changedFiles.includes('app/hifz/lib/sounds.ts'));
check('untouched: no scoring change — tilawa.ts not in this phase diff',
  !changedFiles.includes('app/hifz/lib/tilawa.ts'));
check('untouched: no CSP / SW / next.config change in this phase',
  !changedFiles.includes('next.config.ts') && !changedFiles.includes('public/sw.js'));

console.log(failures === 0 ? '\nAll Phase 4 checks passed.' : `\n${failures} PHASE 4 CHECK(S) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
