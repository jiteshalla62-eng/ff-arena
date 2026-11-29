import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { portalMatches } from '../portal-matches';

export type CatalogMatch = ReturnType<typeof portalMatches>[number];
export type LiveMatch = { source: 'tournament' | 'community'; match_id: string; status: 'upcoming' | 'live' | 'completed'; rules: string; updated_at: string };

export function useMatchCommand() {
  const [commands, setCommands] = useState<Record<string, LiveMatch>>({});
  const [available, setAvailable] = useState<boolean | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const { data, error } = await supabase().from('bv2_match_command').select('source,match_id,status,rules,updated_at').abortSignal(signal);
      if (signal.aborted) return;
      setAvailable(!error);
      if (!error) setCommands(Object.fromEntries((data as LiveMatch[]).map(row => [`${row.source}:${row.match_id}`, row])));
    } catch { if (!signal.aborted) setAvailable(false); }
  }, []);

  useEffect(() => {
    const loadController = new AbortController();
    void load(loadController.signal);
    let detach: (() => void) | undefined;
    try {
      const db = supabase();
      const channel = db.channel('bv2-match-command').on('postgres_changes', { event: '*', schema: 'public', table: 'bv2_match_command' },
        () => { if (!document.hidden) void load(loadController.signal); }).subscribe();
      detach = () => { void db.removeChannel(channel); };
    } catch {}
    const visible = () => { if (!document.hidden) void load(loadController.signal); };
    document.addEventListener('visibilitychange', visible);
    return () => { loadController.abort(); detach?.(); document.removeEventListener('visibilitychange', visible); };
  }, [load]);
  return { commands, commandAvailable: available };
}

export function matchStatus(match: CatalogMatch, command: LiveMatch | undefined, now: number) {
  if (match.cancelled) return 'Cancelled';
  if (command?.status === 'live') return 'Live';
  if (command?.status === 'completed') return 'Completed';
  return Date.parse(match.starts) > now ? 'Upcoming' : 'Awaiting host status';
}

export function timeUntil(starts: string, now: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(starts) - now) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remaining = seconds % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(remaining).padStart(2, '0')}s`;
}
