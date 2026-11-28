'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { coinLabel, type MatchCounts } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';

type Tournament = { id: string; title: string; entry_fee: number; slots_total: number; bv_coin_cost: number; bv_cancelled_at: string | null };
type CommunityMatch = { id: string; title: string; slots: number; bv_coin_cost: number; state: string };
type Player = { player_id: string; player_name: string; game_uid: string | null; balance: number };
type PlayerMatch = {
  source: string; match_id: string; title: string; player_name: string; game_uid: string | null;
  status: string; slot_number: number | null; team_number: number | null;
};

const PAGE_SIZE = 25;
const emptySettings = { source: 'tournament', id: '', cost: '', capacity: '' };

export default function BvAdmin({ tournaments, onTournamentChanged }: {
  tournaments: Tournament[];
  onTournamentChanged: () => Promise<void>;
}) {
  const [community, setCommunity] = useState<CommunityMatch[]>([]);
  const [mainCounts, setMainCounts] = useState<MatchCounts[]>([]);
  const [communityCounts, setCommunityCounts] = useState<MatchCounts[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [walletRefresh, setWalletRefresh] = useState(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Player | null>(null);
  const [registrations, setRegistrations] = useState<PlayerMatch[] | null>(null);
  const [settings, setSettings] = useState(emptySettings);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const rewardRequest = useRef<{ signature: string; id: string } | null>(null);

  const loadCounts = useCallback(async () => {
    const db = supabase();
    const [main, hub, matches] = await Promise.all([
      db.rpc('bv_match_counts', { p_source: 'tournament' }),
      db.rpc('bv_match_counts', { p_source: 'community' }),
      db.from('bv_community_matches').select('id,title,slots,bv_coin_cost,state').order('starts_at', { ascending: false }),
    ]);
    for (const result of [main, hub, matches]) if (result.error) throw result.error;
    setMainCounts(main.data || []);
    setCommunityCounts(hub.data || []);
    setCommunity(matches.data || []);
  }, []);

  useEffect(() => {
    const load = () => loadCounts().catch(error => setNotice(error.message));
    void load();
    const poll = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => clearInterval(poll);
  }, [loadCounts]);

  useEffect(() => {
    let active = true;
    supabase().rpc('bv_admin_coin_players', { p_search: search.trim(), p_offset: page * PAGE_SIZE }).then(({ data, error }) => {
      if (!active) return;
      if (error) setNotice(error.message);
      else setPlayers(data || []);
    });
    return () => { active = false; };
  }, [page, search, walletRefresh]);

  const playerId = selected?.player_id;
  useEffect(() => {
    if (!playerId) return;
    let active = true;
    const load = () => {
      void supabase().rpc('bv_admin_coin_player_matches', { p_player: playerId }).then(({ data, error }) => {
        if (!active) return;
        if (error) setNotice(error.message);
        else setRegistrations(data || []);
      });
    };
    load();
    const poll = setInterval(() => { if (!document.hidden) load(); }, 8000);
    return () => { active = false; clearInterval(poll); };
  }, [playerId]);

  async function adjust() {
    if (!selected || saving) return;
    setSaving(true);
    setNotice('');
    const signedAmount = Number(amount);
    const signature = JSON.stringify([selected.player_id, signedAmount, reason.trim()]);
    try {
      if (rewardRequest.current?.signature !== signature) rewardRequest.current = { signature, id: crypto.randomUUID() };
      const { data, error } = await supabase().rpc('bv_adjust_coins', {
        p_player: selected.player_id, p_amount: signedAmount, p_reason: reason.trim(), p_request: rewardRequest.current.id,
      });
      if (error) throw error;
      setPlayers(rows => rows.map(row => row.player_id === selected.player_id ? { ...row, balance: data } : row));
      setSelected({ ...selected, balance: data });
      setAmount('');
      setReason('');
      rewardRequest.current = null;
      setNotice(`Wallet updated. ${selected.player_name} now has ${coinLabel(data)}.`);
    } catch (error: any) {
      setNotice(error.message || 'Could not update the wallet.');
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings() {
    if (!settings.id || saving) return;
    setSaving(true);
    setNotice('');
    const db = supabase();
    const cost = Number(settings.cost);
    const capacity = Number(settings.capacity);
    try {
      const query = settings.source === 'community'
        ? db.from('bv_community_matches').update({ bv_coin_cost: cost, slots: capacity }).eq('id', settings.id)
        : db.from('tournaments').update({ bv_coin_cost: cost, slots_total: capacity }).eq('id', settings.id).eq('entry_fee', 0);
      const { error } = await query.select('id').single();
      if (error) throw error;
      setNotice('Free tournament settings saved.');
      await Promise.all([loadCounts(), onTournamentChanged()]);
    } catch (error: any) {
      setNotice(error.message || 'Could not update tournament settings.');
    } finally {
      setSaving(false);
    }
  }

  async function cancelMatch(match: { id: string; source: string; title: string }) {
    if (saving || !window.confirm(`Cancel ${match.title} and refund the BV Coins players spent to join? This match cannot be reopened.`)) return;
    setSaving(true);
    setNotice('');
    try {
      const db = supabase();
      const query = match.source === 'community'
        ? db.from('bv_community_matches').update({ state: 'cancelled' }).eq('id', match.id)
        : db.from('tournaments').update({ bv_cancelled_at: new Date().toISOString() }).eq('id', match.id).eq('entry_fee', 0);
      const { error } = await query.select('id').single();
      if (error) throw error;
      setSettings(emptySettings);
      setWalletRefresh(value => value + 1);
      setNotice('Match cancelled. BV Coins spent to join were refunded.');
      await Promise.all([loadCounts(), onTournamentChanged()]);
    } catch (error: any) {
      setNotice(error.message || 'Could not cancel the match.');
    } finally {
      setSaving(false);
    }
  }

  const matches = [
    ...tournaments.filter(t => t.entry_fee === 0).map(t => ({ ...t, source: 'tournament', capacity: t.slots_total, cancelled: !!t.bv_cancelled_at })),
    ...community.map(m => ({ ...m, source: 'community', capacity: m.slots, cancelled: m.state === 'cancelled' })),
  ];

  return (
    <section id="bv-admin" className="bv-admin">
      <h2 className="admin-sub">BV COINS &amp; FREE TOURNAMENTS</h2>
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="panel">
        <h3>FREE TOURNAMENT SLOTS</h3>
        {!matches.length && <p>No free tournaments published yet.</p>}
        <div className="bv-admin-matches">
          {matches.map(m => {
            const count = (m.source === 'community' ? communityCounts : mainCounts).find(c => c.match_id === m.id);
            return <div key={`${m.source}:${m.id}`} className="bv-admin-match">
              <div><b>{m.title}</b><p>{m.source === 'community' ? 'Community Hub' : 'Homepage'} · {coinLabel(m.bv_coin_cost ?? 0)}</p></div>
              <div className="bv-slot-legend">
                <span className="bv-occupied">{count?.occupied ?? '—'} occupied</span>
                <span className="bv-available">{count?.available ?? '—'} available</span>
                <span>{count?.registered ?? '—'}/{m.capacity} registered</span>
              </div>
              {m.cancelled ? <b className="bv-occupied">Cancelled</b> : <div className="button-row">
                <button className="outline" disabled={saving} onClick={() => setSettings({ source: m.source, id: m.id, cost: String(m.bv_coin_cost ?? 0), capacity: String(m.capacity) })}>Edit entry settings</button>
                <button className="outline" disabled={saving} onClick={() => void cancelMatch(m)}>Cancel match</button>
              </div>}
            </div>;
          })}
        </div>
        {settings.id && <form className="bv-join-panel" onSubmit={e => { e.preventDefault(); void saveSettings(); }}>
          <h4>{matches.find(m => m.id === settings.id && m.source === settings.source)?.title}</h4>
          <div className="admin-grid">
            <label>BV Coins required<input type="number" min={0} max={2147483647} step={1} required value={settings.cost} onChange={e => setSettings({ ...settings, cost: e.target.value })} /></label>
            <label>Total player slots<input type="number" min={1} max={settings.source === 'community' ? 100 : undefined} step={1} required value={settings.capacity} onChange={e => setSettings({ ...settings, capacity: e.target.value })} /></label>
          </div>
          <div className="button-row">
            <button className="cta" disabled={saving}>Save settings</button>
            <button type="button" className="outline" disabled={saving} onClick={() => setSettings(emptySettings)}>Close</button>
          </div>
        </form>}
      </div>

      <div className="panel">
        <h3>PLAYER WALLETS</h3>
        <label>Find a player by name or Free Fire UID
          <input type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
        </label>
        <ul className="bv-player-list">
          {players.slice(0, PAGE_SIZE).map(player => <li key={player.player_id}>
            <button type="button" disabled={saving} aria-pressed={playerId === player.player_id} onClick={() => {
              if (playerId === player.player_id) return;
              setSelected(player);
              setRegistrations(null);
              setAmount('');
              setReason('');
              setNotice('');
            }}>
              <span><b>{player.player_name}</b><small>UID {player.game_uid ?? '—'}</small></span>
              <strong>{coinLabel(player.balance)}</strong>
            </button>
          </li>)}
        </ul>
        {!players.length && <p>No players found.</p>}
        {(page > 0 || players.length > PAGE_SIZE) && <div className="button-row">
          <button className="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous players</button>
          <button className="outline" disabled={players.length <= PAGE_SIZE} onClick={() => setPage(page + 1)}>Next players</button>
        </div>}
        {selected && <div className="bv-join-panel">
          <h4>{selected.player_name} · UID {selected.game_uid ?? '—'}</h4>
          <form onSubmit={e => { e.preventDefault(); void adjust(); }}>
            <div className="admin-grid">
              <label>BV Coin adjustment<input type="number" step={1} min={-2147483647} max={2147483647} required placeholder="10 to add, -10 to remove" value={amount} onChange={e => setAmount(e.target.value)} /></label>
              <label>Reason visible in the player’s wallet<input required maxLength={160} value={reason} onChange={e => setReason(e.target.value)} /></label>
            </div>
            <button className="cta" disabled={saving || !Number(amount) || !reason.trim()}>Update wallet</button>
          </form>
          <h4>Registered matches</h4>
          {!registrations ? <p>Loading matches…</p> : registrations.length ? (
            <ul className="bv-ledger">{registrations.map(row => <li key={`${row.source}:${row.match_id}`}>
              <div><b>{row.title}</b><small>{row.player_name} · UID {row.game_uid || selected.game_uid || '—'}</small></div>
              <div><b>{row.slot_number === null ? 'Slot unassigned' : `Slot ${row.slot_number}`}{row.team_number === null ? '' : ` · Team ${row.team_number}`}</b><small>{row.status === 'approved' && row.source !== 'paid' ? 'Registered' : row.status.replace(/_/g, ' ')}</small></div>
            </li>)}</ul>
          ) : <p>No tournament registrations.</p>}
        </div>}
      </div>
    </section>
  );
}
