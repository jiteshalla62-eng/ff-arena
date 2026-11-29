import * as THREE from 'three';

const colorOutput = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const themeUniforms = () => ({ energyTint: { value: new THREE.Color() }, tintAmount: { value: 0 } });
const themeColor = `
  uniform vec3 energyTint;
  uniform float tintAmount;
  vec3 tintEnergy(vec3 source) {
    float light = max(source.r,max(source.g,source.b));
    vec3 hue = mix(light * energyTint,vec3(light),smoothstep(.6,2.9,light)*.72);
    return mix(source,hue,tintAmount);
  }
`;

const noise = `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + vec3(.11,.17,.23));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise3(vec3 p) {
    vec3 i=floor(p), f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),
                   mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),
                   mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);
  }
  float turbulence(vec3 p) {
    float v = noise3(p) * .56;
    v += noise3(p * 2.09 + .7) * .28;
    v += noise3(p * 4.13 - .8) * .16;
    return v;
  }
`;

const sphereVertex = `
  varying vec3 localPoint;
  varying vec3 viewNormal;
  varying vec3 viewDirection;
  void main(){
    localPoint = normalize(position);
    viewNormal = normalize(normalMatrix * normal);
    vec4 p = modelViewMatrix * vec4(position, 1.0);
    viewDirection = -p.xyz;
    gl_Position = projectionMatrix * p;
  }
`;

