import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { walletBalance, type MatchCounts } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import { communityProfile, communityPublicData, type Announcement, type CommunityEntry, type CommunityMatch, type CommunityRoom, type PlayerProfile, type Score } from './portal-data';

export type Tournament = {
  id: string;
  title: string;
  mode: string;
  map_name: string;
  entry_fee: number;
  prize_pool: number;
  starts_at: string;
  slots_total: number;
  slots_filled: number;
  bv_coin_cost: number;
  bv_cancelled_at: string | null;
  description: string | null;
};

export type Registration = {
  id: string;
  status: string;
  tournament_id: string;
  tournaments?: { title: string } | null;
  slot_number?: number | null;
};

type FreeEntry = { tournament_id: string; status: string; slot_number: number | null };
type TournamentRoom = { tournament_id: string; room_id: string; room_password: string };

export type PublicData = {
  tournaments: Tournament[];
  freeCounts: MatchCounts[];
  matches: CommunityMatch[];
  counts: MatchCounts[];
  scores: Score[];
  news: Announcement[];
};

export type AccountData = {
  player: string;
  balance: number | null;
  paid: Registration[];
  free: FreeEntry[];
  entries: CommunityEntry[];
  rooms: CommunityRoom[];
  tournamentRooms: TournamentRoom[];
  profile: PlayerProfile | null;
};

const emptyPublic: PublicData = { tournaments: [], freeCounts: [], matches: [], counts: [], scores: [], news: [] };

export function usePortalData() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [publicData, setPublicData] = useState(emptyPublic);
  const [privateData, setPrivateData] = useState<AccountData | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++version.current;
    try {
      const db = supabase();
      const { data: { user: player }, error: authError } = await db.auth.getUser();
      if (request !== version.current) return;
      if (authError && authError.name !== 'AuthSessionMissingError' && authError.status !== 401 && authError.status !== 403) {
        setError('Player account is temporarily unavailable.');
      } else {
        setUser(player);
        if (!player) setPrivateData(null);
      }

      const publicRequest = Promise.all([
        db.from('tournaments').select('*').eq('is_published', true).order('starts_at'),
        db.rpc('bv_match_counts', { p_source: 'tournament' }),
        ...communityPublicData(db),
      ]).then(([tournaments, freeCounts, matches, scores, news, counts]) => {
        if (request !== version.current) return;
        setPublicData(previous => ({
          tournaments: tournaments.data ?? previous.tournaments,
          freeCounts: freeCounts.data ?? previous.freeCounts,
          matches: matches.data ?? previous.matches,
          counts: counts.data ?? previous.counts,
          scores: scores.data ?? previous.scores,
          news: news.data ?? previous.news,
        }));
        setLoaded(true);
        if (!authError || authError.name === 'AuthSessionMissingError') {
          setError([tournaments, matches, scores, news].some(result => result.error)
            ? 'Some portal data is temporarily unavailable.'
            : '');
        }
      });

      if (!player) { await publicRequest; return; }
      const id = player.id;
      const privateRequest = Promise.all([
        db.from('registrations').select('*,tournaments(title)').eq('player_id', id).order('created_at', { ascending: false }),
        db.from('bv_free_tournament_slots').select('tournament_id,status,slot_number').eq('player_id', id),
        db.from('bv_community_entries').select('id,match_id,user_id,nickname,game_uid,status,slot_number').eq('user_id', id),
        db.from('bv_community_rooms').select('match_id,room_code,room_password'),
        db.from('tournament_rooms').select('tournament_id,room_id,room_password'),
        communityProfile(db, id),
        walletBalance(db, id).catch(() => null),
      ]).then(([paid, free, entries, rooms, tournamentRooms, profile, balance]) => {
        if (request !== version.current) return;
        setPrivateData(previous => {
          const current = previous?.player === id ? previous : null;
          return {
            player: id, balance,
            paid: paid.data?.map(({ id, status, tournament_id, tournaments, slot_number }) => ({
              id, status, tournament_id, tournaments: Array.isArray(tournaments) ? tournaments[0] : tournaments, slot_number,
            })) ?? current?.paid ?? [],
            free: free.data ?? current?.free ?? [],
            entries: entries.data ?? current?.entries ?? [],
            rooms: rooms.data ?? current?.rooms ?? [],
            tournamentRooms: tournamentRooms.data ?? current?.tournamentRooms ?? [],
            profile: profile.error ? current?.profile ?? null : profile.data,
          };
        });
      });
      await Promise.all([publicRequest, privateRequest]);
    } catch {
      if (request !== version.current) return;
      setError('Portal data is temporarily unavailable.');
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let authTimer: number | undefined;
    let unsubscribe: (() => void) | undefined;
    try {
      const { data: { subscription } } = supabase().auth.onAuthStateChange((event, session) => {
        if (event === 'TOKEN_REFRESHED') return;
        version.current++;
        setUser(session?.user ?? null);
        if (!session) setPrivateData(null);
        clearTimeout(authTimer);
        // Supabase finishes the auth event before any follow-up requests.
        authTimer = window.setTimeout(() => void refresh(), 0);
      });
      unsubscribe = () => subscription.unsubscribe();
    } catch {}

    const poll = window.setInterval(() => { if (!document.hidden) void refresh(); }, 8000);
    const onVisibility = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      version.current++;
      unsubscribe?.();
      window.clearTimeout(authTimer);
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  function patchAccount(player: string, update: (account: AccountData) => AccountData) {
    version.current++;
    setPrivateData(account => account?.player === player ? update(account) : account);
  }

  const account = user && privateData?.player === user.id ? privateData : null;
  return { user, account, publicData, loaded, error, refresh, patchAccount };
}
