'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Req = { id: string; coins: number; upi_id: string; upi_name: string; created_at: string };

export default function BvCoinRequests() {
  const [rows, setRows] = useState<Req[]>([]);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    const { data, error } = await supabase().from('bv_coin_requests')
      .select('id,coins,upi_id,upi_name,created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) { setNotice(error.message); return; }
    setRows((data || []) as Req[]);
  }

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => clearInterval(t);
  }, []);

  async function decide(id: string, approve: boolean) {
    if (busy) return;
    setBusy(id);
    setNotice('');
    try {
      const { error } = await supabase().rpc('bv_decide_coin_request', { p_request: id, p_approve: approve });
      if (error) throw error;
      setNotice(approve ? 'Approved. Coins added to the player.' : 'Request rejected.');
      await load();
    } catch (e: any) {
      setNotice(e.message || 'Could not update the request.');
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="panel" id="coin-requests">
      <h3>BV COIN REQUESTS</h3>
      {notice && <div className="notice" role="status">{notice}</div>}
      {rows.length === 0 && <p className="muted">No pending coin requests.</p>}
      {rows.map(r => (
        <div className="reg-row" key={r.id}>
          <div>
            <b>{r.coins} BV COINS</b>
            <p className="muted">UPI ID: {r.upi_id} · Name: {r.upi_name}</p>
            <p className="muted">{new Date(r.created_at).toLocaleString()}</p>
            <div className="button-row">
              <button className="cta" disabled={!!busy} onClick={() => decide(r.id, true)}>APPROVE</button>
              <button className="outline" disabled={!!busy} onClick={() => decide(r.id, false)}>REJECT</button>
            </div>
          </div>
        </div>
      ))}
    </section>
  );
}
