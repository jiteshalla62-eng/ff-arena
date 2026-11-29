'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { coinLabel, confirmFreeJoin } from '@/lib/bv-coins';
import { supabase } from '@/lib/supabase';
import BvWallet from './components/bv-wallet';
import FreeSlotPicker, { type SlotAction } from './components/free-slot-picker';
import { saveCommunityProfile, type PlayerProfile } from './portal-data';
import { useAnnouncements } from './use-announcements';
import { usePortalData } from './use-portal-data';
import { portalMatches, portalRegistrations, type PortalRegistration } from './portal-matches';
import VerseExperience from './verse-effects/experience';
import { SlotShockwave, type GuidanceTarget } from './verse-effects/guidance';
import { playerGuidance, type PortalTab } from './verse-effects/player-guidance';
import type { VerseAction } from './verse-ai/engine';
import { verseActionPreview, versePortalData } from './verse-ai/portal';
import { HallOfFame, IdentityPanel } from './living/identity-panel';
import { BADGES, RANKS, type Identity, type ReactorTheme } from './living/identity';
import { useIdentity } from './living/use-identity';
import { CommandCenter, MatchCalendar } from './living/match-center';
import { useMatchCommand } from './living/matches';
import { useLocalPreference } from './use-local-preference';
import { useSquad } from './living/community-data';
import { PlayerResultForm, SquadPanel } from './living/community-panel';
import { NotificationCenter, useLivingNotifications } from './living/notifications';
import './portal.css';

const tabs: { id: PortalTab; label: string }[] = [
  { id: 'home', label: 'Home' }, { id: 'tournaments', label: 'Tournaments' },
  { id: 'leaderboard', label: 'Leaderboard' }, { id: 'updates', label: 'Updates' },
  { id: 'profile', label: 'Profile' }, { id: 'lobby', label: 'My Lobby' },
];

const initialProfile: PlayerProfile = { nickname: '', team: '', game_uid: '' };
const stamp = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const messageOf = (error: unknown, fallback: string) => error && typeof error === 'object' && 'message' in error
  ? String(error.message) : fallback;

function PlayerFields({ profile, update, guided, paid = false, requireUid = true }: {
  profile: PlayerProfile;
  update: (profile: PlayerProfile) => void;
  guided?: boolean;
  paid?: boolean;
  requireUid?: boolean;
}) {
  return <div className="portal-player-fields">
    <label>In-game / player name
      <input value={profile.nickname} maxLength={paid ? undefined : 80} autoComplete="nickname" required
        data-verse-target={guided ? 'name' : undefined}
        onChange={e => update({ ...profile, nickname: e.target.value })} placeholder="Your player name" />
    </label>
    <label>Free Fire UID
      <input value={profile.game_uid} maxLength={paid ? undefined : 32} required={requireUid} data-verse-target={guided ? 'uid' : undefined}
        onChange={e => update({ ...profile, game_uid: e.target.value })} placeholder="Your game UID" />
    </label>
    <label>Team name (optional)
      <input value={profile.team} maxLength={paid ? undefined : 80}
        onChange={e => update({ ...profile, team: e.target.value })} placeholder="Your squad name" />
    </label>
  </div>;
}

