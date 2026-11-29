'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import VerseAssistant from '../verse-ai/panel';
import type { VerseAction, VerseData } from '../verse-ai/engine';
import { REACTORS, type ReactorTheme } from '../living/identity';
import { useLocalPreference } from '../use-local-preference';
import { EnergyGuide, StaticGuide, type GuidanceTarget } from './guidance';
import { QUALITY, QUALITY_KEY, readQuality, type Quality, type RenderTier } from './quality';
import { reactorMode, type ReactorFeedback, type ReactorState } from './reactor-feedback';
import type { createVerseScene } from './scene';
import SystemHud from './system-hud';
import { useVerseAudio } from './audio';
import { ENVIRONMENTS, type Environment } from './appearance';

type Phase = 'waiting' | 'intro' | 'reactor';
type Runtime = Awaited<ReturnType<typeof createVerseScene>>;

const SESSION_KEY = 'bv-cinematic-seen';
const DURATION = 8;
const scenes = ['Enter the Thunder Dimension', 'Reactor Awakening', 'BATTLE_VERSE Logo Formation', 'Reactor Docking'];
let playedInCurrentDocument = false;

function rememberIntro() {
  playedInCurrentDocument = true;
  try { sessionStorage.setItem(SESSION_KEY, '1'); } catch {}
  document.cookie = `${SESSION_KEY}=1; Path=/; SameSite=Lax`;
}

function hasPlayed() {
  try { if (sessionStorage.getItem(SESSION_KEY) === '1') return true; } catch {}
  return playedInCurrentDocument || document.cookie.split(';').some(value => value.trim() === `${SESSION_KEY}=1`);
}

function recommendedTier(): RenderTier {
  const device = navigator as Navigator & { deviceMemory?: number };
  const small = window.matchMedia('(max-width: 760px) and (pointer: coarse)').matches;
  return small || window.matchMedia('(pointer: coarse)').matches ||
    (device.deviceMemory ?? 8) < 6 || (device.hardwareConcurrency || 8) <= 4 ? 'low' : 'high';
}

function QualityControl({ value, change, automatic, reduced }: {
  value: Quality;
  change: (choice: Quality) => void;
  automatic: RenderTier;
  reduced: boolean;
}) {
  return <label className="verse-quality">
    <span>Effects quality</span>
    <select value={value} onChange={event => change(event.target.value as Quality)}>
      <option value="auto">{reduced ? 'AUTO · Reduced motion' : `AUTO · ${automatic === 'high' ? 'High' : 'Low'}`}</option>
      <option value="max">MAX</option>
      <option value="extreme">EXTREME</option>
      <option value="high">HIGH</option>
      <option value="low">LOW</option>
      <option value="off">OFF</option>
    </select>
  </label>;
}

const displayModes: Quality[] = ['auto', 'max', 'extreme', 'high', 'low', 'off'];

function GraphicsMenu({ value, change, automatic, reduced, request, hud, night, canReplay, toggleHud, toggleNight, replay, settings }: Parameters<typeof QualityControl>[0] & {
  request: number; hud: boolean; night: boolean; canReplay: boolean; toggleHud: () => void; toggleNight: () => void; replay: () => void;
  settings: ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElementTagNameMap['summary']>(null);
  const selected = reduced ? 'Reduced motion' : value === 'auto' ? 'AUTO · ' + automatic.toUpperCase() : value.toUpperCase();

  useLayoutEffect(() => {
    if (!request || !menu.current) return;
    menu.current.open = true;
    summary.current?.focus({ preventScroll: true });
  }, [request]);

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);

  function close(focus = false) {
    if (menu.current) menu.current.open = false;
    if (focus) summary.current?.focus();
  }

  return <details ref={menu} className="portal-graphics" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && menu.current?.open) { event.preventDefault(); close(true); }
  }}>
    <summary ref={summary} className="verse-quality" data-verse-target="graphics"><span>Graphics quality</span><strong>{selected}</strong></summary>
    <div className="portal-graphics-options" role="group" aria-label="Graphics presets">
      {displayModes.map(choice => <button key={choice} type="button" aria-pressed={value === choice} onClick={() => {
        change(choice);
        close(true);
      }}>
        <strong>{choice.toUpperCase()}</strong>
        <span>{choice === 'auto' ? 'Device recommended' : choice === 'off' ? 'Static graphics' : QUALITY[choice].fps + ' FPS target'}</span>
      </button>)}
      <button type="button" aria-pressed={hud} onClick={toggleHud}><strong>System HUD</strong><span>{hud ? 'On' : 'Off'}</span></button>
      <button type="button" aria-pressed={night} onClick={toggleNight}><strong>Night mode</strong><span>{night ? 'On' : 'Off'}</span></button>
      <button type="button" disabled={!canReplay} onClick={() => { close(true); replay(); }}><strong>Replay startup cinematic</strong></button>
      {settings}
    </div>
  </details>;
}

