// app/hifz/lib/leaderboard-privacy.ts — v1.28 (Labs v1.27 adoption 4).
//
// Verified leaderboard privacy toggle, shared by both settings
// surfaces. The switch NEVER flips optimistically: it changes only
// when the database returns the row confirming the new value.
// Loading requires a real profile row (a missing profile is an
// error with retry, not a silent "ready/off"); toggling re-checks
// the session and requires the uid to be unchanged since load, so
// a session swap mid-screen can never write another account's row.

export type LeaderboardPrivacyState = 'loading' | 'guest' | 'ready' | 'error';

export interface LeaderboardPrivacyClient {
  auth: {
    getSession: () => Promise<{
      data: { session: { user: { id: string } } | null };
      error?: unknown;
    }>;
  };
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, value: string) => {
        maybeSingle: () => Promise<{
          data: { show_on_leaderboard?: boolean | null } | null;
          error?: unknown;
        }>;
      };
    };
    update: (values: { show_on_leaderboard: boolean }) => {
      eq: (col: string, value: string) => {
        select: (cols: string) => {
          maybeSingle: () => Promise<{
            data: { show_on_leaderboard?: boolean | null } | null;
            error?: unknown;
          }>;
        };
      };
    };
  };
}

export type LeaderboardLoadResult =
  | { state: 'guest' }
  | { state: 'ready'; userId: string; optedIn: boolean }
  | { state: 'error' };

/** Load the current opt-in. No client / no session = guest.
 *  Session error, query error, or a missing profile row = error
 *  (the UI offers retry) — never a guessed value. */
export async function loadLeaderboardPrivacy(
  client: LeaderboardPrivacyClient | null,
): Promise<LeaderboardLoadResult> {
  if (!client) return { state: 'guest' };
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return { state: 'error' };
    const user = data?.session?.user;
    if (!user) return { state: 'guest' };
    const { data: row, error: rowError } = await client
      .from('profiles')
      .select('show_on_leaderboard')
      .eq('id', user.id)
      .maybeSingle();
    if (rowError || !row) return { state: 'error' };
    return { state: 'ready', userId: user.id, optedIn: row.show_on_leaderboard === true };
  } catch {
    return { state: 'error' };
  }
}

export type LeaderboardToggleResult =
  | { ok: true; optedIn: boolean }
  | { ok: false; reason: 'guest' | 'session-changed' | 'unconfirmed' | 'failed' };

/** Toggle with verification: re-check the session, require the
 *  same uid as at load, write, and accept only a returned row
 *  whose show_on_leaderboard equals the requested value. */
export async function toggleLeaderboardPrivacy(
  client: LeaderboardPrivacyClient | null,
  loadedUserId: string,
  next: boolean,
): Promise<LeaderboardToggleResult> {
  if (!client) return { ok: false, reason: 'guest' };
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return { ok: false, reason: 'failed' };
    const user = data?.session?.user;
    if (!user) return { ok: false, reason: 'guest' };
    if (user.id !== loadedUserId) return { ok: false, reason: 'session-changed' };
    const { data: row, error: updateError } = await client
      .from('profiles')
      .update({ show_on_leaderboard: next })
      .eq('id', loadedUserId)
      .select('show_on_leaderboard')
      .maybeSingle();
    if (updateError) return { ok: false, reason: 'failed' };
    if (!row || row.show_on_leaderboard !== next) {
      return { ok: false, reason: 'unconfirmed' };
    }
    return { ok: true, optedIn: next };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
