/**
 * Physiological Cardiac Rhythm Engine with Respiratory Sinus Arrhythmia (HRV),
 * Sentient User-Presence Warmth, and 5.0s Choreographed Genesis Opening.
 */

export const S2_OFFSET = 0.285; // seconds between S1 ("lub") and S2 ("dub")

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * 6-stage organic cardiac pulse kernel:
 *   1. Pre-systolic inward gather (-0.11s .. 0s)
 *   2. Rapid elastic S1 systolic rise + dicrotic notch relaxation
 *   3. Secondary S2 upper-lobe rebound (+0.285s)
 */
export function cardiacPulseKernel(dt) {
  if (dt <= -0.11 || dt > 1.05) return 0;

  if (dt < 0) {
    const u = (dt + 0.11) / 0.11;
    return -0.026 * Math.pow(Math.sin(u * Math.PI), 1.4);
  }

  const x1 = dt / 0.046;
  let s1 = x1 * Math.exp(1.0 - x1);

  // Subtle dicrotic notch sculpting around dt ~ 0.19s
  const dNotch = (dt - 0.19) / 0.055;
  s1 *= 1.0 - 0.12 * Math.exp(-(dNotch * dNotch));

  let s2 = 0;
  const dt2 = dt - S2_OFFSET;
  if (dt2 > -0.05 && dt2 < 0.72) {
    if (dt2 < 0) {
      const u2 = (dt2 + 0.05) / 0.05;
      s2 = -0.012 * Math.sin(u2 * Math.PI);
    } else {
      const x2 = dt2 / 0.038;
      s2 = 0.48 * x2 * Math.exp(1.0 - x2);
    }
  }

  return s1 + s2;
}

export class CardiacEngine {
  constructor({ baseBpm = 58, onSystoleS1 = null, onDiastoleS2 = null } = {}) {
    this.baseBpm = baseBpm;
    this.onSystoleS1 = onSystoleS1;
    this.onDiastoleS2 = onDiastoleS2;

    this.time = 0;
    this.introDuration = 5.0;
    this.currentBpm = baseBpm;

    this._beats = [
      {
        start: -1.1,
        gain: 0.65,
        s1Fired: true,
        s2Fired: true,
      },
    ];
    this._beatCounter = 0;
    this._nextBeatStart = 0.75; // Beat #0 awakening spark during genesis

    this.state = {
      time: 0,
      dt: 0.016,
      intro: 0,
      coreAwaken: 0,
      coalesce: 0,
      breath: -1,
      pulse: 0,
      coreIgnition: 0,
      diastolePull: 0,
      s1Age: 10,
      s2Age: 10,
      beatOrigins: [-10, -10],
      beatGains: [1, 1],
      bpm: baseBpm,
    };
  }

  _computePeriod(k, t, presence) {
    const effectiveBpm = this.baseBpm + Math.max(0, Math.min(1, presence)) * 5.0;
    this.currentBpm = effectiveBpm;
    const basePeriod = 60 / effectiveBpm;

    // 7.4s respiratory sinus arrhythmia (+-4.5% organic HRV)
    const respPhase = t * ((Math.PI * 2) / 7.4) - Math.PI * 0.5;
    const hrv = -0.036 * Math.sin(respPhase) + 0.014 * Math.sin(k * 0.73 + 1.1);
    return basePeriod * (1.0 + hrv);
  }

  _computeGain(k) {
    return 0.94 + 0.06 * Math.sin(k * 1.6180339 + 0.4);
  }

  evaluateAt(qt) {
    let sum = 0;
    for (let i = this._beats.length - 1; i >= 0; i--) {
      const b = this._beats[i];
      const dt = qt - b.start;
      if (dt < -0.12) continue;
      if (dt > 1.15) break;
      sum += cardiacPulseKernel(dt) * b.gain;
    }
    return sum;
  }

