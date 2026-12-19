// v1.30 practice planner core (pure). Helped never counts clean.
export interface PlanItem{key:string;kind:'due'|'weak'|'sabqi'|'manzil'|'sabaq';minutes:number}
export interface PlannerInput{minutes:number;due:string[];weak:string[];sabqi:string[];manzil:string[];sabaq:string[];recentFails?:number}
export function dailyPlan(i:PlannerInput):PlanItem[]{
  const minutes=Math.max(1,Math.min(120,i.minutes||15));
  const limit=Math.max(1,Math.min(80,Math.round(minutes*0.8)));
  const seen=new Set<string>(); const out:PlanItem[]=[];
  const per=Math.max(1,minutes/Math.max(1,limit));
  const add=(keys:string[],kind:PlanItem['kind'],cap:number)=>{
    for(const k of keys){if(out.length>=limit||cap<=0)break; if(seen.has(k)||!/^\d+:\d+$/.test(k))continue; seen.add(k);out.push({key:k,kind,minutes:per});cap--;}
  };
  add(i.due,'due',limit); add(i.weak,'weak',limit);
  add(i.sabqi,'sabqi',Math.ceil(limit*0.4)); add(i.manzil,'manzil',Math.ceil(limit*0.4));
  const brake=(i.recentFails??0)>=3?Math.ceil(limit*0.25):limit;
  add(i.sabaq,'sabaq',brake);
  return out;
}
export function planResult(i:{helped:boolean;correct:boolean;streak:number;now:number}){
  const clean=i.correct&&!i.helped;
  const intervals=[1,3,7,14,30,60];
  const streak=clean?i.streak+1:0;
  return {clean,pass:clean,streak,due:clean?i.now+intervals[Math.min(5,Math.max(0,streak-1))]*86400000:i.now};
}
/** Page-connection drills from edition page-start ayah keys (derived from our mushaf data by caller). */
export function pageConnectionDrills(pageStarts:string[],page:number){
  if(page<1||page>pageStarts.length) return null;
  return {page,first:pageStarts[page-1],previousLast:page>1?pageStarts[page-2]:null,nextFirst:page<pageStarts.length?pageStarts[page]:null,totalPages:pageStarts.length};
}
export function similarEndings(ayahs:Array<{key:string;text:string}>,key:string,limit=6){
  const cur=ayahs.find(a=>a.key===key); if(!cur) return [];
  const tail=(t:string)=>t.trim().split(/\s+/).slice(-3).join(' ');
  const ct=tail(cur.text);
  return ayahs.filter(a=>a.key!==key&&tail(a.text)===ct).slice(0,limit).map(a=>a.key);
}
export function surpriseTest(allKeys:string[],memorised:string[],seed:number,scope:'surah'|'memorised'|'all',surah?:number){
  let pool=scope==='memorised'?memorised:scope==='surah'?allKeys.filter(k=>Number(k.split(':')[0])===surah):allKeys;
  if(!pool.length) pool=allKeys;
  if(!pool.length) return null;
  const idx=Math.abs(Math.floor(seed))%pool.length;
  return pool[idx];
}
export function recallMap(entries:Array<{key:string;streak:number;failed:boolean}>,juzOf:(key:string)=>number){
  // All 30 juz are always represented, even with no entries yet.
  const byJuz=new Map<number,{juz:number;strong:number;weak:number;total:number}>();
  for(let j=1;j<=30;j++) byJuz.set(j,{juz:j,strong:0,weak:0,total:0});
  for(const e of entries){const j=juzOf(e.key);const r=byJuz.get(j);if(!r)continue;r.total++;if(e.failed)r.weak++;else if(e.streak>=3)r.strong++;}
  return [...byJuz.values()].sort((a,b)=>a.juz-b.juz).map(r=>({...r,band:r.total===0?'none':r.weak>r.strong?'weak':r.strong>=r.total/2?'strong':'learning'}));
}
export function ayahConnection(keys:string[],key:string){
  const i=keys.indexOf(key); if(i<0) return null;
  return {prev:i>0?keys[i-1]:null,current:key,next:i<keys.length-1?keys[i+1]:null};
}
// --- v1.30 full planner surface ---
export interface PlanList{name:string;keys:string[]}
export function makeLists(due:string[],weak:string[],memorised:string[],surprise:string|null):PlanList[]{
  return [{name:'due',keys:due},{name:'weak',keys:weak},{name:'memorised',keys:memorised},{name:'surprise',keys:surprise?[surprise]:[]}];
}
export function shareList(list:PlanList):string{return `${list.name}: ${list.keys.join(' ')}`;}
export function activitySummary(events:Array<{at:number;clean:boolean}>,now:number){
  const out:Record<string,{total:number;clean:number}>={};
  for(const d of [7,30,90]){const since=now-d*86400000;const e=events.filter(x=>x.at>=since);out[String(d)]={total:e.length,clean:e.filter(x=>x.clean).length};}
  return out;
}
export function profileKey(slot:number,base:string){return slot===0?base:`${base}_p${Math.min(3,Math.max(1,slot))}`;}
export type HideMask='all'|'alternate'|'first'|'letter';
export function hideMasked(mask:HideMask,position:number,lit:boolean,strict=false):boolean{
  if(lit&&!strict) return false;
  if(mask==='all'||mask==='letter') return true;
  if(mask==='first') return position!==1;
  return position%2===0; // alternate
}
export interface SavedPlan{keys:string[];done:string[];at:number}
export function resumablePlan(saved:SavedPlan|null,now:number):SavedPlan|null{
  if(!saved||now-saved.at>24*3600000) return null;
  return saved.done.length>=saved.keys.length?null:saved;
}
export function planProgress(saved:SavedPlan){return {done:saved.done.length,total:saved.keys.length,remaining:saved.keys.filter(k=>!saved.done.includes(k))};}

