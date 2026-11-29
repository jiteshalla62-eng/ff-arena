import type { FreeMatchSource } from '@/lib/bv-coins';
import type { AccountData, PublicData } from './use-portal-data';

export type PortalRegistration = {
  id: string;
  source: FreeMatchSource;
  match: string;
  title: string;
  status: string;
  slot: number | null;
  bookable: boolean;
  cancelled: boolean;
  room?: { code: string; password: string };
};

export function portalMatches({ tournaments, freeCounts, matches, counts }: PublicData) {
  const now = Date.now();
  return [
    ...tournaments.map(t => {
      const count = freeCounts.find(c => c.match_id === t.id);
      return {
        id: t.id, key: 'tournament:' + t.id, source: 'tournament' as const, title: t.title, mode: t.mode, starts: t.starts_at,
        cash: t.entry_fee, cost: t.bv_coin_cost ?? 0, slots: t.slots_total, map: t.map_name, prize: t.prize_pool,
        occupied: t.entry_fee === 0 ? (count?.occupied ?? 0) : t.slots_filled,
        registered: t.entry_fee === 0 ? (count?.registered ?? 0) : null,
        availableSeats: t.entry_fee === 0 ? Math.max(0, t.slots_total - (count?.occupied ?? 0)) : null,
        full: t.entry_fee === 0 && (count?.registered ?? 0) >= t.slots_total,
        cancelled: !!t.bv_cancelled_at, open: !t.bv_cancelled_at && Date.parse(t.starts_at) > now, description: t.description,
      };
    }),
    ...matches.map(m => {
      const count = counts.find(c => c.match_id === m.id);
      return {
        id: m.id, key: 'community:' + m.id, source: 'community' as const, title: m.title, mode: m.mode, starts: m.starts_at,
        cash: 0, cost: m.bv_coin_cost, slots: m.slots, map: '', prize: null, occupied: count?.occupied ?? 0,
        registered: count?.registered ?? 0, availableSeats: Math.max(0, m.slots - (count?.occupied ?? 0)),
        full: (count?.registered ?? 0) >= m.slots, cancelled: m.state === 'cancelled',
        open: m.state === 'open' && Date.parse(m.starts_at) > now, description: null,
      };
    }),
  ];
}

export function portalRegistrations({ tournaments, matches }: PublicData, account: AccountData | null): PortalRegistration[] {
  if (!account) return [];
  const now = Date.now();
  return [
    ...account.free.map(entry => {
      const event = tournaments.find(t => t.id === entry.tournament_id);
      const info = account.tournamentRooms.find(room => room.tournament_id === entry.tournament_id);
      return {
        id: 'tournament:' + entry.tournament_id, source: 'tournament' as const, match: entry.tournament_id,
        title: event?.title || 'Tournament', status: entry.status, slot: entry.slot_number,
        bookable: !!event && !event.bv_cancelled_at && Date.parse(event.starts_at) > now, cancelled: !!event?.bv_cancelled_at,
        room: info ? { code: info.room_id, password: info.room_password } : undefined,
      };
    }),
    ...account.entries.map(entry => {
      const event = matches.find(m => m.id === entry.match_id);
      const info = account.rooms.find(room => room.match_id === entry.match_id);
      return {
        id: 'community:' + entry.match_id, source: 'community' as const, match: entry.match_id,
        title: event?.title || 'Community match', status: entry.status, slot: entry.slot_number,
        bookable: !!event && event.state !== 'cancelled' && Date.parse(event.starts_at) > now, cancelled: event?.state === 'cancelled',
        room: info ? { code: info.room_code, password: info.room_password } : undefined,
      };
    }),
  ];
}