export default function VerseExperience({ target, assistantTarget, controls, assistantData, playerId, onPreview, onNavigate,
  latency, battle = false, alert = '', victory = '', theme = 'thunder', confirmation = '', registration = '', section, celebrationKind }: {
  target: GuidanceTarget | null;
  assistantTarget: GuidanceTarget | null;
  controls: HTMLElement | null;
  assistantData: VerseData;
  playerId: string | null;
  onPreview: (action: VerseAction | null) => void;
  onNavigate: (action: VerseAction) => void;
  latency: number | null;
  battle?: boolean;
  alert?: string;
  victory?: string;
  theme?: ReactorTheme;
  confirmation?: string;
  registration?: string;
  section: string;
  celebrationKind?: 'rank' | 'achievement';
}) {
  const [client, setClient] = useState(false);
  const [choice, setChoice] = useState<Quality>('auto');
  const [automatic, setAutomatic] = useState<RenderTier>('high');
  const [reduced, setReduced] = useState(false);
  const [phase, setPhase] = useState<Phase>('waiting');
  const [introStarted, setIntroStarted] = useState(false);
  const [act, setAct] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [instance, setInstance] = useState<Runtime | null>(null);
  const [foreground, setForeground] = useState(true);
  const [onScreen, setOnScreen] = useState(true);
  const [slow, setSlow] = useState(false);
  const [retry, setRetry] = useState(0);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [reactorState, setReactorState] = useState<ReactorState>('idle');
  const [graphicsRequest, setGraphicsRequest] = useState(0);
  const [hud, setHud] = useLocalPreference('bv-system-hud', 'off');
  const [night, setNight] = useLocalPreference('bv-night-mode', 'off');
  const [environmentPref, saveEnvironment] = useLocalPreference('bv2-environment', 'thunder');
  const [environmentPreview, setEnvironmentPreview] = useState<Environment | null>(null);
  const environment = environmentPreview ?? (Object.hasOwn(ENVIRONMENTS, environmentPref) ? environmentPref as Environment : 'thunder');
  const { settings: audio, play, save: saveAudio, voiceVolume, setSpeechActive, unlock } = useVerseAudio();

  useEffect(() => {
    setSpeechActive(reactorState === 'responding');

    if (reactorState === 'listening') play('listen');
    if (reactorState === 'thinking') play('processing');
  }, [reactorState, play, setSpeechActive]);
  const [online, setOnline] = useState(true);
  const [samples, setSamples] = useState<number[]>([]);
  const [replayError, setReplayError] = useState('');
  const showHud = useRef(false);
  const replayBusy = useRef(false);
  const feedback = useRef<ReactorFeedback>({ state: 'idle', changedAt: 0, shockAt: -Infinity, speechAt: -Infinity,
    night: false, battle: false, alertAt: -Infinity, victoryAt: -Infinity, theme: 'thunder', registrationAt: -Infinity, environment: 'thunder' });
  const coreButton = useRef<HTMLButtonElement>(null);
  const textAccess = useRef<HTMLButtonElement>(null);
  const activeSection = useRef(section);
  const warned = useRef(false);
  const sceneHost = useRef<HTMLDivElement>(null);
  const introHost = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const runtime = useRef<Runtime | null>(null);
  const currentPhase = useRef<Phase>('waiting');
  const lastAct = useRef(-1);
  const introSoundAct = useRef(-1);
  const introTime = useRef(0);
  const tier = reduced || choice === 'off' ? null : (choice === 'auto' ? automatic : choice);
  const showIntro = phase !== 'reactor';
  const canReplay = !!tier && status === 'ready' && !showIntro;

  useEffect(() => {
    showHud.current = hud === 'on';
    setSamples([]);
  }, [hud, tier, status]);

  useEffect(() => {
    feedback.current.night = night === 'on';
    feedback.current.battle = battle;
    feedback.current.theme = theme;
    feedback.current.environment = environment;
  }, [night, battle, theme, environment]);
  useEffect(() => { if (alert) { feedback.current.alertAt = performance.now(); play('announcement'); } }, [alert, play]);
  useEffect(() => { if (victory) { feedback.current.victoryAt = performance.now(); play('victory'); } }, [victory, play]);
  useEffect(() => { if (confirmation) { feedback.current.shockAt = performance.now(); play(celebrationKind ?? 'wave'); } }, [confirmation, celebrationKind, play]);
  useEffect(() => {
    feedback.current.registrationAt = registration ? performance.now() : -Infinity;
    if (registration) { feedback.current.shockAt = feedback.current.registrationAt; play('portal'); }
  }, [registration, play]);

  useEffect(() => {
    if (activeSection.current !== section) play('navigate');
    activeSection.current = section;
  }, [section, play]);

  useEffect(() => {
    if (!sceneHost.current || typeof IntersectionObserver !== 'function') return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    observer.observe(sceneHost.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => { window.removeEventListener('online', sync); window.removeEventListener('offline', sync); };
  }, []);

  const finishIntro = useCallback(() => {
    if (currentPhase.current === 'reactor') return;
    rememberIntro();
    currentPhase.current = 'reactor';
    setPhase('reactor');
  }, []);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const saved = readQuality();
    setChoice(saved);
    setReduced(motion.matches);
    setAutomatic(recommendedTier());
    if (hasPlayed() || motion.matches || saved === 'off') finishIntro();
    setClient(true);

    function handleMotion() {
      setReduced(motion.matches);
      if (motion.matches) finishIntro();
    }
    function tabVisibility() { setForeground(!document.hidden); }
    tabVisibility();
    motion.addEventListener('change', handleMotion);
    document.addEventListener('visibilitychange', tabVisibility);
    return () => {
      motion.removeEventListener('change', handleMotion);
      document.removeEventListener('visibilitychange', tabVisibility);
    };
  }, [finishIntro]);

  useEffect(() => {
    if (!client || !showIntro) return;
    const main = document.querySelector<HTMLElement>('[data-verse-home]');
    const lastFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    const wasInert = main?.inert;
    if (main) main.inert = true;
    document.body.style.overflow = 'hidden';
    skipButton.current?.focus({ preventScroll: true });
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') finishIntro();
      if (event.key !== 'Tab') return;
      const controls = screen.current?.querySelectorAll<HTMLElement>('select, button');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      if (main) main.inert = !!wasInert;
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', onKey);
      if (lastFocus instanceof HTMLElement && lastFocus !== document.body && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
    };
  }, [client, showIntro, finishIntro]);

  useEffect(() => {
    if (!client || !tier) return;
    const loading = new AbortController();
    function fallback() {
      if (loading.signal.aborted) return;
      loading.abort();
      runtime.current?.dispose();
      runtime.current = null;
      setInstance(null);
      setStatus('fallback');
      finishIntro();
    }
    setStatus('loading');
    const bailout = window.setTimeout(fallback, 8500);

    async function load() {
      const engine = await import('./scene');
      if (loading.signal.aborted) return;
      if (!engine.webglAvailable()) { fallback(); return; }
      const scene = await engine.createVerseScene({
        tier: tier!, includeIntro: currentPhase.current !== 'reactor', signal: loading.signal, feedback: feedback.current, onContextLost: fallback,
        onFps(fps) { if (showHud.current) setSamples(previous => [...previous.slice(-17), fps]); },
        onSlow() {
          if (warned.current) return;
          try {
            if (sessionStorage.getItem('bv-effects-slow')) return;
            sessionStorage.setItem('bv-effects-slow', '1');
          } catch {}
          warned.current = true;
          setSlow(true);
        },

        onDockFrame(second) {
          if (second < 6) return null;

          const overlay = screen.current;
          const host = introHost.current;
          const target = sceneHost.current;

          if (!overlay || !host || !target) return null;

          const bounds = host.getBoundingClientRect();
          const to = target.getBoundingClientRect();
          const W = bounds.width;
          const H = bounds.height;

          if (!W || !H) return null;

          const u = Math.max(
            0, Math.min(1, (second - 6) / 2)
          );
          const v = Math.max(
            0, Math.min(1, (second - 6.2) / 1.8)
          );

          const p = v * v * (3 - 2 * v);

          if (!to.width || !to.height ||
              to.bottom <= 0 || to.top >= innerHeight) {
            overlay.style.opacity = String(1 - p);
            return null;
          }

          const x = (to.left - bounds.left) * p;
          const y = (to.top - bounds.top) * p;
          const w = W + (to.width - W) * p;
          const h = H + (to.height - H) * p;

          const radius = p * (
            parseFloat(getComputedStyle(target).borderRadius) || 0
          );

          host.style.clipPath =
            'inset(' + y + 'px ' +
            (W-x-w) + 'px ' +
            (H-y-h) + 'px ' +
            x + 'px round ' +
            radius + 'px)';

          overlay.style.background =
            'rgba(2,4,10,' + (1 - p) + ')';

          for (const selector of [
            '.verse-screen-vignette',
            '.verse-screen-top',
            '.verse-scene-status'
          ]) {
            const element =
              overlay.querySelector<HTMLElement>(selector);

            if (element) {
              element.style.opacity = String(1 - u);
            }
          }

          return { x, y, w, h, W, H };
        },

        onFrame(second) {
          introTime.current = second;
          const next = Math.min(3, Math.floor(second / 2));
          if (next !== lastAct.current) {
            lastAct.current = next; setAct(next);
            console.info("[VERSE intro stage]", next);
          }
          if (currentPhase.current === 'intro' && next !== introSoundAct.current &&
              play(next === 0 ? 'charge' : next === 1 ? 'thunder' : next === 2 ? 'wave' : 'dock', true)) {
            introSoundAct.current = next;
          }
          screen.current?.style.setProperty('--verse-progress', String(Math.min(1, second / DURATION)));
          if (second >= DURATION) finishIntro();
        },
      });
      if (loading.signal.aborted) { scene.dispose(); return; }
      clearTimeout(bailout);
      runtime.current = scene;
      setInstance(scene);
      if (currentPhase.current === 'waiting') {
        currentPhase.current = 'intro';
        setPhase('intro');
      }
      setStatus('ready');
    }
    void load().catch(fallback);
    return () => {
      clearTimeout(bailout);
      loading.abort();
      runtime.current?.dispose();
      runtime.current = null;
    };
  }, [client, tier, retry, finishIntro, play]);

  useLayoutEffect(() => {
    if (!instance || instance !== runtime.current || status !== 'ready') return;
    const host = phase === 'intro' ? introHost.current : sceneHost.current;
    if (host) instance.attach(host, phase === 'intro' ? 'intro' : 'reactor', introTime.current);
  }, [instance, phase, status]);

  useEffect(() => {
    if (instance === runtime.current) instance?.run(status === 'ready' && foreground && (showIntro ? introStarted : onScreen));
  }, [instance, status, foreground, onScreen, showIntro, introStarted]);

  function changeQuality(value: Quality) {
    play('select');
    try { localStorage.setItem(QUALITY_KEY, value); } catch {}
    setChoice(value);
    setSlow(false);
    if (status === 'fallback' && value === choice && value !== 'off') setRetry(attempt => attempt + 1);
    if (value === 'off') finishIntro();
  }

  const emitState = useCallback((state: ReactorState) => {
    if (feedback.current.state === state) return;
    const now = performance.now();
    feedback.current.state = state;
    feedback.current.changedAt = now;
    if (state === 'success') feedback.current.shockAt = now;
    setReactorState(state);
  }, []);

  const emitBeat = useCallback(() => { feedback.current.speechAt = performance.now(); }, []);

  function closeAssistant() {
    setAssistantOpen(false);
    onPreview(null);
    const button = coreButton.current;
    const selectedTab = document.querySelector<HTMLElement>('.portal-nav [aria-current="page"]');
    (button?.getClientRects().length ? button : textAccess.current ?? selectedTab)?.focus({ preventScroll: true });
  }

  function activateAssistant() {
    if (assistantOpen) { closeAssistant(); return; }
    feedback.current.shockAt = performance.now();
    play('assistant');
    setAssistantOpen(true);
  }

  async function replay() {
    const scene = runtime.current;
    if (!scene || !canReplay || replayBusy.current) return;
    replayBusy.current = true;
    setReplayError('');
    try {
      await unlock();
      if (!await scene.prepareReplay() || scene !== runtime.current) return;
      setIntroStarted(true);
      lastAct.current = -1;
      introSoundAct.current = -1;
      introTime.current = 0;
      setAct(0);
      currentPhase.current = 'intro';
      setPhase('intro');
    } catch {
      setReplayError('The cinematic could not load. Try again.');
    } finally { replayBusy.current = false; }
  }

  function chooseAssistantAction(action: VerseAction, keepOpen = false) {
    if (action.kind === 'preset' || action.kind === 'night' || action.kind === 'replay') {
      if (!keepOpen || action.kind === 'replay') closeAssistant();
      if (action.kind === 'preset') changeQuality(action.preset);
      if (action.kind === 'night') setNight('on');
      if (action.kind === 'replay') void replay();
      return;
    }
    if (!keepOpen) setAssistantOpen(false);
    onNavigate(action);
    if (action.kind === 'graphics') setGraphicsRequest(request => request + 1);
  }

  const cinematic = showIntro && <div ref={screen} className="verse-screen" data-scene={phase === 'intro' ? act + 1 : 'loading'} role="dialog" aria-label="BATTLE_VERSE startup cinematic" aria-modal="true">
    <div ref={introHost} className="verse-screen-canvas" />
    <div className="verse-screen-vignette" aria-hidden="true" />
    <header className="verse-screen-top">
      <div className="verse-wordmark"><img src="/battleverse-icon.svg" alt="" width={30} height={30} /><span>BATTLE_<b>VERSE</b></span></div>
      <QualityControl value={choice} change={changeQuality} automatic={automatic} reduced={reduced} />
    </header>
    {phase === 'intro' && act === 2 && <div className="verse-slogan" aria-label="Enter the battle. Rule the verse.">
      <span>ENTER THE BATTLE.</span><strong>RULE THE VERSE.</strong>
    </div>}
    <footer className="verse-screen-bottom">
      <div className="verse-scene-status">
        <span>{phase === 'waiting' ? 'Preparing cinematic…' : scenes[act]}</span>
        <div className="verse-progress" aria-hidden="true"><i /></div>
      </div>

  {!introStarted && <button
    type="button"
    className="verse-skip"
    disabled={status !== 'ready'}
    onClick={async () => {
      await unlock();
      if (currentPhase.current !== 'reactor') {
        setIntroStarted(true);
      }
    }}>
    ENTER BATTLE_VERSE
  </button>}
  <button ref={skipButton} className="verse-skip" type="button" onClick={finishIntro}>SKIP CINEMATIC</button>
    </footer>
  </div>;

  const portal = client && document.querySelector('[data-verse-home]');
  const electrical = !showIntro && client && tier && status === 'ready';

  return (
    <div className="verse-experience" data-effects={!tier && client ? 'static' : status} data-quality={tier || 'off'} data-theme={theme} data-night={night} data-environment={environment}
      style={{ '--reactor-tint': REACTORS[theme].color } as CSSProperties}>
      <div className="verse-reactor" ref={sceneHost} aria-hidden="true">
        <div className="verse-poster"><i /><i /><img src="/battleverse-icon.svg" alt="" width={180} height={180} /></div>
      </div>
      {!showIntro && controls && createPortal(<>
        <GraphicsMenu value={choice} change={changeQuality} automatic={automatic} reduced={reduced} request={graphicsRequest}
          hud={hud === 'on'} night={night === 'on'} canReplay={canReplay} toggleHud={() => setHud(hud === 'on' ? 'off' : 'on')}
          toggleNight={() => setNight(night === 'on' ? 'off' : 'on')} replay={() => void replay()} settings={<>
            <details className="verse-preferences"><summary>Environment</summary>
              <label>Preview environment<select value={environment} onChange={event => setEnvironmentPreview(event.target.value as Environment)}>
                {Object.entries(ENVIRONMENTS).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
              </select></label>
              {environmentPreview && <><button type="button" onClick={() => { saveEnvironment(environment); setEnvironmentPreview(null); }}>Use environment</button>
                <button type="button" onClick={() => setEnvironmentPreview(null)}>Cancel preview</button></>}
            </details>
            <button type="button"
    aria-pressed={audio.muted}
    onClick={() => saveAudio({ muted: !audio.muted })}>
    {audio.muted ? 'Unmute sound' : 'Mute sound'}
  </button>
          </>} />
        {section !== 'home' && <button type="button" className="portal-verse-access" ref={textAccess} aria-expanded={assistantOpen} aria-controls="verse-assistant" onClick={activateAssistant}>VERSE AI reactor</button>}
        {replayError && <p className="verse-quality-note" role="status">{replayError}</p>}
        {tier && status === 'fallback' && <span className="verse-quality-note" role="status">Static graphics active</span>}
        {tier && slow && status === 'ready' && <div className="verse-quality-note" role="status">
          {tier === 'low' ? 'For smoother browsing, try turning graphics effects off.' : 'For smoother motion, try a lower graphics quality.'}
          <button type="button" aria-label="Dismiss graphics recommendation" onClick={() => setSlow(false)}>×</button>
        </div>}
      </>, controls)}
      {electrical && <EnergyGuide origin={sceneHost} target={assistantTarget ?? target} tier={tier} />}
      {portal && !showIntro && !electrical && assistantTarget && <StaticGuide target={assistantTarget} />}
      {portal && createPortal(<>
        <div className="verse-assistant-anchor" data-state={reactorState} data-static={!electrical} hidden={showIntro}>
          <button ref={coreButton} type="button" className="verse-core-trigger" aria-label={assistantOpen ? 'Close VERSE AI reactor' : 'Open VERSE AI reactor'}
            aria-controls="verse-assistant" aria-expanded={assistantOpen} aria-haspopup="dialog" onClick={activateAssistant}>
            <span>{electrical ? 'VERSE AI' : 'Open VERSE AI'}</span>
          </button>
        </div>
        <VerseAssistant key={playerId ?? 'guest'} open={assistantOpen && !showIntro} animated={!!tier} data={{ ...assistantData, replayAvailable: canReplay }} onClose={closeAssistant}
          onState={emitState} onBeat={emitBeat} onPreview={onPreview} onNavigate={chooseAssistantAction} voiceVolume={voiceVolume}
          eventNotice={registration ? { id: registration, text: 'Registration confirmed. Visit My Lobby for details.' } : confirmation ? {
            id: confirmation, text: celebrationKind === 'rank' ? 'Rank upgraded. View your new rank in Profile.'
              : celebrationKind === 'achievement' ? 'Achievement unlocked. Open Profile for details.' : 'Slot confirmed. Visit My Lobby for details.',
          } : undefined} />
        {!showIntro && hud === 'on' && <SystemHud samples={samples} choice={choice} tier={tier} online={online} latency={latency}
          webgl={!tier ? 'Disabled' : status === 'ready' ? 'Active' : status === 'fallback' ? 'Unavailable' : 'Initializing'}
          state={reactorState} mode={reactorMode(feedback.current, performance.now())} close={() => setHud('off')} />}
      </>, portal)}
      {cinematic && (client ? createPortal(cinematic, document.body) : cinematic)}
      <noscript><style>{'.verse-screen{display:none!important}'}</style></noscript>
    </div>
  );
}