// --- v1.31 planner extras (candidate ili33 + roadmap checklist) ---
export interface PlannerPrefs{
  minutes:number;pauseNew:boolean;simpleView:boolean;pinned:string[];
  backupReminderDays:number;neverShareRecordings:boolean;
  reportWording:'gentle'|'direct';
  customLists:Array<{name:string;keys:string[]}>;
}
export const PLANNER_DEFAULTS:PlannerPrefs={minutes:15,pauseNew:false,simpleView:false,pinned:[],backupReminderDays:30,neverShareRecordings:false,reportWording:'gentle',customLists:[]};
export function resolvePlannerPrefs(s:unknown):PlannerPrefs{
  const o=(s&&typeof s==='object'?s:{}) as Record<string,unknown>;
  const lists=Array.isArray(o.customLists)?o.customLists.filter((l):l is {name:string;keys:string[]}=>
    !!l&&typeof l==='object'&&typeof (l as {name:unknown}).name==='string'&&Array.isArray((l as {keys:unknown}).keys))
    .map(l=>({name:l.name.slice(0,60),keys:l.keys.filter(k=>/^\d+:\d+$/.test(k)).slice(0,200)})):[] ;
  return {
    minutes:Math.max(1,Math.min(120,Number(o.minutes)||15)),
    pauseNew:o.pauseNew===true,simpleView:o.simpleView===true,
    pinned:Array.isArray(o.pinned)?o.pinned.filter((x):x is string=>typeof x==='string').slice(0,12):[],
    backupReminderDays:Math.max(0,Math.min(365,Number(o.backupReminderDays??30)||0)),
    neverShareRecordings:o.neverShareRecordings===true,
    reportWording:o.reportWording==='direct'?'direct':'gentle',
    customLists:lists.slice(0,20),
  };
}
/** Ayah-connection chain: current + next `count` ayahs (×1 / ×5 drills). */
export function ayahConnectionChain(keys:string[],key:string,count:1|5):string[]{
  const i=keys.indexOf(key); if(i<0) return [];
  return keys.slice(i,i+count+1);
}
/** Surprise exam: `count` distinct keys, deterministic from seed. */
export function surpriseExam(pool:string[],seed:number,count=10):string[]{
  const uniq=[...new Set(pool.filter(k=>/^\d+:\d+$/.test(k)))];
  const out:string[]=[]; let s=Math.abs(Math.floor(seed))||1;
  while(uniq.length&&out.length<count){
    s=(s*1103515245+12345)%2147483648;
    out.push(uniq.splice(s%uniq.length,1)[0]);
  }
  return out;
}
/** Named lists: Prayer (due+weak), Ramadan (memorised+due), custom, teacher. */
export function namedLists(i:{due:string[];weak:string[];memorised:string[];custom:Array<{name:string;keys:string[]}>}):PlanList[]{
  const dedup=(a:string[])=>[...new Set(a)];
  return [
    {name:'prayer',keys:dedup([...i.due,...i.weak])},
    {name:'ramadan',keys:dedup([...i.memorised,...i.due])},
    ...i.custom.map(l=>({name:l.name,keys:dedup(l.keys)})),
  ];
}
export function activityShareText(summary:Record<string,{total:number;clean:number}>,days:7|30|90):string{
  const r=summary[String(days)]??{total:0,clean:0};
  return `${days}d: ${r.clean}/${r.total}`;
}
/** Recall band b0..b4 from streak/failed (candidate band colours). */
export function recallBand(e:{streak:number;failed:boolean;total:number}):0|1|2|3|4{
  if(e.total===0) return 0;
  if(e.failed) return 3;
  if(e.streak>=5) return 4;
  if(e.streak>=3) return 1;
  return 2;
}
/** 35-day activity calendar cells (oldest first), count per local day. */
export function calendarGrid(events:Array<{at:number}>,now:number,days=35):Array<{day:string;count:number}>{
  const out:Array<{day:string;count:number}>=[];
  const start=new Date(now); start.setHours(0,0,0,0);
  for(let d=days-1;d>=0;d--){
    const day=new Date(start.getTime()-d*86400000);
    const next=day.getTime()+86400000;
    out.push({day:day.toISOString().slice(0,10),count:events.filter(e=>e.at>=day.getTime()&&e.at<next).length});
  }
  return out;
}
export function backupDue(lastBackupAt:number|null,reminderDays:number,now:number):boolean{
  if(reminderDays<=0) return false;
  if(!lastBackupAt) return true;
  return now-lastBackupAt>=reminderDays*86400000;
}
/** Never-share-recordings guard: true when sharing must be blocked. */
export function shareBlocked(prefs:PlannerPrefs,kind:'recording'|'progress'):boolean{
  return kind==='recording'&&prefs.neverShareRecordings;
}
export function pinToggle(pinned:string[],id:string):string[]{
  return pinned.includes(id)?pinned.filter(x=>x!==id):[...pinned,id].slice(0,12);
}
/** Report line key by wording preference (gentle never shames). */
export function reportWordingKey(prefs:PlannerPrefs):string{
  return prefs.reportWording==='direct'?'planner.reportDirect':'planner.reportGentle';
}