  update(dt, audioOutputLatency = 0, presence = 0) {
    const safeDt = Math.min(Math.max(dt, 0.0005), 0.05);
    this.time += safeDt;
    const t = this.time;

    while (t + 0.15 >= this._nextBeatStart) {
      const k = this._beatCounter++;
      const introGain = k === 0 ? 0.72 : k === 1 ? 0.88 : k === 2 ? 0.96 : 1.0;

      this._beats.push({
        start: this._nextBeatStart,
        gain: this._computeGain(k) * introGain,
        s1Fired: false,
        s2Fired: false,
      });

      if (k === 0) {
        this._nextBeatStart = 1.95; // Beat #1 igniting swirling form
      } else if (k === 1) {
        this._nextBeatStart = 3.05; // Beat #2 full heart cadence
      } else {
        this._nextBeatStart += this._computePeriod(k, t, presence);
      }

      if (this._beats.length > 8) {
        this._beats.shift();
      }
    }

    // Audio lookahead synchronized with hardware output latency
    const lookaheadTime = t + Math.min(0.08, Math.max(0, audioOutputLatency));
    for (let i = 0; i < this._beats.length; i++) {
      const b = this._beats[i];
      if (!b.s1Fired && lookaheadTime >= b.start) {
        b.s1Fired = true;
        if (this.onSystoleS1) this.onSystoleS1(b.gain);
      }
      if (!b.s2Fired && lookaheadTime >= b.start + S2_OFFSET) {
        b.s2Fired = true;
        if (this.onDiastoleS2) this.onDiastoleS2(b.gain);
      }
    }

    const intro = smoothstep(0.0, 4.8, t);
    const coreAwaken = smoothstep(0.05, 0.72, t);
    const rawCoalesce = smoothstep(0.76, 3.65, t);
    const coalesce = 1.0 - Math.pow(1.0 - rawCoalesce, 2.2);

    const breath = Math.sin(t * ((Math.PI * 2) / 7.4) - Math.PI * 0.5);
    const pulse = this.evaluateAt(t);

    // Select latest active and previous beats (excluding pre-scheduled future beat)
    let latest = this._beats[this._beats.length - 1];
    let prev = this._beats.length >= 2 ? this._beats[this._beats.length - 2] : latest;
    if (latest.start > t + 0.08 && this._beats.length >= 2) {
      latest = this._beats[this._beats.length - 2];
      prev = this._beats.length >= 3 ? this._beats[this._beats.length - 3] : latest;
    }

    // Pre-systolic inner pacemaker spark peaking 48ms before S1
    let coreIgnition = 0;
    let diastolePull = 0;
    for (let i = this._beats.length - 1; i >= 0; i--) {
      const b = this._beats[i];
      const dCore = t - (b.start - 0.048);
      if (dCore > -0.09 && dCore < 0.28) {
        const sigma = dCore < 0 ? 0.028 : 0.072;
        coreIgnition = Math.max(
          coreIgnition,
          Math.exp(-(dCore * dCore) / (sigma * sigma)) * b.gain
        );
      }

      const dAfter = t - b.start;
      if (dAfter >= 0.40 && dAfter <= 0.96) {
        const u = (dAfter - 0.40) / 0.56;
        diastolePull = Math.max(diastolePull, Math.sin(u * Math.PI) * b.gain);
      }
    }

    const s1Age = Math.max(0, t - latest.start);
    const s2Age = Math.max(0, t - (latest.start + S2_OFFSET));

    this.state.time = t;
    this.state.dt = safeDt;
    this.state.intro = intro;
    this.state.coreAwaken = coreAwaken;
    this.state.coalesce = coalesce;
    this.state.breath = breath;
    this.state.pulse = pulse;
    this.state.coreIgnition = coreIgnition;
    this.state.diastolePull = diastolePull;
    this.state.s1Age = s1Age;
    this.state.s2Age = s2Age;
    this.state.beatOrigins[0] = latest.start;
    this.state.beatOrigins[1] = prev.start;
    this.state.beatGains[0] = latest.gain;
    this.state.beatGains[1] = prev.gain;
    this.state.bpm = this.currentBpm;

    return this.state;
  }
}
