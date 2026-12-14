import * as THREE from 'three';
import { HEART, TAU } from './config.js';
import {
  ARC_SAMPLES,
  buildArcTable,
  createPolarField,
  createRng,
  halfDepth,
} from './heartMath.js';

const TYPES = { OUTER: 0, VEIL: 1, INTERIOR: 2, RIM: 3, AURA: 4, INNER: 5 };

const INNER = {
  scale: 0.55,
  yaw: 0.27,
  roll: -0.045,
  offset: [0.02, 0.055],
};

function toInnerHeart(x, y, z) {
  const ox = (x - HEART.center[0]) * INNER.scale;
  const oy = (y - HEART.center[1]) * INNER.scale;
  const oz = z * INNER.scale;
  const rx = ox * Math.cos(INNER.yaw) + oz * Math.sin(INNER.yaw);
  const rz = -ox * Math.sin(INNER.yaw) + oz * Math.cos(INNER.yaw);

  return [
    HEART.center[0] + INNER.offset[0] + rx * Math.cos(INNER.roll) - oy * Math.sin(INNER.roll),
    HEART.center[1] + INNER.offset[1] + rx * Math.sin(INNER.roll) + oy * Math.cos(INNER.roll),
    rz,
  ];
}

function makePointsGeometry(attributes, boundingRadius = 4) {
  const geometry = new THREE.BufferGeometry();

  for (const [name, data, itemSize] of attributes) {
    geometry.setAttribute(name, new THREE.BufferAttribute(data, itemSize));
  }

  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(),
    boundingRadius,
  );

  return geometry;
}

export function buildMembraneGeometry(count) {
  const rng = createRng(0x51f15e);
  const radiusAt = createPolarField();
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const infos = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    const roll = rng();
    let type;
    let rho;
    let z;
    let size;
    let bright;

    if (roll < 0.48) {
      type = TYPES.OUTER;
      rho = 0.64 + 0.36 * Math.pow(rng(), 0.65);
      const hz = halfDepth(rho);
      z = (rng() < 0.5 ? -1 : 1) * hz * (0.88 + 0.14 * rng());
      size = 0.56 + 0.82 * Math.pow(rng(), 1.8);
      bright = 0.74 + 0.3 * rng();
    } else if (roll < 0.62) {
      type = TYPES.RIM;
      rho = 0.955 + 0.045 * Math.pow(rng(), 0.55);
      const hz = halfDepth(rho);
      z = (rng() * 2 - 1) * (0.012 + hz * 0.24);
      size = 0.55 + 0.55 * Math.pow(rng(), 1.5);
      bright = 0.9 + 0.25 * rng();
    } else if (roll < 0.72) {
      type = TYPES.VEIL;
      rho = 0.24 + 0.46 * Math.pow(rng(), 0.85);
      const hz = halfDepth(rho);
      z = (rng() * 2 - 1) * hz * 0.7;
      size = 0.55 + 0.6 * Math.pow(rng(), 1.6);
      bright = 0.65 + 0.25 * rng();
    } else if (roll < 0.75) {
      type = TYPES.INTERIOR;
      rho = Math.sqrt(rng()) * 0.92;
      const hz = halfDepth(rho);
      z = (rng() * 2 - 1) * hz * 0.7;
      size = 0.55 + 0.75 * Math.pow(rng(), 1.8);
      bright = 0.7 + 0.28 * rng();
    } else if (roll < 0.97) {
      type = TYPES.INNER;
      rho = 0.12 + 0.88 * Math.pow(rng(), 0.56);
      const hz = halfDepth(rho);
      z = (rng() < 0.5 ? -1 : 1) * hz * (0.86 + 0.14 * rng());
      size = 0.58 + 0.72 * Math.pow(rng(), 1.6);
      bright = 0.92 + 0.24 * rng();
    } else {
      type = TYPES.AURA;
      rho = 0.78 + 0.22 * Math.pow(rng(), 0.6);
      const hz = halfDepth(rho);
      z = (rng() < 0.5 ? -1 : 1) * hz * (0.86 + 0.16 * rng());
      size = 0.6 + 0.7 * Math.pow(rng(), 1.6);
      bright = 0.76 + 0.24 * rng();
    }

    const theta = rng() * TAU;
    const radius = rho * radiusAt(theta);
    let x = HEART.center[0] + Math.cos(theta) * radius;
    let y = HEART.center[1] + Math.sin(theta) * radius;

    if (type === TYPES.INTERIOR) {
      x = HEART.center[0] + 0.012 + (x - HEART.center[0]) * 0.42;
      y = HEART.center[1] + 0.03 + (y - HEART.center[1]) * 0.42;
      z *= 0.42;
    } else if (type === TYPES.INNER) {
      const p = toInnerHeart(x, y, z);
      x = p[0];
      y = p[1];
      z = p[2];
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    seeds[i * 4] = rng();
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();

    infos[i * 4] = type;
    infos[i * 4 + 1] = size;
    infos[i * 4 + 2] = rho;
    infos[i * 4 + 3] = bright;
  }

  return makePointsGeometry([
    ['position', positions, 3],
    ['aSeed', seeds, 4],
    ['aInfo', infos, 4],
  ]);
}

