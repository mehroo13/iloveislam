// app/hifz/settings/DetailContent.tsx — the detail-screen bodies for the
// sections that moved off the main Settings page: Your Data
// (export/import/clear), Microphone Help. Moved verbatim from
// SettingsClient (same storage keys, same behaviour) — only the
// presentation moved.
'use client';
import { restoreVerified, discardPendingSaves } from '../lib/verified-restore';
import { isCapacitorApp } from '../lib/mic-state';
import { BACKUP_MAX_FILE_BYTES } from '../lib/backup-vault';

import { useEffect, useRef, useState } from 'react';
import {
  loadProgress, loadMistakes, loadSettings, saveProgress, saveMistakes, saveSettings,
  exportProgress, importProgress, downloadProgressJson,
  collectBackupLocalData, applyBackupLocalData,
  localDateString,
  type HifzSettings,
} from '../progress';
import { mirrorAllToIdb, deleteAllLocalData, personalStorageIsEmpty, wipePersonalLocalStorage, NON_PERSONAL_MODEL_KEYS } from '../lib/store';
import { loadBookmarks, saveBookmarks } from '../lib/bookmarks';
import { loadChallenges, saveChallenges } from '../lib/challenges';
import { loadGoals, saveGoals, type Goal } from '../lib/goals';
import { readReaderSavedPos, writeReaderSavedPos, READER_POS_KEY, type ReaderSavedPos } from '../lib/reader-position';
import { resetUiPrefsToDefaults, syncPrefsFromStorage, useT } from '../lib/i18n';
import { sealBackup, unlockBackup, isVault, isLabsBackup, unlockLabsBackup, backupErrorMessageKey } from '../lib/backup-vault';
import { resolvePlannerPrefs, backupDue } from '../lib/practice-planner';

/** Your Data — export / import / clear (was the "Your data" card on the
    main Settings page). */
