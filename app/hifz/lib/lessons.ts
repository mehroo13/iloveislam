import { getSurahById } from '../surahs';
import { retrievability, type FsrsBook } from './fsrs';
import type {WeakBook} from './recitation-studio';

export const LESSONS_KEY='ili_lessons_v1';
export interface Lesson {s:number;from:number;to:number;cursor:number;note:string;updated:number}
export function validRange(s:number,from:number,to:number) {
  return Number.isInteger(s)&&Number.isInteger(from)&&Number.isInteger(to)&&from>=1&&to>=from&&to<=(getSurahById(s)?.ayahCount??0);
}
export function lessonCode({s,from,to}:Pick<Lesson,'s'|'from'|'to'>) {return 'ILI2-'+s+'-'+from+'-'+to}
export function parseCode(input:string):Lesson|null {
  const match=/^ILI2-(\d{1,3})-(\d{1,3})-(\d{1,3})$/i.exec(input.trim().replace(/[٠-٩۰-۹]/g,x=>String(x.charCodeAt(0)%16)));
  if(!match)return null;
  const [,s,from,to]=match.map(Number);
  return validRange(s,from,to)?{s,from,to,cursor:from,note:'',updated:0}:null;
}
export function parseLessons(raw:string|null):Lesson[] {
  const list:unknown=JSON.parse(raw??'[]');
  if(!Array.isArray(list)||list.length>150)throw Error('lessons');
  const ids=new Set<string>();
  return list.map(x=>{
    if(!x||!validRange(x.s,x.from,x.to)||!Number.isInteger(x.cursor)||x.cursor<x.from||x.cursor>x.to+1||
      typeof x.note!=='string'||x.note.length>600||!Number.isSafeInteger(x.updated)||x.updated<0||ids.has(lessonCode(x)))throw Error('lessons');
    ids.add(lessonCode(x));
    return {s:x.s,from:x.from,to:x.to,cursor:x.cursor,note:x.note,updated:x.updated};
  })
}
export interface Focus {key:string;due:number;weight:number;reason:'lesson.repeat'|'lesson.weak'|'prog.revision'}
export function focusToday(book:FsrsBook|null,weak:WeakBook,blocked:Set<string>,now:number,limit:number):Focus[]{
  const list:Focus[]=[];
  for(const k of new Set([...Object.keys(weak),...Object.keys(book?.cards??{})])){
    if(blocked.has(k)||!/^\d+:\d+$/.test(k))continue;
    const [s,a]=k.split(':').map(Number);
    if(!validRange(s,a,a))continue;
    const card=book?.cards[k],e=weak[k],due=card?.due??e?.due;
    if(!Number.isFinite(due)||due>now)continue;
    const risk=card?.lastReview ? 1-retrievability(Math.max(0,now-card.lastReview)/86400000,card.stability):0;
    const overdue=Math.min(14,(now-due)/86400000);
    // A clean, recent review supersedes an older failure. Never reschedule
    // a verse or award a correct result for merely opening an assignment.
    const recent=!!e && (!card?.lastReview||e.at>=card.lastReview);
    const repair=recent&&!!e.failed;
    const effort=(card?.lapses||0)+(recent?(e.assists||0)+(e.repairs||0):0);
    const weight=risk*8+overdue*.42+Math.min(4,effort)*.8+(repair?5:0);
    list.push({key:k,due,weight,reason:repair?'lesson.repeat':effort>0?'lesson.weak':'prog.revision'});
  }
  return list.sort((a,b)=>b.weight-a.weight||a.due-b.due||a.key.localeCompare(b.key)).slice(0,limit);
}
