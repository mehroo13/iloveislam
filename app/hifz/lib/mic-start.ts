// app/hifz/lib/mic-start.ts — mic start-position intent (Workstream C).
//
// Root cause class (Mehran: "some surahs mic doesn't highlight at all
// when starting"): the declared passage is built from the ayah the
// reader INFERS at tap time (topmost visible). When the user's
// chosen surah begins mid-page, the topmost ayah is the PREVIOUS
// surah's tail, so a take reciting the chosen surah is declared
// against the wrong surah and can never light a word. The chosen
// start must therefore survive every entry path that knows it:
// deep link (?surah=), chapter/search jump, edition switch, and
// recite-again — and a stale jump target must stop winning once the
// user has scrolled away from it. Pure decisions, unit-tested.

export interface MicStartAyah {
  surah: number;
  ayah: number;
}

/** Anchor ayah for a deep link: an explicit ayah wins; a bare
 *  ?surah=N means "start this surah", i.e. its first ayah — even
 *  though that ayah may sit mid-page under the previous surah's
 *  tail. Null when the link names no surah (page-only / saved). */
export function deepLinkMicAnchor(link: {
  surah: number | null;
  ayah: string | null;
}): string | null {
  if (link.ayah) return link.ayah;
  if (link.surah !== null && link.surah >= 1 && link.surah <= 114) {
    return `${link.surah}:1`;
  }
  return null;
}

/** Does a jump/restore target still express the user's intent at
 *  mic-tap time? Landing puts the target at the viewport top
 *  (continuous) or anywhere on the fitted page (one-page, where the
 *  whole page is visible by design and a mid-page surah header can
 *  never reach the top). In a continuous list, once the user has
 *  scrolled the target above the viewport top or down past the
 *  upper third, they have moved on — the live topmost ayah is the
 *  intent again, and the stale target must not override it. */
export function jumpTargetStillIntent(input: {
  continuous: boolean;
  visible: boolean;
  targetTop: number;
  viewportTop: number;
  viewportHeight: number;
}): boolean {
  if (!input.visible) return false;
  if (!input.continuous) return true;
  const rel = input.targetTop - input.viewportTop;
  return rel >= -2 && rel <= input.viewportHeight / 3;
}

/** Start intent to carry across an edition switch: the same ayah,
 *  in the new print. A chosen surah (jumpSurah) stays chosen on its
 *  new first page; otherwise the restore anchor becomes the ayah
 *  that was topmost before the switch, so the mic does not fall
 *  back to the new page's head (often the previous surah's tail). */
export function editionSwitchIntent(input: {
  jumpSurah: { id: number; page: number } | null;
  lastRestoreAyah: string | null;
  topAyah: string | null;
  targetPage: number;
  jumpSurahPage: number | null;
}): {
  jumpSurah: { id: number; page: number } | null;
  lastRestore: { page: number; ayah: string | null };
} {
  const ayah = input.lastRestoreAyah ?? input.topAyah;
  return {
    jumpSurah:
      input.jumpSurah && input.jumpSurahPage !== null
        ? { id: input.jumpSurah.id, page: input.jumpSurahPage }
        : null,
    lastRestore: { page: input.targetPage, ayah },
  };
}

/** No-lock rescue: the take has never locked, the tracker has been
 *  holding for a while, and a DIFFERENT surah's first ayah is
 *  visible in the upper half of the viewport. That is the mid-page
 *  start deadlock (declared previous-surah tail, reciting the new
 *  surah): roll the segment over onto the visible surah start.
 *  Never fires once anything has locked (a following tracker is
 *  left alone), never on a brief hold, and never for the segment's
 *  own surah. Returns the surah to restart on, or null. */
export function noLockRescueSurah(input: {
  segmentSurah: number | null;
  lastLocked: MicStartAyah | null;
  holdingMs: number;
  visibleSurahStarts: { surah: number; top: number }[];
  viewportTop: number;
  viewportHeight: number;
}): number | null {
  if (input.segmentSurah === null) return null;
  if (input.lastLocked !== null) return null;
  if (input.holdingMs < 3000) return null;
  for (const s of input.visibleSurahStarts) {
    if (s.surah === input.segmentSurah) continue;
    const rel = s.top - input.viewportTop;
    if (rel >= -2 && rel <= input.viewportHeight / 2) return s.surah;
  }
  return null;
}
