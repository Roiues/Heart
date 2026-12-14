/**
 * Sculpted 3D Double-Layer Implicit Heart Manifold & Nocturnal Ambient Dust Geometry.
 *
 * Domain mapping between world space and canonical Taubin space q:
 *   q = (worldX / 1.04, worldY + 0.11, worldZ / 1.08)
 *   F(q) = qx^2 + 2.25*qz^2 + qy^2 - 1 - qy * cbrt(qx^2 + 0.1125*qz^2 + 0.00045) = 0
 *
 * Roles:
 *   0 (58%): Outer Myocardial Silk Epidermis
 *   1 (20%): Inner Endocardial Double-Heart Chamber
 *   2 (10%): Incandescent Pacemaker Core
 *   3 (12%): Detaching & Magnetically Homing Soul Particles
 */

import * as THREE from 'three';

export const ROLE = {
  OUTER_SHELL: 0,
  INNER_CHAMBER: 1,
  ENERGY_CORE: 2,
  HOMING_SOUL: 3,
};

const SX = 1.04;
const Y_SHIFT = 0.11;
const SZ = 1.08;
const Q_CENTER_Y = 0.12;

function createMulberry32(seed = 20261214) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evalTaubinQ(qx, qy, qz, out) {
  const u = qx * qx + 0.1125 * qz * qz + 0.00045;
  const c = Math.cbrt(u);
  const f = qx * qx + 2.25 * qz * qz + qy * qy - 1.0 - qy * c;
  const k = (qy * c) / (3.0 * u);

  out.f = f;
  out.gx = 2.0 * qx * (1.0 - k);
  out.gy = 2.0 * qy - c;
  out.gz = qz * (4.5 - 0.225 * k);
}

function projectToSurfaceQ(pt, steps = 18) {
  let qx = pt.x;
  let qy = pt.y;
  let qz = pt.z;
  const tmp = { f: 0, gx: 0, gy: 0, gz: 0 };

  for (let i = 0; i < steps; i++) {
    evalTaubinQ(qx, qy, qz, tmp);
    const g2 = tmp.gx * tmp.gx + tmp.gy * tmp.gy + tmp.gz * tmp.gz;
    if (g2 < 1e-9) return false;
    const step = tmp.f / g2;
    qx -= tmp.gx * step;
    qy -= tmp.gy * step;
    qz -= tmp.gz * step;
  }

  evalTaubinQ(qx, qy, qz, tmp);
  if (Math.abs(tmp.f) > 1e-3 || !Number.isFinite(qx + qy + qz)) return false;

  pt.x = qx;
  pt.y = qy;
  pt.z = qz;
  return true;
}

function buildUniformSurfacePool(poolSize, rng) {
  const pool = new Float32Array(poolSize * 3);
  const tmp = { f: 0, gx: 0, gy: 0, gz: 0 };
  const pt = { x: 0, y: 0, z: 0 };
  let filled = 0;

  while (filled < poolSize) {
    const qx = (rng() * 2 - 1) * 1.22;
    const qy = -1.08 + rng() * 2.40;
    const qz = (rng() * 2 - 1) * 0.80;

    evalTaubinQ(qx, qy, qz, tmp);
    const gradLen = Math.hypot(tmp.gx, tmp.gy, tmp.gz);
    if (gradLen < 1e-4) continue;

    // Constant Euclidean tubular band ensures uniform surface area density
    const approxDist = Math.abs(tmp.f) / gradLen;
    if (approxDist > 0.08) continue;

    pt.x = qx;
    pt.y = qy;
    pt.z = qz;
    if (!projectToSurfaceQ(pt, 18)) continue;

    const i3 = filled * 3;
    pool[i3] = pt.x;
    pool[i3 + 1] = pt.y;
    pool[i3 + 2] = pt.z;
    filled += 1;
  }

  return pool;
}

function qToWorld(qx, qy, qz, shellScale = 1.0) {
  const sx = qx * shellScale;
  const sy = Q_CENTER_Y + (qy - Q_CENTER_Y) * shellScale;
  const sz = qz * shellScale;
  return [sx * SX, sy - Y_SHIFT, sz * SZ];
}

