// app/hifz/lib/after-paint.ts — overlay entrance scheduling (v1.24).
// Defer an overlay entrance until two frames have painted so the
// transition actually animates. BOTH frames are cancellable: closing
// between frame 1 and frame 2 must not fire the entrance callback on
// a closing overlay (entrance flash / stuck shown state). The old
// inline pattern only cancelled the first frame.
export function afterPaint(
  callback: () => void,
  request: (cb: () => void) => number = requestAnimationFrame,
  cancel: (id: number) => void = cancelAnimationFrame,
): () => void {
  let first: number | null = null;
  let second: number | null = null;
  let active = true;
  first = request(() => {
    first = null;
    if (!active) return;
    second = request(() => {
      second = null;
      if (active) callback();
    });
  });
  return () => {
    active = false;
    if (first !== null) cancel(first);
    if (second !== null) cancel(second);
  };
}
