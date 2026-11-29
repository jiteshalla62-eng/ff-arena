import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalPreference } from '../use-local-preference';

const defaults = { enabled: true, muted: false, master: .43, ambience: .32, interface: .55, cinematic: .47, voice: .65 };
type Settings = typeof defaults;
const cues = {
  dock: [180, 85, 1.8, .25, 'cinematic'],
  hover: [680, 950, .08, .015, 'interface'],
  click: [350, 750, .14, .04, 'interface'],
  listen: [430, 880, .32, .035, 'interface'],
  processing: [160, 420, .40, .08, 'interface'],
  navigate: [218, 510, .28, .16, 'interface'], select: [440, 610, .15, .07, 'interface'],
  assistant: [108, 350, .45, .14, 'interface'], thunder: [66, 31, 1.03, .42, 'cinematic'],
  charge: [62, 260, .94, .22, 'cinematic'], wave: [295, 72, .62, .27, 'cinematic'],
  portal: [82, 420, 1.08, .32, 'cinematic'], victory: [196, 659, .84, .13, 'cinematic'],
  rank: [262, 523, .76, .11, 'cinematic'], achievement: [348, 698, .66, .05, 'cinematic'],
  announcement: [322, 490, .38, .08, 'interface'],
} as const;
type Cue = keyof typeof cues;

function makeRig() {
  const context = new AudioContext();
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);
  const hum = context.createGain();
  hum.gain.value = 0;
  const humSource = context.createOscillator();
  humSource.frequency.value = 53;
  humSource.connect(hum);
  const stereo = context.createStereoPanner?.();
  if (stereo) { stereo.pan.value = .26; hum.connect(stereo); stereo.connect(master); }
  else hum.connect(master);
  humSource.start();
  const noise = context.createBuffer(1, Math.round(context.sampleRate * 1.25), context.sampleRate);
  const values = noise.getChannelData(0);
  for (let i = 0; i < values.length; i++) values[i] = (Math.random() * 2 - 1) * .65;
  return { context, master, hum, humSource, noise, active: new Set<AudioScheduledSourceNode>() };
}


function cinematicBuffer(context: AudioContext, cue: Cue) {
  const stage = cue === 'dock' ? 4 : cue === 'charge' ? 0 :
                cue === 'thunder' ? 1 :
                cue === 'wave' ? 2 : 3;

  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, rate * 2, rate);
  const data = buffer.getChannelData(0);

  let rumble = 0;
  let texture = 0;
  let spark = 0;

  const bursts = [.18, .39, .72, 1.08, 1.26, 1.61];

  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const g = stage * 2 + t;
    const noise = Math.random() * 2 - 1;

    rumble += .018 * (noise - rumble);
    texture += .24 * (noise - texture);

    // Dark suspense atmosphere
    const drone =
      .18 * Math.sin(2 * Math.PI * 62 * g) +
      .11 * Math.sin(2 * Math.PI * 123 * g) +
      .08 * Math.sin(2 * Math.PI * 131 * g);

    const tension =
      .09 * Math.sin(2 * Math.PI * (165 * g + 4 * g * g)) *
      (.5 + .5 * Math.sin(g * 3));

    const heartbeat =
      .15 * Math.sin(2 * Math.PI * 88 * g) *
      Math.pow(Math.max(0, Math.sin(g * Math.PI * 2)), 8);

    let sample = drone + tension + heartbeat + rumble * .65;

    // Rising suspense
    if (stage === 0) {
      sample += texture * t * .28;
    }

    // Stylized sci-fi firing bursts
    if (stage === 1) {
      for (const hit of bursts) {
        const dt = t - hit;
        if (dt >= 0 && dt < .24) {
          sample += Math.exp(-dt * 24) *
            (texture * .75 +
            .25 * Math.sin(2 * Math.PI * (210 * dt - 180 * dt * dt)));
        }
      }
    }

    // Electrical logo crackling
    if (stage >= 2) {
      if (Math.random() < .009) spark = .85;
      spark *= .965;

      sample += spark * (noise - texture) * .42;
      sample += .15 * Math.sin(2 * Math.PI * 240 * g) *
        Math.sin(g * 37);
    }

    // Clean electrical ending
    if (stage === 3) {
      const decay = Math.exp(-t * 2.5);
      sample = spark * (noise - texture) * .55
        * Math.max(0, 1 - t / 2);
      sample += rumble * .75 * decay;
    }

    // Remove the unwanted ending tone.
    if (stage === 3) {
      sample = (texture * .18 + rumble * .4)
        * Math.exp(-t * 4);
    }

    // Smooth reactor travel and landing.
    if (stage === 4) {
      const travel = Math.pow(Math.sin(
        Math.PI * Math.min(1, t / 1.4)
      ), 1.5);

      sample = (texture * .65 + rumble * .45) * travel;

      const landing = t - 1.38;

      if (landing >= 0) {
        sample += .28 * Math.sin(2 * Math.PI * 105 * landing)
          * Math.exp(-landing * 15);
      }

      sample *= Math.max(0, Math.min(1, (1.8 - t) / .15));
    }

    const fade = Math.min(1, t / .025, (2 - t) / .035);
    const ending = stage === 3
      ? Math.min(1, (2 - t) / .55) : 1;

    data[i] = Math.tanh(sample * 1.4) * fade * ending;
  }

  return buffer;
}

