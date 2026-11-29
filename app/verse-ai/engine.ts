import type { PlayerProfile } from '../portal-data';
import type { PortalTab } from '../verse-effects/player-guidance';
import type { Quality } from '../verse-effects/quality';
import { REACTORS, type Identity } from '../living/identity';
import type { SquadState } from '../living/community-data';

export type VerseAction =
  | { kind: 'tab'; tab: PortalTab }
  | { kind: 'free' | 'profile' | 'wallet' | 'graphics' | 'replay' | 'night' }
  | { kind: 'preset'; preset: Quality }
  | { kind: 'section'; section: 'identity' | 'achievements' | 'reactors' | 'hall' | 'squad' | 'calendar' | 'notifications' }
  | { kind: 'lobby'; entry?: string; detail?: 'slot' | 'room' };

export type VerseReply = { text: string; action?: VerseAction; speech?: string; narration?: string; error?: boolean };
type Destination = 'nextMatch' | 'freeMatches' | 'rank' | 'balance' | 'profile' | 'uid' | 'updates' |
  'slot' | 'room' | 'registerFree' | 'graphics' | 'leaderboard' | 'tournaments' | 'lobby' | 'home' | 'unknown';

export type VerseData = {
  // undefined indicates that the portal is still checking authentication.
  signedIn: boolean | undefined;
  loaded: boolean;
  available: { schedule: boolean; catalog: boolean; scores: boolean; news: boolean };
  freeMatches: { title: string; starts: string }[];
  scores: { player_name: string; points: number }[];
  updates: { title: string; created_at: string }[];
  unread: number;
  replayAvailable?: boolean;
  identity?: Identity | null;
  squad?: Pick<SquadState, 'squad'> | null;
  player: {
    profile: PlayerProfile | null;
    balance: number | null;
    entries: VerseEntry[];
    available: { registrations: boolean; rooms: boolean; profile: boolean };
  } | null;
};

export type VerseEntry = {
  id: string;
  title: string;
  starts?: string;
  status: string;
  cancelled: boolean;
  slot: number | null;
  roomReleased: boolean;
};

const destinations: [Destination, RegExp][] = [
  ['graphics', /\b(graphics?|effects quality|performance mode|reduced motion|fps|frame rate)\b/],
  ['room', /\b(room|passwords?|credentials?|lobby code)\b/],
  ['uid', /\b(uid|free fire id|player id|game id)\b/],
  ['balance', /\b(balance|wallet|coins?)\b(?!\s*[- ]?free)|\bbv\b.*\b(have|left)\b/],
  ['rank', /\b(my|i)\b.*\b(rank(?:ing)?|position|place|standing|points|leaderboard)\b|\brank me\b|\bwhere (do|am) i (stand|rank|placed)\b/],
  ['slot', /\b(slot|seat|spot)\b/],
  ['nextMatch', /\b(next|upcoming|scheduled|when|what time)\b.*\b(match|game|tournament|scrim)\b|\bmatch schedule\b/],
  ['registerFree', /\b(register|registration|join|enter|sign up|enroll)\b.*\b(free|zero.cost|no.cost)\b|\b(free|zero.cost|no.cost)\b.*\b(registration|register|join|enter)\b/],
  ['freeMatches', /\b(free(?: to (?:join|play|enter))?|zero[ -]?(?:cost|entry)|no[ -]?(?:cost|fee))\b.*\b(tournaments?|matches?|games?|events?)\b|\b(tournaments?|matches?|events?)\b.*\b(free|zero[ -]?(?:cost|entry)|no[ -]?(?:cost|fee))\b/],
  ['updates', /\b(updates?|announcements?|news|host (?:posted|said|messages?))\b/],
  ['profile', /\b(profile|nickname|account setup|sign in|log in)\b/],
  ['leaderboard', /\b(leaderboard|rankings?|standings|top players?|scores?)\b/],
  ['lobby', /\b(lobby|my (?:entries|registrations))\b/],
  ['tournaments', /\b(tournaments?|matches|events|schedule)\b/],
  ['home', /^(?:please )?(?:(?:show|take|bring) me |(?:go|back) to |open )?(?:the )?home(?:page| page| tab)?(?: please)?$/],
];

// A future server-side classifier can return an allowlisted intent here. Keep data and actions with this resolver.
function normalize(question: string) {
  return question.normalize('NFKC').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:hey )?verse(?: ai)?\s+/, '');
}

export function recognizeVerseIntent(question: string): Destination {
  const query = normalize(question);
  return destinations.find(([, pattern]) => pattern.test(query))?.[0] ?? 'unknown';
}

