import test from 'node:test';
import assert from 'node:assert/strict';
import {compileTs} from './helpers.mjs';
const c=compileTs('app/hifz/progress.ts','app/hifz/lib/verified-restore.ts','app/hifz/lib/lessons.ts','app/hifz/lib/position-guard.ts','app/hifz/lib/recitation-evidence.ts','app/hifz/lib/fsrs.ts');
const P=c.load('app/hifz/progress.ts'),lib=n=>c.load('app/hifz/lib/'+n+'.ts');
const {parseLessons,parseCode,lessonCode,focusToday}=lib('lessons');
const {restoreVerified}=lib('verified-restore');
const {PositionGuard}=lib('position-guard');
const {PassageCheck,PendingSpans}=lib('recitation-evidence');
const {newCard}=lib('fsrs');
test.after(()=>c.cleanup());
test('teacher lesson code carries only verse references, accepts both local digit sets',()=>{
 const lesson=parseCode('ILI2-68-1-5');
 assert.equal(lessonCode({...lesson,note:'private'}),'ILI2-68-1-5');
 assert.deepEqual(parseCode('ili2-۶۸-۱-۵'),lesson);
 assert.deepEqual(parseCode('ILI2-٦٨-١-٥'),lesson);
 for(const bad of ['ILI2-68-2-1','ILI2-68-0-1','ILI2-68-1-53','ILI2-1-1-8','ILI2-115-1-1','ILI2-2-1-286?user=x',''])assert.equal(parseCode(bad),null);
 assert.ok(parseCode('ILI2-2-1-286'));
 assert.throws(()=>parseLessons(JSON.stringify([lesson,lesson])));
 assert.throws(()=>parseLessons(JSON.stringify([{...lesson,cursor:8}])));
 assert.throws(()=>parseLessons(JSON.stringify([{...lesson,note:'a'.repeat(601)}])));
});
test('personalised review excludes disputed ayahs and future cards and prioritises a recent failure',()=>{
 const now=90000000,card=k=>({...newCard(k,now),lastReview:now-90,stability:5});
 const b={cards:{'1:1':card('1:1'),'1:2':card('1:2'),'1:3':{...card('1:3'),due:now+1},'1:4':card('1:4')}};
 const w={'1:2':{at:now,failed:true},'1:4':{at:now,failed:true},'9:500':{due:0}};
 const before=JSON.stringify([b,w]);const q=focusToday(b,w,new Set(['1:4']),now,5);
 assert.deepEqual(q.map(x=>x.key),['1:2','1:1']);assert.equal(q[0].reason,'lesson.repeat');
 assert.equal(JSON.stringify([b,w]),before);
});
test('overlapping suspected omissions retain independent checker ids',()=>{
 const p=new PendingSpans();p.replace('one',['a','b']);p.replace('two',['b','c']);p.replace('one',[]);
 assert.deepEqual([...p.keys],['b','c']);p.replace('two',['d']);assert.deepEqual([...p.keys],['d']);
});
test('out-of-order and duplicate locks cannot light the next repeated word',()=>{
 const p=new PositionGuard(['a','a','c','a']);assert.ok(p.accept(0,200));assert.ok(p.accept(0,500));
 assert.ok(!p.accept(1,510));assert.ok(!p.accept(1,210));assert.ok(p.accept(1,710));assert.ok(!p.accept(3,728));
 assert.ok(!p.accept(4,800));p.reset();assert.ok(p.accept(3,1));
});
test('passage rescue needs independent phonetic and skip evidence, excludes capture loss',()=>{
 const k=['1:1:1','1:2:1','1:2:2','1:3:1','1:3:2','1:4:1','1:4:2'],r=['correct','correct','wrong','missed','missed','correct','correct'];
 const f=new Map([[k[2],{errorClass:'wrong_word',state:'confirmed',confidence:.95}],...[3,4].map(i=>[k[i],{errorClass:'skipped_passage',state:'confirmed',confidence:.95}])]);
 const m=new Map([[k[0],[{timeMs:20,confidence:1}]],[k[6],[{timeMs:50,confidence:.45}]]]);
 const p=new PassageCheck();p.observe(1,'skipped_passage','suspected',.96,null,4,100);
 function check(blocked,word='Xbcdefghijklm'){const a=r.slice();p.apply(k,a,{'1:4':word},m,f,blocked);return a}
 assert.deepEqual(check(()=>false),r);
 p.observe(1,'wrong_word','suspected',.94,'abcdefghijklm',null,45);
 assert.deepEqual(check(i=>i===1),r);assert.deepEqual(check(()=>false,'definitely-different'),r);
 assert.deepEqual(check(()=>false).slice(1,5),Array(4).fill('missed'));
 m.set(k[1],[{timeMs:30,confidence:.9}]);assert.deepEqual(check(()=>false),r);
});
function setup(){
 const before=new Map([['ili_hifz_v1','old'],['ili_sessions_v1','preserve'],['unrelated','safe']]);
 const m=new Map(before),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
 const lessons=JSON.stringify([parseCode('ILI2-68-1-5')]);
 const d=P.importProgress(P.exportProgress(P.createDefaultProgress(),[],P.createDefaultSettings(),{localData:{ili_lessons_v1:lessons}}));
 const store=()=>{P.applyBackupLocalData(d.localData,storage);for(const [key,x] of Object.entries({ili_hifz_v1:d.progress,ili_hifz_settings_v1:d.settings,ili_hifz_mistakes_v1:[],quran_bookmarks_v2:[],ili_goals_v1:[],hifz_challenges_v1:[]}))storage.setItem(key,JSON.stringify(x))};
 return {d,store,before,m,storage,lessons};
}
test('readback rejects silent failure and restores all previous values',()=>{
 const {d,store,before,m,storage}=setup();
 assert.equal(restoreVerified(d,()=>{store();m.delete('ili_goals_v1')},storage),'failed');
 assert.deepEqual(m,before);
 assert.equal(restoreVerified(d,()=>{store();throw Error('quota')},storage),'failed');assert.deepEqual(m,before);
});
test('rollback failure is disclosed and an unreadable store cannot trigger writes',()=>{
 const {d,store,storage}=setup();const noRead={...storage,getItem(){throw Error('access')}};
 let ran=false;assert.equal(restoreVerified(d,()=>{ran=true},noRead),'failed');assert.equal(ran,false);
 assert.equal(restoreVerified(d,()=>{store();storage.setItem=()=>{throw Error('quota')};throw Error()},storage),'incomplete');
});
test('complete restore verifies lesson data, removes obsolete keys and preserves unrelated data',()=>{
 const {d,store,m,storage,lessons}=setup();assert.equal(restoreVerified(d,store,storage),'ok');
 assert.equal(m.get('ili_lessons_v1'),lessons);assert.equal(m.get('unrelated'),'safe');assert.equal(m.has('ili_sessions_v1'),false);
});
