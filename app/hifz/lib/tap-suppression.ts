// app/hifz/lib/tap-suppression.ts — a pinch / double-tap zoom must
// never also trigger tap-to-play or word selection (v1.16). The zoom
// gesture handlers stamp a suppression window; word tap handlers
// check it before acting. Module-level so every reader surface
// shares it without prop drilling.

let suppressUntil = 0;

export function suppressWordTaps(ms = 450): void {
  suppressUntil = Math.max(suppressUntil, Date.now() + ms);
}

export function wordTapsSuppressed(): boolean {
  return Date.now() < suppressUntil;
}
