// tests/mic-state.test.mjs — shared mic state machine (H-09).
//
// Locks in app/hifz/lib/mic-state.ts, the single source of truth the
// coach and reader share in v1.7: take generations (stale-result
// protection), session-id claims (double-stop / double-save dedupe),
// monotonic load progress (B-7), load-error mapping (B-15), stop
// labels (D-03), the legacy denied-flag clear (v1.8 item 1), and the
// live-mic playback gate (v1.8 item 5).
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTs } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/mic-state.ts');
const {
  TakeGuard,
  claimSessionId,
  isSessionIdClaimed,
  clearLegacyMicFlags,
  isLiveMicState,
  isCapacitorApp,
  createLoadProgressTracker,
  describeLoadError,
  stopStageLabel,
  MIC_DENIED_KEY,
  LEGACY_MIC_DEVICE_LABEL_KEY,
} = load('app/hifz/lib/mic-state.ts');

// --- take generations: a stale continuation must never touch a newer take ---

test('TakeGuard: only the current generation is current', () => {
  const g = new TakeGuard();
  assert.equal(g.current, 0, 'no take yet');
  const first = g.next();
  assert.equal(first, 1);
  assert.ok(g.isCurrent(first));
  const second = g.next();
  assert.equal(second, 2);
  assert.ok(g.isCurrent(second));
  assert.ok(!g.isCurrent(first), 'the old take is stale once a new one starts');
});

test('TakeGuard.invalidate retires the current take without starting one', () => {
  const g = new TakeGuard();
  const id = g.next();
  g.invalidate();
  assert.ok(!g.isCurrent(id), 'a trailing timer from the invalidated take must not apply');
  assert.equal(g.current, id + 1);
});

// --- session-id claims: a double stop / double save of one take is a no-op ---

test('claimSessionId: first claim wins, repeats are no-ops', () => {
  const id = `take-${Date.now()}-a`;
  assert.equal(claimSessionId(id), true);
  assert.equal(claimSessionId(id), false, 'second stop/save of the same take');
  assert.equal(isSessionIdClaimed(id), true);
  assert.equal(claimSessionId(`${id}-other`), true, 'a different take still claims');
  assert.equal(isSessionIdClaimed('never-claimed'), false);
});

// --- load progress: one bar that never moves backwards (B-7) ---

test('load progress: overall fraction never decreases across out-of-order stages', () => {
  const t = createLoadProgressTracker();
  let p = t.update({ stage: 'model', fraction: 0.5, fromCache: false, tierLabel: 'about 68 MB' });
  assert.ok(Math.abs(p.overallFraction - 0.55 * 0.5) < 1e-9);
  p = t.update({ stage: 'reference', fraction: 0.5, fromCache: false });
  assert.ok(Math.abs(p.overallFraction - (0.55 * 0.5 + 0.35 * 0.5)) < 1e-9);
  // The model finishing late advances the bar to the model's own
  // share (0.55) — it does not yet re-add the reference share, which
  // the tracker only counts when the reference reports again. The
  // bar stalls there; it never rewinds.
  p = t.update({ stage: 'model', fraction: 1, fromCache: true });
  assert.ok(Math.abs(p.overallFraction - 0.55) < 1e-9);
  // A stale low event for an already-finished stage changes nothing.
  p = t.update({ stage: 'model', fraction: 0.2, fromCache: true });
  assert.ok(Math.abs(p.overallFraction - 0.55) < 1e-9);
  // The reference reporting again catches the bar up.
  p = t.update({ stage: 'reference', fraction: 1, fromCache: true });
  assert.ok(Math.abs(p.overallFraction - (0.55 + 0.35)) < 1e-9);
  p = t.update({ stage: 'done', fraction: 1, fromCache: true });
  assert.equal(p.overallFraction, 1);
});

