// tests/build-gate.test.mjs — CI guards (E-05, H-09, B-1).
//
// Locks in the two release gates:
//  - scripts/check-aab-size.mjs (E-05): fails over 149,000,000 bytes
//    (raised from 145,000,000 in v1.9: measured AAB 148,650,059,
//    +7,508,684 vs v1.8 from the AdMob SDK; 1,349,941 bytes under
//    Play's 150,000,000 cap — see scripts/check-aab-size.mjs),
//    passes under it, fails when the AAB is missing. Exercised on
//    sparse temp files (logical size without the bytes) and through
//    the real CLI, plus against the real v1.6 AAB.
//  - scripts/check-tilawa-assets.mjs (B-1, agent B's gate): the
//    pre-build gate must pass on this repo, and the --out gate's
//    verdict must MATCH the actual state of out/ — it passes exactly
//    when the built chunks carry the localhost asset-base literals
//    and fails exactly when they do not. That makes the test green
//    both before the v1.7 rebuild (stale v1.6 out/, gate correctly
//    fails) and after it (fresh out/, gate correctly passes).
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, openSync, closeSync, ftruncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoRoot, skipUnlessPresent } from './helpers.mjs';
// AAB/prune/asset-gate scripts live in the app checkout; in this
// website-only repo their tests skip with a stated reason.
const aabGate = existsSync(join(repoRoot, 'scripts/check-aab-size.mjs'))
  ? await import('../scripts/check-aab-size.mjs')
  : { checkAabSize: null, AAB_SIZE_LIMIT_BYTES: null };
const { checkAabSize, AAB_SIZE_LIMIT_BYTES } = aabGate;
const skipAab = skipUnlessPresent('scripts/check-aab-size.mjs');
const skipAssetGate = skipUnlessPresent('scripts/check-tilawa-assets.mjs');

const node = process.execPath;

function sparseFile(dir, name, size) {
  const path = join(dir, name);
  // Sparse: logical size without writing the bytes.
  const fd = openSync(path, 'w');
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
  return path;
}

test('AAB size guard: limit constant is 149 MB (v1.9 AdMob raise)', { skip: skipAab }, () => {
  assert.equal(AAB_SIZE_LIMIT_BYTES, 149_000_000);
});

test('AAB size guard: under / at / over the limit, and missing file', { skip: skipAab }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ili-aab-'));
  try {
    const under = sparseFile(dir, 'under.aab', 141_057_314);
    assert.equal(checkAabSize(under).ok, true);
    assert.equal(checkAabSize(under).size, 141_057_314);

    const at = sparseFile(dir, 'at.aab', AAB_SIZE_LIMIT_BYTES);
    assert.equal(checkAabSize(at).ok, true, 'exactly at the limit passes');

    const over = sparseFile(dir, 'over.aab', AAB_SIZE_LIMIT_BYTES + 1);
    const r = checkAabSize(over);
    assert.equal(r.ok, false, 'one byte over fails');
    assert.match(r.message, /over the 149000000-byte guard/);
    assert.match(r.message, /Do NOT trim/);

    const missing = checkAabSize(join(dir, 'nope.aab'));
    assert.equal(missing.ok, false);
    assert.equal(missing.size, null);
    assert.match(missing.message, /not found/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AAB size guard CLI: exit codes 0 / 1', { skip: skipAab }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ili-aab-cli-'));
  try {
    const under = sparseFile(dir, 'under.aab', 100_000_000);
    const over = sparseFile(dir, 'over.aab', 200_000_000);
    const pass = spawnSync(node, [join(repoRoot, 'scripts/check-aab-size.mjs'), '--aab', under], { encoding: 'utf8' });
    assert.equal(pass.status, 0, pass.stdout + pass.stderr);
    assert.match(pass.stdout, /SIZE PASS/);
    const fail = spawnSync(node, [join(repoRoot, 'scripts/check-aab-size.mjs'), '--aab', over], { encoding: 'utf8' });
    assert.equal(fail.status, 1);
    assert.match(fail.stdout, /SIZE FAIL/);
    const gone = spawnSync(node, [join(repoRoot, 'scripts/check-aab-size.mjs'), '--aab', join(dir, 'nope.aab')], { encoding: 'utf8' });
    assert.equal(gone.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AAB size guard passes on the real built AAB', { skip: skipAab }, (t) => {
  const aab = join(repoRoot, 'android/app/build/outputs/bundle/release/app-release.aab');
  if (!existsSync(aab)) {
    t.skip('no built AAB in this checkout');
    return;
  }
  const r = checkAabSize(aab);
  assert.equal(r.ok, true, r.message);
  // v1.8: no exact-size assertion — the AAB on disk is whatever
  // release was built last (v1.7: 142,494,075 bytes) and every
  // rebuild changes it. The guard is the behaviour: under the
  // 149 MB limit, with real headroom reported.
  assert.ok(r.size > 0 && r.size <= AAB_SIZE_LIMIT_BYTES, `AAB size ${r.size}`);
});

test('B-1 asset gate (pre-build) passes on this repo', { skip: skipAssetGate }, () => {
  const r = spawnSync(node, [join(repoRoot, 'scripts/check-tilawa-assets.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /GATE PASS/);
});

function outHasPolicyLiterals() {
  const chunksDir = join(repoRoot, 'out/_next/static/chunks');
  if (!existsSync(chunksDir)) return false;
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) files.push(p);
    }
  };
  walk(chunksDir);
  if (files.length === 0) return false;
  const haystack = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  return haystack.includes('https://localhost') && haystack.includes('tilawa/v2');
}

test('B-1 asset gate (--out) verdict matches the actual built output', { skip: skipAssetGate }, () => {
  const literalsPresent = outHasPolicyLiterals();
  const r = spawnSync(node, [join(repoRoot, 'scripts/check-tilawa-assets.mjs'), '--out'], { encoding: 'utf8' });
  if (literalsPresent) {
    assert.equal(r.status, 0, `gate should pass once out/ carries the policy — ${r.stdout}${r.stderr}`);
  } else {
    assert.notEqual(r.status, 0, 'gate must fail while out/ lacks the policy literals (stale pre-v1.7 build)');
    assert.match(r.stdout + r.stderr, /https:\/\/localhost|tilawa\/v2/);
  }
});
