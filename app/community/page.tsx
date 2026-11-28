'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { coinLabel, confirmFreeJoin, freeSlotUrl, walletBalance, type MatchCounts } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import './community.css';

type Match = { id: string; title: string; starts_at: string; mode: string; slots: number; state: string; bv_coin_cost: number };
type Entry = { id: string; match_id: string; user_id: string; nickname: string; game_uid: string | null; status: string; slot_number: number | null };
type Room = { match_id: string; room_code: string; room_password: string };
type Score = { id: string; player_name: string; matches: number; wins: number; eliminations: number; points: number };
type News = { id: string; title: string; body: string; created_at: string };

const emptyMatch = { title: '', starts_at: '', mode: 'Squad', slots: 48, state: 'open', bv_coin_cost: 0 };
const emptyProfile = { nickname: '', team: '', game_uid: '' };
const emptyScore = { player_name: '', matches: 0, wins: 0, eliminations: 0, points: 0 };

function countdown(date: string, now: number) {
  const seconds = Math.max(0, Math.floor((new Date(date).getTime() - now) / 1000));
  return seconds === 0 ? 'Started / ended' : `${Math.floor(seconds / 86400)}d ${Math.floor(seconds % 86400 / 3600)}h ${Math.floor(seconds % 3600 / 60)}m ${seconds % 60}s`;
}

