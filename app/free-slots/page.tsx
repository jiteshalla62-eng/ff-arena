'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { freeSlotUrl } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import './free-slots.css';

type State = { title: string; mode: string; capacity: number; open: boolean; taken: number[]; mine: number | null };

export default function FreeSlots() {
  const router = useRouter();
  const [match, setMatch] = useState('');
  const [info, setInfo] = useState<State | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('match');
    if (params.get('host') === '1') {
      router.replace('/admin#bv-admin');
      return;
    }
    if (params.get('paid') !== '1') {
      router.replace(id ? freeSlotUrl('tournament', id) : '/#account');
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const db = supabase();
    async function start() {
      const { data: { user } } = await db.auth.getUser();
      if (!active) return;
      if (!user) { setNotice('Sign in from the homepage first.'); return; }
      if (!id) { setNotice('Open Book Your Slot from My Registrations after host approval.'); return; }
      setMatch(id);
      async function load() {
        const { data, error } = await db.rpc('bv_paid_slot_state', { p_match: id });
        if (!active) return;
        if (error) { setInfo(null); setNotice(error.message); return; }
        setInfo(data as State);
      }
      await load();
      if (active) timer = setInterval(() => void load(), 5000);
    }
    void start().catch(e => { if (active) setNotice(e.message || 'Could not load slots'); });
    return () => { active = false; clearInterval(timer); };
  }, [router]);

  async function reserve() {
    if (!match || !info || choice === null || busy || !info.open || info.mine !== null) return;
    setBusy(true);
    setNotice('');
    try {
      const db = supabase();
      const { error } = await db.rpc('bv_reserve_paid_slot', { p_match: match, p_slot: choice });
      if (error) throw error;
      const { data, error: stateError } = await db.rpc('bv_paid_slot_state', { p_match: match });
      if (stateError) throw stateError;
      setInfo(data as State);
      setNotice('Registration complete. Your slot is reserved.');
    } catch (e: any) {
      setNotice(e.message || 'Reservation failed');
    } finally {
      setBusy(false);
    }
  }

  const group = info?.mode.toLowerCase() === 'squad' ? 4 : info?.mode.toLowerCase() === 'duo' ? 2 : 1;
  const capacity = info && Number.isInteger(info.capacity) && info.capacity >= 1 && info.capacity <= 100 ? info.capacity : 0;

  function seat(n: number) {
    const mine = info?.mine === n;
    const taken = info?.taken.includes(n) && !mine;
    return <button type="button" key={n} className={'bv-seat' + (mine ? ' mine' : taken ? ' taken' : choice === n ? ' chosen' : '')}
      disabled={!!taken || !info?.open || info.mine !== null || busy} onClick={() => setChoice(n)}
      aria-label={`Slot ${n}${mine ? ', yours' : taken ? ', occupied' : ''}`} aria-pressed={mine || choice === n}>{n}</button>;
  }

  return <main className="admin-wrap bv-free">
    <nav className="nav"><a className="brand" href="/">BATTLE_<b>VERSE</b></a><a href="/#register">BACK ↗</a></nav>
    <section className="section">
      <p className="eyebrow">TOURNAMENTS</p>
      <h1 className="admin-title">CHOOSE YOUR SLOT</h1>
      {notice && <div className="notice" role="status">{notice}</div>}
      {info && <div className="panel">
        <h2>{info.title}</h2>
        <p>{info.mode} · {capacity} players · {Math.max(0, capacity - info.taken.length)} available</p>
        <p className="hint">Blue: selected · Red: occupied · Green: yours</p>
        {!info.open && info.mine === null && <p>Slot selection is closed or unavailable for this match.</p>}
        {group === 1 ? <div className="bv-solo">{Array.from({ length: capacity }, (_, i) => seat(i + 1))}</div> : (
          <div className="bv-groups">{Array.from({ length: Math.ceil(capacity / group) }, (_, i) => (
            <div className="bv-team" key={i}><b>{info.mode} {i + 1}</b><div className="bv-team-seats">
              {Array.from({ length: Math.min(group, capacity - i * group) }, (_, j) => seat(i * group + j + 1))}
            </div></div>
          ))}</div>
        )}
        {info.mine !== null ? <h3>YOUR RESERVED SLOT: {info.mine}</h3> : (
          <button className="cta full" disabled={busy || !info.open || choice === null || info.taken.includes(choice)} onClick={reserve}>
            {busy ? 'RESERVING…' : choice === null ? 'SELECT A SLOT' : `CONFIRM SLOT ${choice}`}
          </button>
        )}
      </div>}
    </section>
  </main>;
}
