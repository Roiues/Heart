import * as THREE from 'three';

export const HEART_ORIGIN_Y = 0.15;

/**
 * Deterministic fast PRNG (Mulberry32) so heart fiber architecture is reproducible.
 */
function createRng(seed = 0x51a7c0de) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sculpted 3D star-shaped implicit heart field around (0, HEART_ORIGIN_Y, 0).
 * Negative inside the organ, 0 on the velvet membrane, positive outside.
 */
export function heartField(px, py, pz) {
  const y = py * 0.96 + 0.12;
  const taper = py < 0.3 ? 1.0 + (0.3 - py) * 0.14 : 1.0;
  const cleftPull =
    py > 0.35 ? 0.16 * Math.exp(-px * px * 5.5) * Math.max(0.0, py - 0.35) : 0.0;
  const x = px * taper;
  const yw = y + cleftPull;
  const z = pz * (1.0 + Math.max(0.0, 0.25 - py) * 0.18);
  const a = x * x + 2.35 * z * z + yw * yw - 1.0;
  return a * a * a - 1.48 * x * x * yw * yw * yw - 0.16 * z * z * yw * yw * yw;
}

/**
 * 20-step binary raycast from (0, HEART_ORIGIN_Y, 0) along unit direction (dx, dy, dz).
 */
