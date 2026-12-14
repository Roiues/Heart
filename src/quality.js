const PRESETS = {
  high: {
    membrane: 30000,
    flow: 3200,
    core: 520,
    shock: 380,
    dust: 1100,
    motes: 64,
    dprCap: 1.75,
    maxPixels: 4600000,
    bloomStrength: 0.82,
    bloomRadius: 0.58,
    bloomThreshold: 0.14,
    pointScale: 1,
    orbitScale: 1,
  },
  medium: {
    membrane: 18000,
    flow: 1800,
    core: 340,
    shock: 250,
    dust: 720,
    motes: 40,
    dprCap: 1.6,
    maxPixels: 2600000,
    bloomStrength: 0.78,
    bloomRadius: 0.56,
    bloomThreshold: 0.14,
    pointScale: 1.12,
    orbitScale: 0.95,
  },
  low: {
    membrane: 9500,
    flow: 900,
    core: 200,
    shock: 140,
    dust: 460,
    motes: 26,
    dprCap: 1.4,
    maxPixels: 1500000,
    bloomStrength: 0.74,
    bloomRadius: 0.55,
    bloomThreshold: 0.15,
    pointScale: 1.28,
    orbitScale: 0.9,
  },
};

export const DEGRADE_STEPS = [
  { renderScale: 1, fraction: 1, bloomScale: 1 },
  { renderScale: 0.88, fraction: 0.82, bloomScale: 0.97 },
  { renderScale: 0.76, fraction: 0.66, bloomScale: 0.94 },
  { renderScale: 0.65, fraction: 0.52, bloomScale: 0.9 },
];

export function readOptions() {
  const params = new URLSearchParams(window.location.search);
  const forced = params.get('quality');
  return {
    forcedQuality: forced && PRESETS[forced] ? forced : null,
    adaptive: params.get('adaptive') !== '0',
  };
}

export function getPreset(name) {
  return PRESETS[name] || PRESETS.high;
}

export function detectQuality(forcedQuality) {
  if (forcedQuality && PRESETS[forcedQuality]) return forcedQuality;

  const coarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const touch = (navigator.maxTouchPoints || 0) > 0;
  const cores = navigator.hardwareConcurrency || 8;
  const memory = navigator.deviceMemory || 8;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  const handheld = coarse || (touch && shortSide < 700) || shortSide < 620;

  if (handheld) {
    return cores <= 4 || memory <= 4 ? 'low' : 'medium';
  }

  if (cores <= 4 || memory <= 4) return 'medium';
  return 'high';
}
