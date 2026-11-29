'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { PortalRegistration } from '../portal-matches';
import { formatLivingDate } from './identity';
import { matchStatus, timeUntil, type CatalogMatch, type LiveMatch } from './matches';

type Standing = { public_code: string; nickname: string; won: boolean; mvp: boolean; eliminations: number };

export function CommandCenter({ catalog, commands, commandAvailable, countsAvailable, registrations }: {
  catalog: CatalogMatch[]; commands: Record<string, LiveMatch>; commandAvailable: boolean | null; countsAvailable: boolean;
  registrations: PortalRegistration[];
}) {
  const [selected, setSelected] = useState('');
  const [now, setNow] = useState(0);
  const [results, setResults] = useState<{ match: string; rows: Standing[] | null } | null>(null);
  const match = catalog.find(item => item.key === selected) ?? catalog.find(item => commands[item.key]?.status === 'live')
    ?? catalog.find(item => item.open) ?? catalog[0];
  const command = match && commands[match.key];

  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  useEffect(() => {
    if (!match?.id || command?.status !== 'completed') return;
    const controller = new AbortController();
    const key = match.key;
    void supabase().rpc('bv2_match_standings', { p_source: match.source, p_match: match.id }).abortSignal(controller.signal)
      .then(({ data, error }) => { if (!controller.signal.aborted) setResults({ match: key, rows: error ? null : data as Standing[] }); });
    return () => controller.abort();
  }, [match?.id, match?.key, match?.source, command?.status, command?.updated_at]);

  const status = match && (now ? matchStatus(match, command, now) : 'Loading');
  const entry = registrations.find(item => item.id === match?.key && item.status === 'approved');
  const standings = results?.match === match?.key ? results?.rows : undefined;
  return <section className="panel living-panel">
    <h2>Tournament Command Center</h2>
    {!match ? <p>Published matches will appear here.</p> : <>
      <label>Match<select value={match.key} onChange={event => setSelected(event.target.value)}>
        {catalog.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
      </select></label>
      <div className="living-heading"><h3>{match.title}</h3><span className="living-match-status" data-live={status === 'Live'}>{status}</span></div>
      <dl className="living-metrics">
        <div><dt>Scheduled start</dt><dd>{formatLivingDate(match.starts)}</dd></div><div><dt>Format</dt><dd>{match.mode}</dd></div>
        <div><dt>Registered</dt><dd>{countsAvailable ? match.registered ?? 'Unavailable' : 'Unavailable'}</dd></div>
        <div><dt>Available slots</dt><dd>{countsAvailable ? match.availableSeats ?? 'Unavailable' : 'Unavailable'}</dd></div>
        <div><dt>Confirmed slots</dt><dd>{countsAvailable && match.cash === 0 ? match.occupied : 'Unavailable'}</dd></div>
        {entry && <div><dt>My room</dt><dd>{entry.room ? 'Released in My Lobby' : 'Awaiting host release'}</dd></div>}
      </dl>
      {status === 'Upcoming' && <p>Starts in <b>{timeUntil(match.starts, now)}</b></p>}
      <p className="living-rules"><b>Match rules</b> {command?.rules || match.description || 'Awaiting host rules.'}</p>
      {commandAvailable === false && <p>Host live status and standings are unavailable.</p>}
      {status === 'Completed' && <><h3>Verified standings</h3>
        {standings === undefined ? <p>Loading verified standings…</p> : !standings ? <p>Verified standings are unavailable.</p> : !standings.length ? <p>No verified public results yet.</p> :
          <ol className="living-list">{standings.map(row => <li key={row.public_code}><b>{row.nickname}</b>
            <span>{row.won ? 'Champion · ' : ''}{row.eliminations} eliminations{row.mvp ? ' · MVP' : ''}</span></li>)}</ol>}
      </>}
    </>}
  </section>;
}

function sameDay(first: Date, second: Date) {
  return first.getFullYear() === second.getFullYear() && first.getMonth() === second.getMonth() && first.getDate() === second.getDate();
}

export function MatchCalendar({ catalog, registrations, reminders, toggleReminders, signedIn, commands, open }: {
  catalog: CatalogMatch[]; registrations: PortalRegistration[]; reminders: boolean; signedIn: boolean; toggleReminders: () => void;
  commands: Record<string, LiveMatch>; open: (match: string) => void;
}) {
  const [view, setView] = useState<'month' | 'day'>('month');
  const [day, setDay] = useState<Date>();
  useEffect(() => setDay(new Date()), []);
  const upcoming = catalog.filter(match => match.cash === 0 && new Date(match.starts).toDateString() !== 'Invalid Date');
  const year = day?.getFullYear() ?? 0, month = day?.getMonth() ?? 0;
  const matchKeys = new Set(registrations.filter(entry => entry.status === 'approved').map(entry => entry.id));
  const filtered = upcoming.filter(match => day && sameDay(new Date(match.starts), day));
  const monthStart = new Date(year, month, 1).getDay();
  const numberOfDays = new Date(year, month + 1, 0).getDate();
  const label = day?.toLocaleDateString(undefined, { year: 'numeric', month: 'long', ...(view === 'day' ? { day: 'numeric' } : {}) });

  function step(amount: number) {
    if (!day) return;
    setDay(view === 'day' ? new Date(year, month, day.getDate() + amount) : new Date(year, month + amount, 1));
  }

  return <section className="panel living-panel" data-verse-target="calendar" tabIndex={-1}>
    <h2>Tournament calendar</h2>
    <div className="living-actions" aria-label="Calendar view">
      <button className="outline" type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
      <button className="outline" type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>Day</button>
      {signedIn && <label className="living-check"><input type="checkbox" checked={reminders} onChange={toggleReminders} /> Remind me in BATTLE_VERSE 30 minutes before a registered match</label>}
    </div>
    <div className="living-heading living-calendar-banner">
      <button className="outline" type="button" aria-label={`Previous ${view}`} onClick={() => step(-1)}>‹</button>
      <strong>{label || 'Loading dates…'}</strong>
      <button className="outline" type="button" aria-label={`Next ${view}`} onClick={() => step(1)}>›</button>
    </div>
    {view === 'month' && day && <div className="living-calendar" aria-label="Select a date">
      {Array.from({ length: 7 }, (_, index) => <small key={`weekday-${index}`}>{new Date(2025, 5, 1 + index).toLocaleDateString(undefined, { weekday: 'short' })}</small>)}
      {Array.from({ length: monthStart }, (_, index) => <span key={`empty-${index}`} />)}
      {Array.from({ length: numberOfDays }, (_, index) => {
        const date = new Date(year, month, index + 1);
        const matches = upcoming.filter(item => sameDay(new Date(item.starts), date));
        return <button key={index} type="button" aria-pressed={sameDay(day, date)}
          aria-label={`${date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, ${matches.length} matches`}
          data-registered={matches.some(item => matchKeys.has(item.key))} onClick={() => setDay(date)}>
          <b>{index + 1}</b>{matches.length > 0 && <span aria-hidden="true">{matches.length} <i>match{matches.length === 1 ? '' : 'es'}</i></span>}
        </button>;
      })}
    </div>}
    {filtered.length ? <ul className="living-list">{filtered.map(match => <li key={match.key}><b>{match.title}</b>
      <time dateTime={match.starts}>{formatLivingDate(match.starts)}</time><span>{match.mode} · {matchStatus(match, commands[match.key], Date.now())}{matchKeys.has(match.key) ? ' · Registered' : ''}</span>
      <button type="button" className="outline" onClick={() => open(match.key)}>View tournament</button></li>)}</ul> : <p>No eligible matches on this date.</p>}
  </section>;
}
