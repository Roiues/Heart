import type * as THREE from 'three';

export type TierName = 'ultra' | 'high' | 'medium' | 'low';

export interface QualityPreset {
  name: TierName;
  heartCount: number;
  motesCount: number;
  nucleusCount: number;
  echoCount: number;
  dustCount: number;
  bokehCount: number;
  fogOctaves: number;
  dprCap: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
}

export const PRESETS: Record<TierName, QualityPreset> = {
  ultra: {
    name: 'ultra',
    heartCount: 130000,
    motesCount: 5200,
    nucleusCount: 1600,
    echoCount: 7600,
    dustCount: 1800,
    bokehCount: 28,
    fogOctaves: 5,
    dprCap: 2.0,
    bloomStrength: 0.64,
    bloomRadius: 0.6,
    bloomThreshold: 0.36,
  },
  high: {
    name: 'high',
    heartCount: 100000,
    motesCount: 3800,
    nucleusCount: 1200,
    echoCount: 5600,
    dustCount: 1250,
    bokehCount: 20,
    fogOctaves: 4,
    dprCap: 1.75,
    bloomStrength: 0.64,
    bloomRadius: 0.6,
    bloomThreshold: 0.36,
  },
  medium: {
    name: 'medium',
    heartCount: 56000,
    motesCount: 2100,
    nucleusCount: 640,
    echoCount: 3000,
    dustCount: 650,
    bokehCount: 11,
    fogOctaves: 3,
    dprCap: 1.5,
    bloomStrength: 0.64,
    bloomRadius: 0.6,
    bloomThreshold: 0.36,
  },
  low: {
    name: 'low',
    heartCount: 34000,
    motesCount: 1200,
    nucleusCount: 420,
    echoCount: 1600,
    dustCount: 350,
    bokehCount: 6,
    fogOctaves: 2,
    dprCap: 1.25,
    bloomStrength: 0.6,
    bloomRadius: 0.58,
    bloomThreshold: 0.36,
  },
};

export interface DeviceProfile {
  preset: QualityPreset;
  isMobile: boolean;
  software: boolean;
  dpr: number;
  dprCap: number;
  explicit: boolean;
  reducedMotion: boolean;
  rendererName: string;
}

const TIER_ORDER: TierName[] = ['ultra', 'high', 'medium', 'low'];

export function detectDevice(renderer: THREE.WebGLRenderer): DeviceProfile {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = dbg
    ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
    : String(gl.getParameter(gl.RENDERER));
  const software = /swiftshader|llvmpipe|software|basic render/i.test(rendererName);

  const nav = navigator as Navigator & { deviceMemory?: number };
  const ua = navigator.userAgent || '';
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.screen?.width ?? 1920, window.screen?.height ?? 1080) <= 700;
  const isMobile = mobileUA || (coarse && (navigator.maxTouchPoints ?? 0) > 0) || (coarse && small);

  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = nav.deviceMemory ?? (isMobile ? 4 : 8);

  const params = new URLSearchParams(window.location.search);
  const requested = params.get('quality');
  const explicit = requested !== null && (TIER_ORDER as string[]).includes(requested);
  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let tier: TierName;
  if (explicit) {
    tier = requested as TierName;
  } else if (isMobile) {
    tier = software || cores <= 4 || memory <= 2 ? 'low' : 'medium';
  } else if (software) {
    tier = 'low';
  } else {
    tier = 'high';
  }

  // A weak desktop can also drop to low.
  if (!explicit && !isMobile && (cores <= 2 || memory <= 2)) tier = 'low';

  const preset = PRESETS[tier];
  const rawDpr = window.devicePixelRatio || 1;
  const dpr = Math.min(rawDpr, preset.dprCap);

  return {
    preset,
    isMobile,
    software,
    dpr,
    dprCap: preset.dprCap,
    explicit,
    reducedMotion,
    rendererName,
  };
}

export function nextTier(tier: TierName): TierName | null {
  const i = TIER_ORDER.indexOf(tier);
  return i >= 0 && i < TIER_ORDER.length - 1 ? TIER_ORDER[i + 1] : null;
}

