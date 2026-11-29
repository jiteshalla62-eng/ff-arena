import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { energyParticles, lightningField, plasmaLayer, radiantSheet, seeded } from './energy';
import { QUALITY, type RenderTier } from './quality';
import { reactorMode, type ReactorFeedback } from './reactor-feedback';
import type { ReactorTheme } from '../living/identity';
import { ENVIRONMENTS } from './appearance';

type SceneMode = 'intro' | 'reactor';

type DockRect = {
  x: number; y: number;
  w: number; h: number;
  W: number; H: number;
};

type SceneOptions = {
  onDockFrame: (time: number) => DockRect | null;
  tier: RenderTier;
  includeIntro: boolean;
  signal: AbortSignal;
  feedback: ReactorFeedback;
  onFrame: (second: number) => void;
  onFps: (fps: number) => void;
  onSlow: () => void;
  onContextLost: () => void;
};

const STATION = -145;
const TAU = Math.PI * 2;
const { lerp, clamp, smoothstep } = THREE.MathUtils;
const stage = (time: number, start: number, end: number) => smoothstep(time, start, end);

type ReactorMotion = { wavePhase: number; inward: number; turbulence: number; tint: number; tintColor: THREE.Color; shockProgress: number; gravity: number };
const themeStyle: Record<ReactorTheme, { color: number; mix: number; speed: number; orbit: number; gravity: number }> = {
  thunder: { color: 0x55bfff, mix: 0, speed: 1, orbit: .92, gravity: 0 },
  void: { color: 0x8b3ef5, mix: .88, speed: 1.12, orbit: .93, gravity: 0 },
  divine: { color: 0xffc14c, mix: .82, speed: .86, orbit: .91, gravity: 0 },
  singularity: { color: 0x92baff, mix: .67, speed: .68, orbit: .96, gravity: .95 },
  cosmic: { color: 0x746cff, mix: .58, speed: .81, orbit: .80, gravity: 0 },
  inferno: { color: 0xff4d1c, mix: .89, speed: 1.24, orbit: .91, gravity: 0 },
};

function tunnelModel(high: boolean) {
  const tunnel = new THREE.Group();
  const walls = new THREE.MeshStandardMaterial({ color: 0x19273a, metalness: .88, roughness: .38, side: THREE.BackSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0x243748, metalness: .9, roughness: .3 });
  const braces = new THREE.MeshStandardMaterial({ color: 0x111d30, metalness: .72, roughness: .38 });
  const neon = new THREE.MeshBasicMaterial({ color: new THREE.Color(.024, .29, 1.35) });
  const pale = new THREE.MeshBasicMaterial({ color: new THREE.Color(.13, .72, 1.48) });
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(5.13, 5.13, 144, 16, 1, true), walls);
  drum.rotation.x = Math.PI / 2;
  drum.position.z = -66;
  tunnel.add(drum);

  const object = new THREE.Object3D();
  const steps = high ? 32 : 23;
  const hoops = new THREE.InstancedMesh(new THREE.TorusGeometry(4.84, .14, high ? 8 : 5, 16), steel, steps);
  const trim = new THREE.InstancedMesh(new THREE.TorusGeometry(4.6, .026, 5, 16), neon, steps);
  const conduit = new THREE.InstancedMesh(new THREE.BoxGeometry(.075, .095, 3.82), neon, steps * 8);
  const plates = new THREE.InstancedMesh(new THREE.BoxGeometry(1.3, .18, 3.93), braces, steps * 8);
  const bolts = new THREE.InstancedMesh(new THREE.BoxGeometry(.17, .105, .41), pale, steps * 8);
  for (let i = 0; i < steps; i++) {
    const z = 4 - i * (139 / steps);
    object.position.set(0, 0, z);
    object.rotation.set(0, 0, Math.PI / 16);
    object.scale.setScalar(i % 6 === 0 ? 1.035 : 1);
    object.updateMatrix();
    hoops.setMatrixAt(i, object.matrix);
    object.position.z = z - .15;
    object.scale.setScalar(1);
    object.updateMatrix();
    trim.setMatrixAt(i, object.matrix);
    for (let j = 0; j < 8; j++) {
      const theta = j * TAU / 8 + Math.PI / 16;
      const slot = i * 8 + j;
      object.position.set(Math.cos(theta) * 4.93, Math.sin(theta) * 4.93, z - 1.85);
      object.rotation.z = theta - Math.PI / 2;
      object.updateMatrix();
      plates.setMatrixAt(slot, object.matrix);
      object.position.x *= .965;
      object.position.y *= .965;
      object.updateMatrix();
      conduit.setMatrixAt(slot, object.matrix);
      object.position.z = z - .5;
      object.updateMatrix();
      bolts.setMatrixAt(slot, object.matrix);
    }
  }
  tunnel.add(hoops, trim, conduit, plates, bolts);
  const stationRim = new THREE.Mesh(new THREE.TorusGeometry(4.72, .3, 10, 24), steel);
  stationRim.position.z = -136;
  tunnel.add(stationRim);
  return tunnel;
}