test('load progress: a supplied overall fraction is honoured but never rewinds', () => {
  const t = createLoadProgressTracker();
  let p = t.update({ stage: 'model', fraction: 0.5, overallFraction: 0.9, fromCache: false });
  assert.equal(p.overallFraction, 0.9);
  p = t.update({ stage: 'model', fraction: 0.6, overallFraction: 0.5, fromCache: false });
  assert.equal(p.overallFraction, 0.9, 'the bar must not jump backwards');
  t.reset();
  assert.equal(t.snapshot().overallFraction, 0);
});

// --- load errors: the failure names the fix that actually fixes it (B-15) ---

test('describeLoadError: corrupt cache/integrity -> clear-cache, never "check connection"', () => {
  const p = describeLoadError({ kind: 'integrity', stage: 'reference' });
  assert.equal(p.action, 'clear-cache');
  assert.equal(p.asset, 'reference');
  const q = describeLoadError(new Error('Unexpected token < in JSON at position 0'));
  assert.equal(q.action, 'clear-cache');
});

test('describeLoadError: quota/storage -> free-space', () => {
  const p = describeLoadError({ kind: 'storage', stage: 'model' });
  assert.equal(p.action, 'free-space');
  assert.equal(p.asset, 'model');
  const q = describeLoadError(new DOMException('Quota exceeded', 'QuotaExceededError'));
  assert.equal(q.action, 'free-space');
  assert.ok(!q.title.toLowerCase().includes('check your connection'));
});

test('describeLoadError: provider failure -> retry-later, network -> check-connection', () => {
  assert.equal(describeLoadError({ kind: 'provider' }).action, 'retry-later');
  assert.equal(
    describeLoadError(new Error('No onnxruntime-web provider could run the model')).action,
    'retry-later',
  );
  assert.equal(describeLoadError({ kind: 'network', stage: 'model' }).action, 'check-connection');
  assert.equal(describeLoadError(new TypeError('Failed to fetch')).action, 'check-connection');
  assert.equal(describeLoadError(new Error('something entirely new')).action, 'retry');
});

// --- stop labels: the two "Checking…" stages are distinct (D-03) ---

test('stopStageLabel splits flushing from refining', () => {
  assert.equal(stopStageLabel('flushing'), 'Finishing your recitation…');
  assert.equal(stopStageLabel('refining'), 'Re-checking from the start…');
  assert.equal(
    stopStageLabel('refining', 61000),
    'Re-checking the first minute of your take…',
  );
  assert.equal(stopStageLabel('refining', 45000), 'Re-checking from the start…');
});

// --- legacy denied flag (v1.8 item 1): cleared, never gates a tap ---

test('legacy flags clear and only a live take blocks playback (v1.8 items 1+5)', () => {
  const store = new Map([[MIC_DENIED_KEY, '1'], [LEGACY_MIC_DEVICE_LABEL_KEY, 'Headset']]);
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    clearLegacyMicFlags();
    assert.equal(store.has(MIC_DENIED_KEY), false, 'bricked installs heal on upgrade');
    assert.equal(store.has(LEGACY_MIC_DEVICE_LABEL_KEY), false);
    clearLegacyMicFlags(); // idempotent
    assert.equal(store.size, 0);
  } finally {
    delete globalThis.localStorage;
  }
  clearLegacyMicFlags(); // no localStorage (Node) must not throw
  // Playback gate: idle / a past denial never blocks listening.
  for (const st of ['loading', 'requesting', 'recording', 'processing', 'checking']) {
    assert.equal(isLiveMicState(st), true, st);
  }
  for (const st of ['idle', 'denied', 'unavailable', '']) {
    assert.equal(isLiveMicState(st), false, st || '(empty)');
  }
});

test('isCapacitorApp is false without a window and true with window.Capacitor', () => {
  assert.equal(isCapacitorApp(), false);
  globalThis.window = { Capacitor: {} };
  try {
    assert.equal(isCapacitorApp(), true);
  } finally {
    delete globalThis.window;
  }
  assert.equal(isCapacitorApp(), false);
});