export function DataDetail() {
  const [settings, setSettings] = useState<HifzSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [vaultPw,setVaultPw]=useState(''); const [vaultPw2,setVaultPw2]=useState(''); const [showPw,setShowPw]=useState(false); const [vaultText,setVaultText]=useState('');
  const vaultSectionRef = useRef<HTMLElement | null>(null);
  const vaultPwRef = useRef<HTMLInputElement | null>(null);
  const t = useT();
  // Match the exported reminder markup until preferences have loaded.
  const canReadPrefs = settings !== null;

  // Deep link /hifz/settings/data#vault (Settings + Data usage entry
  // points): land on the encrypted-backup section, password focused.
  useEffect(() => {
    const goVault = () => {
      if (window.location.hash !== '#vault') return;
      vaultSectionRef.current?.scrollIntoView({ block: 'start' });
      vaultPwRef.current?.focus({ preventScroll: true });
    };
    const raf = requestAnimationFrame(goVault);
    window.addEventListener('hashchange', goVault);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('hashchange', goVault); };
  }, []);

  useEffect(() => {
    try {
      setSettings(loadSettings());
    } catch {
      setSettings(null);
    }
  }, []);

  const doExport = () => {
    setMsg(null);
    try {
      const progress = loadProgress();
      const mistakes = loadMistakes();
      // Stage 7 (§24): the backup must carry EVERYTHING — bookmarks and
      // group challenges included, not just progress/mistakes/settings.
      if (!downloadProgressJson(
        `hifz-${localDateString()}.json`,
        exportProgress(progress, mistakes, settings!, {
          bookmarks: loadBookmarks(),
          challenges: loadChallenges(),
        goals: loadGoals(),
        readerPosition: readReaderSavedPos(847) as unknown as Record<string, unknown> | null,
          localData: collectBackupLocalData(window.localStorage),
        }),
      )) {setMsg(t('storage.downloadFail'));return;}
      try {localStorage.setItem('ili_last_backup',String(Date.now()))}catch{}
    } catch {
      setMsg(t('rb.set.exportFailed'));
    }
  };


  const buildBackupJson=()=>exportProgress(loadProgress(),loadMistakes(),settings!,{bookmarks:loadBookmarks(),challenges:loadChallenges(),goals:loadGoals(),readerPosition:readReaderSavedPos(847) as unknown as Record<string,unknown>|null,localData:collectBackupLocalData(window.localStorage)});
  const doVaultExport=async()=>{if(vaultPw.length<12||vaultPw!==vaultPw2){setMsg(t('studio.vaultMismatch'));return;}try{const sealed=await sealBackup(buildBackupJson(),vaultPw);setVaultText(sealed);if(!downloadProgressJson(`hifz-${localDateString()}.locked.json`,sealed)){setMsg(t('storage.downloadFail'));return;}try{localStorage.setItem('ili_last_backup',String(Date.now()));}catch{}}catch(err){setMsg(t(backupErrorMessageKey(err)));}};
  const doImport = (file: File) => {
    setImportMsg(null);
    if(file.size>BACKUP_MAX_FILE_BYTES){setImportMsg(t('backup.errTooLarge'));return;}
    const reader = new FileReader();
    reader.onload = async () => {
      let text=String(reader.result ?? '');
      // Encrypted backups (our ili-vault-v1, or a Labs
      // ili-local-backup-1 file via its separate format check):
      // unlock, and only then let importProgress validate the
      // schema — nothing is written before that passes, so a wrong
      // password / tampered / malformed / oversized file leaves
      // existing data untouched. Each failure says what it was
      // (backupErrorMessageKey), never one generic message.
      if(isVault(text)||isLabsBackup(text)){ try{ text=isLabsBackup(text)?await unlockLabsBackup(text,vaultPw):await unlockBackup(text,vaultPw);}catch(err){setImportMsg(t(backupErrorMessageKey(err)));return;} }
      const result = importProgress(text);
      if (!result.ok) {
        setImportMsg(t(result.error));
        return;
      }
      // v1.35 REPLACE restore (plain and encrypted alike): the file
      // is valid, but nothing is written until the user explicitly
      // confirms that current data is replaced — anything not in
      // the backup is removed, matching applyBackupLocalData.
      if (!window.confirm(t('backup.replaceConfirm'))) return;
      // Stage 7 (§24): an import restores the whole backup — bookmarks
      // and challenges included. (Before this fix the import validated
      // them and then silently dropped them.)
      const outcome = restoreVerified(result, () => {
      saveProgress(result.progress);
      saveMistakes(result.mistakes);
      saveSettings(result.settings);
      applyBackupLocalData(result.localData, window.localStorage);
      // Typed fields are a true replace too, written AFTER
      // localData so they win over its raw copies (ili_goals_v1 /
      // ili_mushaf_reader_pos_v1): an empty/absent list in the
      // backup CLEARS the current one instead of silently keeping
      // it (the pre-v1.35 merge guard is gone — the confirm above
      // is what protects the user now).
      saveBookmarks(result.bookmarks);
      saveChallenges(result.challenges);
      saveGoals(result.goals as Goal[]);
      if (result.readerPosition) writeReaderSavedPos(result.readerPosition as unknown as ReaderSavedPos);
      else { try { window.localStorage.removeItem(READER_POS_KEY); } catch { /* ignore */ } }
      });
    if(outcome!=='ok') {
      setImportMsg(t(outcome==='incomplete'?'lesson.incomplete':'storage.saveFail'));
      return;
    }
    mirrorAllToIdb();
      setVaultText('');setVaultPw('');setVaultPw2('');setSettings(result.settings);
      setImportMsg(t('rb.dash.importedOk'));
      // An import can carry a different language/theme — apply it at once.
      syncPrefsFromStorage();
    };
    reader.onerror = () => setImportMsg(t('rb.dash.fileUnreadable'));
    reader.readAsText(file);
  };

  const doVaultPaste=()=>{ if(!vaultText.trim())return; doImport(new File([vaultText],'backup.locked.json',{type:'application/json'})); };
  // Copy ALWAYS re-seals the current data fresh (new salt/IV, the
  // password now in the fields) — it never re-copies whatever sealed
  // text happens to sit in the paste box, which could be stale or
  // sealed with a different password. backup.copyFreshNote says so.
  const doVaultCopy=async()=>{ if(vaultPw.length<12||vaultPw!==vaultPw2){setMsg(t('studio.vaultMismatch'));return;} try{const sealed=await sealBackup(buildBackupJson(),vaultPw); setVaultText(sealed); await navigator.clipboard.writeText(sealed); setMsg(t('studio.vaultCopy'));}catch(err){setMsg(t(backupErrorMessageKey(err)));} };
  const clearAll = async () => {
    if (!window.confirm(t('rb.set.deleteAllConfirm'))) return;
    try {
      discardPendingSaves();
      wipePersonalLocalStorage(localStorage);
      const wiped = await deleteAllLocalData();
      if (!wiped || !personalStorageIsEmpty(localStorage, NON_PERSONAL_MODEL_KEYS)) {
        setMsg(t('rb.set.clearFailed'));
        return;
      }
      setMsg(t('rb.set.clearedAll'));
      // Reset the live locale/theme to the defaults right away.
      resetUiPrefsToDefaults();
    } catch {
      setMsg(t('rb.set.clearFailed'));
    }
  };

  return (
    <div className="dash-card p-5 sm:p-6">
      {msg && (
        <p role="status" className="dash-card mb-3 px-4 py-3 text-sm font-semibold" style={{ color: 'var(--t-accent-text)' }}>
          {msg}
        </p>
      )}
      <section id="vault" ref={vaultSectionRef} aria-label={t('studio.vault')} className="scroll-mt-4">
        <h2 className="text-base font-bold" style={{ color: 'var(--t-ink)' }}>{t('studio.vault')}</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--reader-muted)' }}>{t('studio.vaultPassword')}</p>
        <p className="mt-1 text-sm font-semibold" style={{ color: 'var(--reader-danger)' }}>{t('backup.passwordWarning')}</p>
        <p className="mt-1 text-sm" style={{ color: 'var(--reader-muted)' }}>{t('backup.copyFreshNote')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input ref={vaultPwRef} type={showPw?'text':'password'} autoComplete="new-password" value={vaultPw} onChange={(e)=>setVaultPw(e.target.value)} placeholder={t('studio.vaultPassword')} aria-label={t('studio.vaultPassword')} className="min-h-12 rounded-[14px] border px-4 text-base" style={{borderColor:'var(--t-card-border)',background:'var(--t-page)',color:'var(--t-ink)'}} />
        <input type={showPw?'text':'password'} autoComplete="new-password" value={vaultPw2} onChange={(e)=>setVaultPw2(e.target.value)} placeholder={t('studio.vaultConfirm')} aria-label={t('studio.vaultConfirm')} className="min-h-12 rounded-[14px] border px-4 text-base" style={{borderColor:'var(--t-card-border)',background:'var(--t-page)',color:'var(--t-ink)'}} />
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5" checked={showPw} onChange={e=>setShowPw(e.target.checked)} />{t('studio.vaultShow')}</label>
        <button type="button" onClick={()=>void doVaultExport()} className="ili-vault-primary" style={{width:'auto',paddingInline:20}}>{t('studio.vault')}</button>
        <button type="button" onClick={()=>void doVaultCopy()} className="dash-chip-btn min-h-11 px-5 py-2.5 text-sm">{t('studio.vaultCopy')}</button>
        <textarea value={vaultText} onChange={e=>setVaultText(e.target.value)} placeholder={t('studio.vaultPaste')} aria-label={t('studio.vaultPaste')} className="min-h-[110px] w-full rounded-[14px] border px-4 py-3 text-sm" style={{borderColor:'var(--t-card-border)',background:'var(--t-page)',color:'var(--t-ink)'}} />
        <button type="button" onClick={doVaultPaste} className="dash-chip-btn min-h-11 px-5 py-2.5 text-sm">{t('studio.vaultPaste')}</button>
      </div>
      </section>
      <div className="mt-5 border-t pt-4" style={{ borderColor: 'var(--t-card-border)' }}>
        <p className="text-sm" style={{ color: 'var(--reader-muted)' }}>{t('rb.dash.backupNote')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={doExport}
          className="dash-press min-h-11 rounded-full px-5 py-2.5 text-sm font-semibold text-white" style={{ backgroundColor: 'var(--t-accent-text)' }}
        >
          {t('set.export')}
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="dash-chip-btn min-h-11 px-5 py-2.5 text-sm"
        >
          {t('set.import')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t('rb.dash.chooseExport')}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) doImport(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={clearAll}
          className="dash-chip-btn dash-chip-btn-danger min-h-11 px-5 py-2.5 text-sm"
        >
          {t('set.clear')}
        </button>
      </div>
      </div>
      {importMsg && (
        <p role="status" className="mt-3 text-sm font-semibold" style={{ color: 'var(--t-accent-text)' }}>{importMsg}</p>
      )}
      {(() => {
        let planner = resolvePlannerPrefs(null); let last: number | null = null;
        if (canReadPrefs) try { planner = resolvePlannerPrefs(JSON.parse(localStorage.getItem('ili_planner_v1') ?? '{}')); last = Number(localStorage.getItem('ili_last_backup') || 0) || null; } catch { /* defaults */ }
        return (
          <div className="mt-3 grid gap-2">
            {backupDue(last, planner.backupReminderDays, Date.now()) && <p role="status" className="text-sm font-semibold" style={{ color: 'var(--reader-danger)' }}>{t('planner.backupDue')}</p>}
            <label className="flex min-h-12 items-center justify-between gap-3 text-sm font-semibold">
              <span>{t('planner.neverShare')}</span>
              <input type="checkbox" className="h-6 w-6" defaultChecked={planner.neverShareRecordings}
                onChange={(e) => { try { localStorage.setItem('ili_planner_v1', JSON.stringify({ ...planner, neverShareRecordings: e.target.checked })); } catch { /* live only */ } }} />
            </label>
          </div>
        );
      })()}
    </div>
  );
}

/** Microphone Help — the recitation-coach tips (was a card on the main
    Settings page). */
export function MicHelpDetail() {
  const t = useT();
  return (
    <div className="dash-card p-5 sm:p-6">
      {/* Logical `ps-*` (not `pl-*`) so the list indent mirrors in RTL. */}
      <ul className="list-disc space-y-1 ps-5 text-sm leading-relaxed" style={{ color: 'var(--reader-muted)' }}>
        <li>{t(isCapacitorApp() ? 'rb.set.micPerm' : 'feat.micWebPerm')}</li>
        <li>{t('rb.set.micQuiet')}</li>
        <li>{t('rb.set.micMadd')}</li>
        <li>{t('rb.set.micOffline')}</li>
        <li>{t('rb.set.micStuck')}</li>
      </ul>
    </div>
  );
}