export function buildFlowGeometry(count) {
  const rng = createRng(0xf10a77);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const flows = new Float32Array(count * 4);
  const trails = new Float32Array(count * 2);
  const clusterSize = 7;
  const cometBudget = Math.floor((count * 0.34) / clusterSize) * clusterSize;
  const clusters = cometBudget / clusterSize;
  let i = 0;

  const pickStream = () => {
    if (rng() < 0.5) {
      return { contour: 1, radial: 0.93 + 0.09 * Math.pow(rng(), 0.7) };
    }

    if (rng() < 0.62) {
      return { contour: 0, radial: 0.93 + 0.09 * Math.pow(rng(), 0.7) };
    }

    return { contour: 0, radial: 0.46 + 0.42 * rng() };
  };

  const writeParticle = (s0, radial, contour, speed, seed, strength, kind) => {
    seeds[i * 4] = seed[0];
    seeds[i * 4 + 1] = seed[1];
    seeds[i * 4 + 2] = seed[2];
    seeds[i * 4 + 3] = seed[3];

    flows[i * 4] = s0;
    flows[i * 4 + 1] = radial;
    flows[i * 4 + 2] = contour;
    flows[i * 4 + 3] = speed;

    trails[i * 2] = strength;
    trails[i * 2 + 1] = kind;
    i += 1;
  };

  for (let c = 0; c < clusters; c += 1) {
    const { contour, radial } = pickStream();
    const speed = 0.015 + 0.025 * rng();
    const sHead = rng();
    const seed = [rng(), rng(), rng(), rng()];
    const separation = (0.0036 + 0.0012 * rng()) * (speed / 0.025);

    for (let j = 0; j < clusterSize; j += 1) {
      const strength = 1 - j / (clusterSize - 1);
      writeParticle(
        sHead - j * separation,
        radial,
        contour,
        speed,
        seed,
        strength,
        1,
      );
    }
  }

  while (i < count) {
    const { contour, radial } = pickStream();
    writeParticle(
      rng(),
      radial,
      contour,
      0.016 + 0.038 * rng(),
      [rng(), rng(), rng(), rng()],
      1,
      0,
    );
  }

  return makePointsGeometry([
    ['position', positions, 3],
    ['aSeed', seeds, 4],
    ['aFlow', flows, 4],
    ['aTrail', trails, 2],
  ]);
}

export function buildCoreGeometry(count) {
  const rng = createRng(0xc0fe11);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    const theta = rng() * TAU;
    const cosPhi = rng() * 2 - 1;
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const radius = Math.pow(rng(), 0.5);

    positions[i * 3] = Math.cos(theta) * sinPhi * radius * 0.4;
    positions[i * 3 + 1] = cosPhi * radius * 0.34 + 0.02;
    positions[i * 3 + 2] = Math.sin(theta) * sinPhi * radius * 0.28;

    seeds[i * 4] = rng();
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();
  }

  return makePointsGeometry([
    ['position', positions, 3],
    ['aSeed', seeds, 4],
  ]);
}

export function buildShockGeometry(count) {
  const rng = createRng(0x5a0c4b);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const shocks = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    seeds[i * 4] = rng();
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();

    shocks[i * 4] = rng();
    shocks[i * 4 + 1] = 0.94 + 0.08 * rng();
    shocks[i * 4 + 2] = rng();
    shocks[i * 4 + 3] = rng();
  }

  return makePointsGeometry([
    ['position', positions, 3],
    ['aSeed', seeds, 4],
    ['aShock', shocks, 4],
  ]);
}

export function buildDustGeometry(count) {
  const rng = createRng(0xd057fa);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    seeds[i * 4] = rng();
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();
  }

  return makePointsGeometry([
    ['position', positions, 3],
    ['aSeed', seeds, 4],
  ]);
}

export function updateDustPositions(geometry, count, fit) {
  const rng = createRng(0xd057fa);
  const positions = geometry.attributes.position.array;
  const tanHalf = Math.tan(fit.fovRad / 2);

  for (let i = 0; i < count; i += 1) {
    const depthFraction = 0.25 + 1.65 * Math.pow(rng(), 1.12);
    const distance = fit.z * depthFraction;
    const halfHeight = distance * tanHalf * 1.14;
    const halfWidth = halfHeight * fit.aspect;
    const x = (rng() * 2 - 1) * halfWidth;
    const y = fit.targetY + (rng() * 2 - 1) * halfHeight;
    const z = fit.z - distance;

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
  }

  geometry.attributes.position.needsUpdate = true;
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, fit.targetY, fit.z * 0.3),
    fit.z * 2.2,
  );
}

export function buildMoteGeometry(count) {
  const rng = createRng(0x0b17a1);
  const positions = new Float32Array(count * 3);
  const orbitA = new Float32Array(count * 4);
  const orbitB = new Float32Array(count * 4);

  for (let i = 0; i < count; i += 1) {
    const radiusX = 1.42 + 1.05 * Math.pow(rng(), 1.25);
    const radiusY = radiusX * (0.58 + 0.34 * rng());
    const direction = rng() < 0.5 ? -1 : 1;

    orbitA[i * 4] = radiusX;
    orbitA[i * 4 + 1] = radiusY;
    orbitA[i * 4 + 2] = (rng() - 0.5) * 1.15;
    orbitA[i * 4 + 3] = direction * (0.055 + 0.11 * rng());

    orbitB[i * 4] = rng() * TAU;
    orbitB[i * 4 + 1] = 0.22 + 0.62 * rng();
    orbitB[i * 4 + 2] = rng();
    orbitB[i * 4 + 3] = 0.55 + 0.75 * rng();
  }

  return makePointsGeometry(
    [
      ['position', positions, 3],
      ['aOrbitA', orbitA, 4],
      ['aOrbitB', orbitB, 4],
    ],
    5,
  );
}

export function buildArcTexture() {
  const table = buildArcTable();
  const data = new Float32Array((ARC_SAMPLES + 1) * 4);

  for (let i = 0; i <= ARC_SAMPLES; i += 1) {
    data[i * 4] = table[i];
  }

  const texture = new THREE.DataTexture(
    data,
    ARC_SAMPLES + 1,
    1,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return texture;
}
