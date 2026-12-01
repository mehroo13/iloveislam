// Licence + version gate for the microphone upgrade (Phase 0).
// Fails (non-zero exit) if @tilawa/core is pinned to 0.x, whose
// Quran-Lab model is NPL-1.2 and NOT compatible with an
// AdSense-supported free site. Run: node scripts/check-tilawa-version.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const pinned = pkg.dependencies?.['@tilawa/core'] ?? pkg.devDependencies?.['@tilawa/core'];

if (!pinned) {
  console.error('GATE FAIL: @tilawa/core is not in package.json dependencies.');
  process.exit(1);
}

// Strip leading ^ ~ >= etc. and take the major version.
const m = String(pinned).match(/(\d+)\./);
const major = m ? Number(m[1]) : NaN;
if (!Number.isFinite(major) || major < 1 || major > 2) {
  console.error(
    `GATE FAIL: @tilawa/core is pinned to "${pinned}" — must stay 1.x/2.x. ` +
      'The 0.x Quran-Lab model is NPL-1.2 and NOT compatible with AdSense. STOP.',
  );
  process.exit(1);
}
console.log(`GATE PASS: @tilawa/core pinned to "${pinned}" (major ${major}, 1.x/2.x).`);
