// v1.35 — waveform chips/legend, mistake badges, AI settings
// explanations, privacy row + page, mic-worker i18n keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (p) => readFileSync(join(repoRoot, p), 'utf8');

test('waveform: no Arabic inside regions, chip row below seeks, legend', () => {
  const s = read('app/hifz/components/TakeReplay.tsx');
  assert.doesNotMatch(s, /content: r\.label/);
  assert.match(s, /dir="rtl" className="mt-2 flex flex-wrap gap-2"/);
  assert.match(s, /font-quran/);
  assert.match(s, /Math\.max\(0,r\.startSec-0\.85\)/);
  assert.match(s, /Math\.min\(ws\.getDuration\(\),r\.endSec\+0\.85\)/);
  assert.match(s, /ws\.play\(start,end\)/);
  assert.match(s, /t\('replay\.legendWrong'\)/);
  assert.match(s, /t\('replay\.legendUncertain'\)/);
  assert.match(s, /t\('replay\.seekWord'\)/);
});

test('mistake badge: shared nowrap class, wrapping rows, Arabic leading', () => {
  const overview = read('app/hifz/components/MistakesOverviewClient.tsx');
  assert.match(overview, /export const MISTAKE_BADGE_CLASS/);
  assert.match(overview, /whitespace-nowrap/);
  assert.match(overview, /leading-\[1\.9\]/);
  assert.match(overview, /flex flex-wrap items-center gap-x-2 gap-y-1/);
  const reader = read('app/hifz/components/ReaderMistakes.tsx');
  assert.match(reader, /MISTAKE_BADGE_CLASS/);
  assert.match(reader, /flex-wrap items-center gap-x-3 gap-y-2/);
  assert.match(reader, /leading-\[1\.9\]/);
  assert.match(reader, /t\('mistakes\.deviceNote'\)/);
  assert.doesNotMatch(reader, /Detected on your device as you recite\. Word accuracy only — tap/);
});

test('AI settings explanations + entry subtitle is current scheduler only', () => {
  const s = read('app/hifz/components/SettingsScreens.tsx');
  for (const k of [
    'learn.intro', 'learn.neverNote', 'learn.fsrsSub', 'learn.classicSub',
    'learn.offNote', 'learn.reminderAppOpen', 'learn.reminderQuietNote',
    'learn.reminderDenied', 'learn.reminderUnsupported',
  ]) assert.match(s, new RegExp(`t\\('${k.replace('.', '\\.')}'\\)`), k);
  assert.match(s, /setPermission\(await Notification\.requestPermission\(\)\)/);
  const reader = read('app/hifz/components/ReaderSettings.tsx');
  assert.match(reader, /dynamicSub: 'scheduler'/);
  assert.match(reader, /t\(currentSchedulerLabelKey\(\)\)/);
  const i18n = read('app/hifz/lib/i18n.ts');
  assert.match(i18n, /Fixed steps: 1, 3, 7, 14, 30, then 60 days\./);
  assert.match(i18n, /profile is kept/);
});

test('privacy: settings row to /privacy, page scope/inventory/ads/date', () => {
  const reader = read('app/hifz/components/ReaderSettings.tsx');
  assert.match(reader, /key: 'consent\.privacyPolicy', action: \{ kind: 'link', href: '\/privacy' \}/);
  const page = read('app/privacy/page.tsx');
  assert.match(page, /website at iloveislam\.life and our Android app/);
  assert.match(page, /private learning profile/);
  assert.match(page, /Smart \(FSRS\) revision schedule/);
  assert.match(page, /recognition issues you report/);
  assert.match(page, /practice planner, saved plan, display preferences and tafsir study/);
  assert.match(page, /backup file/);
  assert.match(page, /Google AdMob/);
  assert.match(page, /User Messaging Platform \(UMP\)/);
  assert.match(page, /advertising ID/);
  assert.match(page, /Last updated: 18 December 2026/);
  // All-ages claim unchanged this round (flagged for owner decision).
  assert.match(page, /Our site is suitable for all ages\./);
});

test('mic worker keys x13 with exact English', () => {
  const i18n = read('app/hifz/lib/i18n.ts');
  const exact = {
    'reader.tapListen': 'Tap to listen',
    'reader.tapListenOn': 'Listening: ON',
    'reader.tapListenOff': 'Listening: OFF',
  };
  for (const [k, v] of Object.entries(exact)) {
    assert.equal((i18n.match(new RegExp(`'${k.replace('.', '\\.')}':`, 'g')) ?? []).length, 13, k);
    assert.ok(i18n.includes(`'${k}': "${v}"`), `${k} exact English`);
  }
  // One mic only: no variant selector copy in any locale.
  assert.doesNotMatch(i18n, /'mic\.variant\w*':/);
  assert.ok(i18n.includes("When on, tapping anywhere on the page starts the qari's recitation from there. When off, taps never start listening. Taps never start the microphone."));
  assert.equal((i18n.match(/'reader\.tapListenHint':/g) ?? []).length, 13);
});
