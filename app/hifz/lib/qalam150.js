// A long isolated letter can delay acquisition until the following word.
// Require three successive locked spans with different endpoints, never a page-based guess.
function qalam150(){
 let stage=0,last=-1,invalid=false;
 return {
 observe(ev,best,emit){
 const k=best?.word,first=best?.span?.start,end=best?.span?.end;
 if(invalid||!k||k.surah!==68||k.ayah!==1||ev.state!=='locked')return;
 if(ev.relocated||ev.withdrawn?.length){invalid=true;return}
 const w=k.word;
 if(first?.surah!==68||first.ayah!==1||first.word!==1||end?.word!==w||end.surah!==68||end.ayah!==1)return;
 if(w===2&&stage===0&&best.per<=0.34&&best.confidence>0){stage=1;last=ev.timeMs;emit({...k,word:1},"tracking",best.confidence);return}
 if(stage===1&&w===3&&ev.timeMs>last&&best.per<=.16&&best.confidence>=.55){
  stage=2;last=ev.timeMs;return
 }
 if(stage===2&&w===4&&ev.timeMs>last&&best.per<=.12&&best.confidence>=.65){stage=3}
 },
 recover(keys,status,blocked,span){
 if(invalid||stage!==3||keys[0]!=='68:1:1'||keys[3]!=='68:1:4'||[0,1,2,3].some(blocked))return false;
 if(!status.slice(0,2).every(x=>['not-reached','correct','uncertain'].includes(x))||status[2]!=='correct'||status[3]!=='correct')return false;
 for(let i=0;i<2;i++){if(status[i]!=='correct'){status[i]='correct';span.set(keys[i],'span')}}
 return true
 }};
}
export {qalam150};
