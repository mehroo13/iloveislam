import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
const code=readFileSync(new URL('../app/hifz/lib/tilawa.ts',import.meta.url),'utf8').split('const TAP_WORKLET = `')[1].split('`')[0];
for(const sampleRate of [16000,44100,48000]){
 test('Recording batches preserve samples through stop and acknowledge flush at '+sampleRate,()=>{
  let Processor;
  const sent=[];
  runInNewContext(code,{sampleRate,registerProcessor:(name,ctor)=>{assert.equal(name,'tilawa-tap-buffer');Processor=ctor},AudioWorkletProcessor:class{port={postMessage:v=>sent.push(v)}}});
  const tap=new Processor(),input=Float32Array.from({length:sampleRate+123},(_,i)=>i/sampleRate);
  for(let i=0;i<input.length;i+=128)tap.process([[input.subarray(i,i+128)]]);
  assert.equal(sent.length,25);
  assert.ok(sent.every(block=>block.length===Math.round(sampleRate*0.04)));
  tap.port.onmessage();
  assert.equal(sent.pop(),'ready147');
  assert.deepEqual(sent.flatMap(a=>[...a]),[...input]);
  tap.port.onmessage();
  assert.equal(sent.pop(),'ready147');assert.equal(sent.length,26);
 });
}
