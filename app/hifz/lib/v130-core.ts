// v1.30 pure core: mic honesty, smoothness helpers, display prefs.
// Binding: tracking is pending only (no credit/mastery), check-gap is
// uncertain only (never upgraded/demoted by inference), no false green.
export type TrackingInput={state:string;confidence:number;observed:boolean;flagged:boolean;uncertain:boolean;idx?:number;floorIdx:number;anchorIdx:number|null};
export function shouldShowTracking(i:TrackingInput):boolean{
  if(i.observed||i.flagged||i.uncertain) return false;
  if(i.idx!==undefined&&i.idx<i.floorIdx) return false;
  if(i.anchorIdx!==null&&i.idx!==undefined&&i.idx<i.anchorIdx) return false;
  // Sub-anchor locked or corroborated ambiguous: blue pending, never green.
  if(i.state==='locked') return i.confidence<0.5&&i.confidence>=0.25;
  if(i.state==='ambiguous') return i.confidence>=0.35;
  return false;
}
export function expandOmissionSpan(orderedKeys:string[],startKey:string,endKey?:string|null,max=256):string[]{
  const s=orderedKeys.indexOf(startKey); if(s<0) return [];
  if(!endKey) return [startKey];
  const e=orderedKeys.indexOf(endKey); if(e<s||e-s+1>max) return [startKey];
  return orderedKeys.slice(s,e+1);
}
/** Interior bounded not-reached runs -> checkGap indices. Excludes graced/flagged etc via caller set. */
export function checkGapIndices(statuses:string[],exclude:Set<number>,maxGap=40):number[]{
  const out:number[]=[]; let i=0;
  const ok=(s:string)=>s==='correct'||s==='self-corrected';
  while(i<statuses.length){
    if(statuses[i]!=='not-reached'||exclude.has(i)){i++;continue;}
    let j=i; while(j<statuses.length&&statuses[j]==='not-reached'&&!exclude.has(j)) j++;
    if(i>0&&j<statuses.length&&ok(statuses[i-1])&&ok(statuses[j])&&(j-i)<=maxGap){
      for(let k=i;k<j;k++) out.push(k);
    }
    i=j;
  }
  return out;
}
export type AudioWarning=''|'interrupted'|'clipping'|'noise'|'tooQuiet';
export function audioWarningV2(i:{now:number;startedAt:number;lastSampleAt:number;levelsDb:number[];floorDb:number;recognized:boolean;interrupted?:boolean}):AudioWarning{
  if(i.interrupted||i.now-i.lastSampleAt>2500) return 'interrupted';
  const n=i.levelsDb.length;
  if(n>=6){const clip=i.levelsDb.filter(d=>d>=-3).length; if(clip>=Math.max(6,Math.ceil(n*0.12))) return 'clipping';}
  const elapsed=i.now-i.startedAt;
  if(elapsed>3200&&i.floorDb>-34&&!i.recognized) return 'noise';
  if(elapsed>1800&&n>0&&Math.max(...i.levelsDb)<-50) return 'tooQuiet';
  return '';
}
export function quantile(sorted:number[],q:number):number{
  if(!sorted.length) return NaN; const p=Math.min(sorted.length-1,Math.max(0,Math.floor(q*sorted.length))); return sorted[p];
}
export interface CalibrationResult{floorDb:number|null;verdict:'ok'|'tooQuiet'|'clipping'|'noise'|'short';ambientDb:number|null;voiceDb:number|null}
export function calibrationQuantiles(ambientDb:number[],voiceDb:number[]):CalibrationResult{
  if(ambientDb.length<5||voiceDb.length<10) return {floorDb:null,verdict:'short',ambientDb:null,voiceDb:null};
  const a=[...ambientDb].sort((x,y)=>x-y), v=[...voiceDb].sort((x,y)=>x-y);
  const ambient=quantile(a,0.75), voice=quantile(v,0.75), peak=v[v.length-1];
  if(peak>=-3&&v.filter(d=>d>=-3).length>=Math.max(3,v.length*0.1)) return {floorDb:null,verdict:'clipping',ambientDb:ambient,voiceDb:voice};
  if(voice<=-52) return {floorDb:null,verdict:'tooQuiet',ambientDb:ambient,voiceDb:voice};
  if(ambient>-34) return {floorDb:null,verdict:'noise',ambientDb:ambient,voiceDb:voice};
  if(voice-ambient<=8) return {floorDb:null,verdict:'noise',ambientDb:ambient,voiceDb:voice};
  const floor=Math.max(-62,Math.min(-38,Math.round(ambient+7)));
  return {floorDb:floor,verdict:'ok',ambientDb:ambient,voiceDb:voice};
}
export function lagDiagnostics(lags:number[],peakDb:number|null,startKey:string|null){
  if(!lags.length) return {p50:null as number|null,p95:null as number|null,peakDb,startKey,n:0};
  const s=[...lags].sort((a,b)=>a-b);
  return {p50:quantile(s,0.5),p95:quantile(s,0.95),peakDb,startKey,n:s.length};
}
/** Passage window: page surahs + adjacent continuation; short surah extend; cross-surah suppression. */
export function passageWindow(i:{pageSurahs:number[];adjacentSurahs?:number[];startSurah:number;surahWords:number;surahAyahs:number}){
  const surahs=[...new Set([...i.pageSurahs,...(i.adjacentSurahs??[])])];
  const extend=i.surahWords<=350&&i.surahAyahs<=80;
  return {surahs,extendShortSurah:extend,toSurah:surahs.length>1?surahs[surahs.length-1]:i.startSurah,
    suppressPreAnchorOtherSurah:(keySurah:number,lockedSurah:number|null)=>lockedSurah!==null&&keySurah!==lockedSurah};
}
export function tailTranscript(words:string[],tail=6):string{return words.slice(-tail).join(' ');}
export function binarySearchVisible(tops:number[],scrollTop:number):number{
  let lo=0,hi=tops.length-1,ans=0;
  while(lo<=hi){const mid=(lo+hi)>>1; if(tops[mid]<=scrollTop){ans=mid;lo=mid+1;}else hi=mid-1;}
  return ans;
}
export function groupPageItems<T extends {page:number}>(items:T[]):Map<number,T[]>{
  const m=new Map<number,T[]>(); for(const it of items){const a=m.get(it.page)??[];a.push(it);m.set(it.page,a);} return m;
}
export type PerfMode='auto'|'smooth'|'battery'|'light';
export function resolvePerfMode(mode:PerfMode,env:{saveData?:boolean;deviceMemory?:number;cores?:number}):Exclude<PerfMode,'auto'>{
  if(mode!=='auto') return mode;
  if(env.saveData) return 'battery';
  if((env.deviceMemory??8)<=2||(env.cores??8)<=2) return 'light';
  return 'smooth';
}
export type SkinName='original'|'emerald'|'medina'|'parchment'|'midnight'|'amoled'|'contrast'|'system';
export type BaseTheme='light'|'dark'|'sepia'|'auto';
/** Candidate v1.36 bases (DESIGN-EXTRACTION §2.1): original restores the
 *  theme held before a skin (null = keep/restore `before`), system=auto. */
