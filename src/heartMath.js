import { HEART, TAU } from './config.js';

export function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function heartCurve(t) {
  const s = Math.sin(t);
  const yRaw =
    13 * Math.cos(t) -
    5 * Math.cos(2 * t) -
    2 * Math.cos(3 * t) -
    Math.cos(4 * t);

  return [
    s * s * s * HEART.sx,
    ((yRaw - HEART.curveCy) / 16) * HEART.sy,
  ];
}

export function halfDepth(rho) {
  const k = Math.max(0, 1 - rho * rho);
  return HEART.halfDepth * Math.pow(k, HEART.depthPower);
}

export const ARC_SAMPLES = 512;

export function buildArcTable(samples = ARC_SAMPLES, fine = 8192) {
  const table = new Float32Array(samples + 1);
  const cumulative = new Float64Array(fine + 1);
  let prev = heartCurve(0);

  for (let i = 1; i <= fine; i += 1) {
    const p = heartCurve((i / fine) * TAU);
    cumulative[i] =
      cumulative[i - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    prev = p;
  }

  const total = cumulative[fine];
  let cursor = 0;

  for (let k = 0; k <= samples; k += 1) {
    const target = (total * k) / samples;

    while (cursor < fine - 1 && cumulative[cursor + 1] < target) {
      cursor += 1;
    }

    const span = cumulative[cursor + 1] - cumulative[cursor];
    const frac = span > 1e-12 ? (target - cumulative[cursor]) / span : 0;
    table[k] = ((cursor + frac) / fine) * TAU;
  }

  table[samples] = TAU;
  return table;
}

export function createPolarField(center = HEART.center) {
  const edgeCount = 720;
  const samples = 1024;
  const polygon = [];

  for (let i = 0; i < edgeCount; i += 1) {
    polygon.push(heartCurve((i / edgeCount) * TAU));
  }

  const radii = new Float32Array(samples);

  for (let k = 0; k < samples; k += 1) {
    const theta = (k / samples) * TAU;
    const dx = Math.cos(theta);
    const dy = Math.sin(theta);
    let best = 0;

    for (let i = 0; i < edgeCount; i += 1) {
      const a = polygon[i];
      const b = polygon[(i + 1) % edgeCount];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const denom = dx * ey - dy * ex;

      if (Math.abs(denom) < 1e-10) continue;

      const qx = a[0] - center[0];
      const qy = a[1] - center[1];
      const r = (qx * ey - qy * ex) / denom;
      const s = (qx * dy - qy * dx) / denom;

      if (r > 0 && s >= -1e-6 && s <= 1 + 1e-6 && r > best) {
        best = r;
      }
    }

    radii[k] = best;
  }

  for (let pass = 0; pass < 2; pass += 1) {
    for (let k = 0; k < samples; k += 1) {
      if (radii[k] <= 0) {
        radii[k] = radii[(k - 1 + samples) % samples];
      }
    }
  }

  return function radiusAt(theta) {
    let u = (theta / TAU) % 1;
    if (u < 0) u += 1;
    const f = u * samples;
    const i0 = Math.floor(f) % samples;
    const i1 = (i0 + 1) % samples;
    const mix = f - Math.floor(f);
    return radii[i0] * (1 - mix) + radii[i1] * mix;
  };
}
