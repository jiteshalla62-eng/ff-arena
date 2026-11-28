'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EnergyGuide, QUALITY_KEY, type GuidanceTarget } from './guidance';
import type { createVerseScene, RenderTier } from './scene';

type Quality = 'auto' | RenderTier | 'off';
type Phase = 'waiting' | 'intro' | 'reactor';
type Runtime = Awaited<ReturnType<typeof createVerseScene>>;

const SESSION_KEY = 'bv-cinematic-seen';
const DURATION = 8;
const scenes = ['Enter the Thunder Dimension', 'Reactor Awakening', 'BATTLE_VERSE Logo Formation', 'Portal Transition'];
let playedInCurrentDocument = false;

function readQuality(): Quality {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === 'extreme' || saved === 'high' || saved === 'lite' || saved === 'off') return saved;
  } catch {}
  return 'auto';
}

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
    (device.deviceMemory ?? 8) < 6 || (device.hardwareConcurrency || 8) <= 4 ? 'lite' : 'high';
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
      <option value="auto">{reduced ? 'Auto · reduced motion' : `Auto · ${automatic === 'high' ? 'High' : 'Low'}`}</option>
      <option value="extreme">Extreme</option>
      <option value="high">High</option>
      <option value="lite">Low</option>
      <option value="off">Off</option>
    </select>
  </label>;
}

export default function VerseExperience({ target }: { target: GuidanceTarget | null }) {
  const [client, setClient] = useState(false);
  const [choice, setChoice] = useState<Quality>('auto');
  const [automatic, setAutomatic] = useState<RenderTier>('high');
  const [reduced, setReduced] = useState(false);
  const [phase, setPhase] = useState<Phase>('waiting');
  const [act, setAct] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [visible, setVisible] = useState(true);
  const [foreground, setForeground] = useState(true);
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
    const host = sceneHost.current;
    if (!host) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '40px' });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!client || !tier) return;
    const loading = new AbortController();
    function fallback() {
      if (loading.signal.aborted) return;
      loading.abort();
      runtime.current?.dispose();
      runtime.current = null;
      setStatus('fallback');
      finishIntro();
    }
    setStatus('loading');
    const bailout = window.setTimeout(fallback, 8500);

    async function load() {
      const engine = await import('./scene');
      if (loading.signal.aborted) return;
      if (!engine.webglAvailable()) { fallback(); return; }
      const scene = await engine.createVerseScene({ tier: tier!, signal: loading.signal, onContextLost: fallback,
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
  }, [client, tier, finishIntro]);

  useEffect(() => {
    const scene = runtime.current;
    if (!scene || status !== 'ready') return;
    const host = phase === 'intro' ? introHost.current : sceneHost.current;
    if (host) scene.attach(host, phase === 'intro' ? 'intro' : 'reactor', introTime.current);
  }, [phase, status, tier]);

  useEffect(() => {
    runtime.current?.run(status === 'ready' && foreground && (phase === 'intro' || visible));
  }, [status, foreground, phase, visible, tier]);

  function changeQuality(value: Quality) {
    try { localStorage.setItem(QUALITY_KEY, value); } catch {}
    setChoice(value);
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
      {!showIntro && <div className="verse-reactor-controls">
        <QualityControl value={choice} change={changeQuality} automatic={automatic} reduced={reduced} />
      </div>}
      {!showIntro && client && tier && target && <EnergyGuide origin={sceneHost} target={target} lite={tier === 'lite'} extreme={tier === 'extreme'} />}
      {cinematic && (client ? createPortal(cinematic, document.body) : cinematic)}
      <noscript><style>{'.verse-screen{display:none!important}'}</style></noscript>
    </div>
  );
}