export function useVerseAudio() {
  const [saved, persist] = useLocalPreference('bv2-audio', '');
  const [available, setAvailable] = useState(false);
  const settings = useMemo(() => {
    try { return { ...defaults, enabled: true, muted: JSON.parse(saved)?.muted === true } as Settings; } catch { return defaults; }
  }, [saved]);
  const rig = useRef<ReturnType<typeof makeRig> | null>(null);
  const current = useRef(settings);
  const speaking = useRef(false);

  const update = useCallback((rig: ReturnType<typeof makeRig>, value: Settings) => {
    const t = rig.context.currentTime;
    rig.master.gain.cancelScheduledValues(t);
    const level = value.enabled && !value.muted ? value.master * .42 * (speaking.current ? .20 : 1) : 0;
    if (!level) rig.master.gain.setValueAtTime(0, t);
    else rig.master.gain.setTargetAtTime(level, t, .035);
    rig.hum.gain.setTargetAtTime(value.ambience * .08, t, .06);
  }, []);

  useEffect(() => {
    current.current = settings;
    if (rig.current) update(rig.current, settings);
  }, [settings, update]);

  const arm = useCallback(async () => {
    try {
      if (!rig.current) rig.current = makeRig();
      update(rig.current, current.current);
      if (rig.current.context.state !== 'running') await rig.current.context.resume();
      console.info("[VERSE audio state]", rig.current.context.state, current.current.muted ? "muted" : "unmuted");
    } catch (error) { console.warn("[VERSE audio error]", error); }
  }, [update]);

  useEffect(() => {
    setAvailable(typeof AudioContext === 'function');
    function interaction(event: Event) { if (event.isTrusted && current.current.enabled && !current.current.muted) arm(); }
    const visibility = () => { if (document.hidden && rig.current) void rig.current.context.suspend().catch(() => {}); };
    window.addEventListener('pointerdown', interaction, { passive: true });
    window.addEventListener('keydown', interaction);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pointerdown', interaction);
      window.removeEventListener('keydown', interaction);
      document.removeEventListener('visibilitychange', visibility);
      const active = rig.current;
      rig.current = null;
      if (active) { active.humSource.stop(); void active.context.close().catch(() => {}); }
    };
  }, [arm]);

  const play = useCallback((cue: Cue, intro = false) => {
    const active = rig.current;
    if (!active || active.context.state !== 'running' || document.hidden || !current.current.enabled || current.current.muted || active.active.size > 14) return false;

    if (intro) {
      const source = active.context.createBufferSource();

      source.buffer = cinematicBuffer(active.context, cue);
      source.connect(active.master);

      active.active.add(source);

      source.onended = () => {
        active.active.delete(source);
        source.disconnect();
      };

      source.start();

      console.info('[VERSE soundtrack V2]', cue);

      return true;
    }

    const [baseStart, baseEnd, baseDuration, roughness, channel] = cues[cue];
    const start = intro ? Math.max(120, baseStart) : baseStart;
    const end = intro ? Math.max(85, baseEnd) : baseEnd;
    const duration = intro ? 1.7 : baseDuration;
    const { context, master, noise } = active;
    const level = intro ? .65 : current.current[channel] * .19;
    if (level <= 0) return;
    const t = context.currentTime;
    const oscillator = context.createOscillator();
    const hiss = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    const noiseLevel = context.createGain();
    const stereo = context.createStereoPanner?.();
    oscillator.type = intro || channel !== 'cinematic' ? 'triangle' : 'sine';
    oscillator.frequency.setValueAtTime(start, t);
    oscillator.frequency.exponentialRampToValueAtTime(end, t + duration * .85);
    filter.type = 'lowpass'; filter.frequency.value = cue === 'thunder' ? 350 : 1800;
    noiseLevel.gain.value = roughness;
    envelope.gain.setValueAtTime(.0001, t);
    envelope.gain.exponentialRampToValueAtTime(Math.max(.0002, level), t + .045);
    if (intro) envelope.gain.exponentialRampToValueAtTime(.22, t + 1.3);
    envelope.gain.exponentialRampToValueAtTime(.0001, t + duration);
    hiss.buffer = noise;
    hiss.loop = intro;
    hiss.connect(filter); filter.connect(noiseLevel); noiseLevel.connect(envelope); oscillator.connect(envelope);
    if (stereo) { stereo.pan.value = channel === 'interface' ? -.16 : .23; envelope.connect(stereo); stereo.connect(master); }
    else envelope.connect(master);
    active.active.add(oscillator); active.active.add(hiss);
    oscillator.onended = () => { active.active.delete(oscillator); oscillator.disconnect(); envelope.disconnect(); stereo?.disconnect(); };
    hiss.onended = () => { active.active.delete(hiss); hiss.disconnect(); noiseLevel.disconnect(); filter.disconnect(); };
    oscillator.start(t); oscillator.stop(t + duration);
    hiss.start(t); hiss.stop(t + duration);
    if (intro) console.info("[VERSE cinematic audio]", cue, context.state);
    return true;
  }, []);

  const setSpeechActive = useCallback((active: boolean) => {
    speaking.current = active;
    if (rig.current) update(rig.current, current.current);
  }, [update]);

  useEffect(() => {
    let lastHover = 0;

    function hover(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      if (!(event.target instanceof Element)) return;

      const target = event.target.closest(
        '.portal-nav a, .verse-assistant button'
      );

      if (!target) return;
      if (event.relatedTarget instanceof Node &&
          target.contains(event.relatedTarget)) return;

      if (performance.now() - lastHover < 180) return;
      lastHover = performance.now();
      play('hover');
    }

    function click(event: MouseEvent) {
      if (!event.isTrusted ||
          !(event.target instanceof Element)) return;
      if (event.target.closest(
        '.verse-assistant-close, .verse-prompts button'
      )) play('click');
    }

    window.addEventListener('pointerover', hover);
    window.addEventListener('click', click);

    return () => {
      window.removeEventListener('pointerover', hover);
      window.removeEventListener('click', click);
    };
  }, [play]);

  function save(patch: Partial<Settings>) {
    const next = { ...settings, ...patch };
    current.current = next;
    if (rig.current) update(rig.current, next);
    if (next.enabled && !next.muted) arm();
    persist(JSON.stringify(next));
  }

  return { available, settings, play, save, setSpeechActive, unlock: arm, voiceVolume: settings.muted ? 0 : settings.master * settings.voice };
}
