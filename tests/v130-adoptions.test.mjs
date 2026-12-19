import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileTs, repoRoot } from './helpers.mjs';
const c1=compileTs('app/hifz/lib/v130-core.ts'); const V=c1.load('app/hifz/lib/v130-core.ts');
const c2=compileTs('app/hifz/lib/practice-planner.ts'); const P=c2.load('app/hifz/lib/practice-planner.ts');
const c3=compileTs('app/hifz/lib/backup-vault.ts'); const B=c3.load('app/hifz/lib/backup-vault.ts');
test.after(()=>{c1.cleanup();c2.cleanup();c3.cleanup();});

test('tracking pending never credit: eligibility gates',()=>{
  const base={state:'ambiguous',confidence:0.4,observed:false,flagged:false,uncertain:false,idx:5,floorIdx:0,anchorIdx:null};
  assert.equal(V.shouldShowTracking(base),true);
  assert.equal(V.shouldShowTracking({...base,observed:true}),false);
  assert.equal(V.shouldShowTracking({...base,state:'locked',confidence:0.9}),false,'locked high is green path, not tracking');
  assert.equal(V.shouldShowTracking({...base,idx:0,floorIdx:2}),false);
  const src=readFileSync(join(repoRoot,'app/hifz/lib/tilawa.ts'),'utf8');
  assert.match(src,/tracking pending/); assert.doesNotMatch(src,/tracking.*correctCount/);
});
test('omission span contiguous only, capped',()=>{
  const keys=['1:1:1','1:1:2','1:1:3','1:2:1'];
  assert.deepEqual(V.expandOmissionSpan(keys,'1:1:1','1:1:3'),keys.slice(0,3));
  assert.deepEqual(V.expandOmissionSpan(keys,'1:1:3','1:1:1'),['1:1:3']);
  assert.deepEqual(V.expandOmissionSpan(keys,'1:1:2',null),['1:1:2']);
});
test('checkGap interior only, excluded graced',()=>{
  assert.deepEqual(V.checkGapIndices(['correct','not-reached','not-reached','correct'],new Set()),[1,2]);
  assert.deepEqual(V.checkGapIndices(['not-reached','correct'],new Set()),[]);
  assert.deepEqual(V.checkGapIndices(['correct','not-reached','correct'],new Set([1])),[]);
  const src=readFileSync(join(repoRoot,'app/hifz/lib/tilawa.ts'),'utf8');
  // One mic: check-gap words stay upgradeable only via the best-
  // grading merge decision, which keeps them on checkGap.
  assert.match(src,/checkGap: w\.checkGap/);
  assert.match(src,/mergeDecisionImproved/);
});
test('audio warning + calibration quantiles',()=>{
  assert.equal(V.audioWarningV2({now:10000,startedAt:0,lastSampleAt:0,levelsDb:[],floorDb:-60,recognized:false}),'interrupted');
  assert.equal(V.audioWarningV2({now:10000,startedAt:0,lastSampleAt:10000,levelsDb:Array(20).fill(-1),floorDb:-60,recognized:true}),'clipping');
  assert.equal(V.audioWarningV2({now:10000,startedAt:0,lastSampleAt:10000,levelsDb:Array(20).fill(-20),floorDb:-30,recognized:false}),'noise');
  assert.equal(V.audioWarningV2({now:10000,startedAt:0,lastSampleAt:10000,levelsDb:Array(20).fill(-60),floorDb:-65,recognized:false}),'tooQuiet');
  const cal=V.calibrationQuantiles(Array(10).fill(-55),Array(20).fill(-20));
  assert.equal(cal.verdict,'ok'); assert.ok(cal.floorDb>=-62&&cal.floorDb<=-38);
  assert.equal(V.calibrationQuantiles(Array(10).fill(-55),Array(20).fill(-60)).verdict,'tooQuiet');
});
test('lag diagnostics + passage window + smoothness helpers',()=>{
  const d=V.lagDiagnostics([100,200,300,400],-12,'1:1:1'); assert.equal(d.p50,300); assert.equal(d.peakDb,-12);
  const w=V.passageWindow({pageSurahs:[112,113],adjacentSurahs:[114],startSurah:112,surahWords:100,surahAyahs:5});
  assert.equal(w.extendShortSurah,true); assert.equal(w.toSurah,114);
  assert.equal(w.suppressPreAnchorOtherSurah(112,113),true);
  assert.equal(V.tailTranscript(['a','b','c','d','e','f','g']), 'b c d e f g');
  assert.equal(V.binarySearchVisible([0,100,200,300],250),2);
  assert.equal(V.groupPageItems([{page:1},{page:1},{page:2}]).get(1).length,2);
});
test('planner helped never clean, page drills, surprise, recall',()=>{
  const plan=P.dailyPlan({minutes:15,due:['1:1'],weak:['1:2','1:1'],sabqi:['1:3'],manzil:['1:4'],sabaq:['1:5']});
  assert.equal(plan[0].kind,'due'); assert.equal(new Set(plan.map(x=>x.key)).size,plan.length);
  assert.equal(P.planResult({helped:true,correct:true,streak:2,now:1000}).clean,false);
  assert.equal(P.planResult({helped:false,correct:true,streak:0,now:0}).due,86400000);
  assert.deepEqual(P.pageConnectionDrills(['1:1','2:1','2:6'],2),{page:2,first:'2:1',previousLast:'1:1',nextFirst:'2:6',totalPages:3});
  assert.equal(P.surpriseTest(['1:1','1:2'],['1:2'],0,'memorised'),'1:2');
  assert.equal(P.recallMap([{key:'1:1',streak:5,failed:false}],()=>1)[0].band,'strong');
  assert.deepEqual(P.similarEndings([{key:'1:1',text:'z a b c'},{key:'1:2',text:'x a b c'}],'1:1'),['1:2']);
});
test('vault round-trip, wrong/short rejected, plain still detectable',async()=>{
  const sealed=await B.sealBackup('{"hello":1}','correct horse battery');
  assert.equal(B.isVault(sealed),true); assert.equal(B.isVault('{"hello":1}'),false);
  assert.equal(await B.unlockBackup(sealed,'correct horse battery'),'{"hello":1}');
  await assert.rejects(()=>B.unlockBackup(sealed,'wrong password here'));
  await assert.rejects(()=>B.sealBackup('x','short'));
});
test('display/perf/dispute semantics',()=>{
  assert.equal(V.resolvePerfMode('auto',{saveData:true}),'battery');
  assert.equal(V.resolvePerfMode('auto',{deviceMemory:2}),'light');
  assert.equal(V.resolvePerfMode('smooth',{}),'smooth');
  assert.equal(V.THEME_MAP.amoled,'dark');
  const d=V.disputeWord({},'1:1',5); assert.equal(V.isDisputed(d,'1:1'),true);
  assert.deepEqual(V.undisputeWord(d,'1:1'),{});
});
test('binding defaults preserved in source',()=>{
  const prog=readFileSync(join(repoRoot,'app/hifz/progress.ts'),'utf8');
  assert.match(prog,/saveAudio: true/);
  const studio=readFileSync(join(repoRoot,'app/hifz/lib/recitation-studio.ts'),'utf8');
  assert.match(studio,/phoneProcessing: false/); assert.match(studio,/engine: 'lite'/);
  const reader=readFileSync(join(repoRoot,'app/hifz/components/ReaderScreen.tsx'),'utf8');
  assert.match(reader,/queueWordBatch/); assert.match(reader,/slice\(-6\)/);
});
test('tafsir study bounded/wifi/bookmark/note/library',async()=>{
  const c=compileTs('app/hifz/lib/tafsir-study.ts'); const T=c.load('app/hifz/lib/tafsir-study.ts');
  let active=0,max=0; const got=await T.fetchBounded(['1:1','1:2','1:3','1:4','1:5'],2,async k=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return k;});
  assert.equal(got.size,5); assert.ok(max<=2);
  assert.equal(T.wifiGate('wifi',true),'prompt'); assert.equal(T.wifiGate('wifi',false),'allow'); assert.equal(T.wifiGate('any',true),'allow'); assert.equal(T.wifiGate('wifi',null),'allow','unknown (web cannot tell Wi-Fi from mobile) must not false-gate'); assert.equal(T.wifiGate('wifi',null,true),'prompt','data saver still prompts');
  let s={offline:{'169:1:1':'x'},bookmarks:[],notes:{}}; s=T.toggleBookmark(s,'169:1:1'); s=T.setNote(s,'169:1:1','n');
  assert.equal(s.bookmarks.length,1); assert.equal(T.libraryCount(s),1); assert.equal(T.removeOffline(s,'169:1:').offline['169:1:1'],undefined);
  c.cleanup();
});
test('planner full lists/activity/profiles/hide/resume',()=>{
  assert.equal(P.makeLists(['1:1'],[],[],null).length,4);
  assert.match(P.shareList({name:'due',keys:['1:1']}),/1:1/);
  assert.equal(P.activitySummary([{at:1000,clean:true}],1000)['7'].clean,1);
  assert.equal(P.profileKey(2,'base'),'base_p2'); assert.equal(P.profileKey(0,'base'),'base');
  assert.equal(P.hideMasked('alternate',2,false),true); assert.equal(P.hideMasked('first',1,false),false);
  assert.ok(P.resumablePlan({keys:['1:1'],done:[],at:0},1000)); assert.equal(P.resumablePlan({keys:['1:1'],done:[],at:0},25*3600000),null);
});