export function plasmaLayer(radius: number, detail: number, layer: number, detailed = false) {
  const shell = layer !== 0;
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, power: { value: 0 }, layer: { value: layer }, gravity: { value: 0 }, ...themeUniforms() },
    transparent: true,
    depthWrite: !shell,
    blending: shell ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: sphereVertex,
    fragmentShader: `
      ${noise}
      ${themeColor}
      varying vec3 localPoint;
      varying vec3 viewNormal;
      varying vec3 viewDirection;
      uniform float time;
      uniform float power;
      uniform float layer;
      uniform float gravity;
      void main(){
        vec3 p = normalize(localPoint);
        vec3 flow = vec3(time*.16,-time*.21,time*.13);
        float a = turbulence(p*3.6+flow);
        vec3 warped = p*7.5 + vec3(a*3.1,a*-2.1,a*2.9) + flow*1.9;
        float b = turbulence(warped);
        float n = noise3(warped*3.1);
        ${detailed ? 'n = n * .72 + noise3(warped * 7.3 - flow) * .28; b += .085 * noise3(warped * 5.7);' : ''}
        float thread = pow(max(0.0,1.0-abs(sin(b*15.0 + p.y*7.0 + p.z*4.0))),8.0);
        float facing = max(0.0,dot(normalize(viewNormal),normalize(viewDirection)));
        float rim = pow(1.0-facing,3.0);
        vec3 deep = vec3(.004,.027,.155);
        vec3 blue = vec3(.012,.37,1.65);
        vec3 ice = vec3(.48,1.45,2.6);
        if(layer < .5) {
          float hot = smoothstep(.27,.84,facing*.77 + a*.25 + thread*.11);
          vec3 body = mix(deep*3.1,blue,clamp(b*.8+thread*.55,0.0,1.0));
          body = mix(body,ice*(1.0+.72*n),hot*.9);
          gl_FragColor = vec4(tintEnergy(body) * power * (1.0 - gravity * .97 * facing), smoothstep(.02,.24,power));
        } else {
          float veins = thread * smoothstep(.22,.72,a) * (.28 + n*.72);
          float dust = pow(max(.0,b),3.5) * (.42 + rim*.58);
          vec3 body = mix(deep,blue,rim*.84 + (1.0-rim)*veins*.67);
          body += ice * veins * (.42 + rim*.15);
          float alpha = (.04 + rim*.42 + veins*.49 + dust*.22) * power;
          if(layer>1.5) alpha *= .33;
          ${detailed ? 'if (layer > 2.75) alpha *= n * .48;' : ''}
          gl_FragColor = vec4(tintEnergy(body), alpha);
        }
        ${colorOutput}
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, detail, Math.round(detail * .66)), material);
  mesh.renderOrder = layer + 1;
  return mesh;
}

export function radiantSheet(size: number, type: number) {
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, energy: { value: 0 }, type: { value: type }, ...themeUniforms() },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 p; void main(){p=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `
      ${noise}
      ${themeColor}
      varying vec2 p;
      uniform float time;
      uniform float energy;
      uniform float type;
      void main(){
        float r = length(p);
        float angle = atan(p.y,p.x);
        vec3 blue = vec3(.014,.19,.89);
        vec3 cyan = vec3(.17,.81,1.9);
        float alpha;
        vec3 color;
        if(type < .5){
          float clouds = turbulence(vec3(p*3.0,time*.13));
          float disc = exp(-r*3.85)*(1.0-smoothstep(.45,.98,r));
          alpha = disc * (.65 + clouds*.72);
          color = mix(blue,cyan,exp(-r*14.0)*.52);
        }else if(type < 1.5){
          vec2 swirl = vec2(cos(angle+r*5.5),sin(angle+r*5.5));
          float flow = turbulence(vec3(swirl*(2.7+r*7.0),r*8.0-time*.67));
          float strands = pow(max(0.,sin(angle*8.0+r*19.0+flow*5.4-time*2.1)),7.0);
          float rims = exp(-abs(r-.78)*22.0) + .63*exp(-abs(r-.64)*38.0);
          alpha = (rims*(.34+flow*.72) + strands*flow*(.35+r*.68) + exp(-r*6.0)*.29) * (1.0-smoothstep(.82,.94,r));
          color = mix(blue,cyan,min(1.0,rims*.76+strands*.53+flow*.23));
        }else{
          float field = turbulence(vec3(p*12.0,time*.83));
          alpha = exp(-abs(r-.72)*30.0) * (.38+field*.6) * (1.0-smoothstep(.86,.98,r));
          color = mix(blue,cyan,field*.85);
        }
        gl_FragColor = vec4(tintEnergy(color),alpha*energy);
        ${colorOutput}
      }
    `,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
}

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function energyParticles(count: number, tunnel = false) {
  const random = seeded(tunnel ? 87 : 39);
  const positions = new Float32Array(count * 3);
  const parameters = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const z = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const belt = Math.sqrt(1 - z * z);
    positions.set([belt * Math.cos(angle), z, belt * Math.sin(angle)], i * 3);
    parameters.set([random(), random(), random()], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(parameters, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, gather: { value: 0 }, power: { value: 0 }, pixel: { value: 1 }, tunnel: { value: Number(tunnel) }, ...themeUniforms() },
    depthWrite: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 seed;
      uniform float time;
      uniform float gather;
      uniform float power;
      uniform float pixel;
      uniform int tunnel;
      varying float light;
      varying float heat;
      void main(){
        vec3 p;
        if(tunnel==1){
          float theta = seed.y*6.283 + sin(time*.55+seed.x*7.0)*.23;
          float radius = 1.1+sqrt(seed.x)*3.75;
          p=vec3(cos(theta)*radius,sin(theta)*radius,-fract(seed.z + time*(.045+seed.x*.024))*152.0);
        }else{
          float orbit = time*(.33+seed.y*.95) + seed.z*2.6;
          float radius = mix(3.3+seed.x*7.1, .62+pow(seed.x,.34)*2.95, gather);
          radius += sin(orbit*2.0 + seed.x*14.0)*(.12+.39*seed.y);
          vec3 v = position;
          v.xz = mat2(cos(orbit),sin(orbit),-sin(orbit),cos(orbit))*v.xz;
          v.xy = mat2(cos(orbit*.28),sin(orbit*.28),-sin(orbit*.28),cos(orbit*.28))*v.xy;
          p=v*radius;
        }
        vec4 view = modelViewMatrix*vec4(p,1.0);
        gl_Position = projectionMatrix*view;
        gl_PointSize = clamp((.7+pow(seed.y,3.0)*4.1)*pixel*8.2/max(2.0,-view.z),.7,7.2);
        light = power*(.27+seed.z*.73)*(.75+.25*sin(time*2.3+seed.y*25.0));
        heat=seed.y;
      }
    `,
    fragmentShader: `
      ${themeColor}
      varying float light;
      varying float heat;
      void main(){
        float r=length(gl_PointCoord-.5)*2.0;
        float soft=exp(-r*r*5.4)*(1.0-smoothstep(.67,1.0,r));
        gl_FragColor=vec4(tintEnergy(mix(vec3(.015,.28,1.3),vec3(.51,1.39,2.5),pow(heat,2.7))),soft*light);
        ${colorOutput}
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

function v3(random: () => number, radius: number) {
  const y = random() * 2 - 1;
  const angle = random() * Math.PI * 2;
  const side = Math.sqrt(1 - y * y);
  return new THREE.Vector3(Math.cos(angle) * side, y, Math.sin(angle) * side).multiplyScalar(radius);
}

export function lightningField(count: number, tunnel = false) {
  const random = seeded(tunnel ? 17 : 76);
  const geometry = new THREE.BufferGeometry();
  const coordinates = new Float32Array(count * 34 * 6);
  const colors = new Float32Array(coordinates.length);
  const position = new THREE.BufferAttribute(coordinates, 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  const bolts = Array.from({ length: count }, (_, index) => ({
    start: v3(random, .45 + random() * 1.55),
    end: v3(random, 2.15 + random() * (index % 3 === 0 ? 2.55 : .8)),
    seed: random() * 70,
  }));
  const start = new THREE.Vector3(), end = new THREE.Vector3(), now = new THREE.Vector3(), last = new THREE.Vector3();
  const branchStart = new THREE.Vector3(), branchEnd = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, .2).normalize();

  function update(time: number, strength: number, cameraZ = 0, tint?: THREE.Color, mix = 0) {
    lines.visible = strength > .015;
    if (!lines.visible) return;
    material.opacity = strength;
    let cursor = 0;
    const red = .16 + ((tint?.r ?? 0) * 1.45 - .16) * mix;
    const green = .73 + ((tint?.g ?? 0) * 1.45 - .73) * mix;
    const blue = 1.62 + ((tint?.b ?? 0) * 1.45 - 1.62) * mix;
    function segment(a: THREE.Vector3, b: THREE.Vector3, glow: number) {
      coordinates[cursor] = a.x;
      coordinates[cursor + 1] = a.y;
      coordinates[cursor + 2] = a.z;
      coordinates[cursor + 3] = b.x;
      coordinates[cursor + 4] = b.y;
      coordinates[cursor + 5] = b.z;
      colors[cursor] = glow * red;
      colors[cursor + 1] = glow * green;
      colors[cursor + 2] = glow * blue;
      colors[cursor + 3] = glow * (red + .02);
      colors[cursor + 4] = glow * (green + .09);
      colors[cursor + 5] = glow * (blue + .13);
      cursor += 6;
    }
    function trace(a: THREE.Vector3, b: THREE.Vector3, steps: number, seed: number, thickness: number, glow: number, anchor = false) {
      last.copy(a);
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const edge = Math.sin(t * Math.PI) * thickness;
        const phase = seed + step * 8.37;
        now.lerpVectors(a, b, t);
        now.x += Math.sin(phase + time * 11.7) * edge;
        now.y += Math.sin(phase * 1.7 - time * 8.6) * edge;
        now.z += Math.cos(phase * 2.13 + time * 6.4) * edge;
        segment(last, now, glow * (.75 + .25 * Math.sin(phase + time * 1.7)));
        last.copy(now);
        if (anchor && step === Math.floor(steps * .56)) branchStart.copy(now);
      }
    }
    for (let i = 0; i < count; i++) {
      const bolt = bolts[i];
      const phase = bolt.seed;
      if (tunnel) {
        const angle = phase + time * .29;
        const z = cameraZ - 4 - ((i * 7.1 + time * 13) % 42);
        start.set(4.56 * Math.cos(angle), 4.56 * Math.sin(angle), z);
        end.set(4.7 * Math.cos(angle + .54), 4.7 * Math.sin(angle + .54), z - 3.6 - (i % 4) * 1.8);
      } else {
        start.copy(bolt.start).applyAxisAngle(axis, time * .32 + Math.sin(time + phase) * .26);
        end.copy(bolt.end).applyAxisAngle(axis, time * (.26 + i % 4 * .025) + Math.cos(time * .85 + phase) * .2);
      }
      const glow = .43 + Math.pow(.5 + .5 * Math.sin(phase + time * (1.33 + i % 5 * .19)), 1.8) * 1.28;
      trace(start, end, 19, phase, tunnel ? .24 : .29, glow, true);
      branchEnd.lerpVectors(branchStart, end, .51).addScaledVector(bolt.start, .44);
      trace(branchStart, branchEnd, 7, phase + 13, .15, glow * .65);
      branchEnd.lerpVectors(branchStart, start, .44).addScaledVector(bolt.end, .36);
      trace(branchStart, branchEnd, 6, phase - 28, .12, glow * .38);
    }
    geometry.setDrawRange(0, cursor / 3);
    position.needsUpdate = color.needsUpdate = true;
  }

  return { lines, update };
}
