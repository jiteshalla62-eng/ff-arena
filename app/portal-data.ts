import type { supabase } from '@/lib/supabase';

type Database = ReturnType<typeof supabase>;

export type CommunityMatch = { id: string; title: string; starts_at: string; mode: string; slots: number; state: string; bv_coin_cost: number };
export type CommunityEntry = { id: string; match_id: string; user_id: string; nickname: string; game_uid: string | null; status: string; slot_number: number | null };
export type CommunityRoom = { match_id: string; room_code: string; room_password: string };
export type Score = { id: string; player_name: string; matches: number; wins: number; eliminations: number; points: number };
export type Announcement = { id: string; title: string; body: string; created_at: string; important?: boolean };
export type PlayerProfile = { nickname: string; team: string; game_uid: string };

export function communityPublicData(db: Database) {
  return [
    db.from('bv_community_matches').select('*').order('starts_at'),
    db.from('bv_community_scores').select('*').order('points', { ascending: false }).order('wins', { ascending: false }),
    db.from('bv_community_announcements').select('*').order('created_at', { ascending: false }),
    db.rpc('bv_match_counts', { p_source: 'community' }),
  ] as const;
}

export function communityProfile(db: Database, player: string) {
  return db.from('bv_community_profiles').select('nickname,team,game_uid').eq('user_id', player).maybeSingle();
}

export function saveCommunityProfile(db: Database, player: string, profile: PlayerProfile) {
  return db.from('bv_community_profiles').upsert({
    user_id: player, nickname: profile.nickname.trim(), game_uid: profile.game_uid.trim() || null, team: profile.team.trim(),
  });
}
