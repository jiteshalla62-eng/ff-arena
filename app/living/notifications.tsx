'use client';

import { useEffect, useState } from 'react';
import type { Announcement } from '../portal-data';
import type { VerseEntry } from '../verse-ai/engine';
import { useLocalPreference } from '../use-local-preference';
import type { SquadState } from './community-data';
import { formatLivingDate, REACTORS, type Identity } from './identity';

type Notification = { id: string; title: string; type: 'host' | 'match' | 'result' | 'rank' | 'achievement' | 'theme' | 'squad' | 'system'; at: string; host?: string };
const categories = {
  host: 'Host updates', match: 'Match reminders', result: 'Verified results',
  rank: 'Rank upgrades', achievement: 'Achievements', theme: 'Theme unlocks', squad: 'Squad invitations', system: 'System messages',
};

function parse<T>(text: string, fallback: T): T {
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

export function useLivingNotifications({ player, news, unread, identity, squad, entries, reminders, markHost }: {
  player: string | null; news: Announcement[]; unread: Announcement[]; identity: Identity | null; squad: SquadState | null;
  entries: VerseEntry[]; reminders: boolean; markHost: (id: string) => void;
}) {
  const key = player ?? 'guest';
  const [storedRead, saveRead] = useLocalPreference(`bv2-notice-read:${key}`, '[]');
  const [storedMuted, saveMuted] = useLocalPreference(`bv2-notice-muted:${key}`, '[]');
  const [now, setNow] = useState(0);
  const [offline, setOffline] = useState<string | null>(null);
  useEffect(() => {
    const lost = () => setOffline(previous => previous ?? new Date().toISOString());
    const found = () => setOffline(null);
    if (!navigator.onLine) lost();
    window.addEventListener('offline', lost);
    window.addEventListener('online', found);
    return () => { window.removeEventListener('offline', lost); window.removeEventListener('online', found); };
  }, []);
  useEffect(() => {
    if (!player || !reminders) return;
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    tick();
    const timer = window.setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [player, reminders]);

  const read = new Set(parse<string[]>(storedRead, []));
  const muted = new Set(parse<Notification['type'][]>(storedMuted, []));
  const unreadHost = new Set(unread.map(item => item.id));
  const items: Notification[] = news.map(item => ({ id: `host:${item.id}`, type: 'host', title: item.title, at: item.created_at, host: item.id }));
  if (offline) items.push({ id: `${key}:offline:${offline}`, type: 'system', title: 'You are offline. Live data will update when you reconnect.', at: offline });
  if (player) {
    for (const badge of identity?.achievements ?? []) {
      if (!badge.unlocked_at) continue;
      items.push({ id: `${player}:achievement:${badge.id}`, type: 'achievement', title: `${badge.title} unlocked`, at: badge.unlocked_at });
      if (badge.theme) items.push({ id: `${player}:theme:${badge.theme}`, type: 'theme', title: `${REACTORS[badge.theme].name} unlocked`, at: badge.unlocked_at });
    }
    for (const rank of identity?.rank_history ?? []) items.push({ id: `${player}:rank:${rank.rank}`, type: 'rank', title: `Rank reached: ${rank.rank}`, at: rank.reached_at });
    for (const match of identity?.matches ?? []) if (match.status !== 'pending') {
      items.push({ id: `${player}:result:${match.title}:${match.started_at}`, type: 'result', title: `${match.title} result ${match.status}`, at: match.reviewed_at ?? match.started_at });
    }
    for (const invite of squad?.invites ?? []) items.push({ id: `${player}:invite:${invite.token}`, type: 'squad', title: `Invitation from ${invite.squad}`, at: invite.created_at });
    if (reminders && now) for (const match of entries) {
      const starts = match.starts ? Date.parse(match.starts) : 0;
      const remaining = starts - now;
      if (remaining > 0 && remaining <= 30 * 60 * 1000 && !match.cancelled && match.status === 'approved') {
        items.push({ id: `${player}:reminder:${match.id}:${starts}`, type: 'match', title: `${match.title} starts at ${formatLivingDate(match.starts!)}`, at: new Date(starts - 30 * 60 * 1000).toISOString() });
      }
    }
  }

  const visible = items.filter(item => !muted.has(item.type)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const isUnread = (item: Notification) => item.host ? unreadHost.has(item.host) : !read.has(item.id);
  function mark(items: Notification[]) {
    for (const item of items) {
      if (item.host && unreadHost.has(item.host)) markHost(item.host);
      else read.add(item.id);
    }
    saveRead(JSON.stringify([...read].slice(-500)));
  }
  function toggle(type: Notification['type']) {
    if (muted.has(type)) muted.delete(type); else muted.add(type);
    saveMuted(JSON.stringify([...muted]));
  }
  return { items: visible, unread: visible.filter(isUnread).length, isUnread, mark, muted, toggle };
}

export function NotificationCenter({ feed }: { feed: ReturnType<typeof useLivingNotifications> }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const items = unreadOnly ? feed.items.filter(feed.isUnread) : feed.items;
  return <section className="panel living-panel" data-verse-target="notifications" tabIndex={-1}>
    <div className="living-heading"><h2>Notification center</h2><span className="living-match-status">{feed.unread} unread</span></div>
    <div className="living-actions">
      <button className="outline" type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}>Unread only</button>
      <button className="outline" type="button" disabled={!feed.unread} onClick={() => feed.mark(feed.items)}>Mark all as read</button>
    </div>
    <details><summary>Notification preferences</summary><div className="living-grid">{Object.entries(categories).map(([key, title]) => <label key={key} className="living-check">
      <input type="checkbox" checked={!feed.muted.has(key as Notification['type'])} onChange={() => feed.toggle(key as Notification['type'])} /> {title}
    </label>)}</div></details>
    {items.length ? <ul className="living-list">{items.slice(0, 50).map(item => <li key={item.id} data-unread={feed.isUnread(item)}>
      <b>{item.title}</b><time dateTime={item.at}>{formatLivingDate(item.at)}</time>
      {feed.isUnread(item) && <button className="outline" type="button" onClick={() => feed.mark([item])}>Mark as read</button>}
    </li>)}</ul> : <p>No notifications to show.</p>}
  </section>;
}