export function raycastHeartRadius(dx, dy, dz) {
  let lo = 0.0;
  let hi = 1.85;
  for (let k = 0; k < 20; k++) {
    const mid = 0.5 * (lo + hi);
    if (heartField(dx * mid, HEART_ORIGIN_Y + dy * mid, dz * mid) <= 0.0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Central finite-difference gradient normal on the implicit 3D heart surface.
 */
export function computeHeartNormal(px, py, pz) {
  const eps = 0.002;
  const gx = heartField(px + eps, py, pz) - heartField(px - eps, py, pz);
  const gy = heartField(px, py + eps, pz) - heartField(px, py - eps, pz);
  const gz = heartField(px, py, pz + eps) - heartField(px, py, pz - eps);
  const len = Math.hypot(gx, gy, gz) || 1.0;
  return [gx / len, gy / len, gz / len];
}

/**
 * Builds a 128 x 64 RGBA Float DataTexture encoding 64 closed double-helical
 * 3D myocardial circulation loops: RGB = local (x, y, z), A = core proximity heat.
 * Uses NearestFilter for universal WebGL2 compatibility without float-linear extensions.
 */
export function buildCirculationTexture(loopCount = 64, loopSamples = 128) {
  const rand = createRng(133791);
  const data = new Float32Array(loopCount * loopSamples * 4);
  const rawPts = new Array(loopSamples);
  const smoothed = new Array(loopSamples);

  for (let m = 0; m < loopCount; m++) {
    const baseTheta = (m / loopCount) * Math.PI * 2.0 + (rand() - 0.5) * 0.08;
    const helicalTwist = (m % 2 === 0 ? 1.0 : -1.0) * (0.48 + 0.38 * rand());
    const shellDepth = 0.84 + 0.15 * rand();

    // First compute start and end surface anchor points for seamless inner return spline
    const sampleSurface = (phi, theta) => {
      const dx = Math.sin(phi) * Math.cos(theta);
      const dy = Math.cos(phi);
      const dz = Math.sin(phi) * Math.sin(theta);
      const rSurf = raycastHeartRadius(dx, dy, dz) * shellDepth;
      return [dx * rSurf, HEART_ORIGIN_Y + dy * rSurf, dz * rSurf];
    };

    const phiStart = 0.11;
    const phiEnd = Math.PI - 0.11;
    const pStart = sampleSurface(phiStart, baseTheta);
    const pEnd = sampleSurface(phiEnd, baseTheta);

    // Wide chambered return path so returning filaments sweep gracefully inside both lobes
    // instead of bunching into a single vertical central column
    const pInnerLower = [
      0.34 * Math.cos(baseTheta + 0.75),
      -0.32,
      0.22 * Math.sin(baseTheta + 0.75)
    ];
    const pCore = [
      0.26 * Math.cos(baseTheta + 1.35),
      0.16,
      0.18 * Math.sin(baseTheta + 1.35)
    ];
    const pUpperInner = [
      0.38 * Math.cos(baseTheta + 0.35),
      0.66,
      0.22 * Math.sin(baseTheta + 0.35)
    ];

    for (let s = 0; s < loopSamples; s++) {
      const u = s / loopSamples;
      if (u < 0.72) {
        const t = u / 0.72;
        const phi = phiStart + t * (phiEnd - phiStart);
        const theta = baseTheta + helicalTwist * Math.sin(Math.PI * t);
        const pt = sampleSurface(phi, theta);
        rawPts[s] = [pt[0], pt[1], pt[2], 0.0];
      } else {
        const t = (u - 0.72) / 0.28;
        // Smooth piecewise Catmull/cubic blend through inner chamber
        let x, y, z;
        if (t < 0.333) {
          const k = t / 0.333;
          const sk = k * k * (3 - 2 * k);
          x = pEnd[0] * (1 - sk) + pInnerLower[0] * sk;
          y = pEnd[1] * (1 - sk) + pInnerLower[1] * sk;
          z = pEnd[2] * (1 - sk) + pInnerLower[2] * sk;
        } else if (t < 0.666) {
          const k = (t - 0.333) / 0.333;
          const sk = k * k * (3 - 2 * k);
          x = pInnerLower[0] * (1 - sk) + pCore[0] * sk;
          y = pInnerLower[1] * (1 - sk) + pCore[1] * sk;
          z = pInnerLower[2] * (1 - sk) + pCore[2] * sk;
        } else {
          const k = (t - 0.666) / 0.334;
          const sk = k * k * (3 - 2 * k);
          x =
            pCore[0] * (1 - sk) +
            pUpperInner[0] * sk * (1 - sk) * 2.0 +
            pStart[0] * sk * sk;
          y = pCore[1] * (1 - sk) + pStart[1] * sk;
          z =
            pCore[2] * (1 - sk) +
            pUpperInner[2] * sk * (1 - sk) * 2.0 +
            pStart[2] * sk * sk;
        }
        const coreProx = Math.pow(Math.sin(Math.PI * t), 1.6) * 0.65;
        rawPts[s] = [x, y, z, coreProx];
      }
    }

    // 4 passes of circular periodic Laplacian smoothing
    let src = rawPts;
    let dst = smoothed;
    for (let pass = 0; pass < 4; pass++) {
      for (let s = 0; s < loopSamples; s++) {
        const prev = src[(s - 1 + loopSamples) % loopSamples];
        const curr = src[s];
        const next = src[(s + 1) % loopSamples];
        dst[s] = [
          0.25 * prev[0] + 0.5 * curr[0] + 0.25 * next[0],
          0.25 * prev[1] + 0.5 * curr[1] + 0.25 * next[1],
          0.25 * prev[2] + 0.5 * curr[2] + 0.25 * next[2],
          0.25 * prev[3] + 0.5 * curr[3] + 0.25 * next[3]
        ];
      }
      const tmp = src;
      src = dst;
      dst = tmp;
    }

    // Clamp any smoothed point strictly inside the sculpted heart volume
    for (let s = 0; s < loopSamples; s++) {
      const p = src[s];
      const rx = p[0];
      const ry = p[1] - HEART_ORIGIN_Y;
      const rz = p[2];
      const rLen = Math.hypot(rx, ry, rz) || 1e-5;
      const rMax = raycastHeartRadius(rx / rLen, ry / rLen, rz / rLen) * 0.99;
      if (rLen > rMax) {
        const scale = rMax / rLen;
        p[0] *= scale;
        p[1] = HEART_ORIGIN_Y + ry * scale;
        p[2] *= scale;
      }

      const idx = (m * loopSamples + s) * 4;
      data[idx] = p[0];
      data[idx + 1] = p[1];
      data[idx + 2] = p[2];
      data[idx + 3] = p[3];
    }
  }

  const texture = new THREE.DataTexture(
    data,
    loopSamples,
    loopCount,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates shuffled particle attributes across all 4 interlocking populations
 * so dynamic drawRange scaling preserves exact visual balance.
 */
export function buildHeartGeometry(count, loopCount = 64) {
  const rand = createRng(940217);

  // Build shuffled population assignment (52% Pop 0, 30% Pop 1, 10% Pop 2, 8% Pop 3)
  const popTypes = new Uint8Array(count);
  const c0 = Math.floor(count * 0.52);
  const c1 = Math.floor(count * 0.30);
  const c2 = Math.floor(count * 0.10);
  for (let i = 0; i < count; i++) {
    if (i < c0) popTypes[i] = 0;
    else if (i < c0 + c1) popTypes[i] = 1;
    else if (i < c0 + c1 + c2) popTypes[i] = 2;
    else popTypes[i] = 3;
  }
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = popTypes[i];
    popTypes[i] = popTypes[j];
    popTypes[j] = tmp;
  }

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const meta = new Float32Array(count * 4);
  const randoms = new Float32Array(count * 4);

  const quantizedSpeeds = [0.75, 0.875, 1.0, 1.125, 1.25];

  const sampleBalancedSurface = () => {
    for (let attempt = 0; attempt < 24; attempt++) {
      const u = rand() * 2.0 - 1.0;
      const theta = rand() * Math.PI * 2.0;
      const sinPhi = Math.sqrt(Math.max(0.0, 1.0 - u * u));
      const dx = sinPhi * Math.cos(theta);
      const dy = u;
      const dz = sinPhi * Math.sin(theta);
      const rSurf = raycastHeartRadius(dx, dy, dz);
      const px = dx * rSurf;
      const py = HEART_ORIGIN_Y + dy * rSurf;
      const pz = dz * rSurf;
      const nrm = computeHeartNormal(px, py, pz);
      const dotDirNormal = Math.abs(dx * nrm[0] + dy * nrm[1] + dz * nrm[2]);
      const acceptProb = Math.min(1.0, (rSurf * rSurf) / (1.35 * Math.max(0.28, dotDirNormal)));
      if (rand() <= acceptProb || attempt === 23) {
        return { px, py, pz, nrm, rSurf };
      }
    }
    return { px: 0, py: HEART_ORIGIN_Y, pz: 0, nrm: [0, 1, 0], rSurf: 0.8 };
  };

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    const pop = popTypes[i];

    const rx = rand() * 2.0 - 1.0;
    const ry = rand() * 2.0 - 1.0;
    const rz = rand() * 2.0 - 1.0;
    randoms[i4] = rx;
    randoms[i4 + 1] = ry;
    randoms[i4 + 2] = rz;

    if (pop === 0) {
      // Pop 0: Circulatory Myocardial Streams
      const loopIdx = Math.floor(rand() * loopCount);
      const phase = rand();
      const speed = quantizedSpeeds[Math.floor(rand() * quantizedSpeeds.length)];

      // Nominal reference direction normal for ribbon spread
      const baseTheta = (loopIdx / loopCount) * Math.PI * 2.0;
      const nx = Math.cos(baseTheta);
      const ny = (rand() - 0.5) * 0.6;
      const nz = Math.sin(baseTheta);
      const nLen = Math.hypot(nx, ny, nz) || 1.0;

      // Also store a rough heart-hull position for intro spiral distribution
      const u = rand() * 2.0 - 1.0;
      const sPhi = Math.sqrt(Math.max(0.0, 1.0 - u * u));
      positions[i3] = sPhi * Math.cos(baseTheta) * 0.9;
      positions[i3 + 1] = HEART_ORIGIN_Y + u * 0.9;
      positions[i3 + 2] = sPhi * Math.sin(baseTheta) * 0.6;

      normals[i3] = nx / nLen;
      normals[i3 + 1] = ny / nLen;
      normals[i3 + 2] = nz / nLen;

      meta[i4] = 0.0;
      meta[i4 + 1] = loopIdx;
      meta[i4 + 2] = phase;
      meta[i4 + 3] = speed;
      randoms[i4 + 3] = 0.78 + rand() * 0.72;
    } else if (pop === 1) {
      // Pop 1: Gossamer Velvet Membrane
      const surf = sampleBalancedSurface();
      const shellScale = 0.92 + rand() * 0.095;
      const px = surf.px * shellScale;
      const py = HEART_ORIGIN_Y + (surf.py - HEART_ORIGIN_Y) * shellScale;
      const pz = surf.pz * shellScale;

      positions[i3] = px;
      positions[i3 + 1] = py;
      positions[i3 + 2] = pz;

      normals[i3] = surf.nrm[0];
      normals[i3 + 1] = surf.nrm[1];
      normals[i3 + 2] = surf.nrm[2];

      meta[i4] = 1.0;
      meta[i4 + 1] = shellScale;
      meta[i4 + 2] = rand();
      meta[i4 + 3] = 0.75 + rand() * 0.5;
      randoms[i4 + 3] = 0.68 + rand() * 0.68;
    } else if (pop === 2) {
      // Pop 2: Incandescent Pacemaker Core
      const u = rand() * 2.0 - 1.0;
      const theta = rand() * Math.PI * 2.0;
      const sinPhi = Math.sqrt(Math.max(0.0, 1.0 - u * u));
      const dx = sinPhi * Math.cos(theta);
      const dy = u;
      const dz = sinPhi * Math.sin(theta);
      const rad = Math.pow(rand(), 1.35) * 0.34;

      positions[i3] = dx * rad;
      positions[i3 + 1] = HEART_ORIGIN_Y + dy * rad * 1.1;
      positions[i3 + 2] = dz * rad * 0.78;

      normals[i3] = dx;
      normals[i3 + 1] = dy;
      normals[i3 + 2] = dz;

      meta[i4] = 2.0;
      meta[i4 + 1] = rad / 0.34;
      meta[i4 + 2] = rand();
      meta[i4 + 3] = 0.8 + rand() * 0.6;
      randoms[i4 + 3] = 0.95 + rand() * 0.95;
    } else {
      // Pop 3: Exhaling & Returning Soul Particles
      const surf = sampleBalancedSurface();
      const shellScale = 0.96 + rand() * 0.04;
      positions[i3] = surf.px * shellScale;
      positions[i3 + 1] = HEART_ORIGIN_Y + (surf.py - HEART_ORIGIN_Y) * shellScale;
      positions[i3 + 2] = surf.pz * shellScale;

      normals[i3] = surf.nrm[0];
      normals[i3 + 1] = surf.nrm[1];
      normals[i3 + 2] = surf.nrm[2];

      meta[i4] = 3.0;
      meta[i4 + 1] = shellScale;
      meta[i4 + 2] = rand();
      meta[i4 + 3] = 0.72 + rand() * 0.55;
      randoms[i4 + 3] = 0.8 + rand() * 0.85;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aNormal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aMeta', new THREE.BufferAttribute(meta, 4));
  geometry.setAttribute('aRandom', new THREE.BufferAttribute(randoms, 4));

  // Generous static bounding sphere so frustum culling never clips exhaled/intro particles
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, HEART_ORIGIN_Y, 0), 8.0);
  return geometry;
}
