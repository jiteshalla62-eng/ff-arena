import { supabase } from '@/lib/supabase';

export type FreeMatchSource = 'community' | 'tournament';

export type MatchCounts = {
  match_id: string;
  occupied: number;
  available: number;
  registered: number;
};

export type FreeJoin = { balance: number; slot_number: number | null };

export function coinLabel(amount: number) {
  return `${amount.toLocaleString()} BV Coin${amount === 1 ? '' : 's'}`;
}

export function freeSlotUrl(source: FreeMatchSource, match: string) {
  return `/community/slots?${new URLSearchParams({ source, match })}`;
}

export async function walletBalance(db: ReturnType<typeof supabase>, player: string) {
  const { data, error } = await db.from('bv_wallets').select('balance').eq('player_id', player).single();
  if (error) throw error;
  return data.balance as number;
}

export async function confirmFreeJoin(input: {
  source: FreeMatchSource;
  match: string;
  cost: number;
  name: string;
  uid: string;
  team: string;
}) {
  const { data, error } = await supabase().rpc('bv_confirm_free_join', {
    p_source: input.source,
    p_match: input.match,
    p_cost: input.cost,
    p_name: input.name,
    p_uid: input.uid,
    p_team: input.team,
  });
  if (error) throw error;
  return data as FreeJoin;
}
