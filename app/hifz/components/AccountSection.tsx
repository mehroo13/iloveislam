// app/hifz/components/AccountSection.tsx — Optional account & backup
// (Stage 7, §20–24). Rendered inside Settings, nowhere else: an account
// is never requested on first use and never interrupts reading/reciting.
//
// STATES (honest about each one — never imply guest progress is in the
// cloud, because it is not):
//   * Cloud not configured — the site owner has not set up the backup
//     service yet. Sign-up is disabled with a plain explanation; the
//     on-device export below stays the way to keep a copy.
//   * Guest — everything works without an account. The section explains
//     what an account adds (backup, sync across devices, recovery after
//     changing phones) and offers Sign up / Log in. Opening or cancelling
//     the form changes nothing and deletes nothing.
//   * Signed in — shows the account email, last synced time, a Sync now
//     button, Sign out, and Delete my account.
//
// MIGRATION (§22): the moment a session appears (fresh sign-up or
// sign-in), the whole local snapshot is merged into the account and
// uploaded — bookmarks, memorisation records, goals, reading history,
// preferences. If the account already has cloud progress from another
// device, the two are merged per the rules in lib/sync.ts; local data
// is never overwritten wholesale and never deleted by registering.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  getSupabase,
  isCloudConfigured,
  requestAccountDeletion,
  signInWithMagicLink,
  signInWithPassword,
  signOut,
  signUpWithPassword,
} from '../lib/supabase';
import {
  getLastSyncedAt,
  migrateGuestToAccount,
  pullAndMerge,
  pushDocs,
  SYNC_DOC_TYPES,
} from '../lib/sync';
import { formatDateTime, resetUiPrefsToDefaults, useT, useUiLocale } from '../lib/i18n';
import { deleteAllLocalData, personalStorageIsEmpty, wipePersonalLocalStorage, NON_PERSONAL_MODEL_KEYS } from '../lib/store';

type View = 'intro' | 'signup' | 'login';

