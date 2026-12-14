import { FIRST_BEAT, PERIOD, S1_TO_S2, clamp } from './heartbeat';

type AudioContextCtor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: AudioContextCtor;
}

/**
 * A small, fully synthesized cardiac soundscape.
 * Two soft lub-dub voices, a dark convolution room and an almost subliminal
 * blood-flow bed. No audio files, no UI, no autoplay violations: the context
 * is created on the first gesture and then locked to the visual beat clock.
 */
export class HeartAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private dry: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private breathGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private enabled = false;
  private nextS1 = 0;
  private nextS2 = 0;
  private latency = 0.02;
  private scheduledS1 = 0;
  private scheduledS2 = 0;
  private analyser: AnalyserNode | null = null;
  private analyserBuffer: Float32Array<ArrayBuffer> | null = null;

  get state(): string {
    if (!this.ctx) return 'off';
    return this.ctx.state;
  }

  get active(): boolean {
    return this.enabled;
  }

  get info(): { s1: number; s2: number; latency: number; contextTime: number; rms: number } {
    let rms = 0;
    if (this.analyser && this.analyserBuffer) {
      this.analyser.getFloatTimeDomainData(this.analyserBuffer);
      let sum = 0;
      const n = this.analyserBuffer.length;
      for (let i = 0; i < n; i++) {
        const v = this.analyserBuffer[i];
        sum += v * v;
      }
      rms = Math.sqrt(sum / n);
    }
    return {
      s1: this.scheduledS1,
      s2: this.scheduledS2,
      latency: this.latency,
      contextTime: this.ctx ? this.ctx.currentTime : 0,
      rms,
    };
  }

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock(transportTime = 0): void {
    if (this.enabled) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor: AudioContextCtor | undefined =
      window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext;
    if (!Ctor) return;

    try {
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.buildGraph(ctx, transportTime);
      this.enabled = true;
      void ctx.resume().catch(() => undefined);
    } catch {
      this.enabled = false;
      this.ctx = null;
    }
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  private buildGraph(ctx: AudioContext, transportTime: number): void {
    const master = ctx.createGain();
    master.gain.value = 0.0001;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -17;
    comp.knee.value = 20;
    comp.ratio.value = 2.6;
    comp.attack.value = 0.006;
    comp.release.value = 0.28;

    master.connect(comp);
    comp.connect(ctx.destination);

    // A silent tap for diagnostics (used by the automated validation script).
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    master.connect(analyser);
    this.analyser = analyser;
    this.analyserBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

    const dry = ctx.createGain();
    dry.gain.value = 0.92;
    dry.connect(master);
    this.dry = dry;

    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulse(ctx, 2.1, 2.7);
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    convolver.connect(wet);
    wet.connect(master);
    this.convolver = convolver;

    this.master = master;
    this.noise = makeNoise(ctx, 2.4);

    // A barely-there bed: low blood-flow noise + two soft fifths.
    const breath = ctx.createBufferSource();
    breath.buffer = makeBrownNoise(ctx, 3.5);
    breath.loop = true;
    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = 'lowpass';
    breathFilter.frequency.value = 150;
    breathFilter.Q.value = 0.4;
    const breathGain = ctx.createGain();
    breathGain.gain.value = 0.0001;
    breath.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(master);
    breathGain.connect(convolver);
    breath.start();
    this.breathGain = breathGain;

    const padGain = ctx.createGain();
    padGain.gain.value = 0.0001;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 220;
    padFilter.Q.value = 0.3;
    padGain.connect(padFilter);
    padFilter.connect(master);
    padFilter.connect(convolver);

    const padTones: Array<[number, number, OscillatorType]> = [
      [55.0, 0.017, 'sine'],
      [82.41, 0.008, 'sine'],
      [110.3, 0.0045, 'sine'],
    ];
    for (const [freq, level, type] of padTones) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g);
      g.connect(padGain);
      osc.start();
    }

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.085;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.35;
    lfo.connect(lfoGain);
    lfoGain.connect(padGain.gain);
    lfo.start();

    const now = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.62, now + 1.4);
    padGain.gain.setValueAtTime(0.0001, now);
    padGain.gain.exponentialRampToValueAtTime(0.75, now + 3.2);
    breathGain.gain.setValueAtTime(0.0001, now);
    breathGain.gain.exponentialRampToValueAtTime(0.028, now + 2.4);

    // Begin with the first heartbeat that has not yet passed.
    this.nextS1 = Math.max(0, Math.ceil((transportTime - FIRST_BEAT - 0.03) / PERIOD));
    this.nextS2 = Math.max(0, Math.ceil((transportTime - FIRST_BEAT - S1_TO_S2 - 0.03) / PERIOD));
    this.latency = clamp((ctx.baseLatency || 0) + (ctx.outputLatency || 0.015), 0.01, 0.12);
  }

  /** Called every frame from the render loop with the visual transport time. */
  update(time: number, glow: number, energy: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || ctx.state !== 'running') return;
    if (!this.master || !this.dry || !this.convolver || !this.noise) return;

    const now = ctx.currentTime;
    if (this.breathGain) {
      this.breathGain.gain.setTargetAtTime(0.016 + 0.024 * clamp(glow, 0, 1.3), now, 0.12);
    }

    const offset = now - time;
    const horizon = 0.2;
    const lead = this.latency * 0.75;

    for (let guard = 0; guard < 8; guard++) {
      const eventTime = FIRST_BEAT + this.nextS1 * PERIOD;
      if (eventTime > time + horizon) break;
      const when = eventTime + offset - lead;
      if (when >= now - 0.06) {
        const introScale = this.nextS1 === 0 ? 0.74 : this.nextS1 === 1 ? 1.0 : 0.92 + 0.08 * energy;
        this.playS1(ctx, Math.max(when, now + 0.001), introScale);
        this.scheduledS1++;
      }
      this.nextS1++;
    }

    for (let guard = 0; guard < 8; guard++) {
      const eventTime = FIRST_BEAT + this.nextS2 * PERIOD + S1_TO_S2;
      if (eventTime > time + horizon) break;
      const when = eventTime + offset - lead;
      if (when >= now - 0.06) {
        const introScale = this.nextS2 === 0 ? 0.78 : 0.9 + 0.1 * energy;
        this.playS2(ctx, Math.max(when, now + 0.001), introScale);
        this.scheduledS2++;
      }
      this.nextS2++;
    }
  }

  private connectVoice(node: AudioNode): void {
    if (this.dry) node.connect(this.dry);
    if (this.convolver) node.connect(this.convolver);
  }

  private noiseThud(ctx: AudioContext, when: number, freq: number, q: number, level: number, decay: number): void {
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq, when);
    bp.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.55), when + decay);
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(level, when + 0.012);
    g.gain.exponentialRampToValueAtTime(level * 0.22, when + decay * 0.36);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    src.connect(bp);
    bp.connect(g);
    this.connectVoice(g);
    src.start(when, Math.random() * 1.2, decay + 0.05);
  }

  private thump(
    ctx: AudioContext,
    when: number,
    fromHz: number,
    toHz: number,
    level: number,
    pitchTime: number,
    decay: number,
    type: OscillatorType = 'sine',
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(fromHz, when);
    osc.frequency.exponentialRampToValueAtTime(toHz, when + pitchTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, toHz * 0.86), when + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(level, when + 0.015);
    g.gain.exponentialRampToValueAtTime(level * 0.34, when + Math.min(0.11, decay * 0.42));
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    osc.connect(g);
    this.connectVoice(g);
    osc.start(when);
    osc.stop(when + decay + 0.06);
  }

  /** S1 — the deep, warm "lub". */
  private playS1(ctx: AudioContext, when: number, scale: number): void {
    this.thump(ctx, when, 76, 39, 0.92 * scale, 0.17, 0.4);
    this.thump(ctx, when, 118, 64, 0.2 * scale, 0.12, 0.24, 'triangle');
    this.thump(ctx, when, 186, 104, 0.055 * scale, 0.06, 0.12, 'sine');
    this.noiseThud(ctx, when, 88, 0.9, 0.58 * scale, 0.25);
    this.noiseThud(ctx, when + 0.004, 260, 0.7, 0.1 * scale, 0.08);
  }

  /** S2 — the lighter, quicker "dub". */
  private playS2(ctx: AudioContext, when: number, scale: number): void {
    this.thump(ctx, when, 91, 52, 0.58 * scale, 0.11, 0.26);
    this.thump(ctx, when, 136, 84, 0.12 * scale, 0.08, 0.16, 'triangle');
    this.noiseThud(ctx, when, 124, 1.0, 0.3 * scale, 0.17);
  }
}

function makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function makeBrownNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.2;
  }
  // Smooth the loop seam.
  const seam = Math.min(2000, Math.floor(length / 4));
  for (let i = 0; i < seam; i++) {
    const k = i / seam;
    data[i] *= k;
    data[length - 1 - i] *= k;
  }
  return buffer;
}

/** Dark, short stereo room; keeps the thump intimate instead of dry. */
function makeImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const buffer = ctx.createBuffer(2, length, rate);
  const preDelay = Math.floor(rate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = preDelay; i < length; i++) {
      const x = (i - preDelay) / (length - preDelay);
      const white = Math.random() * 2 - 1;
      lp += (white - lp) * 0.2;
      const env = Math.pow(1 - x, decay) * (1 - Math.exp(-x * 30));
      data[i] = lp * env * 0.9;
    }
  }
  return buffer;
}
