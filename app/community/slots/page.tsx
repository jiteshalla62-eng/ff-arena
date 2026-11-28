'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { type FreeMatchSource } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import { SlotShockwave } from '../../verse-effects/guidance';
import '../community.css';
import './slots.css';

type SlotState = {
  title: string;
  mode: string;
  capacity: number;
  open: boolean;
  cancelled: boolean;
  taken: number[];
  mine: number | null;
  team_number: number | null;
};
type MatchOption = { id: string; title: string };

export default function Slots() {
  const [match, setMatch] = useState('');
  const [source, setSource] = useState<FreeMatchSource>('community');
  const [matches, setMatches] = useState<MatchOption[]>([]);
  const [state, setState] = useState<SlotState | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const version = useRef(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const matchSource = params.get('source') === 'tournament' ? 'tournament' : 'community';
    setSource(matchSource);
    const id = params.get('match');
    if (id) setMatch(id);
    if (matchSource === 'tournament') {
      if (!id) setReady(true);
      return;
    }

    let active = true;
    const db = supabase();
    async function loadJoinedMatches() {
      const { data: { user } } = await db.auth.getUser();
      if (!user) return false;
      const { data, error } = await db.from('bv_community_entries').select('match_id')
        .eq('user_id', user.id).eq('status', 'approved');
      if (error) throw error;
      if (!data.length) return false;
      const { data: options, error: matchError } = await db.from('bv_community_matches').select('id,title')
        .in('id', data.map(e => e.match_id)).order('starts_at');
      if (matchError) throw matchError;
      if (!active) return false;
      setMatches(options);
      if (!id && options[0]) setMatch(options[0].id);
      return Boolean(options[0]);
    }
    void loadJoinedMatches().then(hasMatch => {
      if (active && !id && !hasMatch) setReady(true);
    }).catch(error => {
      if (active && !id) {
        setNotice(error.message || 'Could not load your matches.');
        setReady(true);
      }
    });
    return () => { active = false; };
  }, []);

  const refresh = useCallback(async () => {
    const request = ++version.current;
    const { data, error } = await supabase().rpc('bv_free_match_slot_state', { p_source: source, p_match: match });
    if (request !== version.current) return;
    if (error) {
      setState(null);
      setNotice(error.message);
    } else {
      setState(data as SlotState);
    }
    setReady(true);
  }, [match, source]);

  useEffect(() => {
    if (!match) return;
    void refresh();
    const poll = setInterval(() => { if (!document.hidden) void refresh(); }, 3000);
    return () => { version.current++; clearInterval(poll); };
  }, [match, refresh]);

  const size = state?.mode === 'Squad' ? 4 : state?.mode === 'Duo' ? 2 : 1;
  const taken = new Set(state?.taken);
  const canPick = !!state?.open && (state.mine === null || source === 'community');
  const validChoice = choice !== null && !taken.has(choice);
  const back = source === 'tournament' ? '/#account' : '/community';

  async function confirm() {
    if (choice === null || !validChoice || !canPick || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const { data, error } = await supabase().rpc('bv_confirm_free_match_slot', { p_source: source, p_match: match, p_slot: choice });
      if (error) throw error;
      version.current++;
      setState(data as SlotState);
      setChoice(null);
      setNotice(`Slot ${choice} confirmed.`);
    } catch (error: any) {
      setNotice(error.message || 'Could not reserve this slot.');
      setChoice(null);
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  function seat(number: number) {
    const own = number === state?.mine;
    const occupied = !own && taken.has(number);
    const selected = number === choice && !occupied;
    const status = own ? 'your confirmed slot' : occupied ? 'occupied' : selected ? 'selected' : 'available';
    return (
      <button key={number} type="button" className={own ? 'own' : occupied ? 'occupied' : selected ? 'selected' : 'available'}
        disabled={!canPick || occupied || own || busy} aria-label={`Slot ${number}, ${status}`} aria-pressed={own || selected}
        onClick={() => setChoice(number)}>
        {number}
      </button>
    );
  }

  return (
    <main className="bv-community bv-slots">
      <nav className="bv-nav">
        <a href="/">◆ BATTLE_VERSE</a>
        <a href={back}>{source === 'tournament' ? 'My account' : 'Community Hub'}</a>
      </nav>
      <header className="bv-hero"><h1>SELECT YOUR <em>SLOT</em></h1></header>
      {matches.length > 1 && <label>Registered match
        <select value={match} disabled={busy} onChange={e => {
          setMatch(e.target.value);
          setChoice(null);
          setState(null);
          setNotice('');
          setReady(false);
        }}>
          {!matches.some(option => option.id === match) && <option value={match} disabled>Choose a registered match</option>}
          {matches.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
        </select>
      </label>}
      {notice && <p role="status" className="bv-notice">{notice}</p>}
      {!ready && <p>Loading slots…</p>}
      {ready && !state && <p><a href={back}>Open slot selection from your free tournament registration.</a></p>}
      {state && (
        <section className="bv-card">
          <div className="bv-slot-header">
            <div><p className="bv-meta">{state.mode} · {state.capacity} slots</p><h2>{state.title}</h2></div>
            <div className="bv-slot-legend" aria-label="Slot colors">
              <span className="bv-available">Available {state.capacity - taken.size}</span>
              <span className="bv-occupied">Occupied {taken.size}</span>
              <span className="bv-confirmed">Your slot {state.mine ?? '—'}</span>
            </div>
          </div>
          {!state.open && <p>{state.cancelled ? 'This match was cancelled.' : 'Slot selection is closed.'}</p>}
          <div className={`bv-slot-grid ${size === 1 ? 'solo-grid' : size === 2 ? 'duo-grid' : 'squad-grid'}`}>
            {size === 1 ? Array.from({ length: state.capacity }, (_, i) => seat(i + 1)) : (
              Array.from({ length: Math.ceil(state.capacity / size) }, (_, i) => (
                <div className="bv-seat-row" key={i}>
                  <strong>Team {i + 1}</strong>
                  <div className="bv-team-seats">
                    {Array.from({ length: Math.min(size, state.capacity - i * size) }, (_, j) => seat(i * size + j + 1))}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="bv-slot-actions">
            {state.mine !== null && <p className="bv-confirmed verse-confirmed-slot">
              Confirmed slot {state.mine}{state.team_number === null ? '' : ` · Team ${state.team_number}`}
              <SlotShockwave pulse={notice.startsWith('Slot ') && notice.endsWith(' confirmed.') ? notice : ''} />
            </p>}
            {canPick && <>
              {choice !== null && !validChoice && <p role="status">That slot was just taken. Choose another available slot.</p>}
              <button className="bv-primary" disabled={busy || !validChoice} onClick={confirm}>
                {busy ? 'SAVING…' : validChoice ? `CONFIRM SLOT ${choice}` : 'CHOOSE A SLOT'}
              </button>
            </>}
          </div>
        </section>
      )}
    </main>
  );
}
