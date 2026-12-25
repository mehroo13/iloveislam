// app/hifz/components/ChallengesClient.tsx — group challenges UI (spec §15.9).
// No accounts: challenges live in localStorage; a share link carries the
// challenge + member progress, and opening a teammate's link merges their
// latest progress into this device's copy. Nothing is uploaded anywhere.
//
// Plans + Challenges rebuild (2026-12-05): one screen, three parts, in
// this order — (1) "My challenges" first, with Leave asking first and
// an Undo for a mistaken log tap; (2) "Start a challenge" (the same
// 5-field form) + Join by pasting a link (the dead code-only form is
// gone); (3) "More ideas" below (suggestions, League templates, Global
// leaderboard). "Read a Quran, Give a Quran" is gone — it promised a
// physical donation and a live percentage that do not exist; one plain
// line about Ramadan 1447 stands in its place. The Global board now
// ranks by real POINTS (migration 0003): 10 per memorised ayah, 5 per
// streak day — see the formula comment on the GlobalRow type below.
'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ALL_SURAHS } from '../surahs';
import { useT } from '../lib/i18n';
import {
  loadChallenges, saveChallenges, createChallenge, mergeChallenge,
  decodeChallengeParam, parseChallengeLink, shareLink, groupProgress, daysLeft, isEnded,
  logMyAyahs, myMember,
  CHALLENGE_TARGET_OPTIONS, CHALLENGE_DAY_OPTIONS,
  type GroupChallenge,
} from '../lib/challenges';
import { getSupabase } from '../lib/supabase';

/** One row of the public global leaderboard aggregate (migration 0002
 *  RPC `global_leaderboard`, points added by migration 0003). Display
 *  name + totals only — no user id, no email, nothing identifying.
 *
 *  POINTS FORMULA — points = 10 * memorisedAyahs + 5 * currentStreak.
 *  It is the only honest formula the synced progress payload supports:
 *  an ayah is 'memorised' only after 3 consecutive correct recitations,
 *  so 10 points per memorised ayah IS how correct recitation earns
 *  points; a streak day is a real goal-met day. There is NO total-
 *  correct-recitations counter in the payload — per-ayah `attempts`
 *  counts misses and peeks too, and `correctStreak` is only the current
 *  consecutive run (one miss resets it) — so no correct-recitations
 *  term is invented here. Nothing is backfilled or seeded: no memorised
 *  ayahs and no streak scores 0. The same formula is computed
 *  server-side by migration 0003; the client recomputes it from the
 *  0002 columns below so the board shows identical points before 0003
 *  is applied live. */
export const POINTS_PER_MEMORISED_AYAH = 10;
export const POINTS_PER_STREAK_DAY = 5;

export function leaderboardPoints(memorisedAyahs: number, currentStreak: number): number {
  return memorisedAyahs * POINTS_PER_MEMORISED_AYAH + currentStreak * POINTS_PER_STREAK_DAY;
}

type GlobalRow = {
  displayName: string;
  memorisedAyahs: number;
  currentStreak: number;
  longestStreak: number;
  points: number;
};

