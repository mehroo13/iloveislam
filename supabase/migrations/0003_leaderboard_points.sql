-- supabase/migrations/0003_leaderboard_points.sql — Points on the global leaderboard
--
-- *** NOT YET APPLIED LIVE *** — apply by hand in the Supabase SQL
-- editor (Dashboard → SQL Editor → New query), exactly like 0001/0002:
-- paste this whole file, run it, expect "Success. No rows returned".
-- The statements are idempotent (drop-if-exists + create, grants
-- re-applied), but the live database is the record of what ran.
--
-- UNTIL IT IS APPLIED the board still works: the client computes the
-- SAME formula from the 0002 columns (see ChallengesClient.tsx), so
-- the points shown before and after applying this migration are
-- identical. Applying it only moves the computation server-side and
-- makes the ordering authoritative.
--
-- THE POINTS FORMULA (the only honest one the synced data supports):
--   points = 10 * memorised_ayahs + 5 * current_streak
--   * 10 points per memorised ayah. An ayah becomes 'memorised' only
--     after THREE consecutive correct recitations (progress.ts,
--     CORRECT_STREAK_FOR_MEMORISED = 3; badge copy says the same), so
--     correct recitation earns points through the memorised status —
--     the status itself is the product of correct recitation.
--   * 5 points per current streak day. A streak day is a real
--     goal-met day (daily goal met: minutes, 5 ayahs, or a per-type
--     goal — progress.ts isDailyGoalMet); a missed day resets it, so
--     streak points are never faked.
--   * Nothing is invented, backfilled, or seeded: a member with no
--     memorised ayahs and no streak scores 0.
--
-- WHY THERE IS NO "CORRECT RECITATIONS" TERM IN THE FORMULA:
-- No total-correct-recitations counter exists in the synced progress
-- payload, and none can be honestly derived from it:
--   * per-ayah `attempts` counts EVERY attempt — correct, miss, and
--     peek alike — so it is not a correct-only count.
--   * per-ayah `correctStreak` counts only the CURRENT consecutive
--     run and resets to 0 on one miss; summing it across ayahs would
--     undercount real correct recitations and wipe banked ones on a
--     single miss.
--   * coach session records (the `activity` sync doc) store accuracy
--     as a percentage plus a mistake count — no correct-word total —
--     so no lifetime correct count can be recovered from them either.
-- A "correct recitations" points term would therefore need a NEW
-- counter written into the progress document first (a follow-up, not
-- this migration). Until then, memorised ayahs are the honest proxy:
-- every memorised ayah certifies at least 3 correct recitations.
--
-- WHAT CHANGES vs 0002: the RPC gains ONE column, `points`, computed
-- from the two columns 0002 already returned, and the ordering becomes
-- points-first. Nothing else changes: same opt-in gate, same four
-- columns, same safety pattern (SECURITY DEFINER, fixed search_path,
-- STABLE, read-only, limit clamped 1..100, execute-only grants to
-- anon + authenticated, no table grants, RLS untouched).
--
-- NOTE ON DROP: CREATE OR REPLACE FUNCTION cannot change a function's
-- return type, and adding the `points` column does exactly that — so
-- the old function is dropped first, then created with the new
-- signature. Dropping also drops the old grants, which is why the
-- revoke/grant block is repeated below. Run the whole file as one
-- script; the drop + create happen in a single transaction in the
-- SQL editor, so the board is never left without a function.
--
-- Idempotent: safe to re-run.

-- Drop first: the return type changes (one new column), and CREATE OR
-- REPLACE cannot change a return type.
drop function if exists public.global_leaderboard(int);

create function public.global_leaderboard(p_limit int default 50)
returns table (
  display_name text,
  memorised_ayahs int,
  current_streak int,
  longest_streak int,
  points int
)
language sql
stable
security definer
set search_path = public
as $$
  select
    left(btrim(p.display_name), 40) as display_name,
    coalesce(m.memorised_ayahs, 0) as memorised_ayahs,
    coalesce(s.current_streak, 0) as current_streak,
    coalesce(s.longest_streak, 0) as longest_streak,
    -- Points: 10 per memorised ayah (each one certifies 3 consecutive
    -- correct recitations) + 5 per current streak day (a real
    -- goal-met day). See the header comment for why no correct-
    -- recitations term exists: the synced payload carries no such
    -- counter, and neither `attempts` nor `correctStreak` is one.
    coalesce(m.memorised_ayahs, 0) * 10 + coalesce(s.current_streak, 0) * 5 as points
  from public.profiles p
  left join public.sync_docs d
    on d.user_id = p.id
   and d.doc_type = 'progress'
  -- Memorised ayahs: count of entries in the progress payload's
  -- `ayahs` object whose status is 'memorised'. A missing or
  -- malformed `ayahs` value counts as zero, never an error.
  left join lateral (
    select count(*)::int as memorised_ayahs
    from jsonb_each(
      case when jsonb_typeof(d.payload -> 'ayahs') = 'object'
           then d.payload -> 'ayahs'
           else '{}'::jsonb end
    ) as a (ayah_key, rec)
    where a.rec ->> 'status' = 'memorised'
  ) m on true
  -- Streaks: digits-only values from the progress payload, else zero.
  -- (The app only ever writes numbers here; the guard is belt-and-braces
  -- so a hand-edited document can never break the board.)
  left join lateral (
    select
      case when (d.payload -> 'streak' ->> 'count') ~ '^[0-9]+$'
           then (d.payload -> 'streak' ->> 'count')::int
           else 0 end as current_streak,
      case when (d.payload ->> 'longestStreak') ~ '^[0-9]+$'
           then (d.payload ->> 'longestStreak')::int
           else 0 end as longest_streak
  ) s on true
  where p.show_on_leaderboard is true
    and btrim(coalesce(p.display_name, '')) <> ''
  order by points desc, memorised_ayahs desc, longest_streak desc, current_streak desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

comment on function public.global_leaderboard(int) is
  'Public leaderboard aggregate (migration 0003). Returns ONLY display_name + memorised ayah count + streaks + points (10 per memorised ayah, 5 per current streak day) for members who opted in. No email, no user id, no timestamps — rows cannot be joined back to a user. Read-only; limit clamped to 1..100.';

-- Execute-only on this one function. Guests may read the public board;
-- nobody gains any table access from this grant. (Re-applied because
-- the DROP above removed the 0002 grants.)
revoke all on function public.global_leaderboard(int) from public;
grant execute on function public.global_leaderboard(int) to anon, authenticated;
