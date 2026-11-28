'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EnergyGuide, type GuidanceTarget } from './guidance';
import { QUALITY, QUALITY_KEY, readQuality, type Quality, type RenderTier } from './quality';
import type { createVerseScene } from './scene';

type Phase = 'waiting' | 'intro' | 'reactor';
type Runtime = Awaited<ReturnType<typeof createVerseScene>>;

const SESSION_KEY = 'bv-cinematic-seen';
const DURATION = 8;
const scenes = ['Enter the Thunder Dimension', 'Reactor Awakening', 'BATTLE_VERSE Logo Formation', 'Portal Transition'];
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

function GraphicsMenu({ value, change, automatic, reduced }: Parameters<typeof QualityControl>[0]) {
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElementTagNameMap['summary']>(null);
  const selected = reduced ? 'Reduced motion' : value === 'auto' ? 'AUTO · ' + automatic.toUpperCase() : value.toUpperCase();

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
    <summary ref={summary} className="verse-quality"><span>Graphics quality</span><strong>{selected}</strong></summary>
    <div className="portal-graphics-options" role="group" aria-label="Graphics presets">
      {displayModes.map(choice => <button key={choice} type="button" aria-pressed={value === choice} onClick={() => {
        change(choice);
        close(true);
      }}>
        <strong>{choice.toUpperCase()}</strong>
        <span>{choice === 'auto' ? 'Device recommended' : choice === 'off' ? 'Static graphics' : QUALITY[choice].fps + ' FPS target'}</span>
      </button>)}
    </div>
  </details>;
}

export default function VerseExperience({ target, controls }: { target: GuidanceTarget | null; controls: HTMLElement | null }) {
  const [client, setClient] = useState(false);
  const [choice, setChoice] = useState<Quality>('auto');
  const [automatic, setAutomatic] = useState<RenderTier>('high');
  const [reduced, setReduced] = useState(false);
  const [phase, setPhase] = useState<Phase>('waiting');
  const [act, setAct] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [instance, setInstance] = useState<Runtime | null>(null);
  const [foreground, setForeground] = useState(true);
  const [slow, setSlow] = useState(false);
  const [retry, setRetry] = useState(0);
  const warned = useRef(false);
  const sceneHost = useRef<HTMLDivElement>(null);
  const introHost = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const runtime = useRef<Runtime | null>(null);
  const currentPhase = useRef<Phase>('waiting');
  const lastAct = useRef(0);
  const introTime = useRef(0);
  const tier = reduced || choice === 'off' ? null : (choice === 'auto' ? automatic : choice);
  const showIntro = phase !== 'reactor';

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
        tier: tier!, includeIntro: currentPhase.current !== 'reactor', signal: loading.signal, onContextLost: fallback,
        onSlow() {
          if (warned.current) return;
          try {
            if (sessionStorage.getItem('bv-effects-slow')) return;
            sessionStorage.setItem('bv-effects-slow', '1');
          } catch {}
          warned.current = true;
          setSlow(true);
        },
        onFrame(second) {
          introTime.current = second;
          const next = Math.min(3, Math.floor(second / 2));
          if (next !== lastAct.current) { lastAct.current = next; setAct(next); }
          screen.current?.style.setProperty('--verse-progress', String(Math.min(1, second / DURATION)));
          const reveal = Math.max(0, Math.min(1, (second - 7.12) / .88));
          screen.current?.style.setProperty('--verse-screen-opacity', String(1 - reveal ** 1.7));
          if (second >= DURATION) finishIntro();
        },
      });
      if (loading.signal.aborted) { scene.dispose(); return; }
      clearTimeout(bailout);
      runtime.current = scene;
      setInstance(scene);
      if (currentPhase.current === 'waiting') {
        rememberIntro();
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
  }, [client, tier, retry, finishIntro]);

  useLayoutEffect(() => {
    if (!instance || instance !== runtime.current || status !== 'ready') return;
    const host = phase === 'intro' ? introHost.current : sceneHost.current;
    if (host) instance.attach(host, phase === 'intro' ? 'intro' : 'reactor', introTime.current);
  }, [instance, phase, status]);

  useEffect(() => {
    if (instance === runtime.current) instance?.run(status === 'ready' && foreground);
  }, [instance, status, foreground]);

  function changeQuality(value: Quality) {
    try { localStorage.setItem(QUALITY_KEY, value); } catch {}
    setChoice(value);
    setSlow(false);
    if (status === 'fallback' && value === choice && value !== 'off') setRetry(attempt => attempt + 1);
    if (value === 'off') finishIntro();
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
      <button ref={skipButton} className="verse-skip" type="button" onClick={finishIntro}>SKIP CINEMATIC</button>
    </footer>
  </div>;

  return (
    <div className="verse-experience" data-effects={!tier && client ? 'static' : status} data-quality={tier || 'off'}>
      <div className="verse-reactor" ref={sceneHost} aria-hidden="true">
        <div className="verse-poster"><i /><i /><img src="/battleverse-icon.svg" alt="" width={180} height={180} /></div>
      </div>
      {!showIntro && controls && createPortal(<>
        <GraphicsMenu value={choice} change={changeQuality} automatic={automatic} reduced={reduced} />
        {tier && status === 'fallback' && <span className="verse-quality-note" role="status">Static graphics active</span>}
        {tier && slow && status === 'ready' && <div className="verse-quality-note" role="status">
          {tier === 'low' ? 'For smoother browsing, try turning graphics effects off.' : 'For smoother motion, try a lower graphics quality.'}
          <button type="button" aria-label="Dismiss graphics recommendation" onClick={() => setSlow(false)}>×</button>
        </div>}
      </>, controls)}
      {!showIntro && client && tier && status === 'ready' && <EnergyGuide origin={sceneHost} target={target} tier={tier} />}
      {cinematic && (client ? createPortal(cinematic, document.body) : cinematic)}
      <noscript><style>{'.verse-screen{display:none!important}'}</style></noscript>
    </div>
  );
}