// --- v1.33 planner/recall slice (pure helpers) ---
/** Real juz for an ayah key from juz segment data (app/hifz/juz.ts
 *  JUZ_PAGES shape). Returns 0 when the key is not in any segment. */
export interface JuzSegmentLike{surahId:number;fromAyah:number;toAyah:number}
export interface JuzLike{n:number;segments:JuzSegmentLike[]}
export function juzForKey(key:string,juzList:JuzLike[]):number{
  const [surah,ayah]=key.split(':').map(Number);
  if(!surah||!ayah) return 0;
  for(const j of juzList){
    for(const seg of j.segments){
      if(seg.surahId===surah&&ayah>=seg.fromAyah&&ayah<=seg.toAyah) return j.n;
    }
  }
  return 0;
}
/** First/last ayah keys of a juz from its segment data. */
export function juzKeyRange(juz:JuzLike):{first:string;last:string}|null{
  const first=juz.segments[0]; const last=juz.segments[juz.segments.length-1];
  if(!first||!last) return null;
  return {first:`${first.surahId}:${first.fromAyah}`,last:`${last.surahId}:${last.toAyah}`};
}
/** Sequential ayah chain: current ayah + next `count` ayahs in mushaf
 *  order, crossing surah boundaries via real ayah counts (counts[i] is
 *  surah i+1's ayah count). Stops at the final ayah. Never uses queue
 *  order. Returns [] for an invalid key. */
