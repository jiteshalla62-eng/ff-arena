import { QUALITY, type Quality, type RenderTier } from './quality';
import type { ReactorMode, ReactorState } from './reactor-feedback';

export default function SystemHud({ samples, choice, tier, webgl, latency, online, state, mode, close }: {
  samples: number[];
  choice: Quality;
  tier: RenderTier | null;
  webgl: string;
  latency: number | null;
  online: boolean;
  state: ReactorState;
  mode: ReactorMode;
  close: () => void;
}) {
  const config = tier && QUALITY[tier];
  const fps = samples.at(-1);
  return <aside className="verse-hud" aria-label="Live system HUD">
    <div><strong>System HUD</strong><button type="button" onClick={close} aria-label="Hide system HUD">×</button></div>
    <p>{fps === undefined ? 'FPS awaiting samples' : `${fps} measured FPS`}{config ? ` · ${config.fps} FPS target` : ''}</p>
    <svg role="img" aria-label="Recent measured frame rate" viewBox="0 0 144 32" preserveAspectRatio="none">
      <polyline points={samples.map((sample, index) => `${index * 8},${31 - Math.min(1, sample / 100) * 30}`).join(' ')} />
    </svg>
    <dl>
      <dt>Preset</dt><dd>{choice.toUpperCase()}{choice === 'auto' && tier ? ` (${tier})` : ''}</dd>
      <dt>WebGL</dt><dd>{webgl}</dd>
      <dt>Connection</dt><dd>{online ? 'Online' : 'Offline'}</dd>
      <dt>Supabase catalog read</dt><dd>{latency === null ? 'Unavailable' : `${latency} ms`}</dd>
      <dt>Reactor</dt><dd>{mode}</dd>
      <dt>VERSE AI</dt><dd>{state === 'idle' ? 'Ready' : state}</dd>
    </dl>
    {config && <p className="verse-hud-config">Configured: {config.particles.toLocaleString()} particles · {config.arcs} arcs · {config.layers} layers · {config.waves} waves · {config.packets} packets</p>}
  </aside>;
}
