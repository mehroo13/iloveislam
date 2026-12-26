// v1.24 localization: every locale carries every English key, no
// unintended English fallback, placeholders match, plurals exist,
// RTL/no-flash wiring present, named hard-coded strings are gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';

const LOCALES = ['en','ar','ur','fr','id','ms','ru','hi','tr','es','de','ha','pt'];
// V6.1 split: English inline in i18n.ts, other locales lazily loaded
// from i18n-dicts/<locale>.ts. Parity assertions below are unchanged.
const src = readFileSync(join(repoRoot, 'app/hifz/lib/i18n.ts'), 'utf8');

function parseDicts() {
  const dicts = {};
  const chunks = {};
  const enAt = src.indexOf('const en: Dict = {');
  chunks.en = src.slice(enAt, src.indexOf('const loadedDicts'));
  for (const loc of LOCALES.slice(1)) {
    chunks[loc] = readFileSync(join(repoRoot, `app/hifz/lib/i18n-dicts/${loc}.ts`), 'utf8');
  }
  for (const loc of LOCALES) {
    const chunk = chunks[loc];
    const dict = {};
    // entries: 'key': 'value', possibly spanning lines / double-quoted
    const re = /^ {2}(?:'([^']+)'|"([^"]+)"):\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/gm;
    for (const m of chunk.matchAll(re)) {
      const key = m[1] ?? m[2];
      const raw = m[3] ?? m[4] ?? '';
      dict[key] = raw.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    dicts[loc] = dict;
  }
  return dicts;
}
const dicts = parseDicts();
const en = dicts.en;
const enKeys = Object.keys(en);

test('all 13 locales present with full key coverage, no extras, no empty', () => {
  assert.ok(enKeys.length >= 2900, `english keys ${enKeys.length}`);
  for (const loc of LOCALES) {
    assert.ok(dicts[loc], `${loc} dict`);
    const missing = enKeys.filter((k) => !(k in dicts[loc]));
    assert.deepEqual(missing, [], `${loc} missing keys`);
    const extra = Object.keys(dicts[loc]).filter((k) => !(k in en));
    assert.deepEqual(extra, [], `${loc} extra keys`);
    const empty = enKeys.filter((k) => !String(dicts[loc][k]).trim());
    assert.deepEqual(empty, [], `${loc} empty values`);
  }
});

// Identical-to-English is legitimate only for: placeholder/punctuation
// templates, brand/URL/technical tokens, Islamic terms kept in every
// language (Juz, Hizb, Rub, Tafsir, Tajweed, Mushaf, Sabaq...), and
// short cognates (fr/id/ms/es/de/pt share many words with English).
const TERM = /^(juz|hizb|rub|tafsir|tajweed|mushaf|hifz|sabaq|sabqi|manzil|hafiz|qalqalah|makki|madani|salam|alhamdulillah|ayat al-kursi|juz amma|sepia|audio|test|pause|normal|auto|minutes?|pages?|pos|name|credits?|app|downloads?|engagement|coaching|dashboard|ramadan( 1448| mubarak)?|centurion|pop|ding|buzz|mic|hz|mb|pts?|min|pg\.?|surah|ayah|hizb|no|si)$/i;
function identicalAllowed(value) {
  const stripped = value.replace(/\{[^}]+\}/g, '').replace(/[^A-Za-zÀ-ÿ ]/g, ' ').trim();
  if (!stripped) return true; // placeholder/punctuation only
  if (/I Love Islam|iloveislam|AudioWorklet|IndexedDB|ONNX|Quran\.com/.test(value)) return true;
  const words = stripped.split(/\s+/).filter(Boolean);
  if (words.every((w) => TERM.test(w))) return true;
  if (/^(Ayat al-Kursi|Juz Amma|Surah Al-)/.test(value)) return true; // proper names
  if (words.length <= 2 && stripped.length <= 24) return true; // cognate/term
  return false;
}

test('no unintended English fallback (identical only where legitimate)', () => {
  for (const loc of LOCALES.slice(1)) {
    const bad = enKeys.filter((k) => dicts[loc][k] === en[k] && !identicalAllowed(en[k]));
    assert.deepEqual(bad, [], `${loc} untranslated: ${bad.slice(0, 10)}`);
  }
});

test('placeholder sets match English exactly in every locale', () => {
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const loc of LOCALES.slice(1)) {
    // {verb} (is/are) and spelled-out {n}=one are English-only grammar.
    const allow = new Set(['ins.hardestSurahBody', 'mpv.weakOne']);
    const bad = enKeys.filter((k) => !allow.has(k) && ph(dicts[loc][k]) !== ph(en[k]));
    assert.deepEqual(bad, [], `${loc} placeholder mismatch: ${bad.slice(0, 10)}`);
  }
});