export const THEME_MAP:Record<SkinName,BaseTheme|null>={original:null,emerald:'dark',medina:'light',parchment:'sepia',midnight:'dark',amoled:'dark',contrast:'light',system:'auto'};
export const SKIN_NAMES=Object.keys(THEME_MAP) as SkinName[];
export interface DisplayPrefs{perf:PerfMode;theme:SkinName;hand:'default'|'left'|'right';reduceMotion:boolean;before?:BaseTheme}
export const DISPLAY_DEFAULTS:DisplayPrefs={perf:'auto',theme:'original',hand:'default',reduceMotion:false};
export function resolveDisplayPrefs(s:unknown):DisplayPrefs{
  const o=(s&&typeof s==='object'?s:{}) as Record<string,unknown>;
  // v1.30 stored 'high-contrast'; candidate name is 'contrast'.
  const themeRaw=o.theme==='high-contrast'?'contrast':o.theme;
  const theme=(typeof themeRaw==='string'&&themeRaw in THEME_MAP?themeRaw:'original') as SkinName;
  const before=['light','dark','sepia','auto'].includes(o.before as string)?o.before as BaseTheme:undefined;
  return {perf:['auto','smooth','battery','light'].includes(o.perf as string)?o.perf as PerfMode:'auto',
    theme,hand:o.hand==='left'||o.hand==='right'?o.hand:'default',reduceMotion:o.reduceMotion===true,...(before?{before}:{})};
}
/** Base theme to paint for a skin; original restores `before` (or current). */
export function skinBaseTheme(prefs:DisplayPrefs,current:BaseTheme):BaseTheme{
  const base=THEME_MAP[prefs.theme];
  if(base) return base;
  return prefs.before??current;
}
/** Reduce-motion is on for the manual toggle OR battery/light perf. */
export function effectiveReduceMotion(prefs:DisplayPrefs,resolvedPerf:Exclude<PerfMode,'auto'>):boolean{
  return prefs.reduceMotion||resolvedPerf==='battery'||resolvedPerf==='light';
}
/** When leaving original/system for a skin, remember the prior base. */
export function nextDisplayPrefs(cur:DisplayPrefs,patch:Partial<DisplayPrefs>,currentBase:BaseTheme):DisplayPrefs{
  const next=resolveDisplayPrefs({...cur,...patch});
  if(patch.theme&&patch.theme!=='original'&&patch.theme!=='system'&&(cur.theme==='original'||cur.theme==='system')&&!cur.before){
    next.before=currentBase;
  }
  return next;
}
/** Dispute semantics explicit: excludes from weak practice only; score/history/streak/due unchanged. */
export function disputeWord(disputes:Record<string,number>,key:string,now:number){return {...disputes,[key]:now};}
export function undisputeWord(disputes:Record<string,number>,key:string){const n={...disputes};delete n[key];return n;}
export function isDisputed(disputes:Record<string,number>,key:string){return key in disputes;}
