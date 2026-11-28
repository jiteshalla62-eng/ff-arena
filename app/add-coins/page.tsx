'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const RATE = 1; // rupees per BV Coin: change this number to your price

type Req = { id: string; coins: number; status: string; created_at: string };

export default function AddCoins() {
  const [coins, setCoins] = useState('');
  const [upiId, setUpiId] = useState('');
  const [upiName, setUpiName] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Req[]>([]);
  const [signedIn, setSignedIn] = useState(true);

  async function load() {
    const s = supabase();
    const { data: { user } } = await s.auth.getUser();
    if (!user) { setSignedIn(false); return; }
    const { data } = await s.from('bv_coin_requests')
      .select('id,coins,status,created_at')
      .eq('player_id', user.id)
      .order('created_at', { ascending: false })
      .limit(5);
    setRows((data || []) as Req[]);
  }

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => clearInterval(t);
  }, []);

  async function submit() {
    const n = Number(coins);
    if (!Number.isInteger(n) || n < 1) { setNotice('Enter how many BV Coins you want.'); return; }
    setBusy(true);
    setNotice('');
    try {
      const { error } = await supabase().rpc('bv_request_coins', {
        p_coins: n, p_upi_id: upiId.trim(), p_upi_name: upiName.trim(),
      });
      if (error) throw error;
      setNotice('Request sent. The host will add your coins after checking your payment.');
      setCoins('');
      await load();
    } catch (e: any) {
      setNotice(e.message || 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  }

  const n = Number(coins);
  const amount = Number.isInteger(n) && n > 0 ? n * RATE : 0;

  return (
    <main className="admin-wrap">
      <section className="section">
        <p className="eyebrow">BATTLE_VERSE • BV COINS</p>
        <h1 className="admin-title">ADD <em>BV COINS</em></h1>
        <div className="panel" style={{ maxWidth: 520, margin: 'auto' }}>
          {!signedIn && <p className="notice">Sign in from the homepage first.</p>}

          <label>
            BV Coins you want
            <input type="number" min={1} step={1} placeholder="Example: 50" value={coins}
              onChange={e => setCoins(e.target.value)} />
          </label>
          {amount > 0 && <p className="hint">Pay ₹{amount} to the QR code below.</p>}

          <div style={{ background: '#fff', borderRadius: 12, padding: 12, maxWidth: 280, margin: '16px auto' }}>
            <img src="/upi-qr.jpeg" alt="UPI QR code" style={{ display: 'block', width: '100%', height: 'auto' }} />
          </div>

          <label>
            Your UPI ID
            <input placeholder="Enter the UPI ID you paid from" value={upiId}
              onChange={e => setUpiId(e.target.value)} />
          </label>
          <label>
            Name on your UPI ID
            <input placeholder="Enter the name" value={upiName}
              onChange={e => setUpiName(e.target.value)} />
          </label>

          {notice && <div className="notice" role="status" style={{ marginTop: 12 }}>{notice}</div>}

          <button className="cta full" style={{ marginTop: 16 }} disabled={busy || !signedIn} onClick={submit}>
            {busy ? 'SENDING…' : 'I HAVE PAID, SEND REQUEST'}
          </button>
          <p className="hint">BV Coins are used to join matches. They cannot be withdrawn or transferred.</p>

          {rows.length > 0 && (
            <>
              <h3 className="spaced">MY COIN REQUESTS</h3>
              {rows.map(r => (
                <div className="reg-row" key={r.id}>
                  <div>
                    <span>{r.coins} BV</span>
                    <b className={'status ' + r.status}>{r.status}</b>
                  </div>
                </div>
              ))}
            </>
          )}

          <a className="outline full" style={{ display: 'block', textAlign: 'center', marginTop: 12 }} href="/">
            BACK TO BATTLE_VERSE
          </a>
        </div>
      </section>
    </main>
  );
}
