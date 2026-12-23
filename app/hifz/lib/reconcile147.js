// Require an independently timed restart. Never fill a silent or disputed gap.
export function reconcile147(keys,result,flags,locks,rows,excluded,ambiguous,exact) {
 const verse=k=>k?.slice(0,k.lastIndexOf(':'));
 const strong=i=>locks.get(keys[i])?.some(x=>x.confidence>=.5);
 const time=i=>locks.get(keys[i])?.[0]?.timeMs;
 if(!flags.size)return;
 const index=new Map(keys.map((k,i)=>[k,i]));
 for(const [key,f] of flags){
  if(f.state!=='confirmed'||f.confidence<.8)continue;
  const i=index.get(key)??-1;
  if(i<1||excluded(i))continue;
  if(ambiguous.has(f.id)&&exact.get(f.id)===2&&result[i]==='uncertain'&&
     !locks.has(key)&&!locks.has(keys[i+1])&&strong(i-1)&&strong(i+3)&&strong(i+4)&&
     keys[i+2]?.endsWith(':1')&&result[i+1]==='missed'&&
     !excluded(i+1)&&!excluded(i+2)&&time(i-1)<time(i+3)&&time(i+3)<time(i+4)&&f.confidence>=.94) {
    result[i]='missed';
    if(strong(i+2)&&result[i+2]==='uncertain'&&!excluded(i+2)&&!flags.has(keys[i+2]))result[i+2]='correct';
  }
  if(f.errorClass!=='wrong_word'||result[i]!=='wrong')continue;
  const v=verse(key), next=verse(keys[i+1]);
  // Pause-form vs joined taa marbuta. Do not issue a pronunciation grade.
  if(v!==next&&strong(i)&&time(i)<time(i+1)&&time(i+1)<time(i+2)&&result[i+2]==="correct"&&f.expected?.endsWith('aه')&&
     f.expected.length>=6&&['تuن','تiن','تaن'].some(t=>f.observed===f.expected.slice(0,-1)+t)&&
     rows[v]?.endsWith(f.expected)&&result[i+1]==='correct')result[i]='correct';
  if(!key.endsWith(':1')||v!==next||result[i-1]!=='correct')continue;
  let j=i,heard='';
  while(j<keys.length&&verse(keys[j])===v&&!excluded(j)){
   const g=flags.get(keys[j]);
   if(g?.state!=='confirmed'||g.errorClass!=='wrong_word'||g.confidence<.85||!g.observed||result[j]!=='wrong')break;
   heard+=g.observed;j++;
  }
  if(j-i<2||verse(keys[j])===v||flags.get(keys[j])?.errorClass!=='skipped_passage')continue;
  let r=j;while(r<keys.length&&result[r]==='missed'&&!excluded(r))r++;
  const target=rows[verse(keys[r])]?.replaceAll('|','');
  if(r>j&&keys[r]?.endsWith(':1')&&heard.length>=12&&target?.startsWith(heard)&&target.length-heard.length<=1&&
     time(r)>time(i-1)&&time(r)<time(r+1)&&result[r]==='correct'&&result[r+1]==='correct')result.fill('missed',i,j);
 }
}
