'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';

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
  description: string | null;
};

type Registration = {
  id: string;
  status: string;
  tournament_id: string;
  tournaments?: { title: string } | null;
    slot_number?: number | null;
};

export default function Home() {
  const router = useRouter();

  const [user, setUser] = useState<any>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [mine, setMine] = useState<Registration[]>([]);
  const [freeEntries, setFreeEntries] = useState<{tournament_id:string; status:string; slot_number:number|null}[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [uid, setUid] = useState('');
  const [selected, setSelected] = useState('');
  const [team, setTeam] = useState('');
  const [mode, setMode] = useState('Squad');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  const db = supabase;

  async function refresh() {
    const s = db();

    const {
      data: { user: u },
    } = await s.auth.getUser();

    setUser(u);

    const { data } = await s
      .from('tournaments')
      .select('*')
      .eq('is_published', true)
      .order('starts_at');

    setTournaments((data || []) as Tournament[]);

    if (u) {
      const { data: r } = await s
        .from('registrations')
        .select('id,status,tournament_id,slot_number,tournaments(title)')
        .eq('player_id', u.id)
        .order('created_at', { ascending: false });

      setMine((r || []) as any);
      const {data:freeRows,error:freeError}=await s.from('bv_free_tournament_slots').select('tournament_id,status,slot_number').eq('player_id',u.id);
      if(freeError) throw freeError;
      setFreeEntries(freeRows||[]);
    } else {
      setMine([]);
      setFreeEntries([]);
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

    const poll = setInterval(async () => {
      const {data:{user:u}}=await s.auth.getUser();
      if(!u){setFreeEntries([]);return;}
      const {data,error}=await s.from('bv_free_tournament_slots').select('tournament_id,status,slot_number').eq('player_id',u.id);
      if(!error)setFreeEntries(data||[]);
    },5000);
    return () => {subscription.unsubscribe();clearInterval(poll);};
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
    if (!user) {
      setNotice('Create an account or log in first.');
      return;
    }

    if (!selected || !name.trim() || !uid.trim()) {
      setNotice('Enter your player name, UID and tournament.');
      return;
    }
    // Free-entry matches only. Existing scanner route is unchanged.
    const freeMatch = tournaments.find(t => t.id === selected);
    if (freeMatch && freeMatch.entry_fee !== null && Number(freeMatch.entry_fee) === 0) {
      setLoading(true);setNotice('');
      try {
        const {error}=await db().rpc('bv_request_free_slot',{p_match:selected,p_name:name.trim(),p_uid:uid.trim(),p_team:team.trim()});
        if(error)throw error;
        await refresh();
        setNotice('Free registration submitted. Wait for host approval.');
        document.getElementById('account')?.scrollIntoView({behavior:'smooth'});
      } catch(e:any){setNotice(e.message||'Free registration failed');}
      finally {setLoading(false);}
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
      setMine([]);
      setFreeEntries([]);
      setNotice('You have been signed out.');
      router.push('/');
    } catch (e: any) {
      setNotice(e.message || 'Could not sign out.');
    }
  }

  return (
    <main>
      <nav className="nav">
        <a className="brand" href="#top">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <img src="/battleverse-icon.svg" alt="" width={32} height={32} />
            <span>BATTLE_<b>VERSE</b></span>
          </span>
        </a>

        <div className="navlinks">
          <a href="#matches">Tournaments</a>
          <a href="#register">Register</a>
          <a href="#account">My account</a>
<a href="/community">Community Hub</a>
        </div>

        <span className="live">● REGISTRATION LIVE</span>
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

        <div className="hero-art" style={{ minWidth: 0 }}>
          <img
            src="/battleverse-logo.png"
            alt="BATTLE_VERSE Free Fire Tournaments gaming artwork"
            style={{
              display: 'block',
              width: '100%',
              height: 'auto',
              borderRadius: 16,
              border: '1px solid #38bdf855',
              boxShadow: '0 0 40px #2563eb55',
            }}
          />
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
                  <span className="open">● OPEN</span>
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
                    <b>₹{t.entry_fee}</b>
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
                      {t.slots_filled}/{t.slots_total}
                    </b>
                  </div>
                </div>

                <button
                  className="outline"
                  onClick={() => {
                    setSelected(t.id);
                    setMode(t.mode);

                    document
                      .getElementById('register')
                      ?.scrollIntoView({
                        behavior: 'smooth',
                      });
                  }}
                >
                  REGISTER FOR MATCH ↗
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
                onChange={e => setName(e.target.value)}
                placeholder="Your player name"
              />
            </label>

            <label>
              Free Fire UID

              <input
                value={uid}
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
                    {t.title} — ₹{t.entry_fee}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Mode

              <select
                value={mode}
                onChange={e => setMode(e.target.value)}
              >
                <option>Solo</option>
                <option>Duo</option>
                <option>Squad</option>
              </select>
            </label>

            <button
              className="cta full"
              disabled={loading || !user}
              onClick={register}
            >
              {user
                ? loading
                  ? 'PLEASE WAIT...'
                  : 'SUBMIT REGISTRATION'
                : 'LOG IN TO REGISTER'}{' '}
              ↗
            </button>

            <p className="hint">
              Registration requests are subject
              to host approval.
            </p>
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

                <h3 className="spaced">
                  MY REGISTRATIONS
                </h3>

                {freeEntries.map(e=> <div className="reg-row" key={'free-'+e.tournament_id}><div>
                  <span>{tournaments.find(t=>t.id===e.tournament_id)?.title||'Free tournament'}</span>
                  <p className="hint">Free entry · {e.status==='pending'?'Waiting for host approval':e.status}</p>
                  {e.status==='approved' && (e.slot_number!==null?<b>YOUR SLOT: {e.slot_number}</b>:<button className="cta full" onClick={()=>router.push('/free-slots?match='+encodeURIComponent(e.tournament_id))}>BOOK YOUR SLOT</button>)}
                </div></div>)}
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

                        {r.status === 'pending_payment' && (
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
                <p className="muted">
                  Create an account or sign in to
                  register and view your room details
                  when approved.
                </p>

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
          <div className="notice">{notice}</div>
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
