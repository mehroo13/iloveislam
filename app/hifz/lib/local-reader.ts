// The signed Android package holds a versioned, read-only snapshot of all
// Madani 1405 pages. Other layouts regroup these same words by position.
import { hashes } from '../data/reader143-hashes';
import type {ReaderPageData} from './reader-page';
import {validateReaderPage} from './reader-page-integrity';

const recent = new Map<number,Promise<ReaderPageData | null>>();
export function localReaderAvailable() {
  return typeof window !== 'undefined' && ['localhost','127.0.0.1'].includes(window.location.hostname);
}
export function localPage(n:number):Promise<ReaderPageData | null> {
  if(!localReaderAvailable() || !Number.isInteger(n) || !hashes[n]) return Promise.resolve(null);
  const hit=recent.get(n);
  if(hit) {
    recent.delete(n);recent.set(n,hit);
    return hit;
  }
  const job=read(n).catch(()=>null);
  recent.set(n,job);
  if(recent.size>12) recent.delete(recent.keys().next().value!);
  void job.then(v=>{if(!v && recent.get(n)===job)recent.delete(n)});
  return job;
}
async function read(n:number) {
  const ctrl=new AbortController();
  const timer=setTimeout(()=>ctrl.abort(),3500);
  try {
    const response=await fetch('/reader143/'+n+'.json',{signal:ctrl.signal});
    if(!response.ok)return null;
    const bytes=await response.arrayBuffer();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    if(digest!==hashes[n])return null;
    const d=JSON.parse(new TextDecoder().decode(bytes)) as ReaderPageData;
    return validateReaderPage(d,n).ok?d:null;
  } finally {
    clearTimeout(timer);
  }
}
