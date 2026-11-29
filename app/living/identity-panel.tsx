'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { supabase } from '@/lib/supabase';
import { AVATARS, BADGES, formatLivingDate, RANKS, REACTORS, type Avatar, type Card, type Hall, type Identity, type ReactorTheme } from './identity';
import './living.css';

function RankEmblem({ rank }: Pick<Card, 'rank'>) {
  const [mark, color] = RANKS[rank];
  return <span className="living-rank" style={{ '--rank-color': color } as CSSProperties}><i aria-hidden="true">{mark}</i>{rank}</span>;
}

function IdentityCard({ card, interactive = false }: { card: Card; interactive?: boolean }) {
  const rate = card.match_count ? (100 * card.wins / card.match_count).toFixed(1) : '0';
  return <article className="living-id" data-interactive={interactive}
    onPointerMove={interactive ? event => {
      if (event.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const element = event.currentTarget;
      const rect = element.getBoundingClientRect();
      element.style.setProperty('--tilt-x', `${(event.clientY - rect.top - rect.height / 2) * -.023}deg`);
      element.style.setProperty('--tilt-y', `${(event.clientX - rect.left - rect.width / 2) * .023}deg`);
    } : undefined} onPointerLeave={event => {
      event.currentTarget.style.removeProperty('--tilt-x');
      event.currentTarget.style.removeProperty('--tilt-y');
    }}>
    <div className="living-id-head">
      <span className="living-avatar" aria-label={`${card.avatar} avatar`}>{AVATARS[card.avatar]}</span>
      <div><h3>{card.nickname}</h3><small>BV {card.public_code}</small></div>
      <RankEmblem rank={card.rank} />
    </div>
    <dl className="living-metrics">
      {Object.entries({ Level: 1 + Math.floor(card.xp / 250), Matches: card.match_count, Wins: card.wins,
        Eliminations: card.eliminations, 'Win rate': `${rate}%`, MVP: card.mvps }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="living-card-foot"><span>{REACTORS[card.reactor].name}</span>
      {!!card.badges.length && <span className="living-badge-row">{card.badges.map(key => <span key={key} title={key.replaceAll('-', ' ')} aria-label={key.replaceAll('-', ' ')}>{BADGES[key]}</span>)}</span>}
    </div>
  </article>;
}

function downloadCard(card: Card) {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 510;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const fill = ctx.createLinearGradient(0, 0, 960, 510);
  fill.addColorStop(0, '#163659'); fill.addColorStop(.55, '#070d19'); fill.addColorStop(1, '#1b2342');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 960, 510);
  ctx.strokeStyle = RANKS[card.rank][1];
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, 920, 470);
  ctx.fillStyle = '#95dbff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('BATTLE_VERSE · PLAYER IDENTITY', 55, 80);
  ctx.font = 'bold 54px sans-serif'; ctx.fillStyle = '#fff';
  ctx.fillText(`${AVATARS[card.avatar]}  ${card.nickname.includes('@') ? 'Player' : card.nickname}`, 55, 160, 850);
  ctx.font = '24px sans-serif'; ctx.fillStyle = '#aaccdf';
  ctx.fillText(`BV ${card.public_code}`, 55, 212);
  ctx.fillText(`${card.rank}   ·   Level ${1 + Math.floor(card.xp / 250)}   ·   ${card.xp} XP`, 55, 265);
  ctx.fillText(`${card.match_count} matches   ·   ${card.wins} wins   ·   ${card.eliminations} eliminations   ·   ${card.mvps} MVP`, 55, 324, 850);
  ctx.fillText(`${REACTORS[card.reactor].name}   ${card.badges.map(key => BADGES[key]).join('  ')}`, 55, 391);
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'battleverse-identity.png';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}

export function IdentityPanel({ identity, loaded, save, preview, inspect, dismiss }: {
  identity: Identity | null; loaded: boolean;
  save: (avatar: Avatar, sharing: boolean, badges: string[], theme: ReactorTheme) => Promise<void>;
  preview: (theme: ReactorTheme) => void;
  inspect: (description: { title: string; mark: string; kind: 'rank' | 'achievement' }) => void;
  dismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  if (!identity) return <section className="panel living-panel" data-verse-target="identity" tabIndex={-1}>
    <h2>Player identity</h2><p>{loaded ? 'Verified player progression is unavailable.' : 'Loading verified player progression…'}</p>
  </section>;
  const profile = identity;
  async function update({ avatar = profile.avatar, publicCard = profile.public_card, badges = profile.badges, reactor = profile.reactor }) {
    setBusy(true); setNotice('');
    try { await save(avatar, publicCard, badges, reactor); setNotice('Player identity saved.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save your identity.'); }
    finally { setBusy(false); }
  }

  return <div className="living-stack">
    <section className="panel living-panel" data-verse-target="identity" tabIndex={-1}>
      <h2>Player identity</h2>
      <IdentityCard card={profile} interactive />
      <div className="living-actions">
        <label>Avatar <select value={profile.avatar} disabled={busy} onChange={event => void update({ avatar: event.target.value as Avatar })}>
          {Object.entries(AVATARS).map(([name, icon]) => <option key={name} value={name}>{icon} {name}</option>)}
        </select></label>
        <label className="living-check"><input type="checkbox" checked={profile.public_card} disabled={busy}
          onChange={event => void update({ publicCard: event.target.checked })} /> Public Hall of Fame card</label>
        <button className="outline" type="button" onClick={() => downloadCard(profile)}>Download card</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <p><b>{profile.xp.toLocaleString()} XP</b> · Level {profile.level}
        {profile.next_rank ? ` · ${profile.next_rank.xp - profile.xp} XP to ${profile.next_rank.name}` : ' · Highest rank reached'}</p>
      <progress aria-label="Progress to next rank" max={profile.next_rank ? profile.next_rank.xp - profile.rank_start : 1}
        value={profile.next_rank ? profile.xp - profile.rank_start : 1} />
      <details><summary>Verified match history</summary>
        {profile.matches.length ? <ul className="living-list">{profile.matches.map((match, index) => <li key={`${match.started_at}-${index}`}><b>{match.title}</b>
          <span>{formatLivingDate(match.started_at)} · {match.status}{match.status === 'verified' && ` · ${match.won ? 'Victory' : 'Completed'} · ${match.eliminations} eliminations${match.mvp ? ' · MVP' : ''}`}</span>
          {match.reason && <span>{match.reason}</span>}</li>)}</ul> : <p>No match results yet.</p>}
      </details>
      <details><summary>Rank history and replays</summary>
        <ul className="living-list">{profile.rank_history.map(event => <li key={event.rank}><RankEmblem rank={event.rank} />
          <span>{formatLivingDate(event.reached_at)}</span><button type="button" className="outline"
            onClick={() => inspect({ title: event.rank, mark: RANKS[event.rank][0], kind: 'rank' })}>Replay rank-up</button></li>)}</ul>
        {!profile.rank_history.length && <p>New ranks will appear here as you earn XP.</p>}
      </details>
    </section>
    <section className="panel living-panel" data-verse-target="achievements" tabIndex={-1}>
      <h2>Achievements</h2>
      <div className="living-grid">{profile.achievements.map(badge => <article className="living-tile" key={badge.id} data-unlocked={!!badge.unlocked_at}>
        <h3><span aria-hidden="true">{BADGES[badge.id]}</span> {badge.title}</h3><p>{badge.description}</p>
        <progress aria-label={`${badge.title} progress`} max={badge.threshold} value={Math.min(badge.threshold, badge.progress)} />
        <small>{badge.unlocked_at ? `Unlocked ${formatLivingDate(badge.unlocked_at)}` : `${badge.progress} / ${badge.threshold}`}</small>
        {badge.unlocked_at && <div className="living-actions">
          <label className="living-check"><input type="checkbox" checked={profile.badges.includes(badge.id)}
            disabled={busy || (profile.badges.length >= 3 && !profile.badges.includes(badge.id))}
            onChange={event => void update({ badges: event.target.checked ? [...profile.badges, badge.id] : profile.badges.filter(id => id !== badge.id) })} /> On card</label>
          <button type="button" className="outline" onClick={() => inspect({ title: badge.title, mark: BADGES[badge.id], kind: 'achievement' })}>Replay</button>
        </div>}
      </article>)}</div>
    </section>
    <section className="panel living-panel" data-verse-target="reactors" tabIndex={-1}>
      <div className="living-heading"><h2>Reactor customization</h2><button type="button" className="outline" onClick={dismiss}>End preview</button></div>
      <div className="living-grid">{Object.entries(REACTORS).map(([key, reactor]) => {
        const rule = profile.achievements.find(badge => badge.theme === key);
        const unlocked = key === 'thunder' || !!rule?.unlocked_at;
        return <article className="living-tile living-reactor-tile" key={key} style={{ '--theme-glow': reactor.color } as CSSProperties} data-unlocked={unlocked}>
          <span className="living-reactor-orb" aria-hidden="true" /><h3>{reactor.name}</h3><p>{reactor.detail}</p>
          <p>{unlocked ? 'Unlocked' : rule ? `${rule.title} · ${rule.progress}/${rule.threshold}` : 'Locked'}</p>
          <div className="living-actions"><button className="outline" type="button" onClick={() => preview(key as ReactorTheme)}>Preview</button>
            <button className="outline" type="button" disabled={!unlocked || busy || profile.reactor === key}
              onClick={() => { dismiss(); void update({ reactor: key as ReactorTheme }); }}>{profile.reactor === key ? 'Equipped' : 'Equip'}</button></div>
        </article>;
      })}</div>
    </section>
  </div>;
}

export function HallOfFame() {
  const [hall, setHall] = useState<Hall | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const { data, error } = await supabase().rpc('bv2_hall_of_fame');
        if (current) setHall(error ? null : data as Hall);
      } finally { if (current) setReady(true); }
    }
    void load().catch(() => {});
    return () => { current = false; };
  }, []);
  return <section className="panel living-panel living-hall" data-verse-target="hall" tabIndex={-1}>
    <h2>Hall of Fame</h2>
    {!hall ? <p>{ready ? 'Verified records are unavailable.' : 'Loading verified records…'}</p> : <>
      <div className="living-hall-grid">{hall.players.map(card => <IdentityCard key={card.public_code} card={card} />)}</div>
      {!hall.players.length && <p>No players have published a verified card yet.</p>}
      {!!hall.highlights.length && <><h3>Tournament highlights</h3><ul className="living-list">{hall.highlights.map((item, index) =>
        <li key={`${item.public_code}-${index}`}><b>{item.title}</b><span>{item.nickname} · {item.format} · {item.won ? 'Champion' : 'MVP'}{item.won && item.mvp ? ' · MVP' : ''} · {item.eliminations} eliminations</span>
          <time dateTime={item.started_at}>{formatLivingDate(item.started_at)}</time></li>)}</ul></>}
      {!!hall.teams?.length && <><h3>Verified team highlights</h3><ul className="living-list">{hall.teams.map(team =>
        <li key={`${team.title}:${team.started_at}:${team.team}`}><b>{team.title} · Team {team.team}</b>
          <span>{team.format} · {team.eliminations} combined eliminations · {team.verified_players} published results</span></li>)}</ul></>}
    </>}
  </section>;
}
