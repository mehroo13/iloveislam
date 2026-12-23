import type {SessionResult} from './tilawa';

type Summary = Pick<SessionResult,'reachedCount'|'unclear'>;
/** Audible but untracked audio can still be replayed. It has no grade. */
export function hasGrade(result: Summary) {
  return !result.unclear && result.reachedCount > 0;
}
/** Rebuild the set from the snapshot. Pending words may have been withdrawn. */
export function reviewGreens(
  result: Summary & Pick<SessionResult,'words'>,
  key: (surah:number, ayah:number, word:number)=>string,
) {
  const next = new Set<string>();
  if (hasGrade(result)) for (const w of result.words) {
    if (w.status === 'correct' || w.status === 'self-corrected') {
      next.add(key(w.surah,w.ayah,w.word));
    }
  }
  return next;
}
