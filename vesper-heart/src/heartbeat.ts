/**
 * The cardiac clock.
 *
 * One organic cycle, expressed in phase [0, 1):
 *   ~0.985  faint contraction (pre-dip)
 *    0.06   S1 — strong ventricular pulse
 *    0.36   S2 — softer, quicker second pulse
 *    0.55   diastole: a long, quiet exhale
 *
 * Audio and image read the exact same clock, so sound can never drift.
 */

export const PERIOD = 1.12;
export const FIRST_BEAT = 0.92;
export const S1_PHASE = 0.06;
export const S2_PHASE = 0.36;
export const S1_TO_S2 = (S2_PHASE - S1_PHASE) * PERIOD;

export const ASSEMBLY_START = 0.46;
export const ASSEMBLY_END = 1.82;

export const fract = (x: number): number => x - Math.floor(x);

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const wrapDelta = (d: number): number => d - Math.round(d);

/** Asymmetric gaussian: fast attack, softer release. */
const skewPulse = (phase: number, center: number, rise: number, fall: number): number => {
  const d = wrapDelta(phase - center);
  return d < 0 ? Math.exp(-0.5 * (d / rise) * (d / rise)) : Math.exp(-0.5 * (d / fall) * (d / fall));
};

export interface BeatSignals {
  /** Wrapped phase in [0,1). */
  phase: number;
  /** Signed mechanical pulse: pre-dip + S1 + S2. */
  beat: number;
  /** The same pulse 55ms in the past; used for a travelling wave. */
  beatLag: number;
  /** Light energy, with a slow afterglow. */
  glow: number;
  /** Index of the most recent S1 (can be -1 before the first beat). */
  beatIndex: number;
  s1Age: number;
  s1Amp: number;
  s2Age: number;
  s2Amp: number;
  /** Expanding pressure wave across the heart surface, in local heart units. */
  waveR: number;
  waveAmp: number;
}

export function samplePhase(time: number): number {
  return fract((time - FIRST_BEAT) / PERIOD + S1_PHASE);
}

function mechanical(phase: number): number {
  const pre = -0.11 * Math.exp(-0.5 * (wrapDelta(phase - 0.982) / 0.022) ** 2);
  const s1 = skewPulse(phase, S1_PHASE, 0.027, 0.08);
  const s2 = 0.58 * skewPulse(phase, S2_PHASE, 0.031, 0.068);
  return pre + s1 + s2;
}

function lightEnergy(phase: number): number {
  const s1 = skewPulse(phase, S1_PHASE, 0.03, 0.1);
  const s2 = 0.78 * skewPulse(phase, S2_PHASE, 0.034, 0.085);
  const afterglow = 0.24 * skewPulse(phase, 0.13, 0.07, 0.21);
  return s1 * 0.94 + s2 + afterglow;
}

export function sampleBeat(time: number): BeatSignals {
  const phase = samplePhase(time);
  const beat = mechanical(phase);
  const beatLag = mechanical(samplePhase(time - 0.055));
  const glow = clamp(lightEnergy(phase), 0, 1.6);
  const beatIndex = Math.floor((time - FIRST_BEAT) / PERIOD);

  // Rings must not exist before the first heartbeat.
  const gate = smoothstep(FIRST_BEAT - 0.04, FIRST_BEAT + 0.03, time);

  const s1Age = fract(phase - S1_PHASE) * PERIOD;
  const s2Age = fract(phase - S2_PHASE) * PERIOD;

  const s1Fade = smoothstep(0, 0.05, s1Age) * Math.exp(-s1Age * 4.0);
  const s2Fade = smoothstep(0, 0.05, s2Age) * Math.exp(-s2Age * 5.2);

  const waveR = 0.08 + 1.52 * (1 - Math.exp(-s1Age * 2.5));

  return {
    phase,
    beat,
    beatLag,
    glow,
    beatIndex,
    s1Age,
    s1Amp: s1Fade * gate,
    s2Age,
    s2Amp: s2Fade * gate * 0.42,
    waveR,
    waveAmp: s1Fade * gate,
  };
}

/** The visual assembly progress (smooth 0..1). */
export function assemblyAt(time: number): number {
  return smoothstep(ASSEMBLY_START, ASSEMBLY_END, time);
}

/** Opening brightness of the ember core before the first beat. */
export function coreWake(time: number): number {
  return smoothstep(0.08, 0.95, time);
}
