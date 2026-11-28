'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FreeMatchSource } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import { SlotShockwave } from '../verse-effects/guidance';
import '../community/community.css';
import '../community/slots/slots.css';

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

export type SlotAction = 'seat' | 'confirm-slot' | null;

export default function FreeSlotPicker({ match, source, onGuidance, onConfirmed }: {
  match: string;
  source: FreeMatchSource;
  onGuidance?: (target: SlotAction) => void;
  onConfirmed?: (number: number) => void;
}) {
  const [state, setState] = useState<SlotState | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const version = useRef(0);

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

  const suggestedSeat = state?.open && state.mine === null && !validChoice
    ? Array.from({ length: state.capacity }, (_, i) => i + 1).find(seat => !taken.has(seat))
    : undefined;
  const guidance = !busy && state?.open && state.mine === null
    ? validChoice ? 'confirm-slot' : suggestedSeat ? 'seat' : null
    : null;

  useEffect(() => {
    onGuidance?.(guidance);
  }, [guidance, onGuidance]);

  async function confirm() {
    if (choice === null || !validChoice || !canPick || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const { data, error } = await supabase().rpc('bv_confirm_free_match_slot', { p_source: source, p_match: match, p_slot: choice });
      if (error) throw error;
      version.current++;
      const confirmed = data as SlotState;
      setState(confirmed);
      if (confirmed.mine !== null) onConfirmed?.(confirmed.mine);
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
        data-verse-target={guidance === 'seat' && number === suggestedSeat ? 'seat' : undefined}
        onClick={() => setChoice(number)}>
        {number}
      </button>
    );
  }


  return (
    <div className="bv-slots">
      {notice && <p role="status" className="bv-notice">{notice}</p>}
      {!ready && <p>Loading slots…</p>}
      {ready && !state && <p>Open slot selection from your tournament registration.</p>}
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
              <button className="bv-primary" data-verse-target={guidance === 'confirm-slot' ? 'confirm-slot' : undefined} disabled={busy || !validChoice} onClick={confirm}>
                {busy ? 'SAVING…' : validChoice ? `CONFIRM SLOT ${choice}` : 'CHOOSE A SLOT'}
              </button>
            </>}
          </div>
        </section>
      )}
    </div>
  );
}
