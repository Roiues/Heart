/**
 * Biophysical cardiac rhythm engine.
 * Synchronizes visual displacement, core pre-excitation, shockwave, flow rate,
 * breathing sinus arrhythmia, opening choreography, and S1/S2 audio callbacks.
 */

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Analytic cardiac pulse waveform for phase phi in [0, 1).
 * Matches GLSL evalCardiacWave() identically:
 *  - Pre-systolic gather around 0.055 (-0.032)
 *  - Primary S1 "Lub" surge peaking at ~0.135 (+1.0)
 *  - Secondary S2 "Dub" rebound peaking at ~0.335 (+0.46)
 *  - Diastolic rest from 0.48 -> 1.0
 */
export function evalCardiacWave(phi) {
  const p = phi - Math.floor(phi);

  const pre = -0.032 * Math.exp(-Math.pow((p - 0.055) / 0.028, 2.0));

  const rise = smoothstep(0.088, 0.132, p);
  const decay = Math.exp(-Math.max(0.0, p - 0.132) * 18.5);
  const s1 = rise * decay;

  const s2 = 0.46 * Math.exp(-Math.pow((p - 0.335) / 0.048, 2.0));

  return pre + s1 + s2;
}

export class HeartbeatEngine {
  constructor({ onS1, onS2 } = {}) {
    this.onS1 = onS1 || null;
    this.onS2 = onS2 || null;

    this.elapsed = 0;
    this.introDuration = 5.2;
    this.introProgress = 0;

    this.breathPeriod = 4.8;
    this.breathPhase = 0;
    this.breathValue = 0;

    // Start beatPhase so first S1 threshold (0.095) arrives right around t = 1.05s
    this.baseBpm = 56;
    this.beatPhase = 0.095 - 1.05 * (this.baseBpm / 60);
    if (this.beatPhase < 0) this.beatPhase += 1.0;

    this.beatWave = 0;
    this.coreSpark = 0;
    this.beatEnvelope = 0;
    this.flowIntegrated = 0;
    this.shockwaveProgress = 1.0;
    this.shockwaveActive = false;

    this.s1Threshold = 0.095;
    this.s2Threshold = 0.295;
    this.beatCount = 0;
  }

  update(dt, arousal = 0) {
    this.elapsed += dt;

    // Smooth quintic intro curve over 5.2 seconds
    const rawIntro = Math.min(1.0, this.elapsed / this.introDuration);
    this.introProgress =
      rawIntro * rawIntro * rawIntro * (rawIntro * (rawIntro * 6.0 - 15.0) + 10.0);

    // 4.8s organic breathing cycle
    this.breathPhase = (this.elapsed / this.breathPeriod) * Math.PI * 2.0;
    this.breathValue = Math.sin(this.breathPhase);

    // Beat amplitude envelope during opening sequence
    if (this.elapsed < 0.85) {
      this.beatEnvelope = 0.0;
    } else if (this.elapsed < 1.85) {
      this.beatEnvelope = 0.45 * smoothstep(0.85, 1.05, this.elapsed);
    } else if (this.elapsed < 3.4) {
      this.beatEnvelope = 0.45 + 0.55 * smoothstep(1.85, 3.4, this.elapsed);
    } else {
      this.beatEnvelope = 1.0;
    }

    // Resting 56 BPM + respiratory sinus arrhythmia + gentle pointer arousal (up to ~64 BPM)
    const freq = this.baseBpm / 60 + 0.035 * this.breathValue + 0.13 * arousal;
    const prevPhase = this.beatPhase;
    const nextPhaseUnwrapped = prevPhase + dt * freq;
    const nextPhase = nextPhaseUnwrapped - Math.floor(nextPhaseUnwrapped);

    const crossed = (threshold) => {
      if (nextPhaseUnwrapped >= 1.0) {
        return prevPhase < threshold || nextPhase >= threshold;
      }
      return prevPhase < threshold && nextPhase >= threshold;
    };

    if (this.elapsed >= 0.95) {
      if (crossed(this.s1Threshold)) {
        this.beatCount++;
        this.shockwaveProgress = 0.0;
        this.shockwaveActive = true;
        if (this.onS1) {
          const strength = this.beatCount === 1 ? 0.55 : this.beatCount === 2 ? 0.85 : 1.0;
          this.onS1(strength);
        }
      }
      if (crossed(this.s2Threshold)) {
        if (this.onS2) {
          const strength = this.beatCount === 1 ? 0.55 : this.beatCount === 2 ? 0.85 : 1.0;
          this.onS2(strength);
        }
      }
    }

    this.beatPhase = nextPhase;

    const rawWave = evalCardiacWave(this.beatPhase);
    this.beatWave = rawWave * this.beatEnvelope;

    // Pacemaker core ignites ~40ms ahead of mechanical systole
    const sparkPhase = (this.beatPhase + 0.038) % 1.0;
    const introCore = smoothstep(0.15, 1.15, this.elapsed);
    this.coreSpark =
      Math.max(0.0, evalCardiacWave(sparkPhase)) * Math.max(0.32 * introCore, this.beatEnvelope);

    // Flow speed surges during systole and wraps cleanly modulo 64.0
    const flowRate = 0.072 + Math.max(0.0, this.beatWave) * 0.145;
    this.flowIntegrated = (this.flowIntegrated + dt * flowRate) % 64.0;

    if (this.shockwaveActive) {
      this.shockwaveProgress += dt / 1.15;
      if (this.shockwaveProgress >= 1.0) {
        this.shockwaveProgress = 1.0;
        this.shockwaveActive = false;
      }
    }
  }
}
