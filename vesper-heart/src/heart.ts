import * as THREE from 'three';
import heartVert from './shaders/heart.vert?raw';
import heartFrag from './shaders/heart.frag?raw';

/** Deterministic PRNG so the composition is identical on every visit. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const HEART_SCALE = 1.9;
const TAU = Math.PI * 2;

export const OUTLINE_LUT_WIDTH = 512;
export const OUTLINE_R_MAX = 1.25;

/**
 * Polar radius lookup for the classic heart curve, measured around a point on
 * the axis where the shape is star-shaped. Sampling by angle (instead of by
 * curve parameter) avoids the density cusp at the cleft and tip, so no bright
 * seam can ever form along the centre of the heart.
 */
export function createOutlineTexture(): THREE.DataTexture {
  const N = 2048;
  const px = new Float32Array(N);
  const py = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = (i / N) * TAU;
    const s = Math.sin(t);
    const c = Math.cos(t);
    px[i] = s * s * s;
    py[i] = (13 * c - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16;
  }

  const ox = 0;
  const oy = -0.2;
  const data = new Uint8Array(OUTLINE_LUT_WIDTH * 4);

  for (let k = 0; k < OUTLINE_LUT_WIDTH; k++) {
    const phi = (k / (OUTLINE_LUT_WIDTH - 1)) * Math.PI;
    const dx = Math.sin(phi);
    const dy = Math.cos(phi);
    let best = Infinity;

    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const ax = px[i] - ox;
      const ay = py[i] - oy;
      const ex = px[j] - px[i];
      const ey = py[j] - py[i];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const tt = (ax * ey - ay * ex) / den;
      if (tt <= 0) continue;
      const u = (ax * dy - ay * dx) / den;
      if (u < 0 || u >= 1) continue;
      if (tt < best) best = tt;
    }

    if (!Number.isFinite(best)) best = 0;
    const v = Math.round(Math.min(1, Math.max(0, best / OUTLINE_R_MAX)) * 65535);
    data[k * 4] = (v >> 8) & 255;
    data[k * 4 + 1] = v & 255;
    data[k * 4 + 2] = 0;
    data[k * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, OUTLINE_LUT_WIDTH, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface HeartWeave {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
  count: number;
}

/**
 * The heart is a parametric, puffed 3D form. Every particle is stored as
 * (t, f, side): angle around the outline, radial fill from the core (0..1)
 * and front/back. The vertex shader rebuilds the surface each frame, so
 * circulation, breathing, detachment and assembly all happen on the GPU.
 */
export function createHeartWeave(count: number): HeartWeave {
  const rnd = mulberry32(0x5eed1e);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const styles = new Float32Array(count * 4);
  const tints = new Float32Array(count * 4);

  const LANES = 30;
  const LANE_HALF = LANES / 2 - 1;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    const roll = rnd();
    let t = 0;
    let f = 0;
    let side: number;
    let size = 0.006;
    let bright = 0.7;
    let speed = 0;
    let kind = 2;
    let tintX = rnd();
    let tintY = rnd();
    let lanePhase = rnd();

    if (roll < 0.2) {
      // Rim: the incandescent membrane, almost all the way at f = 1.
      kind = 0;
      t = rnd() * TAU;
      f = 1 - 0.028 * Math.pow(rnd(), 2.2);
      side = rnd() < 0.5 ? 1 : -1;
      speed = (rnd() - 0.5) * 0.055;
      size = 0.0054 + 0.0044 * Math.pow(rnd(), 1.5);
      bright = 0.66 + 0.48 * rnd();
      tintY = rnd();
    } else if (roll < 0.49) {
      // Weave: 15 front + 15 back concentric fibres that circulate around the heart.
      kind = 1;
      const lane = Math.floor(rnd() * LANES);
      const half = lane >> 1;
      const laneT = half / LANE_HALF;
      side = lane & 1 ? -1 : 1;
      f = 0.70 + 0.29 * Math.pow(laneT, 0.86) + (rnd() - 0.5) * 0.0045;
      t = rnd() * TAU;
      speed = (lane & 1 ? -1 : 1) * (0.075 + 0.135 * rnd());
      size = 0.0042 + 0.0032 * rnd();
      bright = 0.56 + 0.44 * rnd();
      tintX = rnd();
      tintY = rnd() < 0.26 ? 0.78 + 0.22 * rnd() : rnd() * 0.5;
      lanePhase = laneT;
    } else if (roll < 0.92) {
      // Body: translucent tissue, sampled with an area-preserving radial
      // distribution (f ~ sqrt(u)) so the centre never collapses into a blob.
      kind = 2;
      t = rnd() * TAU;
      f = 0.055 + 0.93 * Math.pow(rnd(), 0.42);
      side = rnd() < 0.5 ? 1 : -1;
      speed = (rnd() - 0.5) * 0.07;
      size = 0.0038 + 0.0036 * Math.pow(rnd(), 1.25);
      bright = 0.13 + 0.21 * rnd();
      tintY = rnd();
    } else {
      // Inner: a few warm, dim embers deep in the core.
      kind = 3;
      t = rnd() * TAU;
      f = 0.025 + 0.56 * Math.sqrt(rnd());
      side = rnd() < 0.5 ? 1 : -1;
      speed = (rnd() - 0.5) * 0.11;
      size = 0.0038 + 0.0036 * rnd();
      bright = 0.15 + 0.22 * rnd();
      tintY = 0.3 + 0.7 * rnd();
    }

    pos[i3] = t;
    pos[i3 + 1] = Math.min(1, Math.max(0, f));
    pos[i3 + 2] = side;

    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();

    styles[i4] = size;
    styles[i4 + 1] = bright;
    styles[i4 + 2] = speed;
    styles[i4 + 3] = kind;

    tints[i4] = tintX;
    tints[i4 + 1] = tintY;
    tints[i4 + 2] = 0.075 + 0.095 * rnd();
    tints[i4 + 3] = lanePhase;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aStyle', new THREE.BufferAttribute(styles, 4));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tints, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 3.2);

  const uniforms: Record<string, THREE.IUniform> = {
    uOutline: { value: createOutlineTexture() },
    uTime: { value: 0 },
    uFlow: { value: 0 },
    uProjScale: { value: 1000 },
    uHeartScale: { value: HEART_SCALE },
    uAssemble: { value: 0 },
    uBeat: { value: 0 },
    uBeatLag: { value: 0 },
    uGlow: { value: 0 },
    uWaveR: { value: 0.1 },
    uWaveAmp: { value: 0 },
    uPointer: { value: new THREE.Vector3(0, 0, 0) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: heartVert,
    fragmentShader: heartFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 10;

  return { points, geometry, material, uniforms, count };
}
