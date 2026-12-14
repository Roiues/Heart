import * as THREE from 'three';
import { mulberry32, createOutlineTexture } from './heart';
import echoVert from './shaders/echo.vert?raw';
import screenVert from './shaders/screen.vert?raw';
import fogFrag from './shaders/fog.frag?raw';
import dustVert from './shaders/dust.vert?raw';
import motesVert from './shaders/motes.vert?raw';
import bokehVert from './shaders/bokeh.vert?raw';
import bokehFrag from './shaders/bokeh.frag?raw';
import sparkFrag from './shaders/heart.frag?raw';
import billboardVert from './shaders/billboard.vert?raw';
import coreFrag from './shaders/core.frag?raw';
import shockFrag from './shaders/shock.frag?raw';

const TAU = Math.PI * 2;

type Uniforms = Record<string, THREE.IUniform>;

export interface FogSystem {
  mesh: THREE.Mesh;
  uniforms: Uniforms;
}

export function createFog(octaves: number): FogSystem {
  const uniforms: Uniforms = {
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uFade: { value: 0 },
    uGlow: { value: 0 },
    uCore: { value: 0 },
    uHeartUv: { value: new THREE.Vector2(0.5, 0.5) },
    uHaloRadius: { value: 0.36 },
    uPointer: { value: new THREE.Vector2(0, 0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: screenVert,
    fragmentShader: fogFrag,
    defines: { OCTAVES: octaves },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, uniforms };
}

export interface DustSystem {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  uniforms: Uniforms;
  count: number;
}

export function createDust(count: number): DustSystem {
  const rnd = mulberry32(0xd057);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    pos[i3] = (rnd() * 2 - 1) * 7.4;
    pos[i3 + 1] = (rnd() * 2 - 1) * 4.6;
    pos[i3 + 2] = -6.2 + rnd() * 8.4;
    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 16);

  const uniforms: Uniforms = {
    uFlow: { value: 0 },
    uProjScale: { value: 1000 },
    uFade: { value: 0 },
    uGlow: { value: 0 },
    uConverge: { value: 0 },
    uPointer: { value: new THREE.Vector2(0, 0) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: dustVert,
    fragmentShader: sparkFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 1;
  return { points, geometry, uniforms, count };
}

export interface MotesSystem {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  uniforms: Uniforms;
  count: number;
}

/** Orbiting embers that live in the heart's local space. */
export function createMotes(count: number): MotesSystem {
  const rnd = mulberry32(0xe11be);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const styles = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    pos[i3] = rnd() * TAU;
    pos[i3 + 1] = 0.96 + 0.86 * Math.pow(rnd(), 0.78);
    pos[i3 + 2] = (rnd() - 0.5) * 0.46;

    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();

    const colorRoll = Math.pow(rnd(), 1.35);
    styles[i4] = 0.0052 + 0.0068 * Math.pow(rnd(), 1.4);
    styles[i4 + 1] = 0.68 + 0.78 * rnd();
    styles[i4 + 2] = 0.075 + 0.145 * rnd();
    styles[i4 + 3] = colorRoll;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aStyle', new THREE.BufferAttribute(styles, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);

  const uniforms: Uniforms = {
    uFlow: { value: 0 },
    uSpin: { value: 1 },
    uProjScale: { value: 1000 },
    uHeartScale: { value: 1.9 },
    uFade: { value: 0 },
    uBeat: { value: 0 },
    uGlow: { value: 0 },
    uConverge: { value: 0 },
    uPointer: { value: new THREE.Vector3() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: motesVert,
    fragmentShader: sparkFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 12;
  return { points, geometry, uniforms, count };
}

/**
 * The ember nucleus: a small, fast carousel of golden sparks orbiting the
 * core. It reuses the motes shader with a tighter radius and faster spin.
 */
export function createNucleus(count: number): MotesSystem {
  const rnd = mulberry32(0xc0e);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const styles = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    pos[i3] = rnd() * TAU;
    pos[i3 + 1] = 0.03 + 0.41 * Math.pow(rnd(), 1.12);
    pos[i3 + 2] = (rnd() - 0.5) * 0.04;

    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();

    const colorRoll = rnd() < 0.1 ? 0.86 + 0.14 * rnd() : 0.3 + 0.44 * rnd();
    styles[i4] = 0.0038 + 0.0048 * Math.pow(rnd(), 1.35);
    styles[i4 + 1] = 1.0 + 1.05 * rnd();
    styles[i4 + 2] = 0.3;
    styles[i4 + 3] = colorRoll;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aStyle', new THREE.BufferAttribute(styles, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);

  const uniforms: Uniforms = {
    uFlow: { value: 0 },
    uSpin: { value: 4.4 },
    uProjScale: { value: 1000 },
    uHeartScale: { value: 1.9 },
    uFade: { value: 0 },
    uBeat: { value: 0 },
    uGlow: { value: 0 },
    uConverge: { value: 0 },
    uPointer: { value: new THREE.Vector3() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: motesVert,
    fragmentShader: sparkFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.position.set(0, -0.041352, 0);
  points.frustumCulled = false;
  points.renderOrder = 13;
  return { points, geometry, uniforms, count };
}

export interface EchoSystem {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  uniforms: Uniforms;
  count: number;
}

/**
 * The spectral echo: an exhaled ghost of the heart that expands and dissolves
 * with every strong beat. It uses the same polar outline as the main weave.
 */
export function createEcho(count: number): EchoSystem {
  const rnd = mulberry32(0xec40);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const echo = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    pos[i3] = 0;
    pos[i3 + 1] = 0;
    pos[i3 + 2] = 0;

    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();

    echo[i4] = rnd() * TAU;
    echo[i4 + 1] = 0.962 + 0.06 * Math.pow(rnd(), 0.8);
    echo[i4 + 2] = rnd() < 0.5 ? 1 : -1;
    echo[i4 + 3] = rnd();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aEcho', new THREE.BufferAttribute(echo, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3.5);

  const uniforms: Uniforms = {
    uOutline: { value: createOutlineTexture() },
    uFlow: { value: 0 },
    uProjScale: { value: 1000 },
    uHeartScale: { value: 1.9 },
    uEcho: { value: 0 },
    uEchoAmp: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: echoVert,
    fragmentShader: sparkFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return { points, geometry, uniforms, count };
}

export interface BokehSystem {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  uniforms: Uniforms;
  count: number;
}

/** Large, almost invisible out-of-focus orbs at the edges of the lens. */
export function createBokeh(count: number): BokehSystem {
  const rnd = mulberry32(0xb0ce4);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    let x: number;
    let y: number;
    if (rnd() < 0.28) {
      x = (rnd() < 0.5 ? -1 : 1) * (0.72 + 0.42 * rnd());
      y = (rnd() < 0.5 ? -1 : 1) * (0.6 + 0.42 * rnd());
    } else {
      const ang = rnd() * TAU;
      const rr = 0.66 + 0.72 * Math.pow(rnd(), 0.8);
      x = Math.cos(ang) * rr * 1.05;
      y = Math.sin(ang) * rr * 0.94;
    }
    pos[i3] = x;
    pos[i3 + 1] = y;
    pos[i3 + 2] = 0;
    seeds[i4] = rnd();
    seeds[i4 + 1] = rnd();
    seeds[i4 + 2] = rnd();
    seeds[i4 + 3] = rnd();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);

  const uniforms: Uniforms = {
    uFlow: { value: 0 },
    uHeightPx: { value: 1000 },
    uFade: { value: 0 },
    uGlow: { value: 0 },
    uConverge: { value: 0 },
    uPointer: { value: new THREE.Vector2() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: bokehVert,
    fragmentShader: bokehFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 4;
  return { points, geometry, uniforms, count };
}

export interface CoreSystem {
  mesh: THREE.Mesh;
  uniforms: Uniforms;
}

export function createCore(): CoreSystem {
  const uniforms: Uniforms = {
    uSize: { value: 4.4 },
    uTime: { value: 0 },
    uGlow: { value: 0 },
    uCore: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: billboardVert,
    fragmentShader: coreFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.position.set(0, -0.04, 0);
  mesh.frustumCulled = false;
  mesh.renderOrder = 15;
  return { mesh, uniforms };
}

export interface ShockSystem {
  mesh: THREE.Mesh;
  uniforms: Uniforms;
}

export function createShock(): ShockSystem {
  const uniforms: Uniforms = {
    uSize: { value: 10.5 },
    uTime: { value: 0 },
    uS1Age: { value: 10 },
    uS1Amp: { value: 0 },
    uS2Age: { value: 10 },
    uS2Amp: { value: 0 },
    uGlow: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: billboardVert,
    fragmentShader: shockFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.position.set(0, 0, -0.2);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return { mesh, uniforms };
}
