import type { PortalRegistration, portalMatches } from '../portal-matches';
import type { AccountData, PublicData } from '../use-portal-data';
import type { GuidanceTarget } from '../verse-effects/guidance';
import type { VerseAction, VerseData, VerseEntry } from './engine';

export function versePortalData({ signedIn, loaded, available, publicData, account, catalog, registrations, unread }: {
  signedIn: boolean | undefined;
  loaded: boolean;
  available: VerseData['available'];
  publicData: PublicData;
  account: AccountData | null;
  catalog: ReturnType<typeof portalMatches>;
  registrations: PortalRegistration[];
  unread: number;
}): VerseData {
  const freeMatches = catalog.filter(match => match.open && !match.full && match.cash === 0 && match.cost === 0)
    .map(({ title, starts }) => ({ title, starts }));
  const entries: VerseEntry[] = registrations.map(({ id, title, status, slot, cancelled, room }) => ({
    id, title, status, slot, cancelled, roomReleased: status === 'approved' && !!room,
    starts: catalog.find(match => match.key === id)?.starts,
  }));
  return { signedIn, loaded, available, freeMatches, unread,
    scores: publicData.scores.map(({ player_name, points }) => ({ player_name, points })),
    updates: publicData.news.slice(0, 1).map(({ title, created_at }) => ({ title, created_at })),
    player: account ? { balance: account.balance, profile: account.profile, entries, available: account.available } : null,
  };
}

export function verseActionPreview(action: VerseAction): GuidanceTarget {
  switch (action.kind) {
    case 'graphics': case 'preset': case 'night': case 'replay': return 'graphics';
    case 'wallet': return 'balance';
    case 'profile': return 'nav-profile';
    case 'free': return 'nav-tournaments';
    case 'lobby': return 'nav-lobby';
    case 'section': return action.section === 'hall' ? 'nav-leaderboard' : action.section === 'calendar' ? 'nav-tournaments' : action.section === 'notifications' ? 'nav-updates' : 'nav-profile';
    case 'tab': return `nav-${action.tab}`;
  }
}
