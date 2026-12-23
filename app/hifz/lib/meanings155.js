/** @type {any} */
function meanings155(R,t,Card,SurahSelect,api,study){
 const h=R.createElement,[s,chapter]=R.useState(1),[a,verse]=R.useState(1),[step,pick]=R.useState(0),[data,set]=R.useState(null),[tries,retry]=R.useState(0),[error,alert]=R.useState(false),clip=R.useRef(null)
 const sizes=[7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6],key=s+':'+a
 function stop(){const c=clip.current;clip.current=null;if(c){c.pause();c.removeAttribute('src')}}
 function move(n,m){stop();alert(false);pick(0);chapter(n);verse(m)}
 R.useEffect(()=>{
 const request=new AbortController(),signal=request.signal
 const timeout=setTimeout(()=>request.abort(),16000)
 let live=true
 async function load(){
  try{
   const local=await study.read(s)
   if(!live)return
   let list=local?.[a-1]?.w,offline=!!list
   const storageKey='ili_word_meanings_v1'
   const valid=items=>Array.isArray(items)&&items.length>0&&items.every(w=>Array.isArray(w)&&typeof w[0]==='string'&&/[ء-يٱ]/.test(w[0])&&typeof w[1]==='string'&&w[1].trim()&&typeof w[2]==='string'&&typeof w[3]==='string')
   if(!list)try{
     const saved=JSON.parse(localStorage.getItem(storageKey)||'{}')[key]
     const old=saved?.map(v=>[v.arabic,v.translation,v.transliteration,v.audio])
     if(valid(old)&&saved.every((v,i)=>v.sourceKey===key&&v.index===i)){list=old;offline=true}
   }catch{}

   if(!list){
    const endpoint=api+'/verses/by_key/'+key+'?words=true&word_fields=text_indopak,text_uthmani,position,char_type_name'
    const res=await fetch(endpoint,{signal})
    if(!res.ok)throw Error('unavailable')
    const v=(await res.json()).verse
    if(v.verse_key!==key)throw Error('wrong ayah')
    list=v.words.filter(x=>x.char_type_name==='word').map((x,i)=>{
      if(x.position!==i+1)throw Error('position')
      return [x.text_indopak||x.text_uthmani,x.translation?.text,x.transliteration?.text||'',x.audio_url||'']
    })
   }
   if(!valid(list))throw Error('missing')
   if(live&&!offline)try{
    const store=JSON.parse(localStorage.getItem(storageKey)||'{}')
    store[key]=list.map(([arabic,translation,transliteration,audio],index)=>({sourceKey:key,index,arabic,translation,transliteration,audio}))
    const keys=Object.keys(store)
    while(keys.length>60)delete store[keys.shift()]
    localStorage.setItem(storageKey,JSON.stringify(store))
   }catch{}
   if(live)set({key,list,offline})
  }catch{
   if(live)set({key,failed:true})
  }finally{clearTimeout(timeout)}
 }
 load()
 return()=>{live=false;request.abort();clearTimeout(timeout);stop()}
 },[key,tries])
 const rows=data?.key===key?data.list:null,word=rows?.[step]
 function button(label,fn,disabled=false){return h('button',{type:'button',onClick:fn,disabled},label)}
 function play(){
 stop();alert(false)
 const audio=new Audio('https://audio.qurancdn.com/'+word[3]);clip.current=audio
 audio.play().catch(()=>{if(clip.current===audio)alert(true)})
 }
 return h(Card,null,h('div',{className:'s151 meanings155'},
 h('h2',{className:'font-bold'},t('meanings.title')),h('p',null,t('meanings.note')),
 h(SurahSelect,{value:s,label:t('common.surah'),onChange:n=>move(Number(n),1)}),
 h('div',{className:'s151buttons'},button(t('surah.previous'),()=>move(s,a-1),a===1),
 h('select',{value:a,'aria-label':t('common.ayah'),onChange:e=>move(s,Number(e.target.value))},Array.from({length:sizes[s-1]},(_,i)=>h('option',{key:i+1,value:i+1},s+':'+(i+1)))),
 button(t('common.next'),()=>move(s,a+1),a===sizes[s-1])),
 data?.key===key&&data.failed?h('div',{role:'alert'},t('meanings.error'),button(t('common.retry'),()=>{set(null);retry(tries+1)})):
 !word?h('p',{role:'status'},t('common.loading')):h(R.Fragment,null,
 data.offline&&h('small',null,t('meanings.savedOffline')),
 h('div',{className:'s151word','aria-live':'polite'},h('small',null,key+' · '+(step+1)+' / '+rows.length),h('strong',{lang:'ar',dir:'rtl'},word[0]),h('span',{dir:'ltr'},word[2]),h('b',{lang:'en',dir:'ltr'},word[1]),
 /^wbw\/\d+_\d+_\d+\.mp3$/.test(word[3])&&button(t('meanings.hearWord'),play),error&&h('small',{role:'alert'},t('common.retry'))),
 h('div',{className:'s151arabic',lang:'ar',dir:'rtl'},rows.map((w,i)=>h('button',{type:'button',key:key+':'+i,'aria-pressed':step===i,onClick:()=>{stop();pick(i);alert(false)}},w[0]))))))
}

export {meanings155}
