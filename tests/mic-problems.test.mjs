// tests/mic-problems.test.mjs — mic failure mapping (H-09).
//
// Locks in app/hifz/lib/mic-permission.ts micProblemForError: every
// getUserMedia failure shape maps to one precise problem (denied /
// not-found / in-use / insecure-context / unsupported / unknown),
// including Tilawa's collapsed 'unavailable' reason unwrapped via its
// cause. The user-visible copy is deliberately NOT pinned here — the
// denied wording is being fixed for the app in v1.7 (C11) — only the
// mapping and that a next step always exists.
// Run: npm test (node --test tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileTs } from './helpers.mjs';

const { load } = compileTs('app/hifz/lib/mic-permission.ts');
const { micProblemForError, micProblemMessage, micErrorCopy, startMicWithOneRetry, probeMicSupport } = load(
  'app/hifz/lib/mic-permission.ts',
);

function problemOf(err) {
  const info = micProblemForError(err);
  assert.equal(typeof info.problem, 'string');
  assert.equal(typeof info.nextStep, 'string');
  assert.ok(info.nextStep.length > 0, 'every problem carries a next step');
  return info.problem;
}

test('permission denial maps to denied (all three shapes)', () => {
  assert.equal(problemOf({ reason: 'denied' }), 'denied');
  assert.equal(problemOf({ name: 'NotAllowedError' }), 'denied');
  assert.equal(problemOf({ name: 'PermissionDeniedError' }), 'denied');
});

test('missing device maps to not-found — never to a generic error', () => {
  assert.equal(problemOf({ reason: 'not-found' }), 'not-found');
  assert.equal(problemOf({ name: 'NotFoundError' }), 'not-found');
  assert.equal(problemOf({ name: 'DevicesNotFoundError' }), 'not-found');
  // A stale saved device id surfaces as OverconstrainedError: same fix.
  assert.equal(problemOf({ name: 'OverconstrainedError' }), 'not-found');
});

test('Tilawa collapses failures to reason=unavailable — the cause is unwrapped', () => {
  assert.equal(
    problemOf({ reason: 'unavailable', cause: { name: 'NotFoundError' } }),
    'not-found',
    'a missing device must still say so precisely (Phase 5, 2026-12-01)',
  );
  assert.equal(
    problemOf({ reason: 'unavailable', cause: { name: 'DevicesNotFoundError' } }),
    'not-found',
  );
  assert.equal(problemOf({ reason: 'unavailable' }), 'unknown');
});

test('v1.9 full cause unwrap: every wrapped cause name maps like the raw error', () => {
  // The v1.7-v1.8 phone failure: Tilawa reason 'unavailable' wrapping
  // NotReadableError (MODIFY_AUDIO_SETTINGS missing) must read in-use,
  // never 'unknown' generic copy.
  const wrapped = (cause) => ({ name: 'MicrophoneError', reason: 'unavailable', cause });
  assert.equal(problemOf(wrapped({ name: 'NotReadableError', message: 'Could not start audio source' })), 'in-use');
  assert.equal(problemOf(wrapped({ name: 'TrackStartError' })), 'in-use');
  assert.equal(problemOf(wrapped({ name: 'NotAllowedError' })), 'denied');
  assert.equal(problemOf(wrapped({ name: 'PermissionDeniedError' })), 'denied');
  assert.equal(problemOf(wrapped({ name: 'NotFoundError' })), 'not-found');
  assert.equal(problemOf(wrapped({ name: 'DevicesNotFoundError' })), 'not-found');
  assert.equal(problemOf(wrapped({ name: 'OverconstrainedError' })), 'not-found');
  assert.equal(problemOf(wrapped({ name: 'AbortError' })), 'interrupted');
  assert.equal(problemOf(wrapped({ name: 'SecurityError' })), 'insecure-context');
  assert.equal(problemOf(wrapped({ name: 'TypeError' })), 'unsupported');
  // Tilawa's own decided reasons still win over the cause.
  assert.equal(problemOf({ reason: 'denied', cause: { name: 'SecurityError' } }), 'denied');
  assert.equal(problemOf({ reason: 'insecure-context', cause: { name: 'SecurityError' } }), 'insecure-context');
  // Raw AbortError is interrupted too, with retry guidance.
  assert.equal(problemOf({ name: 'AbortError' }), 'interrupted');
  assert.match(micProblemForError({ name: 'AbortError' }).nextStep, /try the mic again/i);
  assert.match(micProblemMessage('interrupted'), /interrupted/i);
});