export function sequentialAyahChain(key:string,count:number,ayahCounts:number[]):string[]{
  const [surah,ayah]=key.split(':').map(Number);
  if(!surah||!ayah||surah<1||surah>ayahCounts.length||ayah<1||ayah>ayahCounts[surah-1]) return [];
  const out:string[]=[]; let s=surah; let a=ayah;
  for(let i=0;i<=Math.max(0,count);i++){
    out.push(`${s}:${a}`);
    a++;
    if(a>ayahCounts[s-1]){s++;a=1;if(s>ayahCounts.length)break;}
  }
  return out;
}
/** Ayah immediately before `key` in mushaf order, or null at 1:1. */
export function previousAyahKey(key:string,ayahCounts:number[]):string|null{
  const [surah,ayah]=key.split(':').map(Number);
  if(!surah||!ayah||surah<1||surah>ayahCounts.length||ayah<1||ayah>ayahCounts[surah-1]) return null;
  if(ayah>1) return `${surah}:${ayah-1}`;
  if(surah===1) return null;
  return `${surah-1}:${ayahCounts[surah-2]}`;
}
function ayahOrdinal(key:string,ayahCounts:number[]):number{
  const [surah,ayah]=key.split(':').map(Number);
  let n=ayah;
  for(let s=1;s<surah;s++) n+=ayahCounts[s-1]??0;
  return n;
}
/** Ayah range shown on an edition page, from edition page-start keys.
 *  A split ayah continuing onto the next page still ends the range. */
export function pageAyahRange(pageStarts:string[],page:number,ayahCounts:number[]):
  {page:number;first:string;last:string;count:number;totalPages:number}|null{
  if(page<1||page>pageStarts.length) return null;
  const first=pageStarts[page-1];
  let last:string;
  if(page<pageStarts.length){
    const prev=previousAyahKey(pageStarts[page],ayahCounts);
    last=prev&&ayahOrdinal(prev,ayahCounts)>=ayahOrdinal(first,ayahCounts)?prev:first;
  }else{
    last=`${ayahCounts.length}:${ayahCounts[ayahCounts.length-1]}`;
  }
  return {page,first,last,count:Math.max(1,ayahOrdinal(last,ayahCounts)-ayahOrdinal(first,ayahCounts)+1),totalPages:pageStarts.length};
}
/** Validate a persisted saved plan (unknown JSON) or return null. */
export function parseSavedPlan(raw:unknown):SavedPlan|null{
  if(!raw||typeof raw!=='object') return null;
  const o=raw as Record<string,unknown>;
  if(!Array.isArray(o.keys)||!Array.isArray(o.done)||typeof o.at!=='number') return null;
  const keys=o.keys.filter((k):k is string=>typeof k==='string'&&/^\d+:\d+$/.test(k));
  if(!keys.length) return null;
  const done=o.done.filter((k):k is string=>typeof k==='string'&&keys.includes(k));
  return {keys,done:[...new Set(done)],at:o.at};
}
/** Resume step: first undone key, with that key marked done in the
 *  returned plan (caller persists it, then practises `key`). */
export function resumeNext(saved:SavedPlan|null):{key:string;saved:SavedPlan}|null{
  if(!saved) return null;
  const key=saved.keys.find(k=>!saved.done.includes(k));
  if(!key) return null;
  return {key,saved:{...saved,done:[...saved.done,key]}};
}
