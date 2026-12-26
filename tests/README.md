# Minimal test suite (v1.7, H-09)

Run: `npm test` / `npm run test:website` (from the repo root —
`node --test tests/*.test.mjs`).

Website-only checkout: guards for files that live in the app repo
(the `android/` tree, AAB/prune/asset-gate scripts, the mic harness,
AI-foundation docs) skip with a stated reason via
`skipUnlessPresent()` in `helpers.mjs` instead of failing ENOENT.
They run normally where those files exist. No test is deleted.

Node-only: no device, no browser, no network. The lib files under
test are compiled from the real TypeScript source with the repo's
tsc (same approach as `tools/test-kashida.mjs`); the DOM filler is
driven through a minimal shim, so these tests lock in decisions and
invariants — real rendered widths and live mic behaviour are still
verified on a phone, not here.

| File | Covers |
| --- | --- |
| `scoring.test.mjs` | Scoring rules: `markAttempt` — 3 consecutive correct memorises, miss/peek resets the streak, attempts count, input never mutated. |
| `mic-state.test.mjs` | Shared mic state machine (`lib/mic-state.ts`): `TakeGuard` generations (stale-result protection), `claimSessionId` (double-stop/save dedupe), monotonic load progress (B-7), `describeLoadError` mapping incl. cache/quota failures (B-15), stop labels (D-03), legacy denied-flag clear + live-mic playback gate (v1.8). |
| `mic-problems.test.mjs` | Mic failure mapping (`micProblemForError`): denied / not-found / in-use / insecure-context / unsupported, incl. Tilawa's collapsed `unavailable` unwrapped via its cause. Copy wording is deliberately not pinned. |
| `kashida-cache.test.mjs` | Mushaf layout cache (E-02): pure plan helpers, and a DOM-shim frame test proving a re-fill with unchanged inputs performs zero clone-measures, a highlight-style node split does not bust the cache, and width / font / scale / text / font-load changes invalidate it. Tatweel never stacks. |
| `offline-pack.test.mjs` | Offline audio pack (E-06): 37 entries, every MP3 present, no orphans, no leading/trailing space in any entry text. |
| `build-gate.test.mjs` | CI guards: the AAB size guard (E-05) on sparse fixtures + CLI + the real v1.6 AAB, and the B-1 asset gate — its `--out` verdict must match the actual state of `out/` (fails on a stale pre-v1.7 build, passes after the rebuild). |

`helpers.mjs` is the shared tsc-compile helper, not a test file.
