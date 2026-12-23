import { phoneRows } from '../data/mic-phones';

// A checker location identifies only the first omitted word. Its "expected"
// phonemes can encode several words, even when no endLocation is sent.
// Require a complete prefix matching whole reference tokens at this location.
export function omissionLength(keys: readonly string[], start: number, expected?: string): number | null {
  if (!expected || start < 0) return null;
  const target = expected.replace(/\|/g,'');
  let found = '', current = '', row: string[] = [];
  for (let i=start; i<Math.min(start+64,keys.length); i++) {
    const s=keys[i].lastIndexOf(':');
    const ayah=keys[i].slice(0,s);
    if (current !== ayah) { current=ayah; row=phoneRows[ayah]?.split('|') ?? []; }
    const part=row[Number(keys[i].slice(s+1))-1];
    if (!part) return null;
    found+=part;
    if (target===found) return i-start+1;
    if (!target.startsWith(found)) return null;
  }
  return null;
}

// Avoid using a single utterance as evidence at two different addresses.
// A later ordered observation can still establish the real second occurrence.
export class PositionGuard {
  private last=-1;
  private timestamp=-1;
  private alternative=-1;
  private alternativeMs=-1;
  constructor(private words: readonly string[]) {}
  reset(){ this.last=-1;this.timestamp=-1;this.alternative=-1; }
  isStale(ms:number){return this.last>=0 && ms<this.timestamp}
  accept(i:number,ms:number):boolean {
    const prev=this.last;
    if(!Number.isInteger(i)||i<0||i>=this.words.length||!Number.isFinite(ms)||this.isStale(ms))return false;
    // A repeated lock advances the clock but is never another occurrence.
    if (i===prev){this.timestamp=ms;return true;}
    const word=this.words[i];
    const delta=i-prev;
    const dt=ms-this.timestamp;
    // Also guard against a second copy of a short phrase farther along.
    const nearEcho=delta>1 && dt>=0 && dt<250 &&
      this.words.slice(Math.max(0,prev-4),prev+1).includes(word);
    const repeated=word && (nearEcho || word===this.words[prev] ||
      (delta!==1 && word===this.words[prev+1]) ||
      (Math.abs(delta)>1 && word===this.words[prev-1]));
    const followsAlternative=this.alternative>=0 && i===this.alternative+1
      && ms-this.alternativeMs>=120 && word!==this.words[this.alternative];
    if (prev>=0 && repeated && !followsAlternative &&
        (delta!==1 || dt<110)) {
      this.alternative=i;this.alternativeMs=ms;
      return false;
    }
    this.alternative=-1;this.last=i;this.timestamp=ms;
    return true;
  }
}