export default function Home() {
  const router = useRouter();
  const { user, account, publicData, publicAvailable, loaded, latency, error, refresh, patchAccount } = usePortalData();
  const { tournaments, scores, news } = publicData;
  const playerId = user?.id ?? null;
  const { identity, identityLoaded, saveIdentity, reloadIdentity } = useIdentity(playerId);
  const { squadState, squadLoaded, refreshSquad } = useSquad(playerId);
  const { commands, commandAvailable } = useMatchCommand();
  const [reminders, setReminders] = useLocalPreference(`bv2-reminders:${playerId ?? 'guest'}`, 'off');
  const balance = account?.balance ?? null;
  const [tab, setTab] = useState<PortalTab>('home');
  const [graphicsHost, setGraphicsHost] = useState<HTMLDivElement | null>(null);
  const [profile, setProfile] = useState(initialProfile);
  const [selected, setSelected] = useState('');
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [zeroOnly, setZeroOnly] = useState(false);
  const [mode, setMode] = useState('Squad');
  const [slot, setSlot] = useState<PortalRegistration | null>(null);
  const [slotAction, setSlotAction] = useState<SlotAction>(null);
  const [expandedNews, setExpandedNews] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [success, setSuccess] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const initializedProfile = useRef<string | null>(null);
  const walletRequested = useRef(false);
  const announced = useRef(new Set<string>());
  const [announcementPulse, setAnnouncementPulse] = useState('');
  const [balancePulse, setBalancePulse] = useState(false);
  const [assistantPreview, setAssistantPreview] = useState<VerseAction | null>(null);
  const [assistantDestination, setAssistantDestination] = useState<VerseAction | null>(null);
  const [themePreview, setThemePreview] = useState<ReactorTheme | null>(null);
  const [celebration, setCelebration] = useState<{ title: string; mark: string; kind: 'rank' | 'achievement' } | null>(null);
  const [victoryPulse, setVictoryPulse] = useState('');
  const previousIdentity = useRef<Identity | null>(null);
  const focusedDestination = useRef<VerseAction | null>(null);
  const { unread, markRead } = useAnnouncements(news, playerId);
  const lowBalance = balance !== null && balance < 10;

  useEffect(() => {
    function sync() {
      const hash = window.location.hash.slice(1);
      const invite = hash.startsWith('squad-invite=');
      const next = hash === 'matches' || hash === 'register' ? 'tournaments' : hash === 'account' || hash === 'wallet' || invite ? 'profile' :
        tabs.find(tab => tab.id === hash)?.id ?? 'home';
      setTab(next);
      setAssistantPreview(null);
      setAssistantDestination(invite ? { kind: 'section', section: 'squad' } : null);
      if (hash === 'register') setRegistrationOpen(true);
      walletRequested.current = hash === 'wallet';
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  useEffect(() => {
    initializedProfile.current = null;
    setProfile(initialProfile);
    setSlot(null);
    setSlotAction(null);
    setPassword('');
    setExpandedNews(null);
    setAssistantPreview(null);
    setAssistantDestination(null);
    setThemePreview(null);
    setCelebration(null);
    setVictoryPulse('');
    previousIdentity.current = null;
  }, [playerId]);

  useEffect(() => {
    if (!identity) return;
    const before = previousIdentity.current;
    previousIdentity.current = identity;
    if (!before) return;
    if (identity.wins > before.wins) setVictoryPulse(`${identity.public_code}:${identity.wins}`);
    const unlocked = identity.achievements.find(item => item.unlocked_at && !before.achievements.find(old => old.id === item.id)?.unlocked_at);
    if (identity.rank !== before.rank) setCelebration({ title: identity.rank, mark: RANKS[identity.rank][0], kind: 'rank' });
    else if (unlocked) setCelebration({ title: unlocked.title, mark: BADGES[unlocked.id], kind: 'achievement' });
  }, [identity]);

  useEffect(() => {
    if (!themePreview) return;
    const timer = window.setTimeout(() => setThemePreview(null), 6500);
    return () => window.clearTimeout(timer);
  }, [themePreview]);

  useEffect(() => {
    if (!celebration) return;
    const timer = window.setTimeout(() => setCelebration(null), 5500);
    return () => window.clearTimeout(timer);
  }, [celebration]);

  useEffect(() => {
    if (!account || !user || initializedProfile.current === account.player) return;
    initializedProfile.current = account.player;
    setProfile({
      nickname: account.profile?.nickname ?? String(user.user_metadata.display_name ?? ''),
      team: account.profile?.team ?? '', game_uid: String(account.profile?.game_uid ?? ''),
    });
  }, [account, user]);

  useEffect(() => {
    if (tab !== 'profile' || !user || !walletRequested.current) return;
    walletRequested.current = false;
    document.getElementById('wallet')?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [tab, user]);

  useEffect(() => {
    const fresh = unread.filter(item => !announced.current.has(item.id));
    if (!fresh.length) return;
    for (const item of fresh) announced.current.add(item.id);
    setAnnouncementPulse((fresh.find(item => item.important) ?? fresh[0]).id);
  }, [unread]);

  useEffect(() => {
    if (!announcementPulse) return;
    const timer = window.setTimeout(() => setAnnouncementPulse(''), 11000);
    return () => window.clearTimeout(timer);
  }, [announcementPulse]);

  useEffect(() => {
    setBalancePulse(lowBalance);
    if (!lowBalance) return;
    const timer = window.setTimeout(() => setBalancePulse(false), 4700);
    return () => window.clearTimeout(timer);
  }, [lowBalance]);

  const catalog = portalMatches(publicData);
  const freeRegistrations = portalRegistrations(publicData, account);
  const openMatches = catalog.filter(match => match.open && !match.full);
  const zeroCost = openMatches.filter(match => match.cash === 0 && match.cost === 0);
  const current = catalog.find(match => match.key === selected);
  const existing = freeRegistrations.find(entry => entry.id === selected);
  const waiting = freeRegistrations.find(entry => entry.status === 'approved' && entry.slot === null && entry.bookable);
  const eligible = openMatches.filter(match => user && account && match.cash === 0 &&
    balance !== null && balance >= match.cost &&
    !freeRegistrations.some(entry => entry.id === match.key && (entry.status === 'approved' || entry.status === 'rejected')));
  const suggested = eligible.find(match => match.cost === 0) ?? (zeroOnly ? undefined : eligible[0]);
  const selectedEligible = !!current && eligible.includes(current);
  const needsCoins = !!current && current.cash === 0 && balance !== null && balance < current.cost;
  const validName = profile.nickname.trim().length > 0 && profile.nickname.trim().length <= 80;
  const validUid = profile.game_uid.trim().length > 0 && profile.game_uid.trim().length <= 32;
  const target = playerGuidance({
    authenticated: user === undefined ? null : !!user,
    tab, announcementPulse: unread.some(item => item.id === announcementPulse), viewingUnread: unread.length > 0,
    balancePulse, selectingSlot: !!slot, slotAction, needsSlot: !!waiting,
    selectedEligible, hasEligible: !!suggested || selectedEligible, missingName: !validName, missingUid: !validUid, loading: busy,
  });
  const upcoming = [...openMatches].sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts))[0];
  const assistantData = versePortalData({ signedIn: user === undefined ? undefined : !!user, loaded, available: publicAvailable,
    publicData, account, catalog, registrations: freeRegistrations, unread: unread.length });
  const feed = useLivingNotifications({ player: playerId, news, unread, identity, squad: squadState, entries: assistantData.player?.entries ?? [],
    reminders: reminders === 'on', markHost: markRead });
  const importantPulse = !feed.muted.has('host') && unread.some(item => item.important && item.id === announcementPulse) ? announcementPulse : '';
  const inLiveMatch = !!user && tab === 'lobby' && freeRegistrations.some(entry => entry.status === 'approved' && !entry.cancelled && entry.slot !== null && commands[entry.id]?.status === 'live');
  const progressionCatalog = catalog.filter(
    match => match.cash === 0 && match.cost === 0 &&
    Number(match.prize ?? 0) === 0
  );
  const resultMatches = tab === 'lobby' ? progressionCatalog.filter(match => !match.cancelled && Date.parse(match.starts) <= Date.now() &&
    freeRegistrations.some(entry => entry.id === match.key && entry.status === 'approved' && entry.slot !== null)) : [];
  const lobbyDestination = assistantDestination?.kind === 'lobby' ? assistantDestination : null;
  const assistantTarget: GuidanceTarget | null = assistantPreview ? verseActionPreview(assistantPreview)
    : assistantDestination?.kind === 'free' ? 'zero-cost'
    : assistantDestination?.kind === 'profile' && user ? (!validName ? 'name' : !validUid ? 'uid' : 'save-profile')
    : lobbyDestination?.entry ? 'assistant-registration'
    : assistantDestination?.kind === 'section' ? assistantDestination.section
    : assistantDestination ? verseActionPreview(assistantDestination) : null;

  useEffect(() => {
    if (!assistantDestination) { focusedDestination.current = null; return; }
    if (focusedDestination.current === assistantDestination || assistantDestination.kind === 'graphics' || !assistantTarget) return;
    const frame = window.requestAnimationFrame(() => {
      const element = document.querySelector<HTMLElement>(`[data-verse-target="${assistantTarget}"]:not(:disabled)`)
        ?? document.querySelector<HTMLElement>(`[data-verse-target="${verseActionPreview(assistantDestination)}"]`);
      if (!element) return;
      focusedDestination.current = assistantDestination;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [assistantDestination, assistantTarget]);

  useEffect(() => {
    if (!assistantDestination) return;
    const timer = window.setTimeout(() => setAssistantDestination(null), 3000);
    return () => window.clearTimeout(timer);
  }, [assistantDestination]);

  function navigate(event: MouseEvent<HTMLAnchorElement>, next: PortalTab, hash: string = next) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    setAssistantPreview(null);
    setAssistantDestination(null);
    showTab(next, hash);
  }

  function showTab(next: PortalTab, hash: string = next) {
    if (tab !== next) setNotice('');
    if (window.location.hash !== '#' + hash) window.history.pushState(null, '', '#' + hash);
    setTab(next);
  }

  function openAssistantAction(action: VerseAction) {
    setAssistantPreview(null);
    setAssistantDestination(action);
    switch (action.kind) {
      case 'tab':
        if (action.tab === 'tournaments') { setRegistrationOpen(false); setZeroOnly(false); }
        if (action.tab === 'lobby') { setSlot(null); setSlotAction(null); }
        showTab(action.tab);
        break;
      case 'free':
        setRegistrationOpen(false);
        setZeroOnly(true);
        showTab('tournaments');
        break;
      case 'profile': showTab('profile'); break;
      case 'wallet': showTab('profile', user ? 'wallet' : 'profile'); break;
      case 'section':
        if (action.section === 'calendar') { setRegistrationOpen(false); showTab('tournaments'); }
        else showTab(action.section === 'hall' ? 'leaderboard' : action.section === 'notifications' ? 'updates' : 'profile');
        break;
      case 'lobby':
        setSlot(null);
        setSlotAction(null);
        showTab('lobby');
        break;
      case 'graphics': case 'replay': case 'night': case 'preset': break;
    }
  }

  function lobbyFocus(entry: string, detail?: 'slot' | 'room') {
    const active = lobbyDestination?.entry === entry && lobbyDestination?.detail === detail;
    return active ? { 'data-verse-target': 'assistant-registration', tabIndex: -1 } : {};
  }

  function setMatch(key: string) {
    setSelected(key);
    setMode(catalog.find(match => match.key === key)?.mode ?? 'Squad');
    setNotice('');
  }

  function confirmSlot(number: number) {
    if (!playerId || !slot) return;
    patchAccount(playerId, data => slot.source === 'tournament' ? {
      ...data, free: data.free.map(entry => entry.tournament_id === slot.match ? { ...entry, slot_number: number } : entry),
    } : {
      ...data, entries: data.entries.map(entry => entry.match_id === slot.match ? { ...entry, slot_number: number } : entry),
    });
    void refresh();
  }

  async function authenticate(kind: 'signup' | 'signin' | 'google' | 'signout') {
    setBusy(true);
    setNotice('');
    try {
      const db = supabase();
      if (kind === 'signout') {
        const { error } = await db.auth.signOut();
        if (error) throw error;
        setNotice('You have been signed out.');
        return;
      }
      if (kind === 'google') {
        const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
        if (error) throw error;
        return;
      }
      const result = kind === 'signup'
        ? await db.auth.signUp({ email, password, options: { data: { display_name: displayName } } })
        : await db.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      setNotice(result.data.session ? 'You are signed in.' : 'Check your email to confirm your account, then log in.');
      if (result.data.session) await refresh();
    } catch (error) {
      setNotice(messageOf(error, 'Could not update your account.'));
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile() {
    if (!playerId) return;
    setBusy(true);
    setNotice('');
    try {
      const { error } = await saveCommunityProfile(supabase(), playerId, profile);
      if (error) throw error;
      setNotice('Profile saved.');
      setSuccess('profile-' + Date.now());
      await Promise.all([refresh(), reloadIdentity()]);
    } catch (error) {
      setNotice(messageOf(error, 'Could not save your profile.'));
    } finally {
      setBusy(false);
    }
  }

  async function register() {
    if (!user) { setNotice('Create an account or log in first.'); return; }
    if (!current || !profile.nickname.trim() || !profile.game_uid.trim()) {
      setNotice('Enter your player name, UID and tournament.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      if (current.cash === 0) {
        const result = await confirmFreeJoin({
          source: current.source, match: current.id, cost: current.cost,
          name: profile.nickname, uid: profile.game_uid, team: profile.team,
        });
        patchAccount(user.id, data => current.source === 'tournament' ? {
          ...data, balance: result.balance, free: [
            ...data.free.filter(entry => entry.tournament_id !== current.id),
            { tournament_id: current.id, status: 'approved', slot_number: result.slot_number },
          ],
        } : {
          ...data, balance: result.balance, entries: [
            ...data.entries.filter(entry => entry.match_id !== current.id),
            { id: current.id + ':' + user.id, match_id: current.id, user_id: user.id, nickname: profile.nickname,
              game_uid: profile.game_uid, status: 'approved', slot_number: result.slot_number },
          ],
        });
        setNotice(result.slot_number === null ? 'You’re registered. Select your slot to claim a seat.' : 'You’re registered and your slot is confirmed.');
        setSuccess('registration-' + Date.now());
        void refresh();
      } else {
        const { data, error } = await supabase().from('registrations').insert({
          player_id: user.id, tournament_id: current.id, player_name: profile.nickname.trim(),
          game_uid: profile.game_uid.trim(), team_name: profile.team.trim() || null, mode,
        }).select('id').single();
        if (error) throw error;
        setNotice('Registration submitted successfully.');
        router.push('/payment-info?registrationId=' + data.id);
      }
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        setNotice('You have already registered for this tournament. Check My Lobby to continue.');
        await refresh();
      } else {
        setNotice(messageOf(error, 'Registration failed.'));
      }
    } finally {
      setBusy(false);
    }
  }

  const signedOutLink = <a className="outline" href="#profile" onClick={event => navigate(event, 'profile')}>Sign in</a>;

  return (
    <main data-verse-home data-section={tab} className="bv-portal">
      <header className="portal-header" data-portal-header>
        <div className="portal-header-inner">
          <a className="brand portal-brand" href="#home" onClick={event => navigate(event, 'home')}>
            <img src="/battleverse-icon.svg" alt="" width={32} height={32} />
            <span>BATTLE_<b>VERSE</b></span>
          </a>
          <nav className="portal-nav" aria-label="Player portal">
            {tabs.map(item => <a key={item.id} href={'#' + item.id} aria-current={tab === item.id ? 'page' : undefined}
              data-verse-target={'nav-' + item.id} onClick={event => navigate(event, item.id)}>
              {item.label}
              {item.id === 'updates' && feed.unread > 0 && <span className="portal-unread" aria-label={feed.unread + ' unread notifications'}>{feed.unread}</span>}
            </a>)}
          </nav>
          <div className="portal-account-actions">
            <a className="bv-coin-pill" data-verse-target="balance" href={user ? '#wallet' : '#profile'} onClick={event => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0 && user) {
                walletRequested.current = true;
                if (tab === 'profile') {
                  document.getElementById('wallet')?.scrollIntoView({ block: 'start' });
                  walletRequested.current = false;
                }
              }
              navigate(event, 'profile', user ? 'wallet' : 'profile');
            }}>{user && balance !== null ? coinLabel(balance) : 'Player account'}</a>
            {user && <Link className="bv-coin-pill portal-add-coins" href="/add-coins">+ ADD BV COINS</Link>}
          </div>
        </div>
      </header>
      <VerseExperience target={target} assistantTarget={assistantTarget} controls={graphicsHost} assistantData={{ ...assistantData, identity, squad: squadState }}
        playerId={playerId} onPreview={setAssistantPreview} onNavigate={openAssistantAction} latency={latency} alert={importantPulse}
        theme={themePreview ?? identity?.reactor ?? 'thunder'} victory={victoryPulse} confirmation={celebration?.title}
        battle={inLiveMatch} section={tab} celebrationKind={celebration?.kind} />
      {celebration && <aside className="living-celebration" data-kind={celebration.kind} role="status">
        <span>{celebration.kind === 'rank' ? 'Rank reached' : 'Achievement unlocked'}</span>
        <strong>{celebration.mark} {celebration.title}</strong>
        <button type="button" className="outline" onClick={() => setCelebration(null)}>Skip celebration</button>
      </aside>}
      <div className="portal-shell">
        <div className="portal-quality-host" ref={setGraphicsHost} />
        {tab === 'home' ? <div key={tab} className="portal-page">
          <section className="portal-hero">
            <div className="portal-hero-copy">
              <p className="portal-kicker">FREE FIRE / COMPETITIVE SERIES</p>
              <h1>ENTER THE BATTLE.<br /><em>RULE THE VERSE.</em></h1>
              <p className="portal-hero-text">Find your squad, enter tournaments, and track your climb up the leaderboard.</p>
              <div className="portal-buttons">
                <a className="cta" href="#tournaments" onClick={event => navigate(event, 'tournaments')}>Explore tournaments</a>
                <a className="outline" href="#lobby" onClick={event => navigate(event, 'lobby')}>My Lobby</a>
              </div>
            </div>
          </section>
          {error && <div className="notice" role="status">{error}</div>}
          <section className="portal-dashboard" aria-label="Player dashboard">
            <a href="#tournaments" onClick={event => navigate(event, 'tournaments')} className="portal-dash-card">
              <span className="portal-kicker">NEXT TOURNAMENT</span>
              <strong>{upcoming?.title ?? (loaded ? 'No open tournaments' : 'Loading tournaments…')}</strong>
              <span>{upcoming ? stamp(upcoming.starts) + ' · ' + upcoming.mode : 'Browse the tournament catalog'}</span>
            </a>
            <a href="#lobby" onClick={event => navigate(event, 'lobby')} className="portal-dash-card">
              <span className="portal-kicker">MY LOBBY</span>
              <strong>{user ? (waiting ? 'Slot selection available' : (freeRegistrations.length + (account?.paid.length ?? 0)) + ' registrations') : 'Your match activity'}</strong>
              <span>{user ? 'Manage registrations and room details' : 'Sign in to see your registrations and slots'}</span>
            </a>
            <a href="#updates" onClick={event => navigate(event, 'updates')} className="portal-dash-card">
              <span className="portal-kicker">HOST UPDATES</span>
              <strong>{news[0]?.title ?? (loaded ? 'No announcements yet' : 'Loading updates…')}</strong>
              <span>{unread.length ? unread.length + ' unread' : 'View announcements'}</span>
            </a>
          </section>
        </div> : <div key={tab} className="portal-page portal-section">
          <div className="portal-section-head">
            <h1>{tab === 'tournaments' ? (registrationOpen ? 'Registration' : 'Tournaments') :
              tab === 'leaderboard' ? 'Leaderboard' : tab === 'updates' ? 'Host Updates' : tab === 'profile' ? 'Player Profile' : 'My Lobby'}</h1>
            {tab === 'tournaments' && registrationOpen && <button type="button" className="outline"
              data-verse-target={!selectedEligible && suggested ? 'free-match' : undefined} onClick={() => {
              setRegistrationOpen(false);
              setMatch('');
            }}>Back to tournaments</button>}
            {tab === 'lobby' && slot && <button type="button" className="outline" onClick={() => {
              setSlot(null);
              setSlotAction(null);
            }}>Back to registrations</button>}
          </div>
          {error && <div className="notice" role="status">{error}</div>}
          {notice && <div className="notice verse-confirmed-slot" role="status">
            {notice}
            <SlotShockwave pulse={success && (notice === 'Profile saved.' || notice.startsWith('You’re registered')) ? success : ''} />
          </div>}


          {tab === 'tournaments' && (registrationOpen ? <form className="panel portal-form" id="register" onSubmit={event => { event.preventDefault(); void register(); }}>
            <label>Tournament
              <select value={selected} onChange={event => setMatch(event.target.value)} required>
                <option value="">Select a tournament</option>
                {catalog.map(match => <option key={match.key} value={match.key}>
                  {match.title} · {match.cash ? '₹' + match.cash : coinLabel(match.cost)}
                </option>)}
              </select>
            </label>
            {current && <div className="portal-match-summary">
              <h2>{current.title}</h2>
              <p>{current.mode} · {stamp(current.starts)}{current.map ? ' · ' + current.map : ''}</p>
              {current.description && <p>{current.description}</p>}
            </div>}
            <PlayerFields profile={profile} update={setProfile} guided={selectedEligible} paid={!!current?.cash} />
            <label>Mode<select value={mode} disabled={!!current && current.cash === 0} onChange={event => setMode(event.target.value)}>
              <option>Solo</option><option>Duo</option><option>Squad</option>
            </select></label>
            {current?.cash === 0 ? <div className="bv-join-panel">
              <p><b>Tournament</b> · {coinLabel(current.cost)} to join</p>
              {current.cancelled ? <p>This match was cancelled.</p> : existing?.status === 'approved' ? (
                <a className="cta full" href="#lobby" onClick={event => navigate(event, 'lobby')}>
                  {existing.slot === null ? 'Open My Lobby to select your slot' : 'View your slot ' + existing.slot}
                </a>
              ) : <>
                {user ? <button className="cta full" data-verse-target="join" disabled={busy || needsCoins || !current.open || current.full ||
                  existing?.status === 'rejected' || !validName || !validUid || (balance === null && current.cost > 0)}>
                  {busy ? 'Joining…' : 'Confirm join tournament'}
                </button> : signedOutLink}
                {existing?.status === 'rejected' ? <p>Registration declined.</p> :
                  !current.open || current.full ? <p>Registration is closed or the tournament is full.</p> :
                  needsCoins ? <p>Your balance is {coinLabel(balance ?? 0)}.</p> : <p>Choose your slot after joining.</p>}
              </>}
            </div> : <>
              {user ? <button className="cta full" disabled={busy || !current}>{busy ? 'Please wait…' : 'Submit registration'}</button> : signedOutLink}
              <p className="hint">Registration requests are subject to host approval.</p>
            </>}
          </form> : <section aria-label="Tournament catalog">
            <div className="portal-catalog-tools">
              <button type="button" className="outline" data-verse-target="zero-cost" aria-pressed={zeroOnly} onClick={() => setZeroOnly(!zeroOnly)}>
                Zero-cost matches <span>{zeroCost.length}</span>
              </button>
              {lowBalance && <p>{coinLabel(balance ?? 0)} available. {zeroCost.length > 0 ? 'You can enter a zero-cost match.' : 'There are no open zero-cost matches.'}</p>}
            </div>
            <div className="portal-grid">
              {(zeroOnly ? zeroCost : catalog).map(match => <article className="match portal-match" key={match.key}>
                <div className="match-top">
                  <span className="tag">{match.mode}{match.source === 'community' ? ' / Community' : ''}</span>
                  <span className={match.cancelled ? 'bv-occupied' : 'open'}>{match.cancelled ? 'Cancelled' : match.full ? 'Full' : match.open ? 'Open' : 'Closed'}</span>
                </div>
                <h2>{match.title}</h2>
                <p className="muted">{stamp(match.starts)}{match.map ? ' · ' + match.map : ''}</p>
                {match.description && <p>{match.description}</p>}
                <div className="match-numbers">
                  <div><small>ENTRY</small><b>{match.cash ? '₹' + match.cash : match.cost ? coinLabel(match.cost) : 'Free'}</b></div>
                  {match.prize !== null && <div><small>PRIZE POOL</small><b>₹{match.prize}</b></div>}
                  <div><small>SLOTS</small><b>{match.occupied}/{match.slots}</b></div>
                </div>
                <button type="button" className="outline" data-verse-target={suggested?.key === match.key ? 'free-match' : undefined}
                  onClick={() => {
                    setMatch(match.key);
                    setRegistrationOpen(true);
                  }}>{match.cash === 0 ? 'VIEW TOURNAMENT' : 'Register for match'}</button>
              </article>)}
              {!(zeroOnly ? zeroCost : catalog).length && <p className="empty">
                {!loaded ? 'Loading tournaments…' : zeroOnly ? 'No open zero-cost matches.' : 'No tournaments published yet.'}
              </p>}
            </div>
          </section>)}
          {tab === 'tournaments' && !registrationOpen && <div className="living-stack">
            <CommandCenter catalog={progressionCatalog} commands={commands} commandAvailable={commandAvailable}
              countsAvailable={publicAvailable.catalog} registrations={freeRegistrations} />
            <MatchCalendar catalog={progressionCatalog} commands={commands} registrations={freeRegistrations} signedIn={!!user}
              reminders={reminders === 'on'} toggleReminders={() => setReminders(reminders === 'on' ? 'off' : 'on')}
              open={key => { setMatch(key); setRegistrationOpen(true); }} />
          </div>}

          {tab === 'leaderboard' && <section className="panel portal-rankings">
            {scores[0] && <p className="portal-standing"><span className="portal-kicker">CURRENT LEADER</span><strong>{scores[0].player_name}</strong><span>{scores[0].points} points</span></p>}
            <div className="portal-table-scroll" tabIndex={0} role="region" aria-label="Player rankings">
              <table>
                <thead><tr>{['Rank', 'Player', 'Matches', 'Wins', 'Eliminations', 'Points'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{scores.map((score, index) => <tr key={score.id}>
                  <td>{index + 1}</td><th scope="row">{score.player_name}</th><td>{score.matches}</td><td>{score.wins}</td><td>{score.eliminations}</td><td>{score.points}</td>
                </tr>)}</tbody>
              </table>
            </div>
            {!scores.length && <p>{loaded ? 'Results will appear after the host publishes them.' : 'Loading results…'}</p>}
          </section>}
          {tab === 'leaderboard' && <HallOfFame />}

          {tab === 'updates' && <section className="portal-updates" aria-label="Announcements">
            {news.map(item => {
              const isUnread = unread.some(record => record.id === item.id);
              return <article className="panel portal-update" key={item.id}>
                <button type="button" className="portal-update-trigger" aria-expanded={expandedNews === item.id}
                  aria-controls={'announcement-' + item.id} data-verse-target={unread[0]?.id === item.id ? 'announcement' : undefined}
                  onClick={() => {
                    setExpandedNews(expandedNews === item.id ? null : item.id);
                    if (isUnread) markRead(item.id);
                  }}>
                  <span><time dateTime={item.created_at}>{stamp(item.created_at)}</time><strong>{item.title}</strong></span>
                  {isUnread && <span className="portal-unread-word">Unread</span>}
                  <span className="portal-update-toggle" aria-hidden="true">{expandedNews === item.id ? '−' : '+'}</span>
                </button>
                <p id={'announcement-' + item.id} hidden={expandedNews !== item.id}>{item.body}</p>
              </article>;
            })}
            {!news.length && <p className="empty">{loaded ? 'No announcements yet.' : 'Loading announcements…'}</p>}
          </section>}
          {tab === 'updates' && <div className="living-stack"><NotificationCenter feed={feed} /></div>}

          {tab === 'profile' && <div className="portal-grid profile-grid" id="account">
            <section className="panel portal-form">
              <h2>Player account</h2>
              {user === undefined ? <p>Loading account…</p> : user ? <>
                <p className="muted">Signed in as <strong>{user.email}</strong></p>
                <form onSubmit={event => { event.preventDefault(); void saveProfile(); }}>
                  <PlayerFields profile={profile} update={setProfile} requireUid={false} guided />
                  <div className="portal-buttons">
                    <button className="cta" data-verse-target="save-profile" disabled={busy || !account}>Save profile</button>
                    <button type="button" className="outline" disabled={busy} onClick={() => void authenticate('signout')}>Sign out</button>
                  </div>
                </form>
              </> : <>
                <p>Create an account to get 20 BV Coins and join community tournaments.</p>
                <button type="button" className="outline full" data-verse-target="google" disabled={busy} onClick={() => void authenticate('google')}>Continue with Google</button>
                <label>Display name<input autoComplete="nickname" value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="Your name" /></label>
                <form onSubmit={event => { event.preventDefault(); void authenticate('signin'); }}>
                  <label>Email<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
                  <label>Password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 8 characters" /></label>
                  <div className="portal-buttons">
                    <button className="cta" disabled={busy || !email || password.length < 8}>Log in</button>
                    <button type="button" className="outline" disabled={busy || !email || password.length < 8} onClick={() => void authenticate('signup')}>Create account</button>
                  </div>
                </form>
              </>}
            </section>
            {user && <BvWallet key={user.id} player={user.id} balance={balance} />}
          </div>}
          {tab === 'profile' && user && <IdentityPanel key={user.id} identity={identity} loaded={identityLoaded} save={saveIdentity}
            preview={setThemePreview} dismiss={() => setThemePreview(null)} inspect={setCelebration} />}
          {tab === 'profile' && user && <div className="living-stack"><SquadPanel key={user.id} player={user.id} data={squadState} loaded={squadLoaded} refresh={refreshSquad} /></div>}

          {tab === 'lobby' && (!user ? <div className="panel portal-empty-lobby">
            <p>{user === undefined ? 'Loading your account…' : 'Sign in to see your registrations, confirmed slots, and room details.'}</p>
            {user === null && signedOutLink}
          </div> : slot ? <div className="bv-community portal-picker">
            <FreeSlotPicker key={slot.id} source={slot.source} match={slot.match} onGuidance={setSlotAction} onConfirmed={confirmSlot} />
          </div> : <section className="portal-grid" aria-label="My registrations">
            {freeRegistrations.map(entry => <article className="panel portal-registration" key={entry.id}>
              <h2>{entry.title}</h2>
              <p className="portal-registration-status">{entry.cancelled ? 'Cancelled' : entry.status === 'approved' ? 'Registered' : entry.status === 'rejected' ? 'Declined' : 'Awaiting your confirmation'}</p>
              {entry.slot !== null && <p className="bv-confirmed" {...lobbyFocus(entry.id, 'slot')}>Confirmed slot {entry.slot}</p>}
              {entry.status === 'approved' && !entry.cancelled && <>
                <button type="button" className="outline" data-verse-target={waiting?.id === entry.id ? 'slot' : undefined}
                  {...(entry.slot === null ? lobbyFocus(entry.id, 'slot') : {})}
                  onClick={() => {
                    setSlotAction(null);
                    setSlot(entry);
                  }}>{entry.slot === null && entry.bookable ? 'Select your slot' : 'View slots'}</button>
                {entry.room ? <p {...lobbyFocus(entry.id, 'room')}>Room ID <strong>{entry.room.code}</strong><br />Password <strong>{entry.room.password}</strong></p>
                  : <p {...lobbyFocus(entry.id, 'room')}>Waiting for the host to release room details.</p>}
              </>}
            </article>)}
            {account?.paid.map(entry => {
              const room = account.tournamentRooms.find(info => info.tournament_id === entry.tournament_id);
              return <article className="panel portal-registration" key={entry.id}>
                <h2>{entry.tournaments?.title || 'Tournament'}</h2>
                <p className={'portal-registration-status status ' + entry.status}>{entry.status.replace(/_/g, ' ')}</p>
                {entry.status === 'payment_review' && <p>Waiting for host verification.</p>}
                {entry.status === 'approved' && <>
                  {Number(tournaments.find(t => t.id === entry.tournament_id)?.entry_fee ?? 0) > 0 && (entry.slot_number != null
                    ? <p className="bv-confirmed">Confirmed slot {entry.slot_number}</p>
                    : <Link className="outline" href={'/free-slots?match=' + encodeURIComponent(entry.tournament_id) + '&paid=1'}>Book your slot</Link>)}
                  {room ? <p>Room ID <strong>{room.room_id}</strong><br />Password <strong>{room.room_password}</strong></p>
                    : <p>Waiting for the host to release room details.</p>}
                </>}
              </article>;
            })}
            {!freeRegistrations.length && !account?.paid.length && <p className="empty">{account ? 'Your registrations will appear here.' : 'Loading your registrations…'}</p>}
          </section>)}
          {tab === 'lobby' && user && !slot && resultMatches.length > 0 && <div className="living-stack"><PlayerResultForm key={user.id} player={user.id} eligible={resultMatches} refresh={reloadIdentity} /></div>}
        </div>}
        <footer className="portal-footer">
          <a className="brand" href="#home" onClick={event => navigate(event, 'home')}>BATTLE_<b>VERSE</b></a>
          <span>Community tournaments · Play fair. Respect every player.</span>
          <span>Not affiliated with Garena.</span>
        </footer>
      </div>
    </main>
  );
}