function reactorModel(tier: RenderTier) {
  const settings = QUALITY[tier];
  const high = tier !== 'low';
  const max = tier === 'max';
  const reactor = new THREE.Group();
  reactor.position.z = STATION;
  const detail = settings.sphereDetail;
  const core = plasmaLayer(1.39, detail, 0, max);
  const shell = plasmaLayer(2.36, detail, 1, max);
  const corona = plasmaLayer(2.73, detail, 2, max);
  const extraLayers = [[2.06, 1.5], [2.53, 2.5], [2.94, 3]]
    .slice(0, settings.layers - 3).map(([radius, layer]) => plasmaLayer(radius, detail, layer, max));
  const layers = [core, shell, corona, ...extraLayers];
  const haze = radiantSheet(16, 0);
  haze.position.z = -3.7;
  const particles = energyParticles(settings.particles);
  const thunder = lightningField(settings.arcs);
  const rings = new THREE.Group();
  const ringMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x1a3b5d, metalness: .89, roughness: max ? .26 : .34, emissive: 0x0554aa, emissiveIntensity: .49,
    clearcoat: max ? .31 : 0,
  });
  const trimMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(.04,.48,1.33), transparent: true, opacity: .68 });
  const blueEmissive = ringMaterial.emissive.clone();
  const blueTrim = trimMaterial.color.clone();
  const supports = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x172e46, roughness: .37, metalness: .89 });
  for (let i = 0; i < 3; i++) {
    const belt = new THREE.Group();
    belt.rotation.set(.88 + i * .57, .23 - i * .56, .17 + i * .79);
    const edge = new THREE.Mesh(new THREE.TorusGeometry(2.61 + .26 * i, .041, 7, high ? 110 : 58, i === 1 ? Math.PI * 1.8 : TAU), ringMaterial);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(2.65 + .26 * i, .015, 5, high ? 100 : 52, Math.PI * 1.15), trimMaterial);
    trim.rotation.z = i * 1.7;
    belt.add(edge, trim);
    const markers = new THREE.InstancedMesh(new THREE.BoxGeometry(.14, .068, .105), trimMaterial, 24);
    const layout = new THREE.Object3D();
    for (let j = 0; j < 24; j++) {
      const angle = j * TAU / 24;
      layout.position.set(Math.cos(angle) * (2.61 + .26 * i), Math.sin(angle) * (2.61 + .26 * i), 0);
      layout.rotation.z = angle - Math.PI / 2;
      layout.updateMatrix();
      markers.setMatrixAt(j, layout.matrix);
    }
    belt.add(markers);
    rings.add(belt);
  }

  const cradle = new THREE.Mesh(new THREE.CylinderGeometry(2.02, 2.6, .31, high ? 56 : 30), bodyMat);
  cradle.position.y = -2.98;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(2.08, .037, 5, high ? 98 : 48), trimMaterial);
  rim.position.y = -2.81;
  rim.rotation.x = Math.PI / 2;
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.88, .36, 30), bodyMat);
  socket.position.y = -2.75;
  supports.add(cradle, rim, socket);

  const waves = Array.from({ length: settings.waves }, () => radiantSheet(5, 2));
  const colored = [...layers, haze, particles, ...waves].map(object => object.material.uniforms);
  for (const wave of waves) wave.position.z = -.34;
  reactor.add(haze, core, shell, corona, ...extraLayers, particles, thunder.lines, rings, supports, ...waves);

  function update(time: number, power: number, gather: number, pixel: number, shock: number, home: boolean, motion?: ReactorMotion) {
    reactor.visible = power > .008;
    if (!reactor.visible) return;
    for (const layer of layers) {
      layer.material.uniforms.time.value = time;
      layer.material.uniforms.power.value = power;
      layer.material.uniforms.gravity.value = motion?.gravity ?? 0;
    }
    for (const uniforms of colored) {
      uniforms.tintAmount.value = motion?.tint ?? 0;
      if (motion) uniforms.energyTint.value.copy(motion.tintColor);
    }
    core.rotation.y = time * .29;
    shell.rotation.set(time * -.12, time * .31, .19);
    corona.rotation.set(.5 + time * .16, time * -.13, -.25);
    extraLayers.forEach((layer, i) => layer.rotation.set(time * .15, -time * .22, i * .75));
    haze.material.uniforms.time.value = time;
    haze.material.uniforms.energy.value = power * 1.17;
    particles.material.uniforms.time.value = time;
    particles.material.uniforms.gather.value = gather;
    particles.material.uniforms.power.value = power * (.86 + shock * .28);
    particles.material.uniforms.pixel.value = pixel;
    thunder.update(time, power * (.85 + shock * .25 + (motion?.turbulence ?? 0) * .23), 0, motion?.tintColor, motion?.tint);
    rings.rotation.set(.24 + Math.sin(time * .42) * .17, time * .21, .18 + time * .09);
    ringMaterial.emissiveIntensity = .37 + shock * .76;
    trimMaterial.opacity = power * .86;
    if (motion) {
      ringMaterial.emissive.copy(blueEmissive).lerp(motion.tintColor, motion.tint);
      ringMaterial.emissiveIntensity += motion.tint * .52;
      trimMaterial.color.copy(blueTrim).lerp(motion.tintColor, motion.tint);
    } else { ringMaterial.emissive.copy(blueEmissive); trimMaterial.color.copy(blueTrim); }
    supports.visible = home || power > .66;
    for (let i = 0; i < waves.length; i++) {
      const steady = THREE.MathUtils.euclideanModulo((motion?.wavePhase ?? time * .21) + i * (waves.length === 2 ? .52 : 1 / waves.length), 1);
      const spread = motion && motion.shockProgress < 1 ? clamp(motion.shockProgress * 1.32 - i * .062, 0, 1)
        : home ? steady : clamp(shock + i * .17, 0, 1);
      const wave = waves[i];
      wave.scale.setScalar(1.14 + spread * (home ? 1.6 + shock * 2 : 3.5));
      wave.material.uniforms.energy.value = (home ? .17 + shock * .44 + (motion?.inward ?? 0) * .12 : .88 * Math.min(1, shock * 12)) * Math.sin(spread * Math.PI) * power;
      wave.material.uniforms.time.value = time + i;
    }
  }

  return { reactor, update };
}

