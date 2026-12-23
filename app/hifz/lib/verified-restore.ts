import { BACKUP_LOCAL_KEYS, HIFZ_PROGRESS_KEY, HIFZ_MISTAKES_KEY, HIFZ_SETTINGS_KEY, type ImportResult, discardPendingProgress } from '../progress';
import { discardPendingChallenges } from './challenges';

type Valid = Extract<ImportResult,{ok:true}>;
type KV = Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export function discardPendingSaves() {
  discardPendingProgress();
  discardPendingChallenges();
}
// Wrap the existing synchronous stores, including writers which historically
// swallowed quota errors. Only the backup allowlist is read or changed.
export function restoreVerified(data: Valid, write: ()=>void, storage?: KV): 'ok'|'failed'|'incomplete' {
  const before = new Map<string,string|null>();
  const want = new Map<string,string|null>();
  let target:KV;
  try {
    target=storage??window.localStorage;
    for(const k of BACKUP_LOCAL_KEYS) want.set(k,data.localData[k]??null);
    want.set(HIFZ_PROGRESS_KEY,JSON.stringify(data.progress));
    want.set(HIFZ_MISTAKES_KEY,JSON.stringify(data.mistakes));
    want.set(HIFZ_SETTINGS_KEY,JSON.stringify(data.settings));
    want.set('quran_bookmarks_v2',JSON.stringify(data.bookmarks));
    want.set('hifz_challenges_v1',JSON.stringify(data.challenges));
    want.set('ili_goals_v1',JSON.stringify(data.goals));
    want.set('ili_mushaf_reader_pos_v1',data.readerPosition?JSON.stringify(data.readerPosition):null);
    for(const key of want.keys()) before.set(key,target.getItem(key));
  } catch {return 'failed'}
  try {
    write();
    for(const [key,v] of want)if(target.getItem(key)!==v)throw Error('restore mismatch');
    return 'ok';
  } catch {
    discardPendingSaves();
    // Delete only changed values first, so the original data fits even
    // if the failure was caused by the device storage quota.
    for(const [k,v] of before)try{if(target.getItem(k)!==v)target.removeItem(k)}catch{}
    for(const [k,v] of before)try{if(v!==null&&target.getItem(k)!==v)target.setItem(k,v)}catch{}
    try {for(const [k,v] of before)if(target.getItem(k)!==v)return 'incomplete'}catch{return 'incomplete'}
    return 'failed';
  }
}
