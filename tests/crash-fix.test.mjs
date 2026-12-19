// tests/crash-fix.test.mjs — v1.10 crash-on-open guard.
//
// v1.9 crashed before any UI ("keeps stopping", no splash):
// WorkManager 2.7.0 + Room 2.2.5 (via ads-mobile-sdk) auto-init in
// androidx.startup's InitializationProvider, Room instantiates
// WorkDatabase_Impl reflectively, and AGP 9 strict R8 full mode had
// stripped its no-arg constructor (Room's consumer rule keeps only
// the class name). These keep rules are load-bearing; removing them
// reintroduces a process death before MainActivity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const rules = readFileSync(
  join(repoRoot, 'android/app/proguard-rules.pro'),
  'utf8',
);

test('RoomDatabase members kept (WorkDatabase_Impl reflective ctor)', () => {
  assert.match(rules, /-keep class \* extends androidx\.room\.RoomDatabase \{ \*; \}/);
});

test('InputMerger members kept (reflective construction)', () => {
  assert.match(rules, /-keep class \* extends androidx\.work\.InputMerger \{ \*; \}/);
});

test('ListenableWorker constructor kept', () => {
  assert.match(rules, /-keep class \* extends androidx\.work\.ListenableWorker \{/);
});

test('androidx.startup Initializer constructors kept', () => {
  assert.match(rules, /-keep class \* implements androidx\.startup\.Initializer \{ <init>\(\); \}/);
});

test('native debug symbols shipped in release bundle', () => {
  const gradle = readFileSync(join(repoRoot, 'android/app/build.gradle'), 'utf8');
  assert.match(gradle, /debugSymbolLevel = 'SYMBOL_TABLE'/);
});