function portalModel(high: boolean) {
  const portal = new THREE.Group();
  portal.position.z = STATION + .25;
  const vortex = radiantSheet(11, 1);
  const haze = radiantSheet(19, 0);
  haze.position.z = -.37;
  const rings = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    color: new THREE.Color(.065, .57, 1.28), opacity: 0 });
  for (let i = 0; i < 4; i++) {
    const arc = new THREE.Mesh(new THREE.TorusGeometry(3.45 + i * .36, i === 0 ? .065 : .028, 8, high ? 132 : 68, i === 0 ? TAU : TAU * .71), material);
    arc.rotation.set(i * .15, -i * .119, i * 2.08);
    rings.add(arc);
  }
  const thunder = lightningField(high ? 18 : 8);
  thunder.lines.scale.set(1.34, 1.34, .42);
  portal.add(haze, vortex, rings, thunder.lines);
  function update(time: number, power: number) {
    portal.visible = power > .004;
    if (!portal.visible) return;
    vortex.material.uniforms.time.value = time * 1.21;
    vortex.material.uniforms.energy.value = power * 1.1;
    haze.material.uniforms.energy.value = power * 1.45;
    haze.material.uniforms.time.value = time;
    material.opacity = power * .88;
    rings.rotation.z = time * .72;
    rings.children.forEach((ring, i) => { ring.rotation.z = time * (.3 - i * .21) + i * 2.08; });
    thunder.update(time * 1.27, power * .91);
  }
  return { portal, update };
}

type Shard = { object: THREE.Mesh; target: THREE.Vector3; offset: THREE.Vector3; spin: THREE.Vector3; delay: number };

