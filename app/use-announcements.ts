import { useEffect, useMemo, useState } from 'react';
import type { Announcement } from './portal-data';

const LEGACY_KEY = 'bv-community-news-read';
type History = { key: string; ids: Set<string>; legacy: number };

function readHistory(key: string): History {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    const ids = new Set(Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []);
    return { key, ids, legacy: Number(localStorage.getItem(LEGACY_KEY)) || 0 };
  } catch {
    return { key, ids: new Set(), legacy: 0 };
  }
}

export function useAnnouncements(news: Announcement[], player: string | null) {
  const key = 'bv-announcements-read:' + (player ?? 'visitor');
  const [history, setHistory] = useState<History | null>(null);

  useEffect(() => {
    const sync = () => setHistory(readHistory(key));
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === key || event.key === LEGACY_KEY) sync();
    };
    sync();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const unread = useMemo(() => history?.key === key
    ? news.filter(item => !history.ids.has(item.id) && Date.parse(item.created_at) > history.legacy)
    : [], [history, key, news]);

  function markRead(id: string) {
    const next = readHistory(key);
    if (history?.key === key) for (const seen of history.ids) next.ids.add(seen);
    next.ids.add(id);
    try { localStorage.setItem(key, JSON.stringify([...next.ids])); } catch {}
    setHistory(next);
  }

  return { unread, markRead };
}