export default function ChallengesClient() {
  const t = useT();
  const [list, setList] = useState<GroupChallenge[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Create form
  const [name, setName] = useState('');
  // Fix 3: shown until a name is entered; the form must not save nameless.
  const [createError, setCreateError] = useState<string | null>(null);
  const [myName, setMyName] = useState('');
  const [surahSlug, setSurahSlug] = useState('al-fatihah');
  const [target, setTarget] = useState<number>(5);
  const [days, setDays] = useState<number>(7);

  // Join by pasting a link (the dead code-only form is gone).
  const [joinLink, setJoinLink] = useState('');

  // Leave confirm: the id of the challenge being left, or null.
  const [leavingId, setLeavingId] = useState<string | null>(null);
  // Log undo: the last log tap, so a mistake can be undone exactly.
  // In-memory only, most recent tap only.
  const [lastLog, setLastLog] = useState<{ id: string; prev: number } | null>(null);

  // Global leaderboard: reads the public aggregate via the
  // `global_leaderboard` RPC (migration 0002, applied live
  // 2026-11-25; points added by migration 0003, not yet applied live).
  // Until a member opts in the board stays empty — no error is ever
  // shown, and no names are invented or seeded. Points come from the
  // RPC's `points` column when it exists (0003); otherwise the client
  // computes the identical formula from the 0002 columns, so the board
  // shows the same points before and after 0003 is applied.
  const [globalRows, setGlobalRows] = useState<GlobalRow[]>([]);
  const [boardState, setBoardState] = useState<'loading'|'ready'|'unavailable'>('loading');
  const [boardRetry, setBoardRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const sb = getSupabase();
        if (!sb) { if (alive) setBoardState('unavailable'); return; }
        const { data, error } = await sb.rpc('global_leaderboard', { p_limit: 50 });
        if (!alive) return;
        if (error || !Array.isArray(data)) { console.error('global_leaderboard RPC failed', error?.code, error?.message); setBoardState('unavailable'); return; }
        const rows: GlobalRow[] = [];
        for (const r of data as unknown[]) {
          if (typeof r !== 'object' || r === null) continue;
          const rec = r as Record<string, unknown>;
          if (typeof rec.display_name !== 'string' || !rec.display_name.trim()) continue;
          const memorisedAyahs = typeof rec.memorised_ayahs === 'number' ? rec.memorised_ayahs : 0;
          const currentStreak = typeof rec.current_streak === 'number' ? rec.current_streak : 0;
          rows.push({
            displayName: rec.display_name.trim().slice(0, 40),
            memorisedAyahs,
            currentStreak,
            longestStreak: typeof rec.longest_streak === 'number' ? rec.longest_streak : 0,
            points:
              typeof rec.points === 'number'
                ? rec.points
                : leaderboardPoints(memorisedAyahs, currentStreak),
          });
        }
        // Rank by points (the live RPC orders by memorised ayahs until
        // migration 0003 is applied, so re-sort here to keep the board
        // identical either way).
        rows.sort(
          (a, b) =>
            b.points - a.points ||
            b.memorisedAyahs - a.memorisedAyahs ||
            b.longestStreak - a.longestStreak ||
            b.currentStreak - a.currentStreak,
        );
        setGlobalRows(rows);
        setBoardState('ready');
      } catch (e) {
        console.error('global_leaderboard RPC failed', e);
        if (alive) setBoardState('unavailable');
      }
    })();
    return () => {
      alive = false;
    };
  }, [boardRetry]);

  const persist = useCallback((next: GroupChallenge[]) => {
    saveChallenges(next);
    setList(next);
  }, []);

  // Join from a share-link payload (?join=CODE&c=...). Shared by the
  // mount effect (opening a link) and the paste-a-link form.
  const joinWithPayload = useCallback(
    (code: string, payload: string): boolean => {
      const incoming = decodeChallengeParam(payload);
      if (!incoming || incoming.code !== code) {
        setMsg(t('chal.linkUnreadable'));
        return false;
      }
      const current = loadChallenges();
      const result = mergeChallenge(current, incoming);
      if (result.status === 'rejected-mismatch') {
        // Same code, different surah/target: not this group.
        setMsg(t('chal.mismatch'));
        return false;
      }
      if (result.changed) persist(result.list);
      setMsg(
        result.changed
          ? `${t('chal.joined')} “${incoming.name}” (${incoming.code}) — ${t('chal.groupUpdated')}`
          : `“${incoming.name}” (${incoming.code}) ${t('chal.alreadyUpToDate')}`,
      );
      return true;
    },
    [persist, t],
  );

  // On load: import a challenge from a share link — v1.25 hash
  // form (#c=..., never sent to a server) or the old query form
  // (?join=CODE&c=..., still accepted).
  useEffect(() => {
    const current = loadChallenges();
    setList(current);
    try {
      const { code, payload } = parseChallengeLink(window.location.href);
      if (code && payload) {
        joinWithPayload(code, payload);
        window.history.replaceState({}, '', '/hifz/challenges');
      } else if (code) {
        // C1: a bare code with no share-link payload can never be
        // verified — there is no registry of codes. Say so, and join
        // nothing. (A code already on this device is the exception.)
        const upper = code.toUpperCase();
        setMsg(
          current.some((c) => c.code === upper)
            ? `${upper} ${t('chal.alreadyOnDevice')}`
            : `${t('chal.noChallengeFound')} ${upper} — ${t('chal.noChallengeFoundB')}`,
        );
      }
    } catch {
      /* ignore malformed URLs */
    }
  }, [joinWithPayload, t]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2500);
    } catch {
      setMsg(t('chal.copyFailed'));
    }
  };

  const doCreate = () => {
    // Fix 3: a challenge MUST have a name — saving with an empty name
    // used to silently invent one ("<Surah> challenge"). Show an error
    // and create nothing until a name is entered.
    if (!name.trim()) {
      setCreateError(t('chal.nameRequired'));
      return;
    }
    setCreateError(null);
    const surah = ALL_SURAHS.find((s) => s.slug === surahSlug) ?? ALL_SURAHS[0];
    const c = createChallenge({
      name: name.trim(),
      surah,
      targetAyahs: target,
      days,
      myName: myName.trim() || 'Me',
    });
    persist([c, ...list]);
    setMsg(`${t('chal.createdA')}${c.code}${t('chal.createdB')}`);
    setName('');
  };

  // Join by pasting a share link. A bare code on its own can never be
  // verified (C1) — say so honestly instead of inventing a challenge.
  const doJoinLink = () => {
    const text = joinLink.trim();
    if (!text) return;
    // Hash form, old query form, or a bare payload.
    const { code, payload } = parseChallengeLink(text);
    if (code && payload) {
      if (joinWithPayload(code, payload)) setJoinLink('');
      return;
    }
    setMsg(t('chal.joinLinkNote'));
  };

  const doLog = (c: GroupChallenge, count: number) => {
    const mine = myMember(c);
    const prev = mine ? mine.ayahs : 0;
    const next = list.map((x) => (x.id === c.id ? logMyAyahs(x, count) : x));
    persist(next);
    setLastLog({ id: c.id, prev });
  };

  const doUndoLog = (c: GroupChallenge) => {
    if (!lastLog || lastLog.id !== c.id) return;
    const next = list.map((x) =>
      x.id === c.id
        ? {
            ...x,
            members: x.members.map((m) =>
              m.mine ? { ...m, ayahs: lastLog.prev, updatedAt: new Date().toISOString() } : m,
            ),
          }
        : x,
    );
    persist(next);
    setLastLog(null);
  };

  const doLeave = (c: GroupChallenge) => {
    persist(list.filter((x) => x.id !== c.id));
    setLeavingId(null);
    if (lastLog?.id === c.id) setLastLog(null);
    setMsg(`${t('chal.leftA')}${c.name}${t('chal.leftB')}`);
  };

  return (
    <div className="space-y-6">
      {msg && (
        <p role="status" className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-sm font-semibold text-[#15803D]">
          {msg}
        </p>
      )}

      {/* How it works — one short line, not a dashboard of cards */}
      <p className="rounded-xl bg-[#E4FFF2] px-4 py-3 text-sm leading-relaxed text-[#102E26]">
        {t('chal.howItWorks')}
      </p>
      <p className="px-1 text-sm leading-relaxed text-[#5b6b62]">{t('chal.privacy')}</p>

      {/* (1) My challenges — first, only when you have one. */}
      {list.length > 0 && (
        <section aria-labelledby="mine-heading" className="space-y-4">
          <h2 id="mine-heading" className="text-xl font-bold text-[#102E26]">{t('chal.myChallenges')}</h2>
          {list.map((c) => {
            const prog = groupProgress(c);
            const mine = myMember(c);
            const ended = isEnded(c);
            const origin = typeof window !== 'undefined' ? window.location.origin : '';
            const leaving = leavingId === c.id;
            const canUndo = lastLog?.id === c.id;
            return (
              <article key={c.id} className="rose-tint rounded-2xl p-5 shadow-card">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-bold text-[#102E26]">{c.name}</h3>
                  <span className="rounded-full bg-[#FFFBF2] px-3 py-1 text-xs font-bold text-[#5b6b62]">
                    {c.code} · {ended ? t('chal.ended') : `${daysLeft(c)} ${t('chal.daysLeft')}`}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#5b6b62]">
                  {t('common.surah')} {c.surahName} · {c.targetAyahs} {t('chal.ayahsEach')} · {c.members.length}{' '}
                  {c.members.length === 1 ? t('chal.member') : t('chal.members')}
                </p>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E5E7EB]" role="progressbar" aria-valuenow={prog.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Group progress for ${c.name}`}>
                  <div className="h-full rounded-full bg-[#15803D]" style={{ width: `${prog.pct}%` }} />
                </div>
                <p className="mt-2 text-sm text-[#5b6b62]">
                  {t('chal.group')} {prog.done} / {prog.goal} {t('common.ayahs')} ({prog.pct}%)
                </p>
                <ul className="mt-3 space-y-1.5">
                  {c.members.map((m) => (
                    <li key={m.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-[#102E26]">
                        {m.name}{m.mine ? ` ${t('chal.you')}` : ''}
                      </span>
                      <span className="text-[#5b6b62]">
                        {m.ayahs} / {c.targetAyahs} {t('common.ayahs')}
                      </span>
                    </li>
                  ))}
                </ul>
                {!ended && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => doLog(c, 1)}
                      className="min-h-11 rounded-full bg-[#102E26] px-4 py-2 text-sm font-semibold text-white hover:bg-[#15803D]"
                    >
                      {t('chal.did1')}
                    </button>
                    <button
                      type="button"
                      onClick={() => doLog(c, 5)}
                      className="min-h-11 rounded-full border border-[#102E26] px-4 py-2 text-sm font-semibold text-[#102E26] hover:bg-[#E4FFF2]"
                    >
                      {t('chal.did5')}
                    </button>
                    {canUndo && (
                      <button
                        type="button"
                        onClick={() => doUndoLog(c)}
                        className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                      >
                        {t('chal.undo')}
                      </button>
                    )}
                    <Link
                      href={`/hifz/recite?surah=${ALL_SURAHS.find((s) => s.id === c.surahId)?.slug ?? 'al-fatihah'}&ayah=1&from=challenges`}
                      className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                    >
                      {t('chal.reciteCoach')}
                    </Link>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2 border-t border-[#E5E7EB] pt-3">
                  <button
                    type="button"
                    onClick={() => copyText(shareLink(c, origin), `link-${c.id}`)}
                    className="min-h-11 rounded-full bg-[#FFB800] px-4 py-2 text-sm font-semibold text-[#102E26] hover:brightness-110"
                  >
                    {copied === `link-${c.id}` ? t('chal.linkCopied') : t('chal.copyLink')}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(c.code, `code-${c.id}`)}
                    className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                  >
                    {copied === `code-${c.id}` ? t('chal.codeCopied') : t('chal.copyCode')}
                  </button>
                  {!leaving && (
                    <button
                      type="button"
                      onClick={() => setLeavingId(c.id)}
                      className="ml-auto text-sm font-semibold text-red-700 underline"
                    >
                      {t('chal.leave')}
                    </button>
                  )}
                </div>
                {leaving && (
                  <div role="alertdialog" aria-label={t('chal.leaveConfirmTitle')} className="mt-3 rounded-xl border border-[#E5E7EB] bg-[#FFFBF2] px-4 py-3">
                    <p className="text-sm font-semibold text-[#102E26]">
                      {t('chal.leaveConfirm').replace('{name}', c.name)}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => doLeave(c)}
                        className="min-h-11 rounded-full bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
                      >
                        {t('chal.leaveYes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLeavingId(null)}
                        className="min-h-11 rounded-full border border-[#E5E7EB] px-4 py-2 text-sm font-semibold hover:border-[#15803D]"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                )}
                {mine && mine.ayahs >= c.targetAyahs && (
                  <p className="mt-3 text-sm font-semibold text-[#15803D]">
                    {t('chal.finishedA')}{c.targetAyahs}{t('chal.finishedB')}
                  </p>
                )}
              </article>
            );
          })}
        </section>
      )}

      {/* (2) Start a challenge — the same 5-field form. */}
      <section id="community-create" aria-labelledby="create-heading" className="mint-tint rounded-2xl p-5 shadow-card sm:p-6">
        <h2 id="create-heading" className="text-xl font-bold text-[#102E26]">{t('chal.startChallenge')}</h2>
        <div className="mt-4 space-y-4">
          <label className="block text-sm font-semibold">
            {t('chal.challengeName')}
            <input
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); if (createError) setCreateError(null); }}
              placeholder={t('chal.namePlaceholder')}
              aria-invalid={createError !== null}
              aria-describedby={createError ? 'create-name-error' : undefined}
              className={`mt-1 block w-full rounded-lg border bg-[#FFFBF2] px-3 py-2.5 text-sm ${createError ? 'border-red-600' : 'border-[#E5E7EB]'}`}
            />
          </label>
          {createError && (
            <p id="create-name-error" role="alert" className="text-sm font-semibold text-red-700">{createError}</p>
          )}
          <label className="block text-sm font-semibold">
            {t('chal.yourName')}
            <input
              type="text"
              value={myName}
              onChange={(e) => setMyName(e.target.value)}
              placeholder={t('chal.nameAhmed')}
              className="mt-1 block w-full max-w-xs rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm"
            />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="block text-sm font-semibold">
              {t('common.surah')}
              <select
                value={surahSlug}
                onChange={(e) => setSurahSlug(e.target.value)}
                className="mt-1 block rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm"
              >
                {ALL_SURAHS.map((s) => (
                  <option key={s.slug} value={s.slug}>{s.name} ({s.ayahCount} {t('common.ayahs')})</option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t('chal.ayahsEachLabel')}
              <select
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
                className="mt-1 block rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm"
              >
                {CHALLENGE_TARGET_OPTIONS.filter(
                  (n) => n <= (ALL_SURAHS.find((s) => s.slug === surahSlug)?.ayahCount ?? n),
                ).map((n) => (
                  <option key={n} value={n}>{n} {t('chal.ayahsOpt')}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t('chal.length')}
              <select
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="mt-1 block rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm"
              >
                {CHALLENGE_DAY_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n} {t('chal.daysOpt')}</option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={doCreate}
            className="rounded-full bg-[#102E26] px-6 py-3 text-sm font-semibold text-white hover:bg-[#15803D]"
          >
            {t('chal.createChallenge')}
          </button>
        </div>
      </section>

      {/* Join by pasting a link — the only real way in. A code on its
          own can never be checked (C1), so the dead code-only form is
          gone; the line under the box says so honestly. */}
      <section id="community-join" aria-labelledby="join-heading" className="gold-tint rounded-2xl p-5 shadow-card sm:p-6">
        <h2 id="join-heading" className="text-xl font-bold text-[#102E26]">{t('chal.joinLink')}</h2>
        <div className="mt-4 space-y-4">
          <label className="block text-sm font-semibold">
            {t('chal.joinLinkLabel')}
            <input
              type="text"
              value={joinLink}
              onChange={(e) => setJoinLink(e.target.value)}
              placeholder="https://www.iloveislam.life/hifz/challenges#c=…"
              className="mt-1 block w-full rounded-lg border border-[#E5E7EB] bg-[#FFFBF2] px-3 py-2.5 text-sm"
            />
          </label>
          <button
            type="button"
            onClick={doJoinLink}
            disabled={!joinLink.trim()}
            className="rounded-full bg-[#102E26] px-6 py-3 text-sm font-semibold text-white hover:bg-[#15803D] disabled:opacity-50"
          >
            {t('chal.join')}
          </button>
          <p className="text-sm text-[#5b6b62]">
            {t('chal.joinLinkNote')}
          </p>
        </div>
      </section>

      {/* (3) More ideas — suggestions, League templates, Global board. */}
      <section aria-labelledby="more-heading">
        <h2 id="more-heading" className="text-xl font-bold text-[#102E26]">{t('chal.moreIdeas')}</h2>

        {/* Accept a Challenge — suggested challenges (dark card, screenshot style) */}
        <div className="mt-4 rounded-2xl bg-[#102E26] p-5 text-white shadow-sm sm:p-6">
          <h3 className="text-xl font-bold">{t('chal.accept')}</h3>
          <p className="mt-1 text-sm text-white/70">{t('chal.acceptNote')}</p>
          <ul className="mt-4 space-y-2">
            {[
              { label: t('chal.khatm'), note: t('chal.khatmNote'), href: '/hifz/plans#khatm' },
              { label: t('chal.dailyTime'), note: t('chal.dailyTimeNote'), href: '/hifz/goals?preset=daily-time' },
              { label: t('chal.dailyPages'), note: t('chal.dailyPagesNote'), href: '/hifz/goals?preset=daily-pages' },
              { label: t('hub.kahf'), note: t('hub.kahfNote'), href: '/hifz/goals?preset=kahf' },
              { label: t('chal.custom'), note: t('chal.customNote'), href: '/hifz/goals' },
              { label: t('chal.habit'), note: t('chal.habitNote'), href: '/hifz/my-progress' },
              { label: t('chal.streak7'), note: t('chal.streak7Note'), href: '/hifz/my-progress' },
              { label: t('chal.streak30'), note: t('chal.streak30Note'), href: '/hifz/my-progress' },
            ].map((c) => (
              <li key={c.label}>
                <Link href={c.href} className="flex items-center justify-between gap-3 rounded-xl bg-white/10 px-4 py-3 hover:bg-white/15">
                  <span>
                    <span className="block font-bold">{c.label}</span>
                    <span className="block text-sm text-white/70">{c.note}</span>
                  </span>
                  <span aria-hidden="true" className="shrink-0 font-bold text-[#57D798]">→</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        {/* Quran League — time-boxed, goal-led. The Global board below
            ranks opted-in members by real points (10 per memorised
            ayah, 5 per streak day); League groups themselves run on
            the no-account group challenges above. */}
        <section id="community-league" aria-labelledby="league-heading" className="gold-tint mt-6 rounded-2xl p-5 shadow-card sm:p-6">
          <h2 id="league-heading" className="text-xl font-bold text-[#102E26]">{t('chal.league')}</h2>
          <p className="mt-1 text-sm text-[#5b6b62]">
            {t('chal.leagueIntro')}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {[
              { nameKey: 'chal.tplRamadanName', goalKey: 'chal.tplRamadanGoal', noteKey: 'chal.tplRamadanNote', preset: 'league-ramadan' },
              { nameKey: 'chal.tplBaqarahName', goalKey: 'chal.tplBaqarahGoal', noteKey: 'chal.tplBaqarahNote', preset: 'league-baqarah' },
              { nameKey: 'chal.tplImranName', goalKey: 'chal.tplImranGoal', noteKey: 'chal.tplImranNote', preset: 'league-imran' },
            ].map((l) => (
              <article key={l.nameKey} className="rounded-xl border border-[#E5E7EB] p-4">
                <h3 className="font-bold text-[#102E26]">{t(l.nameKey)}</h3>
                <p className="mt-1 text-sm text-[#5b6b62]">{t(l.goalKey)}</p>
                <p className="text-xs text-[#5b6b62]">{t(l.noteKey)}</p>
                {/* C3: the Join button prefills the league goal on the
                    Goals page (preset, like ?preset=kahf) instead of
                    landing on plain Goals with nothing created. */}
                <Link href={`/hifz/goals?preset=${l.preset}`} className="mt-3 inline-block rounded-full bg-[#57D798] px-4 py-2 text-sm font-bold text-[#102E26] hover:brightness-105">
                  {t('chal.joinGoal')}
                </Link>
              </article>
            ))}
          </div>
          <p className="mt-3 text-xs text-[#5b6b62]">
            {t('chal.leagueFootnote')}
          </p>
        </section>

        {/* Ramadan 1447 begins 18 Feb 2027 — one plain line. The old
            "Read a Quran, Give a Quran" section promised a physical
            donation and a live percentage that do not exist, so it is
            gone; a real donation flow would be a separate build. */}
        <p className="mt-4 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-sm text-[#5b6b62]">
          {t('chal.ramadanBegins')}
        </p>

        {/* Global leaderboard — live since migration 0002 was applied
            (2026-11-25); ranked by points since migration 0003 (not
            yet applied live — the client computes the same formula
            from the 0002 columns until then). No names are invented or
            seeded; rows appear only for members who opted in via
            Settings → Privacy. */}
        <section aria-labelledby="global-heading" className="mint-tint mt-6 rounded-2xl p-5 shadow-card sm:p-6">
          <h2 id="global-heading" className="text-xl font-bold text-[#102E26]">{t('chal.globalLeaderboard')}</h2>
          <p className="mt-1 text-sm text-[#5b6b62]">{t('chal.globalNote')}</p>
          <p className="mt-1 text-sm font-semibold text-[#102E26]">{t('chal.pointsFormula')}</p>
          {boardState === 'unavailable' ? (
            <div className="mt-4 rounded-xl bg-[#E4FFF2] px-4 py-3 text-sm leading-relaxed text-[#102E26]">
              <p>{t('dash.boardUnavailable')}</p>
              <button type="button" onClick={() => { setBoardState('loading'); setBoardRetry((n) => n + 1); }} className="mt-2 min-h-[44px] rounded-full bg-[#0b6b4f] px-4 font-bold text-white">{t('common.retry')}</button>
            </div>
          ) : globalRows.length === 0 ? (
            <p className="mt-4 rounded-xl bg-[#E4FFF2] px-4 py-3 text-sm leading-relaxed text-[#102E26]">
              {boardState === 'loading' ? t('dash.boardLoading') : t('chal.globalEmpty')}
            </p>
          ) : (
            <ol className="mt-4 space-y-2">
              {globalRows.map((r, i) => (
                <li key={`${r.displayName}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] px-4 py-3 text-sm">
                  <span className="font-bold text-[#102E26]">
                    <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#E4FFF2] text-xs font-bold">{i + 1}</span>
                    {r.displayName}
                  </span>
                  <span className="text-[#5b6b62]">
                    <span className="font-bold text-[#102E26]">{r.points} {t('chal.points')}</span>
                    {' · '}{r.memorisedAyahs} {t('chal.ayahsOpt')} · {t('chal.globalStreak')} {r.currentStreak}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </section>
    </div>
  );
}