async function emblemModel(signal: AbortSignal, high: boolean) {
  const group = new THREE.Group();
  group.position.set(0, .28, STATION + 3.38);
  const shards: Shard[] = [];
  const svg = await fetch('/battleverse-icon.svg', { signal });
  if (!svg.ok) throw new Error('BATTLE_VERSE emblem is unavailable.');
  const { paths } = new SVGLoader().parse(await svg.text());
  const mark = new THREE.Group();
  mark.scale.set(.088, -.088, .088);
  mark.position.set(-32 * .088, 32 * .088, 0);
  const random = seeded(341);
  const edge = new THREE.MeshPhysicalMaterial({ color: 0x1b528c, metalness: .77, roughness: .29, emissive: 0x1677ce, emissiveIntensity: .65 });
  const outlineMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(.065, .63, 1.55), transparent: true, opacity: 0 });
  const highlights = [0x26364f, 0xe1edf4, 0x399be2].map((color, i) => new THREE.MeshPhysicalMaterial({
    color, metalness: i === 0 ? .94 : .73, roughness: i === 0 ? .34 : .28, clearcoat: .36,
    clearcoatRoughness: .2, anisotropy: .59, anisotropyRotation: i * .57, envMapIntensity: 1.2,
    emissive: i === 2 ? 0x064b89 : 0x051125, emissiveIntensity: i === 2 ? .5 : .14,
  }));
  const frontOffset = [-2.6, .38, .4];
  paths.filter(path => path.userData?.node instanceof Element && path.userData.node.localName === 'path').forEach((path, index) => {
    const lift = frontOffset[index] ?? 0;
    const thickness = index === 0 ? 2.9 : 1.22;
    const geometry = new THREE.ExtrudeGeometry(SVGLoader.createShapes(path), {
      depth: thickness, bevelEnabled: true, bevelThickness: index === 0 ? .67 : .37,
      bevelSize: index === 0 ? .55 : .31, bevelSegments: high ? 3 : 2, curveSegments: high ? 14 : 8,
    });
    const vertices = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const partitions = new Map<string, { positions: number[]; normals: number[]; uvs: number[]; material: THREE.Material }>();
    for (const section of geometry.groups) {
      for (let i = section.start; i < section.start + section.count; i += 3) {
        const x = (vertices.getX(i) + vertices.getX(i + 1) + vertices.getX(i + 2)) / 3;
        const y = (vertices.getY(i) + vertices.getY(i + 1) + vertices.getY(i + 2)) / 3;
        const key = `${Math.floor(x / 12)}:${Math.floor(y / 12)}:${section.materialIndex}`;
        let part = partitions.get(key);
        if (!part) {
          part = { positions: [], normals: [], uvs: [], material: section.materialIndex === 0 ? highlights[index] ?? highlights[0] : edge };
          partitions.set(key, part);
        }
        for (let j = i; j < i + 3; j++) {
          part.positions.push(vertices.getX(j), vertices.getY(j), vertices.getZ(j));
          part.normals.push(normals.getX(j), normals.getY(j), normals.getZ(j));
          part.uvs.push(uv.getX(j), uv.getY(j));
        }
      }
    }
    geometry.dispose();
    for (const part of partitions.values()) {
      const piece = new THREE.BufferGeometry();
      piece.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
      piece.setAttribute('normal', new THREE.Float32BufferAttribute(part.normals, 3));
      // The logo's anisotropic metal shader derives its tangent frame from these UVs.
      piece.setAttribute('uv', new THREE.Float32BufferAttribute(part.uvs, 2));
      piece.computeBoundingBox();
      const target = piece.boundingBox!.getCenter(new THREE.Vector3());
      piece.translate(-target.x, -target.y, -target.z);
      target.z += lift;
      const object = new THREE.Mesh(piece, part.material);
      const angle = random() * TAU;
      const distance = 45 + random() * 83;
      shards.push({ object, target, offset: new THREE.Vector3(Math.cos(angle) * distance, Math.sin(angle) * distance, (random() - .52) * 115),
        spin: new THREE.Vector3((random() - .5) * 5.5, (random() - .5) * 6.5, (random() - .5) * 4), delay: random() * .56 });
      mark.add(object);
    }
    if (index === 0) {
      for (const part of path.subPaths) {
        const stroke = SVGLoader.pointsToStroke(part.getPoints(high ? 18 : 10), SVGLoader.getStrokeStyle(.7, '#58b9ff', 'round', 'round'));
        if (!stroke) continue;
        const border = new THREE.Mesh(stroke, outlineMaterial);
        border.position.z = .62;
        mark.add(border);
      }
    }
  });
  group.add(mark);

  function update(time: number) {
    group.visible = time > 3.87 && time < 6.95;
    if (!group.visible) return;
    const depart = stage(time, 6.05, 6.95);
    group.rotation.set(.082 * Math.sin((time - 4) * 1.7), -.3 + stage(time, 4.05, 5.62) * .37 + depart * .36, -.052 + depart * .2);
    group.scale.setScalar(1 - depart * .91);
    group.position.set(0, .28, STATION + 3.38 - depart * 3.4);
    edge.emissiveIntensity = .55 + .67 * stage(time, 5.05, 5.71);
    outlineMaterial.opacity = stage(time, 5.25, 5.64) * .86 * (1 - depart);
    for (const shard of shards) {
      const arrive = stage(time, 3.92 + shard.delay, 5.49 + shard.delay * .29);
      const drift = 1 - arrive;
      shard.object.position.copy(shard.target).addScaledVector(shard.offset, drift);
      shard.object.rotation.set(shard.spin.x * drift, shard.spin.y * drift, shard.spin.z * drift);
    }
  }
  return { group, update };
}