const tab = (name: PortalTab): VerseAction => ({ kind: 'tab', tab: name });
const free: VerseAction = { kind: 'free' };
const lobby: VerseAction = { kind: 'lobby' };
const stamp = (date: string) => new Date(date).toLocaleString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function spoken(text: string, action?: VerseAction, speech = text): VerseReply {
  return { text, action, speech };
}

function unavailable(subject: string, loaded: boolean, action: VerseAction): VerseReply {
  return loaded
    ? { text: `${subject} is temporarily unavailable. Try again in a moment.`, action, error: true }
    : { text: `${subject} is still loading. Try again in a moment.`, action };
}

function ownPlayer(data: VerseData): NonNullable<VerseData['player']> | VerseReply {
  if (data.signedIn === undefined) return { text: 'I’m checking whether you’re signed in. Try again in a moment.' };
  if (!data.signedIn) return { text: 'Sign in to see your player information.', action: tab('profile') };
  return data.player ?? { text: 'Your player information is still loading. Try again in a moment.' };
}

function orderedEntries(entries: VerseEntry[], now: number) {
  const date = (entry: VerseEntry) => entry.starts ? Date.parse(entry.starts) || 0 : 0;
  return entries.filter(entry => entry.status === 'approved' && !entry.cancelled).sort((a, b) => {
    const first = date(a), second = date(b);
    if (first > now && second > now) return first - second;
    if (first > now || second > now) return first > now ? -1 : 1;
    return second - first;
  });
}

export function replyForVerseIntent(intent: Destination, data: VerseData, now = Date.now()): VerseReply {
  switch (intent) {
    case 'graphics': return spoken('Open Graphics quality to choose Auto, MAX, Extreme, High, Low, or Off. Reduced motion uses static graphics.', { kind: 'graphics' });
    case 'leaderboard': return spoken('The Leaderboard shows the rankings published by the host.', tab('leaderboard'));
    case 'home': return spoken('Home has the tournament overview and the VERSE AI reactor.', tab('home'));
    case 'lobby': return spoken('My Lobby is where you can view your registrations, slots, and released room details.', lobby);
    case 'tournaments': return spoken('Open Tournaments to browse the match catalog.', tab('tournaments'));
    case 'registerFree': return spoken('Open zero-cost tournaments and choose an open match. Sign in, fill in your player name and Free Fire UID, and use Confirm join tournament when you’re ready. Then open My Lobby to select an available slot.', free);
    case 'freeMatches': {
      if (!data.available.catalog) return unavailable('The zero-cost catalog', data.loaded, free);
      const matches = data.freeMatches.filter(match => Date.parse(match.starts) > now)
        .sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts));
      if (!matches.length) return spoken('There are no open zero-cost tournaments with space right now.', free);
      const summary = `${matches.length} open zero-cost ${matches.length === 1 ? 'tournament has' : 'tournaments have'} space.`;
      const list = matches.slice(0, 3).map(match => `${match.title} · ${stamp(match.starts)}`).join('\n');
      return spoken(`${summary}\n${list}`, free, `${summary} Open Tournaments to see the details.`);
    }
    case 'updates': {
      const action = tab('updates');
      if (!data.available.news) return unavailable('The host update feed', data.loaded, action);
      const latest = data.updates[0];
      if (!latest) return spoken('The host hasn’t posted any updates yet.', action);
      const summary = data.unread ? `You have ${data.unread} unread host ${data.unread === 1 ? 'update' : 'updates'}.` : 'You’re caught up on host updates.';
      return spoken(`${summary}\nLatest: ${latest.title} · ${stamp(latest.created_at)}`, action, 'The host has posted updates. Open Updates to read them.');
    }
    case 'unknown': return { text: 'Try asking about tournaments, the leaderboard, host updates, your player account, or graphics quality.', error: true };
  }

  const player = ownPlayer(data);
  if ('text' in player) return player;
  if (intent === 'balance') {
    const action: VerseAction = { kind: 'wallet' };
    return player.balance === null ? unavailable('Your BV balance', true, action) :
      { text: `Your balance is ${player.balance.toLocaleString()} BV ${player.balance === 1 ? 'Coin' : 'Coins'}.`, action };
  }

  if (intent === 'uid' || intent === 'profile' || intent === 'rank') {
    const action: VerseAction = { kind: 'profile' };
    if (!player.available.profile) return unavailable('Your saved player profile', true, action);
    const name = player.profile?.nickname?.trim();
    const uid = player.profile?.game_uid?.trim();
    if (intent === 'uid') return { text: uid ? `Your saved Free Fire UID is ${uid}.` : 'Your profile has no saved Free Fire UID.', action };
    if (intent === 'profile') {
      const missing = [!name && 'player name', !uid && 'Free Fire UID'].filter(Boolean).join(' and ');
      return { text: missing ? `Your saved profile still needs your ${missing}.` : 'Your saved profile has a player name and Free Fire UID. Team name is optional.', action };
    }
    const rankings = tab('leaderboard');
    if (!data.available.scores) return unavailable('The leaderboard', data.loaded, rankings);
    if (!name) return { text: 'Save your in-game name in Profile so I can look for it on the leaderboard.', action };
    const matching = data.scores.map((score, index) => ({ score, rank: index + 1 }))
      .filter(({ score }) => score.player_name.trim().toLowerCase() === name.toLowerCase());
    if (matching.length !== 1) return { text: matching.length ? 'Multiple leaderboard rows match your saved name. The host publishes rankings by display name, so I can’t identify your row.' : 'There is no published leaderboard row matching your saved name.', action: rankings };
    const [{ score, rank }] = matching;
    return { text: `The published row matching your saved name is #${rank} with ${score.points} points. The leaderboard matches by display name.`, action: rankings };
  }

  if (!player.available.registrations) return unavailable('Your registrations', true, lobby);
  const entries = orderedEntries(player.entries, now);
  if (intent === 'nextMatch') {
    if (!data.available.schedule) return unavailable('The match schedule', data.loaded, lobby);
    const upcoming = entries.find(entry => entry.starts && Date.parse(entry.starts) > now);
    if (!upcoming?.starts) return { text: 'My Lobby has no approved upcoming match on the published schedule.', action: lobby };
    const slot = upcoming.slot === null ? ' No slot is confirmed yet.' : ` Your confirmed slot is ${upcoming.slot}.`;
    return { text: `Your next match is ${upcoming.title} on ${stamp(upcoming.starts)}.${slot}`, action: { kind: 'lobby', entry: upcoming.id, detail: 'slot' } };
  }
  if (intent === 'slot') {
    const entry = entries.find(item => item.slot !== null);
    if (entry) return { text: `Your confirmed slot for ${entry.title} is ${entry.slot}.`, action: { kind: 'lobby', entry: entry.id, detail: 'slot' } };
    return { text: 'You have no confirmed slot. Check My Lobby for an approved match and available seats.', action: { kind: 'lobby', entry: entries[0]?.id, detail: 'slot' } };
  }
  if (!player.available.rooms) return unavailable('Your room details', true, lobby);
  const released = entries.find(entry => entry.roomReleased);
  return released
    ? { text: `The host has released room details for ${released.title}. Open its registration in My Lobby to view them.`, action: { kind: 'lobby', entry: released.id, detail: 'room' } }
    : { text: 'There are no released room details for your approved registrations. Check My Lobby for host updates.', action: { kind: 'lobby', entry: entries[0]?.id, detail: 'room' } };
}