test('plural bases have one/other and tPlural wiring exists', () => {
  const bases = new Set(enKeys.filter((k) => k.endsWith('.one')).map((k) => k.slice(0, -4)));
  assert.ok(bases.size >= 4, `plural bases ${bases.size}`);
  for (const base of bases) {
    for (const loc of LOCALES) {
      assert.ok(dicts[loc][`${base}.one`], `${loc} ${base}.one`);
      assert.ok(dicts[loc][`${base}.other`], `${loc} ${base}.other`);
    }
  }
  assert.ok(src.includes('Intl.PluralRules'), 'plural rules via Intl');
  assert.ok(src.includes('export function tPlural'), 'tPlural exported');
});

test('locale formatting helpers exist; no hard-coded en-US in app code', () => {
  for (const fn of ['formatNumber', 'formatPercent', 'formatDate', 'formatTime', 'localeTag']) {
    assert.ok(src.includes(`export function ${fn}`), fn);
  }
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) {
        const s = readFileSync(p, 'utf8');
        const code = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        if (code.includes("'en-US'") || code.includes('"en-US"')) bad.push(p);
      }
    }
  };
  walk(join(repoRoot, 'app'));
  assert.deepEqual(bad, [], 'en-US hard-coded');
});

test('RTL for ar/ur, mushaf rows keep own dir=rtl, no-flash init', () => {
  assert.ok(src.includes('storedLocale()'), 'saved locale read synchronously');
  assert.ok(src.includes('localePending'), 'pre-paint hold released');
  const layout = readFileSync(join(repoRoot, 'app/layout.tsx'), 'utf8');
  assert.ok(layout.includes('LocaleSync'), 'LocaleSync in root layout (deep routes)');
  assert.ok(layout.includes('localePending'), 'pre-paint script holds non-English');
  const css = readFileSync(join(repoRoot, 'app/globals.css'), 'utf8');
  assert.ok(css.includes('data-locale-pending'), 'no-flash CSS');
  assert.ok(/html\[lang="ar"\]|html\[lang='ar'\]|\[lang="ar"\]/.test(css) || css.includes('Scheherazade'), 'arabic script font');
  assert.ok(css.includes('Nastaliq') || css.includes('nastaliq'), 'urdu script font');
  assert.ok(css.includes('Devanagari'), 'hindi script font');
  const fixed = readFileSync(join(repoRoot, 'app/hifz/components/MushafFixedPage.tsx'), 'utf8');
  assert.ok(fixed.includes('dir="rtl"'), 'printed mushaf layout independent of UI dir');
});

test('named hard-coded strings routed through localization', () => {
  const named = [
    'Memorization Completion', 'Session History', 'Achievements',
    'Recent Sessions', 'Global Group Leaderboard', 'Continuous scroll',
    'One page at a time', 'Download over', 'Wi-Fi only',
  ];
  const skip = /(guides|about|contact|privacy|terms)/;
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (skip.test(p)) continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx$/.test(name)) {
        const s = readFileSync(p, 'utf8');
        for (const n of named) if (s.includes(`>${n}<`) || s.includes(`label="${n}"`) || s.includes(`aria-label="${n}"`)) bad.push(`${p}: ${n}`);
      }
    }
  };
  walk(join(repoRoot, 'app'));
  assert.deepEqual(bad, [], 'hard-coded named strings');
});

test('no install-from-browser instructions in app UI source', () => {
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (/(guides|about|contact|privacy|terms)/.test(p)) continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !p.endsWith('i18n.ts') && !p.includes('i18n-dicts')) {
        const s = readFileSync(p, 'utf8');
        if (/Add to Home Screen|InstallAppScreen|installAppRow/.test(s)) bad.push(p);
      }
    }
  };
  walk(join(repoRoot, 'app'));
  assert.deepEqual(bad, [], 'install instructions present');
});

test('short UI labels do not overflow grossly in translation', () => {
  for (const loc of LOCALES.slice(1)) {
    const bad = enKeys.filter((k) => {
      const e = en[k].replace(/\{[^}]+\}/g, '');
      const v = dicts[loc][k].replace(/\{[^}]+\}/g, '');
      return e.length >= 4 && e.length <= 20 && v.length > e.length * 4 + 12;
    });
    assert.deepEqual(bad, [], `${loc} overflow-risk labels: ${bad.slice(0, 10)}`);
  }
});
