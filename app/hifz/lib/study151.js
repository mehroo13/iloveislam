/** @type {any} */
const Study151=(()=>{
 const sizes=[7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6],ids=[20,22,97],names=['Saheeh International','Yusuf Ali','Maududi · اردو']
 const store='hifz-dynamic-study151-v1',url=n=>new URL('/offline/study151/'+n,location.origin).href
 const clean=x=>typeof x==='string'?x.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim():''
 function check(rows,n){
 if(!Array.isArray(rows)||rows.length!==sizes[n-1]||!rows.every((r,i)=>r.k===n+':'+(i+1)&&r.t.length===3&&r.t.every(x=>typeof x==='string'&&x.trim())&&r.w.length&&r.w.every(v=>v.length===4&&v.slice(0,3).every(x=>typeof x==='string'&&x.trim())&&(!v[3]||/^wbw\/\d+_\d+_\d+\.mp3$/.test(v[3])))))throw Error('Incomplete chapter '+n)
 return rows
 }
 function parse(data,n){
 return check(data.verses.map(v=>({k:v.verse_key,t:ids.map(id=>clean(v.translations.find(x=>x.resource_id===id)?.text)),w:v.words.filter(x=>x.char_type_name==='word').map((x,i)=>{
 if(x.position!==i+1)throw Error('position')
 return [x.text_uthmani,clean(x.translation?.text),clean(x.transliteration?.text),x.audio_url||'']
 })})),n)
 }
 async function read(n){
 try{const r=await caches.match(url(n),{cacheName:store});return r?check(await r.json(),n):null}catch{return null}
 }
 async function chapter(n,api,signal){
 const ctrl=new AbortController(),stop=()=>ctrl.abort(),timer=setTimeout(stop,45000)
 if(signal.aborted)stop()
 signal.addEventListener('abort',stop)
 try{const r=await fetch(api+'/verses/by_chapter/'+n+'?words=true&translations=20,22,97&per_page=all&word_fields=text_uthmani',{signal:ctrl.signal})
 if(!r.ok)throw Error('HTTP '+r.status)
 return parse(await r.json(),n)
 }finally{clearTimeout(timer);signal.removeEventListener('abort',stop)}
 }
 async function verify(){
 const list=[]
 for(let n=1;n<=114;n++)if(await read(n))list.push(n)
 return list
 }
 async function save(list,api,signal,report){
 const cache=await caches.open(store)
 for(const n of list){
 if(signal.aborted)return
 if(!await read(n)){
 const rows=await chapter(n,api,signal)
 if(signal.aborted)return
 await cache.put(url(n),new Response(JSON.stringify(rows),{headers:{'Content-Type':'application/json'}}))
 if(!await read(n))throw Error('Storage')
 }
 report(n)
 }
 }
 async function translated(opts){
  const id=ids.indexOf(opts.translationId)
  if(id<0||opts.khattab||opts.fetchFn)return null
  const rows=await read(opts.surahId)
  if(!rows||!opts.required.every(n=>rows[n-1]))return null
  if(opts.signal?.aborted)return {status:'cancelled',map:{},missing:opts.required,attempts:0}
  return {status:'ready',map:Object.fromEntries(rows.map((r,i)=>[i+1,r.t[id]])),missing:[],attempts:0}
 }
 async function offlineWords(url){
  const hit=url.match(/by_key\/(\d+):(\d+)\?/)
  if(hit){
   const v=(await read(+hit[1]))?.[+hit[2]-1]
   if(v)return new Response(JSON.stringify({verse:{verse_key:v.k,words:v.w.map(([text,meaning,latin,audio],i)=>({position:i+1,char_type_name:'word',text_uthmani:text,translation:{text:meaning},transliteration:{text:latin},audio_url:audio}))}}),{headers:{'Content-Type':'application/json'}})
  }
  return fetch(url)
 }
 async function passages(keys,ctrl,get,write,advance){
  const pending=new Set(keys),batch=new Map()
  let failed=false,index=0,sequence=Promise.resolve()
  function flush(){
   if(!batch.size)return sequence
   const rows=Array.from(batch,([verseKey,text])=>({verseKey,text}))
   batch.clear()
   sequence=sequence.then(async()=>{
    if(failed)return
    try{if(await write(rows)){advance(rows.length);return}}catch{}
    failed=true;ctrl.abort()
   })
   return sequence
  }
  async function worker(){
   while(index<keys.length&&!ctrl.signal.aborted){
    const k=keys[index++]
    if(!pending.has(k))continue
    let data
    for(let i=0;i<2&&!ctrl.signal.aborted;i++){
     try{data=await get(k);break}catch{if(!i&&!ctrl.signal.aborted)await new Promise(r=>setTimeout(r,750))}
    }
    if(!data?.text?.trim()||!data.verseKeys.includes(k))continue
    for(const v of data.verseKeys)if(pending.delete(v))batch.set(v,data.text)
    if(batch.size>=20)await flush()
   }
  }
  await Promise.all([worker(),worker(),worker()])
  await flush()
  return !failed
 }
 function Tools({R,k,t,api,mode,gate}){
 const h=R.createElement,u=R.useState,[s,a]=k.split(':').map(Number)
 const [open,toggle]=u(false),[row,set]=u(null),[num,pick]=u(0),[tr,select]=u(0),[compare,both]=u(false),[mask,hide]=u(false),[bad,fail]=u(false),[trial,retry]=u(0),[list,update]=u([]),[busy,wait]=u(false),[note,msg]=u(''),[err,playError]=u(false)
 const ref=R.useRef(null)
 R.useEffect(()=>{const parent=ref.current?.closest('[data-tafsir-scroll]');if(parent){delete parent.dataset.focus151;parent.scrollTop=0}},[])
 const [focus,choose]=u('both')
 const job=R.useRef(null),audio=R.useRef(null),alive=R.useRef(true)
 function stop(){if(audio.current){audio.current.pause();audio.current=null}}
 R.useEffect(()=>{alive.current=true;return()=>{alive.current=false;job.current?.abort();stop()}},[])
 R.useEffect(()=>{if(!open)return
 const c=new AbortController()
 if(mode==='saved'){wait(true);verify().then(v=>{if(!c.signal.aborted){update(v);wait(false)}})}
 else{fail(false);set(null);read(s).then(v=>v||chapter(s,api,c.signal)).then(v=>{if(!c.signal.aborted)set(v[a-1])}).catch(()=>{if(!c.signal.aborted)fail(true)})}
 return()=>{c.abort();stop()}
 },[open,trial])
 function btn(label,fn,props={}){return h('button',{type:'button',onClick:fn,...props},label)}
 const group=(...el)=>h('div',{className:'s151buttons'},...el)
 const label=t('common.translation')+' · '+t('ayah.wordByWord')
 const saved=t('tafsir.offlineCopy')
 async function download(all){
 if(job.current||!gate(t('prog.saveOffline')+' · '+(all?'114 · ≈ 30 MB':s)))return
 const c=new AbortController();job.current=c;wait(true);msg('')
 try{await save(all?sizes.map((_,i)=>i+1):[s],api,c.signal,n=>{if(alive.current)update(v=>v.includes(n)?v:[...v,n])})}
 catch{if(alive.current&&!c.signal.aborted)msg(t('wbw.unavailable')+' · '+t('common.retry'))}
 finally{const final=await verify();job.current=null;if(alive.current){update(final);wait(false)}}
 }
 async function remove(){
 if(!confirm(t('dash.delete')+' · '+label+'?'))return
 wait(true);msg('')
 try{await caches.delete(store);const v=await verify();update(v);if(v.length)msg(t('common.retry'))}catch{msg(t('common.retry'))}finally{wait(false)}
 }
 function tools(){
 if(mode==='saved')return h('div',null,h('p',null,names.join(' • ')+' · '+t('wbw.via')),
 h('output',{'aria-live':'polite'},saved+' · '+list.length+'/114 · '+list.reduce((m,n)=>m+sizes[n-1],0)+'/6236 '+(list.length===114&&!busy?'✓':'')),
 h('progress',{value:list.length,max:114,'aria-label':saved}),
 busy?job.current&&list.length!==114?btn(t('common.cancel'),()=>job.current?.abort()):t('common.loading'):group(btn('↓ '+t('common.surah')+' '+s,()=>download(false),{disabled:list.includes(s)}),btn('↓ '+t('prog.saveOffline')+' · 114 · ≈ 30 MB',()=>download(true),{disabled:list.length===114}),list.length>0&&btn(t('dash.delete')+' · '+list.length,remove)),note&&h('p',{role:'alert'},note))
 if(bad)return group(t('wbw.unavailable'),btn(t('common.retry'),()=>retry(trial+1)))
 if(!row)return t('wbw.loading')
 const w=row.w[num]
 function move(i){stop();pick(i);playError(false)}
 function hear(){stop();playError(false);const clip=new Audio('https://audio.qurancdn.com/'+w[3]);audio.current=clip;clip.play().catch(()=>{if(audio.current===clip)playError(true)})}
 return h('div',null,group(h('select',{'aria-label':t('common.translation'),value:tr,onChange:e=>select(+e.target.value)},names.map((n,i)=>h('option',{key:i,value:i},n))),btn(t('tafsir.compare'),()=>both(!compare),{'aria-pressed':compare})),
 ...[tr,...(compare?[0,1,2].filter(i=>i!==tr):[])].map(i=>h('div',{key:i,className:'s151translation'},h('small',null,names[i]),h('p',{lang:i===2?'ur':'en',dir:i===2?'rtl':'ltr'},row.t[i]))),
 h('div',{dir:'rtl',lang:'ar',className:'s151arabic'},row.w.map((v,i)=>btn(v[0],()=>move(i),{key:i,'aria-pressed':num===i}))),
 h('div',{className:'s151word','aria-live':'polite'},h('small',null,k+' · '+(num+1)+' / '+row.w.length),h('strong',{dir:'rtl',lang:'ar'},w[0]),h('span',{dir:'ltr'},w[2]),!mask&&h('b',{dir:'ltr',lang:'en'},w[1])),
 group(btn(t('surah.previous'),()=>move(num-1),{disabled:!num}),btn(t('common.next'),()=>move(num+1),{disabled:num===row.w.length-1}),btn(t(mask?'coach.show':'coach.hide'),()=>hide(!mask)),w[3]&&btn(t('wbw.hearIt'),hear)),err&&h('p',{role:'alert'},t('common.retry')),h('small',null,t('wbw.via')))
 }
 return h('section',{className:'s151',ref},mode==='compare'&&group(...['both','A','B'].map((v,i)=>btn(t(['tafsir.compare','tafsir.sourceA','tafsir.sourceB'][i]),event=>{choose(v);event.currentTarget.closest('[data-tafsir-scroll]').dataset.focus151=v},{key:v,'aria-pressed':v===focus}))),btn((open?'− ':'+ ')+(mode==='saved'?'↓ ':'')+label,()=>toggle(!open),{'aria-expanded':open,disabled:busy,className:'s151open'}),open&&tools())
 }
 function render(R,k,t,api,mode,gate){return R.createElement(Tools,{key:k+mode,R,k,t,api,mode,gate})}
 return {translated,offlineWords,passages,render,parse,read,verify,save}
})()

export {Study151}
