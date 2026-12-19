// tests/download-network-web.test.mjs — 2026-12-20 regression:
// phone on Wi-Fi, site said not-on-Wi-Fi/metered and the Mushaf
// pack + per-page downloads never ran. Root cause: web browsers
// cannot report the transport (Android Chrome connection has no
// `type`; iOS Safari has no navigator.connection), so status is
// always metered=null, and decideDownload treated unknown as
// metered under the default Wi-Fi-only preference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';

const { load, cleanup } = compileTs('app/hifz/lib/download-network.ts');
const net = load('app/hifz/lib/download-network.ts');
const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

async function statusWith(navigatorStub) {
  const prevNav = globalThis.navigator;
  const prevWin = globalThis.window;
  Object.defineProperty(globalThis, 'navigator', { value: navigatorStub, configurable: true });
  globalThis.window = {}; // no Capacitor plugin: plain web
  try {
    return await net.getNetworkStatus();
  } finally {
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
}

test('Android Chrome on Wi-Fi (connection without type): downloads allowed, no false prompt', async () => {
  // Real shape: effectiveType is a speed class ('4g' on fast
  // Wi-Fi too), downlink/rtt/saveData present, NO type.
  const status = await statusWith({
    onLine: true,
    connection: { effectiveType: '4g', downlink: 10, rtt: 50, saveData: false },
  });
  assert.equal(status.connected, true);
  assert.equal(status.metered, null, 'transport unknowable on web');
  for (const kind of ['pack', 'page', 'model']) {
    for (const pref of ['wifi', 'any']) {
      const d = net.decideDownload({ pref, status, kind });
      assert.ok(d.allowed && !d.needsPrompt, `${pref}/${kind} proceeds on web`);
    }
  }
});

test('iOS Safari on Wi-Fi (no navigator.connection): downloads allowed', async () => {
  const status = await statusWith({ onLine: true });
  assert.equal(status.metered, null);
  assert.ok(net.decideDownload({ pref: 'wifi', status, kind: 'pack' }).allowed);
  assert.ok(net.decideDownload({ pref: 'wifi', status, kind: 'page' }).allowed);
});

test('web Data Saver still prompts for large downloads, page proceeds', async () => {
  const status = await statusWith({
    onLine: true,
    connection: { effectiveType: '4g', saveData: true },
  });
  const pack = net.decideDownload({ pref: 'wifi', status, kind: 'pack' });
  assert.ok(!pack.allowed && pack.needsPrompt && pack.reason === 'data-saver');
  assert.ok(net.decideDownload({ pref: 'wifi', status, kind: 'page' }).allowed);
  assert.ok(
    net.decideDownload({ pref: 'wifi', status, kind: 'pack', userConfirmedMetered: true }).allowed,
    'explicit Download now overrides the prompt',
  );
});

test('known metered (native) still respects Wi-Fi-only; Wi-Fi-or-mobile allows', () => {
  const cellular = { connected: true, transport: 'cellular', metered: true, source: 'native' };
  const held = net.decideDownload({ pref: 'wifi', status: cellular, kind: 'pack' });
  assert.ok(!held.allowed && held.needsPrompt && held.reason === 'metered');
  assert.ok(net.decideDownload({ pref: 'any', status: cellular, kind: 'pack' }).allowed);
  assert.ok(net.decideDownload({ pref: 'any', status: cellular, kind: 'page' }).allowed);
});

test('offline still blocks every kind', async () => {
  const status = await statusWith({ onLine: false });
  for (const kind of ['pack', 'page', 'model', 'prefetch']) {
    const d = net.decideDownload({ pref: 'any', status, kind, userConfirmedMetered: true });
    assert.ok(!d.allowed && d.reason === 'offline', kind);
  }
});

test('retry/dismiss/resume wiring: allow-mobile resumes held downloads, strip dismiss always available', () => {
  const packs = read('app/hifz/components/MushafPacks.tsx');
  assert.match(packs, /waitingRef\.current\.delete\(ed\);\s*\n\s*void startDownload\(ed, false\)/, 'switching to Wi-Fi-or-mobile resumes WAITING downloads');
  assert.match(packs, /onProgress: \(settled\) => patch\(ed, \{ starting: false, chapters: settled \}\)/, 'Nastaleeq chapter progress reaches the bar');
  const strip = read('app/hifz/components/MushafStatusStrip.tsx');
  assert.doesNotMatch(strip, /status\.state !== 'downloading' && \(\s*\n\s*<button[^>]*status-dismiss/s, 'dismiss is not hidden while downloading');
  assert.match(strip, /data-testid="status-dismiss"/);
  assert.match(strip, /data-testid="status-retry"/);
  const fixed = read('app/hifz/components/MushafFixedPage.tsx');
  assert.match(fixed, /const retry = \(\) => \{\s*\n(?:.*\n)*?\s*glyphConfirmedRef\.current = true;/, 'Retry confirms the page download instead of bouncing to waiting-wifi');
});

test.after(() => cleanup());
