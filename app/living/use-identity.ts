import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Avatar, Identity, ReactorTheme } from './identity';

export function useIdentity(player: string | null) {
  const [snapshot, setSnapshot] = useState<{ player: string; data: Identity | null } | null>(null);
  const version = useRef(0);
  const reload = useCallback(async () => {
    if (!player) return;
    const request = ++version.current;
    try {
      const { data, error } = await supabase().rpc('bv2_identity');
      if (request === version.current) setSnapshot({ player, data: error ? null : data as Identity });
    } catch {
      if (request === version.current) setSnapshot({ player, data: null });
    }
  }, [player]);

  useEffect(() => {
    if (!player) return;
    void reload();
    let detach: (() => void) | undefined;
    try {
      const db = supabase();
      const channel = db.channel(`bv2-identity-${player}`).on('postgres_changes', {
        event: '*', schema: 'public', table: 'bv2_results', filter: `player_id=eq.${player}`,
      }, () => { if (!document.hidden) void reload(); }).subscribe();
      detach = () => { void db.removeChannel(channel); };
    } catch {}
    const onVisible = () => { if (!document.hidden) void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      version.current++;
      detach?.();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [player, reload]);

  async function save(avatar: Avatar, publicCard: boolean, badges: string[], theme: ReactorTheme) {
    const { error } = await supabase().rpc('bv2_save_identity', { p_avatar: avatar, p_public: publicCard, p_badges: badges, p_theme: theme });
    if (error) throw new Error(error.message);
    await reload();
  }

  return { identity: player && snapshot?.player === player ? snapshot.data : null, identityLoaded: !!player && snapshot?.player === player,
    reloadIdentity: reload, saveIdentity: save };
}
