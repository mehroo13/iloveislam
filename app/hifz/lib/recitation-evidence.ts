// Keep competing interpretations of the same passage separate. The recogniser
// may revise an event in place or send a second event for the same position.
export class PendingSpans {
  private byId=new Map<string,string[]>();
  private count=new Map<string,number>();
  readonly keys=new Set<string>();
  replace(id:string,span:string[]) {
    for(const k of this.byId.get(id)??[]){
      const n=(this.count.get(k)??1)-1;
      if(!n){this.count.delete(k);this.keys.delete(k)}else this.count.set(k,n);
    }
    if(!span.length){this.byId.delete(id);return}
    this.byId.set(id,span);
    for(const k of span){this.keys.add(k);this.count.set(k,(this.count.get(k)??0)+1)}
  }
}

type Lock={timeMs:number;confidence:number};
type Flag={state:string;errorClass:string;confidence:number};
type Cursor={first:number;after:number;at:number};
// A false lock at the head of a short ayah can use the sound of the
// following passage. Preserve the original observations for review. Never
// mark a passage missed on the basis of cursor distance alone.
export class PassageCheck {
  private conflicts:Cursor[]=[];
  private heard=new Map<number,string>();
  observe(index:number,kind:string,state:string,confidence:number,heard:string|undefined,len:number|null,at:number){
    if(index<0||confidence<.85||state!=='suspected')return;
    if(kind==='wrong_word'&&heard&&heard.length>=10)this.heard.set(index,heard);
    if(kind==='skipped_passage'&&len&&len>=3&&len<=24)this.conflicts.push({first:index,after:index+len,at});
  }
  apply(keys:string[],result:string[],phones:Record<string,string>,locks:Map<string,Lock[]>,
        flags:Map<string,Flag>,blocked:(i:number)=>boolean) {
    const chapter=(k:string)=>k?.slice(0,k.lastIndexOf(':'));
    for(const {first:i,after:j,at} of this.conflicts){
      if(i<1||j+1>=keys.length||!keys[i].endsWith(':1')||!keys[j].endsWith(':1')||
        result[i-1]!=='correct'||result[j]!=='correct'||result[j+1]!=='correct')continue;
      // Normalise the joined and pause forms of a terminal taa marbuta.
      const hear=this.heard.get(i)?.replace(/aت[iua]$/,'aه');
      const resumed=phones[chapter(keys[j])]?.replace(/\|/g,'');
      // The erroneous onset may differ. Require a long matching tail from
      // the next ayah and no such match in the word that received credit.
      if(!hear||!resumed||hear.length<11||!resumed.startsWith(hear.slice(1))&&
          resumed.slice(1,hear.length)!==hear.slice(1))continue;
      if(phones[chapter(keys[i])]?.replace(/\|/g,'').includes(hear.slice(1)))continue;
      const next=locks.get(keys[j+1])?.[0],prev=locks.get(keys[i-1])?.[0];
      if(!prev||!next||next.timeMs<=prev.timeMs||next.timeMs>at||prev.confidence<.5)continue;
      let split=i+1;
      while(split<j&&chapter(keys[split])===chapter(keys[i]))split++;
      if(split===j||split===i+1)continue;
      const segment=keys.slice(i,j);
      if(segment.some((k,d)=>blocked(i+d)||locks.get(k)?.some(x=>x.confidence>=.75||x.timeMs>=next.timeMs)))continue;
      if(!keys.slice(split,j).every((k,d)=>flags.get(k)?.errorClass==='skipped_passage'&&
          flags.get(k)?.state==='confirmed'&&result[split+d]==='missed'))continue;
      if(!keys.slice(i+1,split).every(k=>flags.get(k)?.errorClass==='wrong_word'&&
          flags.get(k)?.state==='confirmed'&&(flags.get(k)?.confidence??0)>=.85))continue;
      // A later measured lock must not be erased by an earlier hypothesis.
      result.fill('missed',i,split);
    }
  }
}