export function buildHeartSimData(simWidth, simHeight) {
  const rng = createMulberry32(9204713);
  const total = simWidth * simHeight;
  const isMobilePool = total <= 45000;
  const poolSize = isMobilePool ? 10000 : 16000;
  const surfacePool = buildUniformSurfacePool(poolSize, rng);

  const pt = { x: 0, y: 0, z: 0 };
  function sampleSurfaceQ() {
    const idx = Math.floor(rng() * poolSize) * 3;
    pt.x = surfacePool[idx] + (rng() - 0.5) * 0.024;
    pt.y = surfacePool[idx + 1] + (rng() - 0.5) * 0.024;
    pt.z = surfacePool[idx + 2] + (rng() - 0.5) * 0.018;
    if (!projectToSurfaceQ(pt, 5)) {
      pt.x = surfacePool[idx];
      pt.y = surfacePool[idx + 1];
      pt.z = surfacePool[idx + 2];
    }
    return pt;
  }

  // Build temporary unshuffled records (12 floats per particle) so Fisher-Yates
  // stratified shuffle preserves exact role & spatial distribution across prefixes
  const records = new Float32Array(total * 12);

  const outerCount = Math.floor(total * 0.58);
  const innerCount = Math.floor(total * 0.20);
  const coreCount = Math.floor(total * 0.10);
  const soulCount = total - outerCount - innerCount - coreCount;

  let cursor = 0;
  function pushRecord(wx, wy, wz, role, seedPhase, scaleOrRad, speedSeed, tempSeed, ix, iy, iz, life) {
    const o = cursor * 12;
    records[o] = wx;
    records[o + 1] = wy;
    records[o + 2] = wz;
    records[o + 3] = role;
    records[o + 4] = seedPhase;
    records[o + 5] = scaleOrRad;
    records[o + 6] = speedSeed;
    records[o + 7] = tempSeed;
    records[o + 8] = ix;
    records[o + 9] = iy;
    records[o + 10] = iz;
    records[o + 11] = life;
    cursor += 1;
  }

  function makeNebulaStart(wx, wy, wz) {
    const r = 2.2 + rng() * 2.4;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const nx = Math.sin(phi) * Math.cos(theta) * r;
    const ny = Math.cos(phi) * r * 0.85;
    const nz = Math.sin(phi) * Math.sin(theta) * r;
    return [
      wx * 0.38 + nx,
      wy * 0.38 + ny,
      wz * 0.38 + nz,
    ];
  }

  // Role 0: Outer Myocardial Silk Epidermis (58%)
  for (let i = 0; i < outerCount; i++) {
    const q = sampleSurfaceQ();
    const shellScale = 0.975 + rng() * 0.04;
    const [wx, wy, wz] = qToWorld(q.x, q.y, q.z, shellScale);
    const [ix, iy, iz] = makeNebulaStart(wx, wy, wz);
    pushRecord(wx, wy, wz, ROLE.OUTER_SHELL, rng(), shellScale, rng(), rng(), ix, iy, iz, rng());
  }

  // Role 1: Inner Endocardial Double-Heart Chamber (20%)
  for (let i = 0; i < innerCount; i++) {
    const q = sampleSurfaceQ();
    const shellScale = 0.56 + 0.27 * Math.pow(rng(), 0.72);
    const [wx, wy, wz] = qToWorld(q.x, q.y, q.z, shellScale);
    const [ix, iy, iz] = makeNebulaStart(wx, wy, wz);
    pushRecord(wx, wy, wz, ROLE.INNER_CHAMBER, rng(), shellScale, rng(), rng(), ix, iy, iz, rng());
  }

  // Role 2: Incandescent Pacemaker Core (10%) — starts compact near (0, 0.05, 0) for genesis ember
  for (let i = 0; i < coreCount; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const r = 0.03 + Math.pow(rng(), 0.75) * 0.28;
    const wx = r * Math.sin(phi) * Math.cos(theta) * 0.92;
    const wy = 0.05 + r * Math.cos(phi) * 1.04;
    const wz = r * Math.sin(phi) * Math.sin(theta) * 0.84;
    const ix = wx * 0.32 + (rng() - 0.5) * 0.05;
    const iy = 0.05 + (wy - 0.05) * 0.32 + (rng() - 0.5) * 0.05;
    const iz = wz * 0.32 + (rng() - 0.5) * 0.05;
    pushRecord(wx, wy, wz, ROLE.ENERGY_CORE, rng(), r, rng(), rng(), ix, iy, iz, rng());
  }

  // Role 3: Detaching & Magnetically Homing Soul Particles (12%)
  for (let i = 0; i < soulCount; i++) {
    const q = sampleSurfaceQ();
    const shellScale = 0.985 + rng() * 0.025;
    const [wx, wy, wz] = qToWorld(q.x, q.y, q.z, shellScale);
    const [ix, iy, iz] = makeNebulaStart(wx, wy, wz);
    pushRecord(wx, wy, wz, ROLE.HOMING_SOUL, rng(), shellScale, rng(), rng(), ix, iy, iz, rng());
  }

  // Fisher-Yates shuffle across all particle records
  for (let i = total - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const oi = i * 12;
    const oj = j * 12;
    for (let k = 0; k < 12; k++) {
      const tmp = records[oi + k];
      records[oi + k] = records[oj + k];
      records[oj + k] = tmp;
    }
  }

  const restData = new Float32Array(total * 4);
  const seedData = new Float32Array(total * 4);
  const initPosData = new Float32Array(total * 4);

  const positions = new Float32Array(total * 3);
  const refs = new Float32Array(total * 4);
  const aux = new Float32Array(total * 2);

  for (let i = 0; i < total; i++) {
    const r = i * 12;
    const o4 = i * 4;
    const o3 = i * 3;
    const o2 = i * 2;

    const wx = records[r];
    const wy = records[r + 1];
    const wz = records[r + 2];
    const role = records[r + 3];
    const seedPhase = records[r + 4];
    const scaleOrRad = records[r + 5];
    const speedSeed = records[r + 6];
    const tempSeed = records[r + 7];

    restData[o4] = wx;
    restData[o4 + 1] = wy;
    restData[o4 + 2] = wz;
    restData[o4 + 3] = role;

    seedData[o4] = seedPhase;
    seedData[o4 + 1] = scaleOrRad;
    seedData[o4 + 2] = speedSeed;
    seedData[o4 + 3] = tempSeed;

    initPosData[o4] = records[r + 8];
    initPosData[o4 + 1] = records[r + 9];
    initPosData[o4 + 2] = records[r + 10];
    initPosData[o4 + 3] = records[r + 11];

    positions[o3] = wx;
    positions[o3 + 1] = wy;
    positions[o3 + 2] = wz;

    const tx = i % simWidth;
    const ty = Math.floor(i / simWidth);
    refs[o4] = tx;
    refs[o4 + 1] = ty;
    refs[o4 + 2] = role;
    refs[o4 + 3] = seedPhase;

    aux[o2] = scaleOrRad;
    aux[o2 + 1] = tempSeed;
  }

  const particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  particleGeometry.setAttribute('aRef', new THREE.BufferAttribute(refs, 4));
  particleGeometry.setAttribute('aAux', new THREE.BufferAttribute(aux, 2));

  return {
    simWidth,
    simHeight,
    total,
    restData,
    seedData,
    initPosData,
    particleGeometry,
  };
}

export function createAmbientDustGeometry(dustCount) {
  const rng = createMulberry32(7731942);
  const positions = new Float32Array(dustCount * 3);
  const seeds = new Float32Array(dustCount * 4);

  for (let i = 0; i < dustCount; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let tries = 0; tries < 10; tries++) {
      x = (rng() * 2 - 1) * 5.2;
      y = (rng() * 2 - 1) * 3.4;
      z = -7.2 + Math.pow(rng(), 0.78) * 9.8;
      if (Math.hypot(x, y, z) > 1.75) break;
    }

    const i3 = i * 3;
    const i4 = i * 4;
    positions[i3] = x;
    positions[i3 + 1] = y;
    positions[i3 + 2] = z;

    seeds[i4] = rng();
    seeds[i4 + 1] = rng();
    seeds[i4 + 2] = rng();
    seeds[i4 + 3] = rng();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aDustSeed', new THREE.BufferAttribute(seeds, 4));
  return geometry;
}
