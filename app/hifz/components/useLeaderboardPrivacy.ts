// app/hifz/components/useLeaderboardPrivacy.ts — v1.28 adoption 4.
// Shared verified leaderboard-privacy state for both settings
// surfaces (reader overlay + standalone page). The switch flips
// only on a confirmed database return; errors keep the old value
// and offer retry. Stale-session results are discarded by a
// generation counter.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabase } from '../lib/supabase';
import {
  loadLeaderboardPrivacy,
  toggleLeaderboardPrivacy,
  type LeaderboardPrivacyClient,
  type LeaderboardPrivacyState,
} from '../lib/leaderboard-privacy';

export function useLeaderboardPrivacy(active: boolean) {
  const [state, setState] = useState<LeaderboardPrivacyState>('loading');
  const [optedIn, setOptedIn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const userIdRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    const generation = ++generationRef.current;
    setState('loading');
    setError(false);
    userIdRef.current = null;
    const client = getSupabase() as unknown as LeaderboardPrivacyClient | null;
    const result = await loadLeaderboardPrivacy(client);
    if (generation !== generationRef.current) return; // stale
    if (result.state === 'ready') {
      userIdRef.current = result.userId;
      setOptedIn(result.optedIn);
      setState('ready');
    } else {
      setState(result.state);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void load();
    return () => {
      generationRef.current++;
    };
  }, [active, load]);

  const toggle = useCallback(async () => {
    if (state !== 'ready' || savingRef.current || !userIdRef.current) return;
    const generation = generationRef.current;
    const next = !optedIn;
    savingRef.current = true;
    setSaving(true);
    setError(false);
    const client = getSupabase() as unknown as LeaderboardPrivacyClient | null;
    const result = await toggleLeaderboardPrivacy(client, userIdRef.current, next);
    savingRef.current = false;
    setSaving(false);
    if (generation !== generationRef.current) return; // stale session
    if (result.ok) {
      setOptedIn(result.optedIn); // confirmed value only
    } else if (result.reason === 'guest' || result.reason === 'session-changed') {
      void load(); // re-resolve who is signed in; switch untouched
    } else {
      setError(true); // switch keeps its verified old value
    }
  }, [state, optedIn, load]);

  return { state, optedIn, saving, error, toggle, retry: load };
}