function localDate(date: string) {
  const value = new Date(date);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function Community() {
  const db = useMemo(() => supabase(), []);
  const [user, setUser] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<Match[]>([]);
  const [counts, setCounts] = useState<MatchCounts[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [scores, setScores] = useState<Score[]>([]);
  const [news, setNews] = useState<News[]>([]);
  const [profile, setProfile] = useState(emptyProfile);
  const loadedProfile = useRef<string | null>(null);
  const request = useRef(0);
  const [joining, setJoining] = useState('');
  const [tab, setTab] = useState('matches');
  const [now, setNow] = useState(Date.now());
  const [match, setMatch] = useState(emptyMatch);
  const [editMatch, setEditMatch] = useState('');
  const [room, setRoom] = useState<Room>({ match_id: '', room_code: '', room_password: '' });
  const [score, setScore] = useState(emptyScore);
  const [editScore, setEditScore] = useState('');
  const [announcement, setAnnouncement] = useState({ title: '', body: '' });
  const [readAt, setReadAt] = useState(0);

  const refresh = useCallback(async () => {
    const version = ++request.current;
    const { data: { user: account } } = await db.auth.getUser();
    const id = account?.id ?? null;
    const [matchRows, scoreRows, newsRows, matchCounts] = await Promise.all([
      db.from('bv_community_matches').select('*').order('starts_at'),
      db.from('bv_community_scores').select('*').order('points', { ascending: false }).order('wins', { ascending: false }),
      db.from('bv_community_announcements').select('*').order('created_at', { ascending: false }),
      db.rpc('bv_match_counts', { p_source: 'community' }),
    ]);
    if (version !== request.current) return;
    setUser(id);
    for (const result of [matchRows, scoreRows, newsRows, matchCounts]) if (result.error) throw result.error;
    setMatches(matchRows.data || []);
    setScores(scoreRows.data || []);
    setNews(newsRows.data || []);
    setCounts(matchCounts.data || []);

    if (!id) {
      loadedProfile.current = null;
      setAdmin(false);
      setEntries([]);
      setRooms([]);
      setBalance(null);
      setProfile(emptyProfile);
      return;
    }

    const [role, entryRows, roomRows, details, coins] = await Promise.all([
      db.rpc('bv_can_manage_community'),
      db.from('bv_community_entries').select('id,match_id,user_id,nickname,game_uid,status,slot_number'),
      db.from('bv_community_rooms').select('*'),
      db.from('bv_community_profiles').select('nickname,team,game_uid').eq('user_id', id).maybeSingle(),
      walletBalance(db, id),
    ]);
    if (version !== request.current) return;
    for (const result of [role, entryRows, roomRows, details]) if (result.error) throw result.error;
    setAdmin(role.data === true);
    setEntries(entryRows.data || []);
    setRooms(roomRows.data || []);
    setBalance(coins);
    if (loadedProfile.current !== id) {
      setProfile({
        nickname: details.data?.nickname || account?.user_metadata.display_name || '',
        team: details.data?.team || '',
        game_uid: String(details.data?.game_uid ?? ''),
      });
      loadedProfile.current = id;
    }
  }, [db]);

  useEffect(() => {
    const load = () => refresh().catch(e => setNotice(e.message || 'Could not load the Community Hub.'));
    void load();
    const poll = setInterval(() => { if (!document.hidden) void load(); }, 8000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { request.current++; clearInterval(poll); clearInterval(clock); };
  }, [refresh]);

  useEffect(() => { try { setReadAt(Number(localStorage.getItem('bv-community-news-read') || 0)); } catch {} }, []);

  async function act(work: () => PromiseLike<{ error: { message: string } | null }>, message: string) {
    setBusy(true);
    setNotice('');
    try {
      const result = await work();
      if (result.error) throw result.error;
      setNotice(message);
      await refresh();
    } catch (error: any) {
      setNotice(error.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function join(m: Match) {
    if (!user || busy) return;
    if (balance !== null && balance < m.bv_coin_cost) {
      setNotice(`You need ${coinLabel(m.bv_coin_cost)} to join this match.`);
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const result = await confirmFreeJoin({ source: 'community', match: m.id, cost: m.bv_coin_cost, name: profile.nickname, uid: profile.game_uid, team: profile.team });
      request.current++;
      setBalance(result.balance);
      setEntries(items => [...items.filter(e => e.match_id !== m.id || e.user_id !== user), {
        id: `${m.id}:${user}`, match_id: m.id, user_id: user, nickname: profile.nickname,
        game_uid: profile.game_uid, status: 'approved', slot_number: result.slot_number,
      }]);
      setJoining('');
      setNotice('You’re registered. Select your slot to claim a seat.');
    } catch (error: any) {
      setNotice(error.message || 'Could not join this match.');
    } finally {
      setBusy(false);
      void refresh().catch(() => {});
    }
  }

  const mine = entries.filter(entry => entry.user_id === user);
  const unread = news.filter(item => new Date(item.created_at).getTime() > readAt).length;
  const findTitle = (id: string) => matches.find(m => m.id === id)?.title || 'Match';

  function selectTab(value: string) {
    setTab(value);
    if (value === 'news') {
      const timestamp = Date.now();
      setReadAt(timestamp);
      try { localStorage.setItem('bv-community-news-read', String(timestamp)); } catch {}
    }
  }

  function exportEntries() {
    const csv = (value: unknown) => '"' + String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
    const lines = [['Match', 'Player', 'Free Fire UID', 'Status', 'Slot'], ...entries.map(e => [findTitle(e.match_id), e.nickname, e.game_uid, e.status, e.slot_number])];
    const url = URL.createObjectURL(new Blob([lines.map(row => row.map(csv).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'community-entries.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function profileFields(requireUid: boolean) {
    return (
    <>
      <label>Player name<input required maxLength={40} value={profile.nickname} onChange={e => setProfile({ ...profile, nickname: e.target.value })} /></label>
      <label>Free Fire UID<input maxLength={32} required={requireUid} value={profile.game_uid} onChange={e => setProfile({ ...profile, game_uid: e.target.value })} /></label>
      <label>Team (optional)<input maxLength={40} value={profile.team} onChange={e => setProfile({ ...profile, team: e.target.value })} /></label>
    </>
    );
  }

  return (
    <main className="bv-community">
      <nav className="bv-nav">
        <a href="/">◆ BATTLE_VERSE</a>
        <a className="bv-coin-pill" href={user ? '/#wallet' : '/#account'}>{balance === null ? (user ? 'Player account' : 'Sign in') : coinLabel(balance)}</a>
      </nav>
      <header className="bv-hero">
        <h1>ENTER THE <em>VERSE.</em></h1>
        <div className="bv-metrics">
          <div><b>{matches.filter(m => m.state === 'open' && new Date(m.starts_at).getTime() > now).length}</b> Open matches</div>
          <div><b>{scores.length}</b> Ranked players</div>
          <div><b>{mine.filter(e => e.status === 'approved').length}</b> Your registrations</div>
        </div>
      </header>
      <div className="bv-tabs">
        {['matches', 'profile', 'lobby', 'leaderboard', 'news', ...(admin ? ['admin'] : [])].map(t => (
          <button key={t} className={tab === t ? 'active' : ''} aria-pressed={tab === t} onClick={() => selectTab(t)}>{t === 'news' ? `Updates${unread ? ` (${unread})` : ''}` : t}</button>
        ))}
      </div>
      {notice && <p className="bv-notice" role="status">{notice}</p>}

      {tab === 'matches' && <section>
        <h2>FREE COMMUNITY MATCHES</h2>
        <div className="bv-grid">
          {matches.map(m => {
            const entry = mine.find(e => e.match_id === m.id);
            const count = counts.find(c => c.match_id === m.id);
            const full = (count?.registered ?? 0) >= m.slots;
            const open = m.state === 'open' && new Date(m.starts_at).getTime() > now;
            const insufficient = balance !== null && balance < m.bv_coin_cost;
            return <article className="bv-card bv-match-card" key={m.id}>
              <div className="bv-meta"><span>{m.mode}</span><span>{full && open ? 'Full' : open ? 'Open' : m.state === 'cancelled' ? 'Cancelled' : 'Closed'}</span></div>
              <h3>{m.title}</h3>
              <p>{new Date(m.starts_at).toLocaleString()}</p>
              <div className="bv-count">{m.state === 'cancelled' ? 'Cancelled' : countdown(m.starts_at, now)}</div>
              <div className="bv-match-facts"><span>{coinLabel(m.bv_coin_cost)} to join</span><span>{count?.available ?? m.slots}/{m.slots} slots available</span></div>
              {entry?.status === 'approved' ? (
                <a className="cta full" href={freeSlotUrl('community', m.id)}>{entry.slot_number === null ? 'SELECT YOUR SLOT' : `VIEW YOUR SLOT ${entry.slot_number}`}</a>
              ) : entry?.status === 'rejected' ? <p>Registration declined.</p> : (
                open && !full && (user ? (
                  <form className="bv-join-panel" onSubmit={e => { e.preventDefault(); void join(m); }}>
                    {joining === m.id ? <>
                      {profileFields(true)}
                      <button className="bv-primary" disabled={busy || insufficient}>{busy ? 'JOINING…' : 'CONFIRM JOIN TOURNAMENT'}</button>
                      <button type="button" disabled={busy} onClick={() => setJoining('')}>Cancel</button>
                    </> : <button type="button" className="bv-primary" disabled={busy} onClick={() => setJoining(m.id)}>{entry?.status === 'pending' ? 'Review your registration' : 'Join tournament'}</button>}
                    {insufficient && <p>You have {coinLabel(balance ?? 0)}.</p>}
                  </form>
                ) : <a className="outline" href="/#account">SIGN IN TO JOIN</a>)
              )}
            </article>;
          })}
          {!matches.length && <p>No community matches yet.</p>}
        </div>
      </section>}

      {tab === 'profile' && <section className="bv-card">
        <h2>YOUR PLAYER PROFILE</h2>
        {user ? <>
          <form onSubmit={e => {
            e.preventDefault();
            void act(() => db.from('bv_community_profiles').upsert({ user_id: user, nickname: profile.nickname.trim(), game_uid: profile.game_uid.trim() || null, team: profile.team.trim() }), 'Profile saved.');
          }}>
            {profileFields(false)}
            <button disabled={busy}>Save profile</button>
          </form>
          <h3>Your activity</h3><p>{mine.length} registrations · {mine.filter(e => e.slot_number !== null && e.status === 'approved').length} confirmed slots</p>
        </> : <a href="/#account">Sign in on the homepage.</a>}
      </section>}

      {tab === 'lobby' && <section>
        <h2>MY REGISTRATIONS &amp; PRIVATE LOBBY</h2>
        <div className="bv-grid">
          {mine.map(entry => {
            const privateRoom = rooms.find(r => r.match_id === entry.match_id);
            const event = matches.find(m => m.id === entry.match_id);
            return <article className="bv-card" key={entry.id}>
              <h3>{findTitle(entry.match_id)}</h3>
              <p className="bv-meta">{entry.status === 'approved' ? 'Registered' : entry.status === 'rejected' ? 'Declined' : 'Awaiting your confirmation'}</p>
              {entry.status === 'approved' && <a className="cta full" href={freeSlotUrl('community', entry.match_id)}>{entry.slot_number === null ? 'SELECT YOUR SLOT' : `VIEW YOUR SLOT ${entry.slot_number}`}</a>}
              {event?.state === 'cancelled' ? <p>Match cancelled.</p> : entry.status === 'approved' && (privateRoom ? <>
                <p>Room ID <strong>{privateRoom.room_code}</strong></p>
                <p>Password <strong>{privateRoom.room_password}</strong></p>
                {event && <p>{countdown(event.starts_at, now)}</p>}
              </> : <p>Waiting for the host to release room details.</p>)}
            </article>;
          })}
          {!mine.length && <p>No registrations yet.</p>}
        </div>
      </section>}

      {tab === 'leaderboard' && <section>
        <h2>LEADERBOARD &amp; HALL OF FAME</h2>
        {scores[0] && <div className="bv-winner">🏆 Current leader <b>{scores[0].player_name}</b> · {scores[0].points} points</div>}
        <div className="bv-scroll"><table>
          <thead><tr>{['Rank', 'Player', 'Matches', 'Wins', 'Eliminations', 'Points'].map(x => <th scope="col" key={x}>{x}</th>)}</tr></thead>
          <tbody>{scores.map((s, i) => <tr key={s.id}><td>{i + 1}</td><td>{s.player_name}</td><td>{s.matches}</td><td>{s.wins}</td><td>{s.eliminations}</td><td>{s.points}</td></tr>)}</tbody>
        </table></div>
        {!scores.length && <p>Results will appear after the host publishes them.</p>}
      </section>}

      {tab === 'news' && <section>
        <h2>ANNOUNCEMENTS</h2>
        <div className="bv-grid">{news.map(item => <article className="bv-card" key={item.id}>
          <small>{new Date(item.created_at).toLocaleString()}</small><h3>{item.title}</h3><p className="bv-pre">{item.body}</p>
        </article>)}{!news.length && <p>No announcements yet.</p>}</div>
      </section>}

      {tab === 'admin' && admin && <section>
        <h2>COMMUNITY ADMIN</h2>
        <p><a href="/admin#bv-admin">Open player wallets and slot counts</a></p>
        <div className="bv-grid">
          <form className="bv-card" onSubmit={e => {
            e.preventDefault();
            if (editMatch && match.state === 'cancelled' && matches.find(m => m.id === editMatch)?.state !== 'cancelled'
              && !window.confirm(`Cancel ${match.title} and refund the BV Coins players spent to join? This match cannot be reopened.`)) return;
            const values = { ...match, starts_at: new Date(match.starts_at).toISOString() };
            void act(() => editMatch ? db.from('bv_community_matches').update(values).eq('id', editMatch) : db.from('bv_community_matches').insert(values), 'Match saved.');
          }}>
            <h3>{editMatch ? 'Edit match' : 'Create match'}</h3>
            <label>Title<input required maxLength={100} value={match.title} onChange={e => setMatch({ ...match, title: e.target.value })} /></label>
            <label>Start time (local)<input required type="datetime-local" value={match.starts_at} onChange={e => setMatch({ ...match, starts_at: e.target.value })} /></label>
            <label>Mode<select value={match.mode} onChange={e => setMatch({ ...match, mode: e.target.value })}>{['Solo', 'Duo', 'Squad'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Total player slots<input type="number" min={1} max={100} required value={match.slots} onChange={e => setMatch({ ...match, slots: Number(e.target.value) })} /></label>
            <label>BV Coins required<input type="number" min={0} max={2147483647} step={1} required value={match.bv_coin_cost} onChange={e => setMatch({ ...match, bv_coin_cost: Number(e.target.value) })} /></label>
            <label>Status<select value={match.state} disabled={!!editMatch && matches.find(m => m.id === editMatch)?.state === 'cancelled'} onChange={e => setMatch({ ...match, state: e.target.value })}>{['open', 'closed', 'cancelled'].map(value => <option key={value}>{value}</option>)}</select></label>
            <button disabled={busy}>Save match</button>
            <button type="button" onClick={() => { setMatch(emptyMatch); setEditMatch(''); }}>New match</button>
            {matches.map(({ id, ...m }) => <button type="button" key={id} onClick={() => { setEditMatch(id); setMatch({ ...m, starts_at: localDate(m.starts_at) }); }}>Edit {m.title}</button>)}
          </form>

          <form className="bv-card" onSubmit={e => { e.preventDefault(); void act(() => db.from('bv_community_rooms').upsert(room), 'Room released to registered players.'); }}>
            <h3>Private room details</h3>
            <label>Match<select required value={room.match_id} onChange={e => {
              const selected = rooms.find(r => r.match_id === e.target.value);
              setRoom({ match_id: e.target.value, room_code: selected?.room_code || '', room_password: selected?.room_password || '' });
            }}><option value="">Select match</option>{matches.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
            <label>Room ID<input required value={room.room_code} onChange={e => setRoom({ ...room, room_code: e.target.value })} /></label>
            <label>Room password<input required value={room.room_password} onChange={e => setRoom({ ...room, room_password: e.target.value })} /></label>
            <button disabled={busy}>Release room</button>
          </form>

          <form className="bv-card" onSubmit={e => { e.preventDefault(); void act(() => editScore ? db.from('bv_community_scores').update(score).eq('id', editScore) : db.from('bv_community_scores').insert(score), 'Score saved.'); }}>
            <h3>Publish scores</h3>
            <label>Player / team<input required maxLength={40} value={score.player_name} onChange={e => setScore({ ...score, player_name: e.target.value })} /></label>
            {(['matches', 'wins', 'eliminations', 'points'] as const).map(key => <label key={key}>{key}<input required type="number" min={0} max={1000000} value={score[key]} onChange={e => setScore({ ...score, [key]: Number(e.target.value) })} /></label>)}
            <button disabled={busy}>Save score</button>
            <button type="button" onClick={() => { setEditScore(''); setScore(emptyScore); }}>New score</button>
            {scores.map(({ id, ...row }) => <button type="button" key={id} onClick={() => { setEditScore(id); setScore(row); }}>Edit {row.player_name}</button>)}
          </form>

          <form className="bv-card" onSubmit={e => { e.preventDefault(); void act(() => db.from('bv_community_announcements').insert(announcement), 'Announcement published.'); }}>
            <h3>Post announcement</h3>
            <label>Title<input required maxLength={100} value={announcement.title} onChange={e => setAnnouncement({ ...announcement, title: e.target.value })} /></label>
            <label>Message<textarea required maxLength={1000} value={announcement.body} onChange={e => setAnnouncement({ ...announcement, body: e.target.value })} /></label>
            <button disabled={busy}>Publish update</button>
          </form>
        </div>
        <div className="bv-card">
          <h3>Community registrations</h3>
          <button onClick={exportEntries}>Export CSV</button>
          {entries.map(e => <div className="bv-entry" key={e.id}>
            <span>{e.nickname} · {findTitle(e.match_id)} · {e.status === 'approved' ? 'Registered' : e.status} · {e.slot_number === null ? 'Slot unassigned' : `Slot ${e.slot_number}`}</span>
          </div>)}
        </div>
      </section>}

      <footer>BATTLE_VERSE · Community matches are free. <a href="/">Back to homepage</a></footer>
    </main>
  );
}