// authError is set by the /auth/callback route when a confirmation or
// magic-link code fails (expired / already used / invalid): the link
// failed, so say so plainly and point at requesting a new one below.
export default function AccountSection({ authError }: { authError?: string | null }) {
  // CAPACITOR (packaged app, static export): the server page no longer
  // passes ?auth= as a prop, so read it client-side.
  const sp = useSearchParams();
  const effAuthError = authError ?? (sp.get('auth') === 'link_expired' ? 'link_expired' : null);
  const t = useT();
  const locale = useUiLocale();
  const configured = isCloudConfigured();
  const [email, setEmail] = useState<string | null>(null);
  const [view, setView] = useState<View>('intro');
  const [formEmail, setFormEmail] = useState('');
  const [password, setPassword] = useState('');
  const [useMagicLink, setUseMagicLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const migratedFor = useRef<string | null>(null);

  const refreshLastSynced = useCallback(() => setLastSynced(getLastSyncedAt()), []);

  // Watch the session: when a user signs in (or confirms their email and
  // lands back here), run the one-shot guest → account migration once.
  useEffect(() => {
    if (!configured) return;
    const sb = getSupabase();
    if (!sb) return;
    let alive = true;
    const applySession = async (userEmail: string | null, userId: string | null) => {
      if (!alive) return;
      setEmail(userEmail);
      refreshLastSynced();
      if (userId && migratedFor.current !== userId) {
        migratedFor.current = userId;
        const result = await migrateGuestToAccount();
        if (!alive) return;
        if (result.ok) {
          setMsg(
            result.merged
              ? t('auth.signedInMerged')
              : t('auth.signedInBackedUp'),
          );
          refreshLastSynced();
        } else {
          // Never claim a backup that did not happen: the progress is
          // safe on this device, and "Back up now" retries the upload.
          setErr(t('auth.backupFailed'));
        }
      }
    };
    void sb.auth.getSession().then(({ data: { session } }) => {
      void applySession(session?.user?.email ?? null, session?.user?.id ?? null);
    });
    const { data: { subscription } } = sb.auth.onAuthStateChange((_event, session) => {
      void applySession(session?.user?.email ?? null, session?.user?.id ?? null);
    });
    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, [configured, refreshLastSynced, t]);

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    if (!formEmail.trim()) {
      setErr(t('auth.enterEmail'));
      return;
    }
    setBusy(true);
    try {
      if (useMagicLink) {
        const r = await signInWithMagicLink(formEmail);
        if (!r.ok) setErr(r.error);
        else setMsg(t('auth.checkEmailLink'));
        return;
      }
      if (view === 'signup') {
        if (password.length < 6) {
          setErr(t('auth.passwordShort'));
          return;
        }
        const r = await signUpWithPassword(formEmail, password);
        if (!r.ok) {
          setErr(r.error);
          return;
        }
        if (r.needsEmailConfirmation) {
          setMsg(t('auth.createdConfirm'));
        } else {
          // No backup claim here: the session watcher runs the migration
          // right after sign-up and reports the real outcome.
          setMsg(t('auth.createdBackingUp'));
        }
      } else {
        if (!password) {
          setErr(t('auth.enterPassword'));
          return;
        }
        const r = await signInWithPassword(formEmail, password);
        if (!r.ok) setErr(r.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const doSyncNow = async () => {
    setBusy(true);
    setErr(null);
    try {
      const pulled = await pullAndMerge();
      if (!pulled.ok) {
        setErr(t('auth.serverUnreachable'));
        return;
      }
      const pushed = await pushDocs(SYNC_DOC_TYPES);
      if (pushed) {
        setMsg(t('auth.backedUpNow'));
        refreshLastSynced();
      } else {
        setErr(t('auth.serverUnreachable'));
      }
    } finally {
      setBusy(false);
    }
  };

  const doSignOut = async () => {
    await signOut();
    migratedFor.current = null;
    setEmail(null);
    setMsg(t('auth.signedOut'));
    refreshLastSynced();
  };

  const doDeleteLocalOnly = async () => {
    if (
      !window.confirm(
        t('auth.deleteLocalConfirm') +
          (email ? '\n\n' + t('auth.deleteLocalConfirmCloud') : ''),
      )
    ) {
      return;
    }
    try {
      wipePersonalLocalStorage(localStorage);
      const wiped = await deleteAllLocalData();
      if (!wiped || !personalStorageIsEmpty(localStorage, NON_PERSONAL_MODEL_KEYS)) {
        setErr(t('auth.deleteFailed'));
        return;
      }
      resetUiPrefsToDefaults();
      if (email) void signOut().then(() => setEmail(null));
      setMsg(t('auth.deletedLocal'));
    } catch {
      setErr(t('auth.deleteFailed'));
    }
  };

  const doDeleteAccount = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await requestAccountDeletion();
      if (!r.ok) {
        setErr(r.error);
        setConfirmDelete(false);
        return;
      }
      // Cloud account gone — wipe the local copy in the same flow.
      let localWiped = false;
      try {
        wipePersonalLocalStorage(localStorage);
        localWiped = await deleteAllLocalData()
          && personalStorageIsEmpty(localStorage, NON_PERSONAL_MODEL_KEYS);
      } catch {
        localWiped = false;
      }
      if (!localWiped) {
        // Cloud account is gone; say plainly the local wipe did not
        // verify instead of claiming a complete deletion.
        resetUiPrefsToDefaults();
        migratedFor.current = null;
        setEmail(null);
        setConfirmDelete(false);
        setErr(t('auth.deleteFailed'));
        return;
      }
      resetUiPrefsToDefaults();
      migratedFor.current = null;
      setEmail(null);
      setConfirmDelete(false);
      setMsg(t('auth.deletedAccount'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="account-heading" className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-sm sm:p-6">
      <h2 id="account-heading" className="text-lg font-bold text-[#102E26]">{t('auth.heading')}</h2>

      {msg && (
        <p role="status" className="mt-3 rounded-xl border border-[#E5E7EB] bg-[#E4FFF2] px-4 py-3 text-sm font-semibold text-[#15803D]">
          {msg}
        </p>
      )}
      {effAuthError === 'link_expired' && !email && (
        <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {t('auth.linkExpired')}
        </p>
      )}
      {err && (
        <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {err}
        </p>
      )}

      {!configured && (
        <div className="mt-3">
          <p className="text-sm leading-relaxed text-[#5b6b62]">
            <strong className="text-[#102E26]">{t('auth.guestStrong')}</strong> {t('auth.guestNoCloud')}
          </p>
          <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-[#7a5b00]">
            {t('auth.cloudNotSetup')}
          </p>
        </div>
      )}

      {configured && !email && (
        <div className="mt-3">
          <p className="text-sm leading-relaxed text-[#5b6b62]">
            <strong className="text-[#102E26]">{t('auth.guestStrong')}</strong> {t('auth.guestAdds')}
          </p>
          <ul className="mt-2 list-disc space-y-1 ps-5 text-sm leading-relaxed text-[#5b6b62]">
            <li>{t('auth.addSave')}</li>
            <li>{t('auth.addSync')}</li>
            <li>{t('auth.addBackup')}</li>
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-[#5b6b62]">
            {t('auth.noAccountNeeded')}
          </p>

          {view === 'intro' && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => { setView('signup'); setErr(null); setMsg(null); }}
                className="min-h-11 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D]"
              >
                {t('auth.createAccount')}
              </button>
              <button
                type="button"
                onClick={() => { setView('login'); setErr(null); setMsg(null); }}
                className="min-h-11 rounded-full border border-[#102E26] px-5 py-2.5 text-sm font-semibold text-[#102E26] hover:bg-[#E4FFF2]"
              >
                {t('auth.logIn')}
              </button>
            </div>
          )}

          {view !== 'intro' && (
            <form onSubmit={submitAuth} className="mt-4 space-y-3">
              <p className="text-sm font-semibold text-[#102E26]">
                {view === 'signup' ? t('auth.signUpTitle') : t('auth.logInTitle')}
                {' — '}
                <span className="font-normal text-[#5b6b62]">
                  {view === 'signup'
                    ? t('auth.signUpNote')
                    : t('auth.logInNote')}
                </span>
              </p>
              <label className="block text-sm font-semibold">
                {t('auth.emailAddress')}
                <input
                  type="email"
                  autoComplete="email"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="mt-1 block w-full max-w-sm rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm font-normal"
                  placeholder="you@example.com"
                />
              </label>
              {!useMagicLink && (
                <label className="block text-sm font-semibold">
                  {t('auth.password')}
                  <input
                    type="password"
                    autoComplete={view === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 block w-full max-w-sm rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm font-normal"
                    placeholder={t('auth.passwordPlaceholder')}
                  />
                </label>
              )}
              <label className="flex items-center gap-2 text-sm text-[#5b6b62]">
                <input
                  type="checkbox"
                  checked={useMagicLink}
                  onChange={(e) => setUseMagicLink(e.target.checked)}
                />
                {t('auth.magicLinkLabel')}
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
                >
                  {busy ? t('auth.pleaseWait') : useMagicLink ? t('auth.emailMeLink') : view === 'signup' ? t('auth.signUpTitle') : t('auth.logIn')}
                </button>
                <button
                  type="button"
                  onClick={() => { setView('intro'); setErr(null); setMsg(null); }}
                  className="min-h-11 rounded-full border border-[#E5E7EB] px-5 py-2.5 text-sm font-semibold text-[#102E26]"
                >
                  {t('common.cancel')}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-[#5b6b62]">
                {view === 'signup' ? (
                  <>{t('auth.haveAccount')}{' '}
                    <button type="button" className="font-semibold underline" onClick={() => setView('login')}>{t('auth.logInInstead')}</button> — {t('auth.mergedIn')}</>
                ) : (
                  <>{t('auth.noAccount')}{' '}
                    <button type="button" className="font-semibold underline" onClick={() => setView('signup')}>{t('auth.createOne')}</button> — {t('auth.takesMinute')}</>
                )}
              </p>
            </form>
          )}
        </div>
      )}

      {configured && email && (
        <div className="mt-3">
          <p className="text-sm leading-relaxed text-[#5b6b62]">
            {t('auth.signedInAs')} <strong className="text-[#102E26]">{email}</strong>. {t('auth.signedInNote')}
          </p>
          <p className="mt-1 text-sm text-[#5b6b62]">
            {lastSynced
              ? t('auth.lastBackedUp').replace('{date}', formatDateTime(new Date(lastSynced), locale))
              : t('auth.notBackedUp')}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={doSyncNow}
              disabled={busy}
              className="min-h-11 rounded-full bg-[#102E26] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
            >
              {busy ? t('auth.pleaseWait') : t('auth.backUpNow')}
            </button>
            <button
              type="button"
              onClick={doSignOut}
              className="min-h-11 rounded-full border border-[#102E26] px-5 py-2.5 text-sm font-semibold text-[#102E26] hover:bg-[#E4FFF2]"
            >
              {t('auth.signOut')}
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#5b6b62]">
            {t('auth.signOutNote')}
          </p>
          <div className="mt-4 border-t border-[#E5E7EB] pt-4">
            <p className="text-sm font-semibold text-[#102E26]">{t('auth.deleteData')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={doDeleteLocalOnly}
                className="min-h-11 rounded-full border border-red-700 px-5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                {t('auth.deleteLocal')}
              </button>
              <button
                type="button"
                onClick={doDeleteAccount}
                disabled={busy}
                className="min-h-11 rounded-full border border-red-700 bg-red-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {confirmDelete ? t('auth.deleteAccountConfirm') : t('auth.deleteAccount')}
              </button>
            </div>
            {confirmDelete && (
              <p role="alert" className="mt-2 text-sm font-semibold text-red-700">
                {t('auth.deleteWarning')}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