export function answerVerseQuestion(question: string, data: VerseData): VerseReply {
  const query = normalize(question);
  const preset = query.match(/^(?:(?:please |can you )?)(?:activate|set|switch to|enable|use)\s+(?:(?:the )?graphics(?: quality)?(?: to)? )?(auto|max|extreme|high|low|off)(?: graphics| mode)?(?: please)?$/)?.[1] as Quality | undefined;
  if (preset) return spoken(`Apply ${preset.toUpperCase()} in Graphics quality.`, { kind: 'preset', preset });
  if (/\b(?:replay|watch|play)\b.*\b(?:intro|cinematic|startup)\b/.test(query)) {
    return data.replayAvailable ? spoken('Replay the original BATTLE_VERSE startup cinematic.', { kind: 'replay' })
      : { text: 'Cinematic replay needs an active WebGL graphics preset and motion effects.', action: { kind: 'graphics' } };
  }
  if (/\b(?:night|dim|calm) mode\b/.test(query)) return spoken('Night mode uses a dimmer, calmer reactor.', { kind: 'night' });
  if (/\b(?:hall of fame|public champions)\b/.test(query)) return spoken('The Hall of Fame showcases verified records shared by players.', { kind: 'section', section: 'hall' });
  if (/\b(?:calendar|match reminders?)\b/.test(query)) return spoken('The tournament calendar lists eligible matches in your local time. You can switch between day and month views and enable in-site reminders.', { kind: 'section', section: 'calendar' });
  if (/\b(?:notifications?|notification center)\b/.test(query)) return spoken('Open the Notification Center to review announcements and in-site alerts.', { kind: 'section', section: 'notifications' });
  if (/\b(?:battle briefing|brief me|mission brief)\b/.test(query)) {
    const player = ownPlayer(data);
    if ('text' in player) return player;
    const now = Date.now();
    const upcoming = orderedEntries(player.entries, now).filter(match => match.starts && Date.parse(match.starts) > now);
    const matchLine = !player.available.registrations || !data.available.schedule ? 'Your match schedule is unavailable.' : upcoming.length
      ? `Upcoming registrations: ${upcoming.slice(0, 4).map(match => `${match.title}, ${stamp(match.starts!)}${match.slot === null ? ', slot pending' : `, slot ${match.slot}`}`).join('; ')}.`
      : 'You have no approved upcoming registrations.';
    const identity = data.identity;
    const recent = identity?.matches.filter(match => match.status === 'verified').slice(0, 3) ?? [];
    const unlocks = identity?.achievements.filter(badge => badge.unlocked_at && now - Date.parse(badge.unlocked_at) < 604800000).map(badge => badge.title) ?? [];
    const briefing = ['Battle briefing', matchLine,
      identity ? `${identity.rank}, level ${identity.level}, ${identity.xp} XP.` : 'Verified progression is unavailable.',
      recent.length ? `Recent verified results: ${recent.map(match => `${match.title}, ${match.won ? 'victory' : 'completed'}, ${match.eliminations} eliminations`).join('; ')}.` : 'No recent verified results are available.',
      data.available.news ? `${data.unread} unread host ${data.unread === 1 ? 'update' : 'updates'}.` : 'Host updates are unavailable.',
      unlocks.length ? `Recent unlocks: ${unlocks.join(', ')}.` : 'No recent unlocks are available.',
      data.squad?.squad ? `Squad: ${data.squad.squad.name}, ${data.squad.squad.members.length} members.` : data.squad ? 'You are not in a squad.' : 'Squad information is unavailable.',
      data.available.catalog ? `${data.freeMatches.filter(match => Date.parse(match.starts) > now).length} open zero-cost matches.` : 'The zero-cost catalog is unavailable.'];
    return { text: briefing.join('\n'), action: lobby,
      narration: `Battle briefing. ${upcoming.length} approved upcoming registrations. ${identity ? `${recent.length} recent verified results.` : 'Verified progression is unavailable.'} ${data.available.news ? `${data.unread} unread host updates.` : 'Host updates are unavailable.'} View the briefing on screen for account details.` };
  }
  if (/\b(?:squad|team headquarters)\b/.test(query) && !/\b(?:free|tournament|register|next match)\b/.test(query)) {
    const player = ownPlayer(data);
    if ('text' in player) return player;
    const squad = data.squad?.squad;
    return { text: squad ? `You are a ${squad.role} of ${squad.name}. Your squad has ${squad.members.length} members and ${squad.activity.wins} verified team wins.`
      : data.squad ? 'You are not in a squad. Squad Headquarters is where you create a squad or review invitations.' : 'Squad information is unavailable.', action: { kind: 'section', section: 'squad' } };
  }
  const section = /\b(?:achievements?|badges?)\b/.test(query) ? 'achievements'
    : /\b(?:reactor themes?|reactor customization|reactor core)\b/.test(query) ? 'reactors' : 'identity';
  const won = /\b(?:matches|games) (?:have i )?won\b|\b(?:my wins|my victories|how many wins)\b/.test(query);
  const completed = /\b(?:matches|games) (?:have i )?(?:completed|played)\b|\bmy (?:match history|matches played)\b/.test(query);
  if (section !== 'identity' || won || completed || /\b(?:xp|level|next rank|rank progress|battle rank|identity card)\b/.test(query)) {
    const player = ownPlayer(data);
    if ('text' in player) return player;
    const action: VerseAction = { kind: 'section', section };
    const identity = data.identity;
    if (!identity) return { text: 'Your verified progression is unavailable.', action };
    if (won) return { text: `You have ${identity.wins} verified match wins.`, action };
    if (completed) return { text: `You have ${identity.match_count} verified completed matches.`, action };
    if (section === 'achievements') {
      const unlocked = identity.achievements.filter(badge => badge.unlocked_at).map(badge => badge.title);
      return { text: unlocked.length ? `Unlocked achievements: ${unlocked.join(', ')}.` : 'You have no verified achievement unlocks yet.', action };
    }
    if (section === 'reactors') {
      const unlocked = identity.achievements.filter(badge => badge.unlocked_at && badge.theme).map(badge => REACTORS[badge.theme!].name);
      return { text: `Unlocked reactor themes: ${['Thunder Core', ...unlocked].join(', ')}. Equipped: ${REACTORS[identity.reactor].name}.`, action };
    }
    const next = identity.next_rank;
    return { text: `You’re ${identity.rank}, level ${identity.level}, with ${identity.xp.toLocaleString()} XP.${next ? ` You need ${(next.xp - identity.xp).toLocaleString()} more XP for ${next.name}.` : ' You’ve reached the highest rank.'}`, action };
  }
  return replyForVerseIntent(recognizeVerseIntent(question), data);
}
