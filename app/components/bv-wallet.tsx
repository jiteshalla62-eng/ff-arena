'use client';

import { useEffect, useState } from 'react';
import { coinLabel } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';

type Transaction = {
  id: string;
  amount: number;
  balance_after: number;
  kind: 'welcome' | 'registration' | 'admin_adjustment' | 'refund';
  description: string;
  created_at: string;
};

const PAGE_SIZE = 10;

export default function BvWallet({ player, balance }: { player: string; balance: number | null }) {
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Transaction[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const start = page * PAGE_SIZE;
    async function load() {
      const { data, error } = await supabase().from('bv_coin_transactions')
        .select('id,amount,balance_after,kind,description,created_at')
        .eq('player_id', player)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(start, start + PAGE_SIZE);
      if (!active) return;
      setError(error ? 'Could not load coin history.' : '');
      setRows(error ? null : data as Transaction[]);
    }
    void load();
    const poll = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    return () => { active = false; clearInterval(poll); };
  }, [balance, page, player]);

  function movePage(next: number) {
    setRows(null);
    setPage(next);
  }

  return (
    <section id="wallet" className="bv-wallet">
      <div className="bv-wallet-balance">
        <h3>BV COIN WALLET</h3>
        <strong aria-live="polite">{balance === null ? 'Balance unavailable' : coinLabel(balance)}</strong>
      </div>
      <p>BV Coins are used to join matches. They cannot be withdrawn, transferred or exchanged for cash.</p>
      <h4>Transaction history</h4>
      {error && <p role="status">{error}</p>}
      {!rows && !error && <p>Loading coin history…</p>}
      {rows?.length === 0 && <p>No coin transactions yet.</p>}
      {!!rows?.length && (
        <ul className="bv-ledger">
          {rows.slice(0, PAGE_SIZE).map(row => (
            <li key={row.id}>
              <div>
                <b>{row.kind === 'registration' ? `Joined ${row.description}` : row.kind === 'refund' ? `Refund for ${row.description}` : row.description}</b>
                <small><time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time></small>
              </div>
              <div>
                <b className={row.amount > 0 ? 'bv-credit' : 'bv-debit'}>
                  {row.amount > 0 && '+'}{row.amount.toLocaleString()}
                </b>
                <small>{row.balance_after.toLocaleString()} balance</small>
              </div>
            </li>
          ))}
        </ul>
      )}
      {(page > 0 || (rows?.length ?? 0) > PAGE_SIZE) && (
        <div className="button-row">
          <button className="outline" disabled={page === 0 || !rows} onClick={() => movePage(page - 1)}>Newer</button>
          <button className="outline" disabled={(rows?.length ?? 0) <= PAGE_SIZE} onClick={() => movePage(page + 1)}>Older</button>
        </div>
      )}
    </section>
  );
}
