'use client';
import {useState} from 'react';
import {useT, useUiLocale, formatDate} from '../lib/i18n';
import {ALL_SURAHS} from '../surahs';
import {focusToday, lessonCode, LESSONS_KEY, parseCode, parseLessons, type Lesson, type Focus} from '../lib/lessons';
import {mirrorKeyToIdb} from '../lib/store';

export function LessonDesk({current,go,focus}:{current:string;go:(k:string)=>void;focus:()=>Focus[]}) {
 const t=useT(), locale=useUiLocale();
 const base=parseCode('ILI2-'+current.replace(':','-')+'-'+current.split(':')[1])??parseCode('ILI2-1-1-1')!;
 const [s,S]=useState(base.s),[first,F]=useState(String(base.from)),[last,L]=useState(String(base.to));
 const [rows,setRows]=useState<Lesson[]|null>(()=>{try{return parseLessons(localStorage.getItem(LESSONS_KEY))}catch{return null}});
 const [today]=useState(focus),[msg,say]=useState(''),[code,C]=useState(''),[selected,select]=useState(()=>rows?.[0]?lessonCode(rows[0]):''),[draft,note]=useState(()=>rows?.[0]?.note??'');
 const limit=ALL_SURAHS.find(x=>x.id===s)?.ayahCount??1;
 const active=rows?.find(x=>lessonCode(x)===selected);
 function store(next:Lesson[]) {
   try{
     const raw=JSON.stringify(next);
     parseLessons(raw);
     if(!rows||JSON.stringify(parseLessons(localStorage.getItem(LESSONS_KEY)))!==JSON.stringify(rows))throw Error('reload');
     localStorage.setItem(LESSONS_KEY,raw);
     if(localStorage.getItem(LESSONS_KEY)!==raw)throw Error('storage');
     mirrorKeyToIdb(LESSONS_KEY);setRows(next);say(t('studio.saved'));return true;
   }catch{say(t('storage.saveFail'));return false}
 }
 function open(x:Lesson) {select(lessonCode(x));note(x.note)}
 function add(value:string){
   if(active&&draft!==active.note&&!confirm(t('lesson.discard')))return;
   const x=parseCode(value);
   if(!x||!rows){say(t('lesson.invalid'));return}
   const prev=rows.find(r=>lessonCode(r)===lessonCode(x));
   if(prev){open(prev);say(t('lesson.exists'));return}
   if(rows.length>=150){say(t('lesson.full'));return}
   x.updated=Date.now();
   if(store([x,...rows])){open(x);C('')}
 }
 function update(x:Lesson,cursor:number) {
   if(!rows)return;
   const y={...x,cursor,note:draft,updated:Date.now()};
   if(store([y,...rows.filter(z=>lessonCode(z)!==lessonCode(x))]))open(y)
 }
 if(rows===null)return <p role="alert">{t('storage.loadFail')}</p>;
 return <section className="ili-lessons" data-testid="lessons">
  <header><h3>{t('lesson.title')}</h3><p>{t('lesson.intro')}</p></header>
  <div className="lesson-panel">
   <label>{t('common.surah')}<select value={s} onChange={e=>{S(+e.target.value);F('1');L('1')}}>{ALL_SURAHS.map(x=><option key={x.id} value={x.id}>{x.id} · {locale==='ur'||locale==='ar'?x.arabic:x.name}</option>)}</select></label>
   <div className="lesson-grid">
    <label>{t('prog.fromAyah')}<input type="number" min="1" max={limit} inputMode="numeric" value={first} onChange={e=>F(e.target.value)}/></label>
    <label>{t('prog.toAyah')}<input type="number" min="1" max={limit} inputMode="numeric" value={last} onChange={e=>L(e.target.value)}/></label>
   </div>
   <button className="lesson-main" type="button" onClick={()=>add('ILI2-'+s+'-'+first+'-'+last)}>{t('sheet.saveRange')}</button>
   <details><summary>{t('lesson.code')}</summary>
    <input dir="ltr" aria-label={t('lesson.code')} autoComplete="off" maxLength={30} placeholder="ILI2-68-1-5" value={code} onChange={e=>C(e.target.value)}/>
    <button type="button" onClick={()=>add(code)}>{t('common.add')}</button>
   </details>
  </div>
  <output aria-live="polite">{msg}</output>
  {active&&<article key={selected} className="lesson-panel active">
    <div className="lesson-pair"><bdi>{selected}</bdi>
    <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(selected);say(t('search.copied'))}catch{say(t('chal.copyFailed'))}}}>{t('chal.copyCode')}</button></div>
    <progress aria-label={t('goal.sessionProgress')} max={active.to-active.from+1} value={active.cursor-active.from}/>
    <label>{t('lesson.note')}<textarea maxLength={600} rows={3} value={draft} dir="auto" onChange={e=>note(e.target.value)}/></label>
    <button type="button" onClick={()=>update(active,active.cursor)}>{t('studio.noteSave')}</button>
    {active.cursor<=active.to?<><button type="button" className="lesson-main" onClick={()=>{if(draft!==active.note&&(!rows||!store(rows.map(x=>x===active?{...x,note:draft,updated:Date.now()}:x))))return;go(active.s+':'+active.cursor)}}>{t('common.startReciting')} · <bdi>{active.s}:{active.cursor}</bdi></button>
    <button type="button" onClick={()=>update(active,active.cursor+1)}>{t('lesson.checked')} · <bdi>{active.s}:{active.cursor}</bdi></button></>:<strong>{t('goal.sessionComplete')}</strong>}
    {active.cursor>active.from&&<button type="button" onClick={()=>update(active,active.cursor-1)}>{t('lesson.back')}</button>}
    <button type="button" onClick={()=>{if(window.confirm(t('lesson.remove'))&&store(rows.filter(x=>x!==active)))select('')}}>{t('sheet.remove')}</button>
  </article>}
  {rows.length>0&&<section><h3>{t('lesson.saved')}</h3>{rows.map(x=><button type="button" className="lesson-pair" key={lessonCode(x)} aria-pressed={x===active} onClick={()=>{if(!active||draft===active.note||confirm(t('lesson.discard')))open(x)}}><bdi>{x.s}:{x.from}–{x.to}</bdi><span>{formatDate(x.updated,undefined,locale)} · {x.cursor-x.from}/{x.to-x.from+1}</span></button>)}</section>}
  {today.length>0&&<section><h3>{t('lesson.focus')}</h3><p>{t('learn.personalisationSub')}</p>
    {today.map(x=><button className="lesson-pair" type="button" key={x.key} onClick={()=>go(x.key)}><bdi>{x.key}</bdi><span>{t(x.reason)} ›</span></button>)}</section>}
 </section>
}
