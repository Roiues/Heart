/**
 * Procedural Web Audio heartbeat & intimate stethoscope/cathedral soundscape.
 * Silently unlocks on first user gesture with zero UI prompts or buttons.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.noiseBuffer = null;
    this.unlocked = false;
    this.breathGain = null;
    this._unlockHandler = this._handleGesture.bind(this);
  }

  attachUnlockListeners() {
    const opts = { passive: true };
    window.addEventListener('pointerdown', this._unlockHandler, opts);
    window.addEventListener('touchstart', this._unlockHandler, opts);
    window.addEventListener('mousedown', this._unlockHandler, opts);
    window.addEventListener('keydown', this._unlockHandler, opts);
  }

  _removeUnlockListeners() {
    window.removeEventListener('pointerdown', this._unlockHandler);
    window.removeEventListener('touchstart', this._unlockHandler);
    window.removeEventListener('mousedown', this._unlockHandler);
    window.removeEventListener('keydown', this._unlockHandler);
  }

  _handleGesture() {
    if (this.unlocked) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this._buildGraph();
      }

      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(0.0001, now);
      this.masterGain.gain.linearRampToValueAtTime(0.34, now + 0.9);

      this.unlocked = true;
      this._removeUnlockListeners();
    } catch {
      // Fail silently if browser blocks Web Audio
    }
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.0001;
    this.masterGain.connect(ctx.destination);

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.82;
    this.dryGain.connect(this.masterGain);

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0.18;

    const convolver = ctx.createConvolver();
    convolver.buffer = this._createDarkReverbIR(1.15);
    convolver.connect(this.wetGain);
    this.wetGain.connect(this.masterGain);

    this._reverbSend = convolver;
    this.noiseBuffer = this._createBrownNoiseBuffer(0.28);

    // Subtle living breath sub-pad (-37 dB)
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 105;

    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 0.014;
    padFilter.connect(this.breathGain);
    this.breathGain.connect(this.dryGain);
    this.breathGain.connect(this._reverbSend);

    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.value = 55.0;
    oscA.connect(padFilter);
    oscA.start();

    const oscB = ctx.createOscillator();
    oscB.type = 'sine';
    oscB.frequency.value = 82.4;
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.45;
    oscB.connect(oscBGain);
    oscBGain.connect(padFilter);
    oscB.start();
  }

  _createDarkReverbIR(durationSeconds) {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * durationSeconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1.0 - t, 3.2);
        const white = Math.random() * 2.0 - 1.0;
        lp = lp * 0.92 + white * 0.08;
        data[i] = lp * env * 1.4;
      }
    }
    return buffer;
  }

  _createBrownNoiseBuffer(durationSeconds) {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * durationSeconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2.0 - 1.0;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = Math.max(-1, Math.min(1, lastOut * 3.5));
    }
    return buffer;
  }

  updateBreath(breathValue) {
    if (!this.unlocked || !this.ctx || !this.breathGain || this.ctx.state !== 'running') return;
    const target = 0.014 + breathValue * 0.005;
    this.breathGain.gain.setTargetAtTime(Math.max(0.004, target), this.ctx.currentTime, 0.08);
  }

  triggerS1(strength = 1.0) {
    if (!this.unlocked || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = 0.72 * strength;

    // Low-pass chest resonance
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(155, now);
    lp.connect(this.dryGain);
    lp.connect(this._reverbSend);

    // Sub-body sine (58Hz -> 30Hz)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(58, now);
    subOsc.frequency.exponentialRampToValueAtTime(30, now + 0.125);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, now);
    subEnv.gain.linearRampToValueAtTime(amp, now + 0.009);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.155);

    subOsc.connect(subEnv);
    subEnv.connect(lp);
    subOsc.start(now);
    subOsc.stop(now + 0.17);

    // Subtle 2nd harmonic warmth (86Hz -> 44Hz)
    const harmOsc = ctx.createOscillator();
    harmOsc.type = 'triangle';
    harmOsc.frequency.setValueAtTime(86, now);
    harmOsc.frequency.exponentialRampToValueAtTime(44, now + 0.09);

    const harmEnv = ctx.createGain();
    harmEnv.gain.setValueAtTime(0.0001, now);
    harmEnv.gain.linearRampToValueAtTime(amp * 0.18, now + 0.008);
    harmEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    harmOsc.connect(harmEnv);
    harmEnv.connect(lp);
    harmOsc.start(now);
    harmOsc.stop(now + 0.12);

    // Organic valve/tissue thud layer
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(64, now);
    bp.Q.value = 2.3;

    const nLp = ctx.createBiquadFilter();
    nLp.type = 'lowpass';
    nLp.frequency.setValueAtTime(135, now);

    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, now);
    nEnv.gain.linearRampToValueAtTime(amp * 0.42, now + 0.01);
    nEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

    noiseSrc.connect(bp);
    bp.connect(nLp);
    nLp.connect(nEnv);
    nEnv.connect(this.dryGain);
    nEnv.connect(this._reverbSend);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.12);
  }

  triggerS2(strength = 1.0) {
    if (!this.unlocked || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amp = 0.44 * strength;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(175, now);
    lp.connect(this.dryGain);
    lp.connect(this._reverbSend);

    // Slightly tighter S2 "Dub" (73Hz -> 38Hz)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(73, now);
    subOsc.frequency.exponentialRampToValueAtTime(38, now + 0.088);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, now);
    subEnv.gain.linearRampToValueAtTime(amp, now + 0.007);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.112);

    subOsc.connect(subEnv);
    subEnv.connect(lp);
    subOsc.start(now);
    subOsc.stop(now + 0.125);

    // Crisp valve closure thud
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(92, now);
    bp.Q.value = 2.7;

    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, now);
    nEnv.gain.linearRampToValueAtTime(amp * 0.34, now + 0.006);
    nEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.086);

    noiseSrc.connect(bp);
    bp.connect(nEnv);
    nEnv.connect(this.dryGain);
    nEnv.connect(this._reverbSend);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.1);
  }

  dispose() {
    this._removeUnlockListeners();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
