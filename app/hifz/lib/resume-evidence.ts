// Only a growing run with the same acoustic start can support a weak word.
// A lone jump, duplicate callback or elapsed wall time cannot fill a gap.
type Hit = {start:number; end:number; ms:number; confidence:number; per:number};
export class ResumeEvidence {
  private frames=new Map<number,Hit>();
  reset(){this.frames.clear()}
  push(hit:Hit) {
    const {start,end,ms,per,confidence}=hit;
    if(start<0 || end<start || end-start>7 || ![ms,per,confidence].every(Number.isFinite))return;
    const old=this.frames.get(end);
    if(old && old.start===start && old.ms===ms)return;
    this.frames.set(end,hit);
  }
  anchored(start:number,end:number) {
    const last=this.frames.get(end);
    if(!last || last.start!==start || end-start<1 || end-start>6 ||
       last.per>0.16 || last.confidence<0.40)return false;
    let clock=last.ms, clean=last.per<=0.06;
    for(let j=end-1;j>=start;j--){
      const step=this.frames.get(j);
      if(!step && j===start) return clean || end-start>=3;
      if(!step || step.start!==start || step.per>0.26 || step.ms+80>clock || clock-step.ms>6000)return false;
      if(step.per<=0.06)clean=true;
      clock=step.ms;
    }
    return clean || end-start>=2;
  }
  startsWithCleanWord(start:number){
    const step=this.frames.get(start);
    return !!step && step.per===0 && step.start===start && step.confidence>=0.5 && [2,3,4].some(n=>this.anchored(start,start+n));
  }
  cleanPair(start:number){
    const a=this.frames.get(start), b=this.frames.get(start+1);
    return !!a && !!b && a.start===start && b.start===start && a.per===0 && b.per===0 &&
      a.confidence>=0.35 && b.confidence>=0.35 && b.ms>=a.ms+100 && b.ms-a.ms<5000;
  }
  cleanRestart(start:number){
    if(this.cleanPair(start))return true;
    for(let i=start+1;i<=start+4;i++){
      const h=this.frames.get(i);
      if(h && h.per===0 && (h.confidence>=0.5 || (h.confidence>=0.35 && this.frames.get(start)?.per===0)) && this.anchored(start,i))return true;
    }
    return false;
  }
}
// Local timing for review. No estimate is allowed to seek beyond the take.
export type ReviewWord={status:string; clipStartMs?:number;clipEndMs?:number};
export function reviewWindows(words:ReviewWord[],seconds:number){
  const end=Math.max(0,seconds);
  let n=words.length;
  while(n && words[n-1].status==='not-reached')n--;
  const points=new Array<number>(n+1);
  points[n]=end;
  let prev=-1;
  for(let i=0;i<=n;i++){
    const value=i===n?end:(words[i].clipStartMs??NaN)/1000;
    if(!Number.isFinite(value)||value<0||value>end||(prev>=0&&value<points[prev]))continue;
    const left=Math.max(prev,0),base=points[left]??0;
    for(let k=left;k<i;k++)points[k]=base+(value-base)*(k-left)/(i-left);
    points[i]=value;prev=i;
  }
  return words.slice(0,n).map((w,i)=>{
    const start=points[i], edge=(w.clipEndMs??NaN)/1000;
    const stop=Number.isFinite(edge)&&edge>start&&edge<=end?edge:points[i+1];
    return {startSec:start,endSec:Math.min(end,Math.max(start+0.12,stop))};
  });
}
