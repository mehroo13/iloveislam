// tests/p1-idle-warm.test.mjs — v1.16 P1 mic cold-start regressions:
// idle warm decision guards + scheduler deferral (hidden / recent
// interaction), cancel, and ReaderScreen wiring (tap adopts the
// warm's AbortController; 30 s buffer + preparing state retained).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/engine-idle-warm.ts');
const warm = load('app/hifz/lib/engine-idle-warm.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

const base = {
  tier: 'lite',
  fullModelCached: false,
  assetsLocal: true,
  saveData: false,
  supported: true,
  alreadyReadyOrLoading: false,
};

test('idle warm decision: lite bundled warms; full only when cached', () => {
  assert.deepEqual(warm.idleWarmDecision(base), { warm: true });
  assert.deepEqual(warm.idleWarmDecision({ ...base, tier: 'full' }), {
    warm: false,
    reason: 'full-not-cached',
  });
  assert.deepEqual(warm.idleWarmDecision({ ...base, tier: 'full', fullModelCached: true }), {
    warm: true,
  });
});

test('idle warm decision: save-data blocks remote only; unsupported/already skip', () => {
  assert.deepEqual(warm.idleWarmDecision({ ...base, saveData: true, assetsLocal: false }), {
    warm: false,
    reason: 'save-data',
  });
  assert.deepEqual(warm.idleWarmDecision({ ...base, saveData: true, assetsLocal: true }), {
    warm: true,
  });
  assert.equal(warm.idleWarmDecision({ ...base, supported: false }).reason, 'unsupported');
  assert.equal(warm.idleWarmDecision({ ...base, alreadyReadyOrLoading: true }).reason, 'already');
});

function fakeEnv() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const idles = new Map();
  return {
    env: {
      now: () => now,
      setTimeout: (cb, ms) => {
        const id = nextId++;
        timers.set(id, { cb, at: now + ms });
        return id;
      },
      clearTimeout: (id) => timers.delete(id),
      requestIdleCallback: (cb) => {
        const id = nextId++;
        idles.set(id, cb);
        return id;
      },
      cancelIdleCallback: (id) => idles.delete(id),
      isHidden: () => false,
      lastInteractionAt: () => 0,
    },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.cb();
        }
      }
    },
    flushIdle() {
      for (const [id, cb] of [...idles]) {
        idles.delete(id);
        cb();
      }
    },
    setNow(v) {
      now = v;
    },
  };
}

test('scheduler: no warm before min delay; warms at idle after it', () => {
  const f = fakeEnv();
  let warmed = 0;
  warm.scheduleIdleWarm(() => warmed++, f.env);
  f.advance(warm.IDLE_WARM_MIN_DELAY_MS - 1);
  f.flushIdle();
  assert.equal(warmed, 0, 'never during reader load window');
  f.advance(1);
  assert.equal(warmed, 0, 'waits for idle callback, not just the timer');
  f.flushIdle();
  assert.equal(warmed, 1);
});

test('scheduler: defers while hidden or recently interacted; cancel stops it', () => {
  const f = fakeEnv();
  let hidden = true;
  let last = 0;
  f.env.isHidden = () => hidden;
  f.env.lastInteractionAt = () => last;
  let warmed = 0;
  const cancel = warm.scheduleIdleWarm(() => warmed++, f.env);
  f.advance(warm.IDLE_WARM_MIN_DELAY_MS);
  f.flushIdle();
  assert.equal(warmed, 0, 'hidden defers');
  hidden = false;
  last = warm.IDLE_WARM_MIN_DELAY_MS + warm.IDLE_WARM_RETRY_MS - 100;
  f.advance(warm.IDLE_WARM_RETRY_MS);
  f.flushIdle();
  assert.equal(warmed, 0, 'recent interaction defers (scroll/zoom never blocked)');
  f.advance(warm.IDLE_WARM_RETRY_MS + warm.IDLE_WARM_QUIET_MS);
  f.flushIdle();
  assert.equal(warmed, 1, 'warms once quiet + visible');

  const g = fakeEnv();
  let warmed2 = 0;
  const cancel2 = warm.scheduleIdleWarm(() => warmed2++, g.env);
  cancel2();
  g.advance(60000);
  g.flushIdle();
  assert.equal(warmed2, 0, 'cancel on unmount');
  cancel();
});

test('ReaderScreen wiring: idle warm + tap adopts controller + buffer/preparing kept', () => {
  const s = read('app/hifz/components/ReaderScreen.tsx');
  assert.ok(s.includes('scheduleIdleWarm('), 'idle scheduler used');
  assert.ok(s.includes('isFullModelCached()'), 'full tier cache-checked before warm');
  assert.ok(s.includes('idleWarmAbortRef.current'), 'warm controller tracked');
  assert.ok(
    s.includes('enginePromiseRef.current && idleWarmAbortRef.current'),
    'tap joining warm adopts its AbortController (Cancel/Back still work)',
  );
  const t = read('app/hifz/lib/tilawa.ts');
  assert.ok(t.includes('export const TAP_BUFFER_MAX_MS = 120000;'), '120 s tap buffer retained');
  assert.ok(s.includes('reader.preparingEngine'), 'honest preparing state retained via i18n key');
  assert.ok(s.includes('reader.loadingModel'), 'staged loading toast retained via i18n key');
});
