/**
 * Latency-Compensated Near-Field Binaural Web Audio Heartbeat Synthesizer.
 *
 * Signal Chain:
 *   S1/S2 Sweeps + Dual-Formant Valve Noise + Respiratory Bed
 *     -> Soft Tanh Saturation -> 345 Hz Chest Low-Pass
 *     -> Dry (90%) + 0.36s Dark Velvet Chamber Convolver (10%)
 *     -> Soft Mastering Compressor -> Master Gain (0.46)
 */

export class BinauralHeartAudio {
  constructor() {
    this.ctx = null;
    this.chestFilter = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.brownNoiseBuffer = null;
    this._ambOscs = null;

    this.unlocked = false;
    this.muted = false;
    this.disposed = false;

    this._onGesture = this._onGesture.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);

    window.addEventListener('pointerdown', this._onGesture, { passive: true });
    window.addEventListener('touchstart', this._onGesture, { passive: true });
    window.addEventListener('keydown', this._onKeyDown, { passive: true });

    this._tryAutoStart();
  }

  get state() {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  getOutputLatency() {
    if (!this.ctx || !this.unlocked || this.ctx.state !== 'running') return 0;
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0);
  }

  _tryAutoStart() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this._ensureGraph(AudioCtx);
      if (this.ctx.state === 'running') {
        this._completeUnlock();
      } else if (this.ctx.state === 'suspended') {
        this.ctx
          .resume()
          .then(() => {
            if (this.ctx && this.ctx.state === 'running') {
              this._completeUnlock();
            }
          })
          .catch(() => {});
      }
    } catch {
      // Wait silently for first gesture
    }
  }

  _onGesture() {
    if (this.disposed || this.unlocked) return;
    this.unlock();
  }

  _onKeyDown(e) {
    if (this.disposed) return;
    if (e.code === 'KeyM') {
      this.toggleMute();
      return;
    }
    if (!this.unlocked) {
      this.unlock();
    }
  }

  unlock() {
    if (this.disposed) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this._ensureGraph(AudioCtx);
      if (this.ctx.state === 'suspended') {
        this.ctx
          .resume()
          .then(() => {
            if (this.ctx && this.ctx.state === 'running') {
              this._completeUnlock();
            }
          })
          .catch(() => {});
      } else if (this.ctx.state === 'running') {
        this._completeUnlock();
      }
    } catch {
      // Graceful fallback
    }
  }

  toggleMute() {
    if (!this.unlocked) {
      this.unlock();
      return;
    }
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.46, now, 0.09);
    }
  }

  _createSoftSaturationCurve() {
    const samples = 1024;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
    }
    return curve;
  }

  _createVelvetImpulse(ctx, durationSec = 0.36) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 2.8) * Math.exp(-t * 4.5);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.84 + white * 0.16;
        data[i] = lp * env;
      }
    }
    return ir;
  }

  _ensureGraph(AudioCtx) {
    if (this.ctx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Gentle warm tanh saturation before chest filtering
    const shaper = ctx.createWaveShaper();
    shaper.curve = this._createSoftSaturationCurve();
    shaper.oversample = '2x';

    // Warm near-field chest cavity low-pass filter
    const chestFilter = ctx.createBiquadFilter();
    chestFilter.type = 'lowpass';
    chestFilter.frequency.setValueAtTime(345, ctx.currentTime);
    chestFilter.Q.setValueAtTime(0.8, ctx.currentTime);

    const dryGain = ctx.createGain();
    dryGain.gain.setValueAtTime(0.9, ctx.currentTime);

    const convolver = ctx.createConvolver();
    convolver.buffer = this._createVelvetImpulse(ctx, 0.36);

    const wetGain = ctx.createGain();
    wetGain.gain.setValueAtTime(0.1, ctx.currentTime);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    compressor.knee.setValueAtTime(14, ctx.currentTime);
    compressor.ratio.setValueAtTime(3.0, ctx.currentTime);
    compressor.attack.setValueAtTime(0.012, ctx.currentTime);
    compressor.release.setValueAtTime(0.18, ctx.currentTime);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);

    shaper.connect(chestFilter);
    chestFilter.connect(dryGain);
    chestFilter.connect(convolver);
    convolver.connect(wetGain);

    dryGain.connect(compressor);
    wetGain.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.inputNode = shaper;
    this.chestFilter = chestFilter;
    this.masterGain = masterGain;

    // Pre-generate organic brown-pink noise buffer for valve/blood tissue texture
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.45);
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.032 * white) / 1.032;
      ch[i] = last * 3.1;
    }
    this.brownNoiseBuffer = buf;

    this._startRespiratoryBed();
  }

  _startRespiratoryBed() {
    if (!this.ctx || !this.inputNode) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(90, now);

    const ambGain = ctx.createGain();
    ambGain.gain.setValueAtTime(0.008, now);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(48.0, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(72.0, now);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.35, now);

    osc1.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);
    lp.connect(ambGain);
    ambGain.connect(this.inputNode);

    osc1.start(now);
    osc2.start(now);

    this.ambientGain = ambGain;
    this._ambOscs = [osc1, osc2];
  }

  _completeUnlock() {
    if (this.unlocked || !this.ctx || !this.masterGain) return;
    this.unlocked = true;
    window.removeEventListener('pointerdown', this._onGesture);
    window.removeEventListener('touchstart', this._onGesture);

    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0.0001, now);
    this.masterGain.gain.exponentialRampToValueAtTime(0.46, now + 1.2);
  }

  updateBreath(breath) {
    if (!this.unlocked || this.muted || !this.ambientGain || !this.ctx) return;
    const target = 0.0065 + (breath * 0.5 + 0.5) * 0.0055;
    this.ambientGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  triggerS1(strength = 1.0) {
    if (!this.unlocked || this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.2, Math.min(1.2, strength));

    // Sub-chest fundamental sweep (68 -> 35 Hz)
    this._voiceSweep(now, 68, 35, 0.22, 0.74 * amp, 'sine', 0.016);
    // Warm myocardial harmonic (132 -> 68 Hz)
    this._voiceSweep(now, 132, 68, 0.16, 0.14 * amp, 'triangle', 0.015);
    // Dual-formant blood/valve transient
    this._valveNoise(now, 112, 1.3, 0.11, 0.14 * amp);
    this._valveNoise(now, 195, 1.8, 0.085, 0.07 * amp);
  }

  triggerS2(strength = 1.0) {
    if (!this.unlocked || this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.2, Math.min(1.2, strength)) * 0.58;

    this._voiceSweep(now, 88, 48, 0.145, 0.68 * amp, 'sine', 0.012);
    this._voiceSweep(now, 172, 94, 0.10, 0.13 * amp, 'triangle', 0.012);
    this._valveNoise(now, 168, 1.6, 0.072, 0.12 * amp);
  }

  _voiceSweep(now, fStart, fEnd, dur, peakGain, type, attackSec) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fEnd, now + dur * 0.88);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + attackSec);
    env.gain.exponentialRampToValueAtTime(0.0006, now + dur);

    osc.connect(env);
    env.connect(this.inputNode);

    osc.start(now);
    osc.stop(now + dur + 0.025);
  }

  _valveNoise(now, freq, q, dur, peakGain) {
    if (!this.brownNoiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.brownNoiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq, now);
    bp.Q.setValueAtTime(q, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.011);
    env.gain.exponentialRampToValueAtTime(0.0006, now + dur);

    src.connect(bp);
    bp.connect(env);
    env.connect(this.inputNode);

    src.start(now);
    src.stop(now + dur + 0.025);
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener('pointerdown', this._onGesture);
    window.removeEventListener('touchstart', this._onGesture);
    window.removeEventListener('keydown', this._onKeyDown);
    if (this._ambOscs) {
      for (const osc of this._ambOscs) {
        try {
          osc.stop();
        } catch {
          // ignore
        }
      }
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
