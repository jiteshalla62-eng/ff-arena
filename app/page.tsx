'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { coinLabel, confirmFreeJoin, freeSlotUrl, walletBalance, type MatchCounts } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import BvWallet from './components/bv-wallet';
import VerseExperience from './verse-effects/experience';
import type { GuidanceTarget } from './verse-effects/guidance';

type Tournament = {
  id: string;
  title: string;
  mode: string;
  map_name: string;
  entry_fee: number;
  prize_pool: number;
  starts_at: string;
  slots_total: number;
  slots_filled: number;
  bv_coin_cost: number;
  bv_cancelled_at: string | null;
  description: string | null;
};

type Registration = {
  id: string;
  status: string;
  tournament_id: string;
  tournaments?: { title: string } | null;
  slot_number?: number | null;
};

type FreeEntry = { tournament_id: string; status: string; slot_number: number | null };

export default function Home() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [mine, setMine] = useState<Registration[]>([]);
  const [freeEntries, setFreeEntries] = useState<FreeEntry[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [freeCounts, setFreeCounts] = useState<MatchCounts[]>([]);
  const refreshVersion = useRef(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [uid, setUid] = useState('');
  const [selected, setSelected] = useState('');
  const [team, setTeam] = useState('');
  const [mode, setMode] = useState('Squad');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [freeNotice, setFreeNotice] = useState('');

  const db = supabase;
  const selectedFree = tournaments.find(t => t.id === selected && t.entry_fee === 0);
  const selectedEntry = freeEntries.find(e => e.tournament_id === selectedFree?.id);
  const selectedCounts = freeCounts.find(c => c.match_id === selectedFree?.id);
  const needsCoins = selectedFree && balance !== null && balance < selectedFree.bv_coin_cost;
  const freeJoinClosed = selectedFree && (
    !!selectedFree.bv_cancelled_at ||
    new Date(selectedFree.starts_at).getTime() <= Date.now() ||
    (selectedCounts?.registered ?? 0) >= selectedFree.slots_total
  );
  const waitingForSlot = freeEntries.find(entry => entry.status === 'approved' && entry.slot_number === null && tournaments.some(t =>
    t.id === entry.tournament_id && !t.bv_cancelled_at && new Date(t.starts_at).getTime() > Date.now()));
  const availableFree = tournaments.find(t => t.entry_fee === 0 && !t.bv_cancelled_at && new Date(t.starts_at).getTime() > Date.now() &&
    (balance === null || balance >= t.bv_coin_cost) && (freeCounts.find(c => c.match_id === t.id)?.registered ?? 0) < t.slots_total &&
    !freeEntries.some(entry => entry.tournament_id === t.id && (entry.status === 'approved' || entry.status === 'rejected')));
  let guidance: GuidanceTarget | null = null;
  if (!user) guidance = 'google';
  else if (waitingForSlot) guidance = 'slot';
  else if (selected || !freeEntries.some(entry => entry.slot_number !== null && entry.status === 'approved')) {
    if (!name.trim() || !uid.trim()) guidance = 'details';
    else if (selectedFree && !needsCoins && !freeJoinClosed && selectedEntry?.status !== 'approved' && selectedEntry?.status !== 'rejected') guidance = 'join';
    else if (availableFree) guidance = 'free-match';
  }

  async function refresh() {
    const s = db();
    const version = ++refreshVersion.current;

    const {
      data: { user: u },
    } = await s.auth.getUser();

    const [matches, counts] = await Promise.all([
      s.from('tournaments').select('*').eq('is_published', true).order('starts_at'),
      s.rpc('bv_match_counts', { p_source: 'tournament' }),
    ]);
    if (version !== refreshVersion.current) return;
    if (matches.error) throw matches.error;
    setUser(u);
    setTournaments(matches.data as Tournament[]);
    if (!counts.error) setFreeCounts(counts.data as MatchCounts[]);

    if (u) {
      const [paid, free, coins] = await Promise.all([
        s.from('registrations').select('*,tournaments(title)').eq('player_id', u.id).order('created_at', { ascending: false }),
        s.from('bv_free_tournament_slots').select('tournament_id,status,slot_number').eq('player_id', u.id),
        walletBalance(s, u.id).catch(() => null),
      ]);
      if (version !== refreshVersion.current) return;
      setMine((paid.data || []).map(({ id, status, tournament_id, tournaments, slot_number }) => ({
        id, status, tournament_id, tournaments: Array.isArray(tournaments) ? tournaments[0] : tournaments, slot_number,
      })));
      setFreeEntries(free.data || []);
      setBalance(coins);
    } else {
      setMine([]);
      setFreeEntries([]);
      setBalance(null);
    }
  }

  useEffect(() => {
    refresh().catch(e => setNotice(e.message));

    const s = db();

    const {
      data: { subscription },
    } = s.auth.onAuthStateChange(() => {
      setTimeout(() => {
        refresh().catch(e => setNotice(e.message));
      }, 0);
    });

    const poll = setInterval(() => {
      if (!document.hidden) void refresh().catch(() => {});
    }, 8000);
    return () => { subscription.unsubscribe(); clearInterval(poll); refreshVersion.current++; };
  }, []);

  async function auth(kind: 'signup' | 'signin') {
    setLoading(true);
    setNotice('');

    try {
      const s = db();

      const res =
        kind === 'signup'
          ? await s.auth.signUp({
              email,
              password,
              options: {
                data: { display_name: name },
              },
            })
          : await s.auth.signInWithPassword({
              email,
              password,
            });

      if (res.error) throw res.error;

      if (kind === 'signup' && !res.data.session) {
        setNotice(
          'Check your email to confirm your account, then log in.'
        );
      } else {
        setNotice('You are signed in.');
        await refresh();
      }
    } catch (e: any) {
      setNotice(e.message || 'Could not authenticate.');
    } finally {
      setLoading(false);
    }
  }

  async function googleSignIn() {
    setLoading(true);
    setNotice('');

    try {
      const { error } = await db().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });

      if (error) throw error;
    } catch (e: any) {
      setNotice(e.message || 'Google sign-in failed.');
      setLoading(false);
    }
  }

  async function register() {
    const showMessage = selectedFree ? setFreeNotice : setNotice;
    if (!user) {
      showMessage('Create an account or log in first.');
      return;
    }

    if (!selected || !name.trim() || !uid.trim()) {
      showMessage('Enter your player name, UID and tournament.');
      return;
    }
    if (selectedFree) {
      if (needsCoins) {
        setFreeNotice(`You need ${coinLabel(selectedFree.bv_coin_cost)} to join this tournament.`);
        return;
      }
      setLoading(true);
      setFreeNotice('');
      try {
        const result = await confirmFreeJoin({
          source: 'tournament', match: selected, cost: selectedFree.bv_coin_cost, name, uid, team,
        });
        refreshVersion.current++;
        setBalance(result.balance);
        setFreeEntries(entries => [
          ...entries.filter(entry => entry.tournament_id !== selected),
          { tournament_id: selected, status: 'approved', slot_number: result.slot_number },
        ]);
        setFreeNotice('You’re registered. Select your slot to claim a seat.');
      } catch (e: any) {
        setFreeNotice(e.message || 'Could not join the tournament.');
      } finally {
        setLoading(false);
      }
      void refresh().catch(() => {});
      return;
    }


    setLoading(true);
    setNotice('');

    try {
      const s = db();

      const { data, error } = await s
        .from('registrations')
        .insert({
          player_id: user.id,
          tournament_id: selected,
          player_name: name.trim(),
          game_uid: uid.trim(),
          team_name: team.trim() || null,
          mode,
        })
        .select('id')
        .single();

      if (error) throw error;

      setNotice('Registration submitted successfully.');

      router.push(
        `/payment-info?registrationId=${data.id}`
      );
    } catch (e: any) {
      if (e?.code === '23505') {
        setNotice(
          'You have already registered for this tournament. Check My Registrations to continue.'
        );

        await refresh();
      } else {
        setNotice(e?.message || 'Registration failed.');
      }
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    try {
      const { error } = await db().auth.signOut();

      if (error) throw error;

      setUser(null);
      refreshVersion.current++;
      setMine([]);
      setFreeEntries([]);
      setBalance(null);
      setFreeNotice('');
      setNotice('You have been signed out.');
      router.push('/');
    } catch (e: any) {
      setNotice(e.message || 'Could not sign out.');
    }
  }

  return (
    <main data-verse-home>
      <nav className="nav bv-home-nav">
        <a className="brand" href="#top">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <img src="/battleverse-icon.svg" alt="" width={32} height={32} />
            <span>BATTLE_<b>VERSE</b></span>
          </span>
        </a>

        <div className="navlinks">
          <a href="#matches">Tournaments</a>
          <a href="#register">Register</a>
        </div>

        <div className="bv-nav-actions">
          <a href="/community">Community Hub</a>
          {user && <a className="bv-coin-pill" href="/add-coins">+ ADD BV COINS</a>}
          <a className="bv-coin-pill" href={user ? '#wallet' : '#account'}>
            {user && balance !== null ? coinLabel(balance) : 'Player account'}
          </a>
        </div>
      </nav>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow">
            FREE FIRE • COMPETITIVE SERIES
          </p>

          <h1>
            ENTER THE BATTLE.
            <br />
            <em>RULE THE VERSE.</em>

          </h1>

          <p className="sub">
            Find your squad. Dominate the battleground.
            Make every match count.
          </p>

          <a className="cta" href="#matches">
            EXPLORE TOURNAMENTS <span>↗</span>
          </a>

          <div className="hero-stats">
            <div>
              <b>FAIR PLAY</b>
              <small>Verified entries</small>
            </div>

            <div>
              <b>SECURE ROOMS</b>
              <small>Approved players only</small>
            </div>

            <div>
              <b>LIVE RESULTS</b>
              <small>Match updates</small>
            </div>
          </div>
        </div>

        <div className="hero-art hero-art--verse">
          <VerseExperience target={guidance} />
        </div>
      </section>

      <section className="section" id="matches">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              CHOOSE YOUR BATTLE
            </p>

            <h2>
              UPCOMING <em>TOURNAMENTS</em>
            </h2>
          </div>

          <span className="muted">
            OPEN FOR REGISTRATION
          </span>
        </div>

        <div className="cards">
          {tournaments.length ? (
            tournaments.map(t => (
              <article className="match" key={t.id}>
                <div className="match-top">
                  <span className="tag">{t.mode}</span>
                  {t.bv_cancelled_at ? <span className="bv-occupied">CANCELLED</span> : <span className="open">● OPEN</span>}
                </div>

                <h3>{t.title}</h3>

                <p className="muted">
                  {t.map_name} ·{' '}
                  {new Date(t.starts_at).toLocaleString()}
                </p>

                {t.description && <p>{t.description}</p>}

                <div className="match-numbers">
                  <div>
                    <small>ENTRY</small>
                    <b>{t.entry_fee === 0 ? coinLabel(t.bv_coin_cost ?? 0) : `₹${t.entry_fee}`}</b>
                  </div>

                  <div>
                    <small>PRIZE POOL</small>
                    <b className="orange">
                      ₹{t.prize_pool}
                    </b>
                  </div>

                  <div>
                    <small>SLOTS</small>
                    <b>
                      {t.entry_fee === 0 ? (freeCounts.find(c => c.match_id === t.id)?.occupied ?? 0) : t.slots_filled}/{t.slots_total}
                    </b>
                  </div>
                </div>

                <button
                  className="outline"
                  data-verse-target={availableFree?.id === t.id ? 'free-match' : undefined}
                  onClick={() => {
                    setSelected(t.id);
                    setMode(t.mode);
                    setFreeNotice('');

                    document
                      .getElementById('register')
                      ?.scrollIntoView({
                        behavior: 'smooth',
                      });
                  }}
                >
                  {t.entry_fee === 0 ? 'VIEW FREE TOURNAMENT' : 'REGISTER FOR MATCH ↗'}
                </button>
              </article>
            ))
          ) : (
            <div className="empty">
              No tournaments published yet.
              The host can add tournaments from the
              Supabase dashboard; they will appear here.
            </div>
          )}
        </div>
      </section>

      <section
        className="section register-section"
        id="register"
      >
        <div className="section-head">
          <div>
            <p className="eyebrow">
              SECURE YOUR SLOT
            </p>

            <h2>
              PLAYER <em>REGISTRATION</em>
            </h2>
          </div>
        </div>

        <div className="form-grid">
          <div className="panel">
            <h3>PLAYER DETAILS</h3>

            <label>
              In-game / player name

              <input
                value={name}
                data-verse-target={!name.trim() ? 'details' : undefined}
                onChange={e => setName(e.target.value)}
                placeholder="Your player name"
              />
            </label>

            <label>
              Free Fire UID

              <input
                value={uid}
                data-verse-target={name.trim() && !uid.trim() ? 'details' : undefined}
                onChange={e => setUid(e.target.value)}
                placeholder="Your game UID"
              />
            </label>

            <label>
              Team name (optional)

              <input
                value={team}
                onChange={e => setTeam(e.target.value)}
                placeholder="Your squad name"
              />
            </label>

            <label>
              Tournament

              <select
                value={selected}
                onChange={e => {
                  setSelected(e.target.value);
                  setFreeNotice('');

                  const tournament = tournaments.find(
                    t => t.id === e.target.value
                  );

                  if (tournament) {
                    setMode(tournament.mode);
                  }
                }}
              >
                <option value="">
                  Select a tournament
                </option>

                {tournaments.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.title} — {t.entry_fee === 0 ? coinLabel(t.bv_coin_cost ?? 0) : `₹${t.entry_fee}`}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Mode

              <select
                value={mode}
                onChange={e => setMode(e.target.value)}
                disabled={!!selectedFree}
              >
                <option>Solo</option>
                <option>Duo</option>
                <option>Squad</option>
              </select>
            </label>

            {selectedFree ? (
              <div className="bv-join-panel">
                <p><b>Free tournament</b> · {coinLabel(selectedFree.bv_coin_cost ?? 0)} to join</p>
                {selectedFree.bv_cancelled_at ? <p>This match was cancelled.</p> : selectedEntry?.status === 'approved' ? (
                  <a className="cta full" href={freeSlotUrl('tournament', selectedFree.id)} data-verse-target={waitingForSlot?.tournament_id === selectedFree.id ? 'slot' : undefined}>
                    {selectedEntry.slot_number === null ? 'SELECT YOUR SLOT' : `VIEW YOUR SLOT ${selectedEntry.slot_number}`}
                  </a>
                ) : (
                  <>
                    <button className="cta full" data-verse-target="join" disabled={loading || !user || !!needsCoins || !!freeJoinClosed || selectedEntry?.status === 'rejected'} onClick={register}>
                      {loading ? 'JOINING…' : user ? 'CONFIRM JOIN TOURNAMENT' : 'LOG IN TO REGISTER'}
                    </button>
                    {selectedEntry?.status === 'rejected' ? <p>Registration declined.</p> :
                      freeJoinClosed ? <p>Registration is closed or the tournament is full.</p> :
                      needsCoins ? <p>Your balance is {coinLabel(balance ?? 0)}.</p> :
                      <p>Choose your slot immediately after joining.</p>}
                  </>
                )}
                {freeNotice && <p role="status">{freeNotice}</p>}
              </div>
            ) : (
              <>
                <button className="cta full" disabled={loading || !user} onClick={register}>
                  {user ? (loading ? 'PLEASE WAIT...' : 'SUBMIT REGISTRATION') : 'LOG IN TO REGISTER'} ↗
                </button>
                <p className="hint">Registration requests are subject to host approval.</p>
              </>
            )}
          </div>

          <div className="panel account" id="account">
            <h3>PLAYER ACCOUNT</h3>

            {user ? (
              <>
                <p className="muted">
                  Signed in as
                </p>

                <b>{user.email}</b>

                <button
                  className="outline full"
                  onClick={signOut}
                >
                  SIGN OUT
                </button>

                <BvWallet key={user.id} player={user.id} balance={balance} />

                <h3 className="spaced">
                  MY REGISTRATIONS
                </h3>

                {freeEntries.map(entry => (
                  <div className="reg-row" key={entry.tournament_id}>
                    <div>
                      <span>{tournaments.find(t => t.id === entry.tournament_id)?.title || 'Free tournament'}</span>
                      <p className="hint">{entry.status === 'approved' ? 'Registered' : entry.status === 'rejected' ? 'Declined' : 'Awaiting your confirmation'}</p>
                      {entry.status === 'approved' && (
                        <a className="cta full" href={freeSlotUrl('tournament', entry.tournament_id)} data-verse-target={waitingForSlot?.tournament_id === entry.tournament_id && selectedFree?.id !== entry.tournament_id ? 'slot' : undefined}>
                          {entry.slot_number === null ? 'SELECT YOUR SLOT' : `VIEW YOUR SLOT ${entry.slot_number}`}
                        </a>
                      )}
                    </div>
                  </div>
                ))}
                {mine.length ? (
                  mine.map(r => (
                    <div
                      className="reg-row"
                      key={r.id}
                    >
                      <div>
                        <span>
                          {r.tournaments?.title ||
                            'Tournament'}
                        </span>

                        <b
                          className={
                            'status ' + r.status
                          }
                        >
                          {r.status.replace(/_/g, ' ')}
                        </b>

                        {false && r.status === 'pending_payment' && (
                          <button
                            className="outline"
                            style={{ marginTop: 10 }}
                            onClick={() =>
                              router.push(
                                `/payment-info?registrationId=${r.id}`
                              )
                            }
                          >
                            CONTINUE REGISTRATION
                          </button>
                        )}

                        {r.status === 'payment_review' && (
                          <p className="hint">
                            Waiting for host verification.
                          </p>
                        )}
                     {r.status === 'approved' &&
  Number(tournaments.find(t => t.id === r.tournament_id)?.entry_fee ?? 0) > 0 && (
    r.slot_number != null
      ? <b>YOUR SLOT: {r.slot_number}</b>
      : <button
          className="cta full"
          style={{ marginTop: 10 }}
          onClick={() =>
            router.push(
              '/free-slots?match=' + encodeURIComponent(r.tournament_id) + '&paid=1'
            )
          }
        >
          BOOK YOUR SLOT
        </button>
  )} 
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    {freeEntries.length ? '' : 'Your registrations will appear here.'}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="muted">Create an account to get 20 BV Coins and join free community tournaments.</p>

                <label>
                  Display name

                  <input
                    value={name}
                    onChange={e =>
                      setName(e.target.value)
                    }
                    placeholder="Your name"
                  />
                </label>

                <label>
                  Email

                  <input
                    type="email"
                    value={email}
                    onChange={e =>
                      setEmail(e.target.value)
                    }
                    placeholder="you@example.com"
                  />
                </label>

                <label>
                  Password

                  <input
                    type="password"
                    value={password}
                    onChange={e =>
                      setPassword(e.target.value)
                    }
                    placeholder="At least 8 characters"
                  />
                </label>

                <div className="button-row">
                  <button
                    className="cta"
                    disabled={
                      loading ||
                      !email ||
                      password.length < 8
                    }
                    onClick={() => auth('signup')}
                  >
                    CREATE ACCOUNT
                  </button>

                  <button
                    className="outline"
                    disabled={
                      loading ||
                      !email ||
                      password.length < 8
                    }
                    onClick={() => auth('signin')}
                  >
                    LOG IN
                  </button>
                </div>

                <button
                  className="outline full"
                  data-verse-target="google"
                  disabled={loading}
                  onClick={googleSignIn}
                >
                  CONTINUE WITH GOOGLE
                </button>
              </>
            )}
          </div>
        </div>

        {notice && (
          <div className="notice" role="status">{notice}</div>
        )}
      </section>

      <footer>
        <a className="brand" href="#top">
          ◆ BATTLE_<b>VERSE</b>
        </a>

        <span>
          Community tournament platform · Play fair.
          Respect every player.
        </span>

        <span>Not affiliated with Garena.</span>
      </footer>
    </main>
  );
}
