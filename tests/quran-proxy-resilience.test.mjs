// Quran proxy resilience (2026-12-28): 47 production timeouts / 32 users
// on /api/quran calling api.quran.com. Guards: bounded retries with
// backoff, per-page Juz retry, in-flight coalescing, last-good stale
// serving, stale-if-error caching, whitelist unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/api/quran/[...path]/route.ts', 'utf8');

test('proxy retries bounded with shorter timeout and backoff', () => {
  assert.ok(src.includes('const TIMEOUT_MS = 7000'));
  assert.ok(src.includes('const MAX_ATTEMPTS = 3'));
  assert.ok(src.includes('await sleep(attempt * 400'));
  assert.ok(!src.includes('12000'), 'old 12s x2 attempt budget must not return');
});

test('juz pages retry individually, not whole-juz restart', () => {
  assert.ok(src.includes('fetchUpstreamJson(`${baseUrl}&page=${p}`'));
  assert.ok(!src.includes('for (let attempt = 0; attempt < 2; attempt++)'));
});

test('in-flight coalescing and last-good stale serving', () => {
  assert.ok(src.includes('function coalesce('));
  assert.ok(src.includes('const lastGood = new Map'));
  assert.ok(src.includes("'X-Quran-Proxy': 'stale'"));
  assert.ok(src.includes('stale-if-error='));
});

test('whitelist unchanged, errors never cached as data', () => {
  assert.ok(src.includes('verses\\/(?:by_chapter\\/\\d+|by_juz\\/\\d+|by_page\\/\\d+|by_key\\/\\d+:\\d+)'));
  assert.ok(src.includes("status: 502"));
  assert.ok(src.indexOf('remember(cacheKey, data)') > src.indexOf('const data = await coalesce'));
});
