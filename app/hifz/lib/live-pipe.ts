// One AudioWorklet for capture, replay and recognition. The SDK serialises
// pushAudio and end. A late JS task is not evidence of missing audio.
import type { SessionResult } from './tilawa';

type Sink = { pushAudio(samples: Float32Array, rate: number): Promise<unknown>; end(): Promise<any[]> };
type Block = Float32Array;
export function capturePipe(ctx:AudioContext, release:()=>void) {
  let sink: ((data:Block)=>void)|null=null, attached=false, closed=false;
  let drained:Promise<void>=Promise.resolve(),flush=()=>{};
  let transition:Promise<void>=Promise.resolve();
  let fault=false, pending: Block[] = [], waiting=0;
  let total=0,stream: MediaStream|undefined;
  let resolveReady!:(ok:boolean)=>void;
  const ready=new Promise<boolean>(resolve=>{resolveReady=resolve});
  const lost=()=>{if(!closed)fault=true};
  const state=()=>{if((ctx.state as string)==='interrupted')lost()};
  const cleanup=()=>{
    closed=true;sink=null;pending=[];waiting=0;
    ctx.removeEventListener('statechange',state);
    stream?.getAudioTracks().forEach(t=>{
      t.removeEventListener('mute',lost); t.removeEventListener('ended',lost);
    });
    resolveReady(false);
  };
  return {
    ready, lost, cleanup,
    // Serialize even when a quick Resume/Stop arrives before suspend resolves.
    pause(sync:()=>Promise<void>){
      return transition=transition.then(async()=>{
        if(closed)return;
        if(ctx.state==='running'){
          await sync();
          if(!closed)await ctx.suspend();
        }
      }).catch(lost);
    },
    resume(){
      return transition=transition.then(async()=>{
        if(!closed&&ctx.state==='suspended')await ctx.resume();
        if(!closed&&ctx.state!=='running')lost();
      }).catch(lost);
    },
    settle(){return transition},
    connected(s:MediaStream){
      if(closed)return;
      stream=s;
      ctx.addEventListener('statechange',state);
      s.getAudioTracks().forEach(t=>{
        if(t.muted||t.readyState==='ended')lost();
        t.addEventListener('mute',lost);t.addEventListener('ended',lost);
      });
      resolveReady(true);
    },
    failed(){resolveReady(false)},
    broken(){return fault},
    feed(data:Block){
      if(!attached||closed)return;
      if(sink)sink(data);
      else if(waiting+data.length<=ctx.sampleRate*15){pending.push(data);waiting+=data.length}
      else lost();
    },
    // Identity detach: a segment restart attaches the NEW session
    // before the old segment ends (no audio gap), so detaching the
    // old segment must never clear the new segment's sink/flush.
    // The old code nulled the shared sink unconditionally — after
    // every restart the live feed accumulated in `pending` (15 s)
    // and then faulted, starving the new segment (V6.1 probe:
    // new session received 0 blocks after old detach).
    detach(own?:(data:Block)=>void){
      if(!own||sink===own){sink=null;flush();}
      return drained;
    },
    attach(session:Sink,level:(db:number)=>void,opening:Block|null,truncated:boolean) {
      if(truncated)lost();
      attached=true;
      const rate=ctx.sampleRate;
      // Serialise batches and yield to the browser during a cold start.
      // A queue of microtasks alone starves the worklet, Pause and Stop.
      const convert=rate===44100||rate===48000||rate===32000||rate===96000 ? converter(rate) : null;
      let queued=0,last=performance.now();
      const deliver=(block:Block)=>{
        if(!block.length)return;
        queued+=block.length;
        const hz=convert?16000:rate;
        if(queued>hz*135){fault=true;return}
        drained=drained.then(async()=>{
          if(performance.now()-last>=32){
            await new Promise<void>(ok=>setTimeout(ok,0));last=performance.now();
          }
          try{await session.pushAudio(block,hz)}
          catch{fault=true}
          finally{queued-=block.length}
        });
      };
      const send=(data:Block)=>{
        if(!data.length)return;
        total+=data.length;
        let energy=0;
        for(let i=0;i<data.length;i++)energy+=data[i]*data[i];
        level(10*Math.log10(energy/data.length+1e-12));
        deliver(convert?convert(data):data);
      };
      let flushed=false;
      const ownFlush=()=>{if(flushed)return;flushed=true;if(convert)deliver(convert(null));};
      flush=ownFlush;
      sink=send;
      if(opening) {
        // Same ordered stream through startup. Don't discard a short first block.
        const chunk=Math.round(rate*.24);
        for(let i=0;i<opening.length;i+=chunk)send(opening.subarray(i,i+chunk));
      }
      for(const data of pending)send(data);
      pending=[];waiting=0;
      let end: Promise<any[]>|undefined;
      return {sampleRate:rate,speaking:true,
      // Detach ONLY this attach (segment restart): flush this
      // attach's converter tail to its own session; if a newer
      // attach already owns the sink, leave it feeding.
      detach(){
        if(sink===send)sink=null;
        ownFlush();
        return drained;
      },
      stop(){
        if(!end){
          ownFlush();cleanup();release();
          console.log('[tilawa] continuous-capture-ms:',Math.round(1000*total/rate));
          end=drained.then(()=>session.end()).catch(()=>{fault=true;return []});
        }
        return end;
      }};
    },
  };
}
export function ungraded(result:SessionResult):SessionResult {
  return {...result,interrupted:true,unclear:true,correctCount:0,reachedCount:0,missedCount:0,
    extraCount:0,uncertainCount:0,selfCorrectedCount:0,mistakes:[],pronunciationNotes:[],
    words:result.words.map(w=>({...w,status:'not-reached' as const}))};
}

// Same low-pass cutoff and Hann-windowed sinc as the SDK. Cache the finite
// phases once, so a 44.1/48 kHz stream is filtered once rather than twice.
// Continuous sample indices make the result independent of block boundaries.
export function converter(rate:number) {
  const output=16000, cutoff=.95*output/rate, width=Math.ceil(16/cutoff);
  const phases=new Map<number,Float64Array>();
  let history=new Float32Array(0),input=0,out=0;
  return (chunk:Float32Array|null)=>{
    const base=input-history.length;
    const data=new Float32Array(history.length+(chunk?chunk.length:width+1));
    data.set(history);if(chunk){data.set(chunk,history.length);input+=chunk.length}
    const end=Math.ceil(Math.max(0,input-(chunk?width:0))*output/rate);
    const result=new Float32Array(end-out);
    for(let j=0;out<end;out++,j++){
      const pos=out*rate,phase=pos%output;
      let weights=phases.get(phase);
      if(!weights){
        weights=new Float64Array(width*2);
        let sum=0;
        for(let k=0;k<weights.length;k++){
          const d=k+1-width-phase/output,x=Math.PI*d*cutoff;
          const tap=(x===0?1:Math.sin(x)/x)*(.5+.5*Math.cos(Math.PI*d/(width+1)));
          weights[k]=tap;sum+=tap;
        }
        for(let k=0;k<weights.length;k++)weights[k]/=sum;
        phases.set(phase,weights);
      }
      const offset=Math.floor(pos/output)-base-width+1;
      let y=0;
      for(let k=Math.max(0,-offset);k<weights.length;k++)y+=data[k+offset]*weights[k];
      result[j]=y;
    }
    history=data.slice(-2*width-1);
    return result;
  };
}
