// tests/helpers.mjs — shared compile helper for the test suite.
//
// The lib files under test are TypeScript with no bundler: each test
// file compiles the real TS source with the repo's tsc (same flags as
// tools/test-kashida.mjs) into a temp dir and requires the result.
// Nothing here touches the DOM, the network, or a device.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Compile `relPaths` (repo-relative .ts files, e.g.
 * 'app/hifz/lib/kashida.ts') with tsc into a fresh temp dir.
 * Returns { load(relPath), cleanup } — load() requires the compiled
 * module for a repo-relative .ts path.
 */
export function compileTs(...relPaths) {
  const outDir = mkdtempSync(join(tmpdir(), 'ili-test-'));
  const require = createRequire(join(outDir, 'x.cjs'));
  try {
    execFileSync(join(repoRoot, 'node_modules', '.bin', 'tsc'), [
      ...relPaths.map((p) => join(repoRoot, p)),
      '--outDir', outDir,
      '--rootDir', repoRoot,
      '--module', 'commonjs',
      '--target', 'es2020',
      '--lib', 'es2020,dom',
      '--esModuleInterop',
      '--allowJs',
      '--types', 'next,node',
      '--skipLibCheck',
    ], { cwd: repoRoot, stdio: 'pipe' });
  } catch (err) {
    console.error('tsc failed:', err.stdout?.toString() ?? err.message);
    rmSync(outDir, { recursive: true, force: true });
    throw err;
  }
  // Compiled lib modules may import react (via i18n hooks); resolve it
  // from the repo's node_modules.
  try { symlinkSync(join(repoRoot, 'node_modules'), join(outDir, 'node_modules'), 'dir'); } catch {}
  return {
    outDir,
    load(relPath) {
      return require(join(outDir, relPath.replace(/\.ts$/, '.js')));
    },
    cleanup() {
      rmSync(outDir, { recursive: true, force: true });
    },
  };
}