function illuminate(scene: THREE.Scene) {
  const base = new THREE.HemisphereLight(0x90b9ff, 0x020612, .61);
  const key = new THREE.PointLight(0xa7d4ff, 88, 22, 1.54);
  key.position.set(-4.8, 5, STATION + 8.5);
  const fill = new THREE.PointLight(0x0063ff, 104, 29, 1.52);
  fill.position.set(4.4, .22, STATION + 4);
  const cameraLight = new THREE.PointLight(0x4595ff, 22, 25, 1.17);
  const engine = new THREE.PointLight(0x0f73ff, 110, 24, 1.38);
  engine.position.set(0, 0, STATION + 1.1);
  scene.add(base, key, fill, cameraLight, engine);
  return { cameraLight, engine, fill };
}

export function webglAvailable() {
  return typeof window !== 'undefined' && !!window.WebGL2RenderingContext;
}

export async function createVerseScene({ tier, includeIntro, signal, feedback, onFrame, onDockFrame, onFps, onSlow, onContextLost }: SceneOptions) {
  const settings = QUALITY[tier];
  const high = tier !== 'low';
  const emblem = includeIntro ? await emblemModel(signal, high) : null;
  const scene = new THREE.Scene();
  if (emblem) scene.add(emblem.group);
  if (signal.aborted) { disposeScene(scene); throw signal.reason; }
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: false, antialias: false, powerPreference: high ? 'high-performance' : 'low-power' });
  } catch (error) {
    disposeScene(scene);
    throw error;
  }
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.className = 'verse-gl';
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  const contextLost = (event: Event) => { event.preventDefault(); onContextLost(); };
  renderer.domElement.addEventListener('webglcontextlost', contextLost);

  const camera = new THREE.PerspectiveCamera(49, 1, .075, 215);
  const background = new THREE.Color(0x040a17);
  scene.background = background;
  const fog = new THREE.FogExp2(0x030818, .033);
  scene.fog = fog;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, .07, .1, 60, { size: settings.reflections });
  room.dispose();
  pmrem.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = .7;
  const lights = illuminate(scene);
  const reactor = reactorModel(tier);
  scene.add(reactor.reactor);

  function buildIntro(logo: NonNullable<typeof emblem>) {
    const tunnel = tunnelModel(high);
    const tunnelSparks = energyParticles(high ? 1700 : 610, true);
    const tunnelThunder = lightningField(high ? 17 : 8, true);
    tunnel.add(tunnelSparks, tunnelThunder.lines);
    const portal = portalModel(high);
    scene.add(tunnel, portal.portal);
    return { tunnel, tunnelSparks, tunnelThunder, portal, emblem: logo };
  }

  let intro = emblem ? buildIntro(emblem) : null;
  let confirmationPortal: ReturnType<typeof portalModel> | null = null;

  const composer = high ? new EffectComposer(renderer) : null;
  const bloom = settings.bloom && new UnrealBloomPass(new THREE.Vector2(1, 1), settings.bloom[0], settings.bloom[1], settings.bloom[2]);
  const output = composer ? new OutputPass() : null;
  if (composer && bloom && output) {
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(output);
  }

  let frame = 0;
  let running = false;
  let disposed = false;
  let last = 0;
  let nextFrame = 0;
  let sampleStart = 0;
  let sampledFrames = 0;
  let hudStart = 0;
  let hudFrames = 0;
  let slowWindows = 0;
  let elapsed = 0;
  let mode: SceneMode = 'intro';
  let pixel = 1;
  let host: HTMLDivElement | null = null;
  let reactorTime = 3.5;
  const reactorMotion: ReactorMotion = { wavePhase: reactorTime * .21, inward: 0, turbulence: 0, tint: 0, tintColor: new THREE.Color(), shockProgress: 1, gravity: 0 };
  const modeColor = new THREE.Color();
  const roomTone = new THREE.Color();
  const cameraAim = new THREE.Vector3();
  const resize = new ResizeObserver(size);

  function size() {
    if (!host || disposed) return;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    pixel = Math.min((window.devicePixelRatio || 1) * (tier === 'max' ? 1.15 : 1), settings.pixelRatio,
      Math.sqrt(settings.pixelBudget / (width * height)));
    renderer.setPixelRatio(pixel);
    renderer.setSize(width, height, false);
    composer?.setPixelRatio(pixel);
    composer?.setSize(width, height);
    camera.aspect = width / height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(48 / 2)) * Math.max(1, .96 / camera.aspect)));
    camera.updateProjectionMatrix();
  }


  const dockMatrix = new THREE.Matrix4();
  const dockPosition = new THREE.Vector3(0, .45, STATION + 9.75);
  const dockAim = new THREE.Vector3(0, -.16, STATION);
  const dockColor = new THREE.Color();
  const flipAxis = new THREE.Vector3(1, 0, 0);
  const flip = new THREE.Quaternion();

  function dockProjection(rect: DockRect) {
    camera.aspect = rect.w / rect.h;
    camera.fov = THREE.MathUtils.radToDeg(
      2 * Math.atan(
        Math.tan(THREE.MathUtils.degToRad(24)) *
        Math.max(1, .96 / camera.aspect)
      )
    );
    camera.updateProjectionMatrix();

    dockMatrix.set(
      rect.w / rect.W, 0, 0,
      (2 * rect.x + rect.w) / rect.W - 1,
      0, rect.h / rect.H, 0,
      1 - (2 * rect.y + rect.h) / rect.H,
      0, 0, 1, 0,
      0, 0, 0, 1
    );

    camera.projectionMatrix.premultiply(dockMatrix);
    camera.projectionMatrixInverse
      .copy(camera.projectionMatrix).invert();
  }

  function cinematic(time: number) {
    if (!intro) return;
    const { tunnel, tunnelThunder, tunnelSparks, emblem, portal } = intro;
    const intoTunnel = Math.pow(clamp(time / 2, 0, 1), 1.48);
    const arrival = stage(time, 1.92, 3.95);
    const assemble = stage(time, 3.9, 5.92);
    const cross = 0;
    const formingPortal = 0;

    const dock = stage(time, 6, 8);
    const angle = TAU * stage(time, 5.98, 7.85);

    reactor.reactor.rotation.set(angle, 0, 0);

    const glow = stage(time, .08, .65);
    tunnel.visible = time < 2.28;
    fog.density = lerp(.039, .009, stage(time, 1.72, 2.42));
    scene.background = background.setRGB(.0028 * glow, .0068 * glow, .016 * glow);
    camera.position.set(Math.sin(time * 2.4) * .23 * (1 - arrival) + Math.sin(time * .9) * arrival * .37,
      Math.sin(time * 1.77) * .14 * (1 - arrival) + .22 * arrival, lerp(4.2, STATION + 21, intoTunnel) - arrival * 10.9 - assemble * .88 - cross * 15.85);
    cameraAim.set(Math.sin(time * 1.05) * .2 * (1 - cross), .13 * arrival, camera.position.z - 12);
    camera.position.lerp(dockPosition, dock);
    cameraAim.lerp(dockAim, dock);
    camera.lookAt(cameraAim);
    camera.rotateZ(lerp(.07 * Math.sin(time * 1.58), -.023 * Math.sin(time * .71), arrival) + cross * .12);
    if (dock > 0) {
      camera.rotateZ(-lerp(
        .07 * Math.sin(time * 1.58),
        -.023 * Math.sin(time * .71),
        arrival
      ) * dock);
    }
    lights.cameraLight.position.copy(camera.position);
    lights.cameraLight.position.z -= 4.6;
    lights.cameraLight.intensity = glow * (18 + 26 * Math.pow(.5 + .5 * Math.sin(time * 5.1), 2)) * (1 - arrival);
    lights.engine.intensity = (21 + 88 * arrival + 37 * formingPortal) * stage(time, .52, 1.38);
    lights.fill.position.x = 4.4 + Math.sin(time * 2.3) * 1.8;
    if (tunnel.visible) {
      tunnelSparks.material.uniforms.time.value = time;
      tunnelSparks.material.uniforms.power.value = glow * (1 - stage(time, 1.86, 2.28));
      tunnelSparks.material.uniforms.pixel.value = pixel;
      tunnelThunder.update(time * 1.3, glow * .9 * (1 - stage(time, 1.77, 2.15)), camera.position.z);
    }
    reactor.update(time, lerp(stage(time, 1.14, 2.79) * (1 - .35 * assemble), 1, dock),
      lerp(stage(time, 1.82, 3.64), .92, dock),
      pixel,
      clamp((time - 5.22) / .95, 0, 1) * (1 - dock),
      dock > .5);
    emblem.update(time);

    if (emblem.group.visible && dock > 0) {
      flip.setFromAxisAngle(flipAxis, angle);
      emblem.group.position.z -= STATION;
      emblem.group.position.applyQuaternion(flip);
      emblem.group.position.z += STATION;
      emblem.group.quaternion.premultiply(flip);
    }

    portal.update(time, formingPortal);

    dockColor.setRGB(.008, .018, .038);

    if (feedback.environment !== 'thunder') {
      dockColor.lerp(
        roomTone.setHex(ENVIRONMENTS[feedback.environment].color),
        .66
      );
    }

    background.lerp(dockColor, dock);
    renderer.toneMappingExposure = lerp(
      glow * lerp(.9, 1.08, arrival),
      feedback.night ? .66 : .94,
      dock
    );
    lights.engine.intensity = lerp(
      lights.engine.intensity, 91, dock
    );
  }

  function idle(time: number, now: number, delta: number) {
    scene.background = background.setRGB(.008, .018, .038);
    if (feedback.environment !== 'thunder') background.lerp(roomTone.setHex(ENVIRONMENTS[feedback.environment].color), .66);
    fog.density = .009;
    const drift = time * .25;
    camera.position.set(Math.sin(drift) * 1.09, .45 + Math.sin(drift * .83) * .3, STATION + 9.75);
    cameraAim.set(0, -.16, STATION);
    camera.lookAt(cameraAim);
    lights.cameraLight.intensity = 0;
    const operation = reactorMode(feedback, now);
    const theme = themeStyle[feedback.theme];
    const mix = 1 - Math.exp(-delta * 7.5);
    reactorMotion.inward = lerp(reactorMotion.inward, operation === 'listening' ? 1 : 0, mix);
    reactorMotion.turbulence = lerp(reactorMotion.turbulence, operation === 'thinking' ? 1 : 0, mix);
    const alarm = operation === 'error' || operation === 'alert';
    const alarmAge = (now - (operation === 'alert' ? feedback.alertAt : feedback.changedAt)) / 850;
    const color = alarm ? 0xff931c : operation === 'battle' ? 0xff5931 : operation === 'victory' ? 0xffd565 : operation === 'responding' ? 0x795bff : theme.color;
    reactorMotion.tintColor.lerp(modeColor.setHex(color), mix);
    const accent = alarm ? Math.sin(clamp(alarmAge, 0, 1) * Math.PI) * .72
      : operation === 'battle' ? .42 : operation === 'victory' ? .8 : operation === 'responding' ? Math.max(.23, theme.mix * .8) : theme.mix;
    reactorMotion.tint = lerp(reactorMotion.tint, accent, mix);
    reactorMotion.gravity = lerp(reactorMotion.gravity, theme.gravity, mix);
    reactorMotion.wavePhase += delta * lerp(.21, -.39, reactorMotion.inward);
    reactorTime += delta * ((feedback.night ? .65 : 1) * theme.speed + reactorMotion.turbulence * .81);
    const shockAge = clamp((now - (operation === 'victory' ? feedback.victoryAt : feedback.shockAt)) / 740, 0, 1);
    reactorMotion.shockProgress = shockAge;
    const shock = Math.sin(Math.PI * shockAge) * (1 - .42 * shockAge);
    const speech = clamp(1 - (now - feedback.speechAt) / 220, 0, 1);
    const rhythm = feedback.state === 'responding' ? .12 * (1 + Math.sin((now - feedback.changedAt) * .013)) : 0;
    const pulse = Math.max(rhythm, speech * .33);
    const power = 1 + shock * .31 + pulse * .36;
    const age = (now - feedback.registrationAt) / 1000;
    const confirmation = age >= 0 && age < 2.8 ? stage(age, .12, .92) * (1 - stage(age, 1.8, 2.8)) : 0;
    if (confirmation && !confirmationPortal) {
      confirmationPortal = portalModel(high);
      confirmationPortal.portal.position.z = STATION + .15;
      confirmationPortal.portal.scale.setScalar(.73);
      scene.add(confirmationPortal.portal);
    }
    if (confirmationPortal) confirmationPortal.update(time, confirmation * .62);
    lights.engine.intensity = 91 + 16 * Math.sin(time * 1.6) + shock * 33 + pulse * 19 + confirmation * 24;
    renderer.toneMappingExposure = lerp(renderer.toneMappingExposure, (feedback.night ? .66 : .94) + shock * .1 + pulse * .08, mix);
    reactor.update(reactorTime, power + confirmation * .19, theme.orbit + reactorMotion.inward * (1 - theme.orbit), pixel, shock, true, reactorMotion);
  }

  function render(now: number) {
    frame = 0;
    if (!running || disposed) return;
    const interval = 1000 / (mode === 'intro' ? settings.introFps : settings.fps);
    if (now >= nextFrame - .7) {
      const delta = last ? (now - last) / 1000 : 0;
      elapsed += delta;
      nextFrame = nextFrame && now - nextFrame < interval ? nextFrame + interval : now + interval;
      last = now;
      if (mode === 'intro') {
        const rect = onDockFrame(elapsed);
        if (rect) dockProjection(rect);
        cinematic(Math.min(elapsed, 8));
      }
      else idle(elapsed, now, Math.min(delta, .1));
      try {
        if (composer) composer.render();
        else renderer.render(scene, camera);
      } catch {
        onContextLost();
        return;
      }
      if (mode === 'intro') onFrame(elapsed);
      else {
        if (!hudStart) hudStart = now;
        if (now - hudStart >= 900) {
          onFps(Math.round(hudFrames * 1000 / (now - hudStart)));
          hudStart = now;
          hudFrames = 0;
        }
        hudFrames++;
        if (!sampleStart) sampleStart = now;
        sampledFrames++;
        if (now - sampleStart >= 3500) {
          const fps = sampledFrames * 1000 / (now - sampleStart);
          slowWindows = fps < Math.min(60, settings.fps) * .52 ? slowWindows + 1 : 0;
          if (slowWindows === 2) onSlow();
          sampleStart = now;
          sampledFrames = 0;
        }
      }
    }
    if (running && !disposed && !frame) frame = requestAnimationFrame(render);
  }

  return {
    async prepareReplay() {
      if (disposed || intro) return !disposed;
      const logo = await emblemModel(signal, high);
      if (disposed || signal.aborted) { disposeScene(logo.group); return false; }
      scene.add(logo.group);
      intro = buildIntro(logo);
      return true;
    },
    attach(nextHost: HTMLDivElement, nextMode: SceneMode, introTime: number) {
      host = nextHost;
      if (mode !== nextMode || !renderer.domElement.isConnected) { elapsed = nextMode === 'intro' ? introTime : 0; last = nextFrame = 0; }

      mode = nextMode;
      reactor.reactor.rotation.set(0, 0, 0);
      if (mode === 'reactor' && introTime >= 8) {
        reactorTime = 8;
      }
      if (mode === 'intro' && confirmationPortal) confirmationPortal.portal.visible = false;
      if (mode === 'reactor' && intro) {
        for (const object of [intro.tunnel, intro.emblem.group, intro.portal.portal]) {
          scene.remove(object);
          disposeScene(object);
        }
        intro = null;
      }
      if (bloom && settings.bloom) {
        bloom.strength = settings.bloom[0] * (mode === 'reactor' ? .69 : 1);
        bloom.radius = settings.bloom[1] * (mode === 'reactor' ? .82 : 1);
      }
      nextHost.appendChild(renderer.domElement);
      resize.disconnect();
      resize.observe(nextHost);
      size();

      if (mode === 'reactor') {
        idle(0, performance.now(), 0);
        if (composer) composer.render();
        else renderer.render(scene, camera);
      }
    },
    run(enabled: boolean) {
      if (disposed || running === enabled) return;
      running = enabled;
      last = nextFrame = sampleStart = sampledFrames = slowWindows = hudStart = hudFrames = 0;
      if (enabled) frame = requestAnimationFrame(render);
      else { cancelAnimationFrame(frame); frame = 0; }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      cancelAnimationFrame(frame);
      resize.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      renderer.domElement.remove();
      disposeScene(scene);
      environment.dispose();
      output?.dispose();
      bloom?.dispose();
      composer?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

function disposeScene(scene: THREE.Object3D) {
  const geometry = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  scene.traverse(child => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Points) {
      geometry.add(child.geometry);
      for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material);
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
  });
  for (const g of geometry) g.dispose();
  for (const m of materials) m.dispose();
}
