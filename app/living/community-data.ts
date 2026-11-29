import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Avatar, Rank } from './identity';

export type SquadState = {
  squad: { id: string; name: string; emblem: Avatar; role: 'captain' | 'member'; suspended: boolean;
    members: { public_code: string; nickname: string; avatar: Avatar; role: 'captain' | 'member'; self: boolean; blocked: boolean }[];
    activity: { matches: number; wins: number; eliminations: number; rank: Rank; upcoming: { title: string; starts_at: string; mode: string }[] };
  } | null;
  invites: { token: string; squad: string; created_at: string; expires_at: string }[];
  blocks: { public_code: string; nickname: string }[];
};

export function useSquad(player: string | null) {
  const [snapshot, setSnapshot] = useState<{ player: string; squad: SquadState | null }>();
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    if (!player) return;
    const id = ++revision.current;
    try {
      const { data, error } = await supabase().rpc('bv2_squad_state');
      if (revision.current === id) setSnapshot({ player, squad: error ? null : data as SquadState });
    } catch { if (revision.current === id) setSnapshot({ player, squad: null }); }
  }, [player]);

  useEffect(() => {
    if (!player) return;
    void refresh();
    let detach: (() => void) | undefined;
    try {
      const db = supabase();
      const channel = db.channel(`bv2-squad-${player}`).on('postgres_changes', { event: '*', schema: 'public', table: 'bv2_squad_invites', filter: `recipient=eq.${player}` }, () => {
        if (!document.hidden) void refresh();
      }).subscribe();
      detach = () => { void db.removeChannel(channel); };
    } catch {}
    const visible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { revision.current++; detach?.(); document.removeEventListener('visibilitychange', visible); };
  }, [player, refresh]);

  return { squadState: player && snapshot?.player === player ? snapshot.squad : null, squadLoaded: player === snapshot?.player, refreshSquad: refresh };
}

const fileTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export const evidenceAccept = Object.keys(fileTypes).join(',');

export function evidenceProblem(file: File | null) {
  if (!file) return '';
  if (!(file.type in fileTypes)) return 'Use a PNG, JPEG, or WebP image.';
  return file.size <= 4 * 1024 * 1024 ? '' : 'Evidence must be 4 MB or less.';
}

export async function uploadEvidence(player: string, record: string, file: File | null) {
  if (!file) return;
  const issue = evidenceProblem(file);
  if (issue) throw new Error(issue);
  const extension = fileTypes[file.type as keyof typeof fileTypes];
  const { error } = await supabase().storage.from('bv2-evidence').upload(`${player}/${record}.${extension}`, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(error.message);
}