test('v1.9 technical detail is never discarded', () => {
  const info = micProblemForError({
    name: 'MicrophoneError',
    reason: 'unavailable',
    cause: { name: 'NotReadableError', message: 'Could not start audio source' },
  });
  assert.equal(info.detail.name, 'MicrophoneError');
  assert.equal(info.detail.reason, 'unavailable');
  assert.equal(info.detail.causeName, 'NotReadableError');
  assert.equal(info.detail.causeMessage, 'Could not start audio source');
  assert.equal(info.detail.short, 'NotReadableError');
  assert.match(info.detail.technical, /name=MicrophoneError/);
  assert.match(info.detail.technical, /reason=unavailable/);
  assert.match(info.detail.technical, /cause=NotReadableError: Could not start audio source/);
  // Unknown-with-cause-message: still unknown, but names itself.
  const odd = micProblemForError({ reason: 'unavailable', cause: { name: 'WeirdError', message: 'odd failure' } });
  assert.equal(odd.problem, 'unknown');
  assert.equal(odd.detail.short, 'WeirdError');
  assert.match(odd.detail.technical, /cause=WeirdError: odd failure/);
  // User copy: plain words first, technical name in parentheses.
  assert.match(micErrorCopy({ reason: 'unavailable', cause: { name: 'NotReadableError' } }), /\(NotReadableError\)$/);
  assert.match(micErrorCopy({ name: 'AbortError' }), /interrupted.*\(AbortError\)$/i);
  // Raw error: name + message both in the technical detail.
  assert.match(
    micProblemForError({ name: 'NotReadableError', message: 'Could not start audio source' }).detail.technical,
    /name=NotReadableError, message=Could not start audio source/,
  );
  // Garbage: no crash, honest 'no error detail', no fake parenthetical.
  assert.equal(micProblemForError(undefined).detail.technical, 'no error detail');
  assert.doesNotMatch(micErrorCopy(undefined), /\(/);
});

test('v1.9 retryable only for transient capture-open failures', () => {
  const r = (err) => micProblemForError(err).retryable;
  assert.equal(r({ reason: 'unavailable', cause: { name: 'NotReadableError' } }), true);
  assert.equal(r({ name: 'AbortError' }), true);
  assert.equal(r({ name: 'TrackStartError' }), true);
  assert.equal(r({ name: 'NotAllowedError' }), false);
  assert.equal(r({ reason: 'unavailable', cause: { name: 'NotFoundError' } }), false);
  assert.equal(r({ reason: 'unavailable' }), false);
  assert.equal(r(undefined), false);
});

test('v1.9 startMicWithOneRetry: once, fresh capture, only when transient', async () => {
  const transient = { reason: 'unavailable', cause: { name: 'NotReadableError' } };
  // Transient then success: fresh capture prepared and returned.
  let starts = 0; let prepares = 0;
  const used = await startMicWithOneRetry(
    async (cap) => { starts++; if (cap === 'first') throw transient; },
    'first',
    () => { prepares++; return 'fresh'; },
  );
  assert.equal(used, 'fresh');
  assert.equal(starts, 2);
  assert.equal(prepares, 1);
  // Transient twice: second error surfaces, exactly one retry.
  starts = 0; prepares = 0;
  await assert.rejects(
    startMicWithOneRetry(async () => { starts++; throw transient; }, 'first', () => { prepares++; return 'fresh'; }),
    (err) => err === transient,
  );
  assert.equal(starts, 2);
  assert.equal(prepares, 1);
  // Denied: no retry, no fresh prepare.
  starts = 0; prepares = 0;
  const denied = { name: 'NotAllowedError' };
  await assert.rejects(
    startMicWithOneRetry(async () => { starts++; throw denied; }, 'first', () => { prepares++; return 'fresh'; }),
    (err) => err === denied,
  );
  assert.equal(starts, 1);
  assert.equal(prepares, 0);
  // Clean start: first capture returned untouched.
  assert.equal(await startMicWithOneRetry(async () => {}, 'first', () => 'fresh'), 'first');
});

test('in-use / insecure-context / unsupported are distinct problems', () => {
  assert.equal(problemOf({ reason: 'in-use' }), 'in-use');
  assert.equal(problemOf({ name: 'NotReadableError' }), 'in-use');
  assert.equal(problemOf({ name: 'TrackStartError' }), 'in-use');
  assert.equal(problemOf({ reason: 'insecure-context' }), 'insecure-context');
  assert.equal(problemOf({ name: 'SecurityError' }), 'insecure-context');
  assert.equal(problemOf({ reason: 'unsupported' }), 'unsupported');
  assert.equal(problemOf({ name: 'TypeError' }), 'unsupported');
});

test('garbage input never throws and maps to unknown', () => {
  assert.equal(problemOf(undefined), 'unknown');
  assert.equal(problemOf(null), 'unknown');
  assert.equal(problemOf({}), 'unknown');
  assert.equal(problemOf('denied'), 'unknown', 'a bare string is not a shape');
  assert.equal(problemOf(new Error('boom')), 'unknown');
});

test('every problem has message copy', () => {
  for (const p of ['denied', 'not-found', 'in-use', 'interrupted', 'insecure-context', 'unsupported', 'unknown']) {
    const msg = micProblemMessage(p);
    assert.equal(typeof msg, 'string');
    assert.ok(msg.length > 0, p);
  }
});

test('probeMicSupport reports unsupported where there is no window (Node)', () => {
  const r = probeMicSupport();
  assert.equal(r.supported, false);
  assert.equal(r.problem, 'unsupported');
});
