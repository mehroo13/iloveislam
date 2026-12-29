// Visitor counting (2026-12-29): GA must count SPA route changes
// (source/traffic was invisible), only after consent loads GA,
// privacy-safe: anonymised IP, no Google Signals, paths only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cmp = readFileSync('app/components/CMPConsent.tsx', 'utf8');

test('GA counts SPA route changes as page_view', () => {
  assert.ok(cmp.includes("usePathname"), 'pathname tracking missing');
  assert.ok(cmp.includes("gtag('event', 'page_view'"), 'page_view event missing');
  assert.ok(cmp.includes('page_referrer'), 'referrer/source missing');
});

test('counting only after consent-loaded GA, never in packaged app', () => {
  assert.ok(cmp.includes('!w.gtagLoaded'), 'consent gate missing');
  assert.ok(cmp.includes('isCapacitorApp()'), 'packaged-app gate missing');
});

test('privacy-safe GA config', () => {
  assert.ok(cmp.includes('anonymize_ip:true'));
  assert.ok(cmp.includes('allow_google_signals:false'));
  assert.ok(cmp.includes('allow_ad_personalization_signals:false'));
  // Paths only: no query string is ever sent.
  assert.ok(!cmp.includes('location.search'), 'query string must not be sent');
});
