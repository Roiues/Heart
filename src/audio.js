import { BEAT } from './config.js';

const LOOKAHEAD = 0.16;

const LUB = {
  f0: 78,
  f1: 42,
  dur: 0.34,
  attack: 0.024,
  peak: 0.62,
  harmonic: { ratio0: 2.06, ratio1: 1.8, gain: 0.3, dur: 0.58 },
  shimmer: { ratio0: 3.2, ratio1: 2.65, gain: 0.045, dur: 0.38 },
  noise: { freq: 138, q: 0.75, peak: 0.19, dur: 0.17, attack: 0.018 },
  pan: -0.045,
};

const DUB = {
  f0: 92,
  f1: 48,
  dur: 0.26,
  attack: 0.019,
  peak: 0.43,
  harmonic: { ratio0: 2.12, ratio1: 1.88, gain: 0.27, dur: 0.54 },
  shimmer: { ratio0: 3.35, ratio1: 2.8, gain: 0.05, dur: 0.36 },
  noise: { freq: 182, q: 0.8, peak: 0.15, dur: 0.115, attack: 0.014 },
  pan: 0.045,
};

export function createHeartAudio() {
  let ctx = null;
  let master = null;
  let bus = null;
  let noiseBuffer = null;
  let enabled = false;
  let nextCycle = null;
  let scheduledCycles = 0;
  let lastSchedule = null;
  let initError = null;

  function makeNoiseBuffer(seconds = 0.7) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    return buffer;
  }

  function makeImpulse(seconds = 1.9) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const preDelay = Math.floor(ctx.sampleRate * 0.014);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      let smooth = 0;

      for (let i = 0; i < length; i += 1) {
        if (i < preDelay) {
          data[i] = 0;
          continue;
        }

        const t = (i - preDelay) / (length - preDelay);
        smooth = smooth * 0.72 + (Math.random() * 2 - 1) * 0.28;
        data[i] = smooth * Math.pow(1 - t, 2.8) * Math.exp(-t * 2.2);
      }
    }

    return buffer;
  }

  function buildGraph() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;

    if (!AudioCtor) {
      throw new Error('Web Audio is not available');
    }

    ctx = new AudioCtor({ latencyHint: 'interactive' });
    noiseBuffer = makeNoiseBuffer();

    master = ctx.createGain();
    const bodyFilter = ctx.createBiquadFilter();
    const wetFilter = ctx.createBiquadFilter();
    const wetGain = ctx.createGain();
    const convolver = ctx.createConvolver();
    const compressor = ctx.createDynamicsCompressor();

    master.gain.value = 0.0001;

    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.value = 560;
    bodyFilter.Q.value = 0.32;

    wetFilter.type = 'lowpass';
    wetFilter.frequency.value = 430;
    wetFilter.Q.value = 0.3;

    wetGain.gain.value = 0.27;
    convolver.buffer = makeImpulse();

    compressor.threshold.value = -17;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.24;

    bus = ctx.createGain();
    bus.gain.value = 0.86;

    bus.connect(bodyFilter);
    bodyFilter.connect(compressor);

    bus.connect(wetFilter);
    wetFilter.connect(wetGain);
    wetGain.connect(convolver);
    convolver.connect(compressor);

    compressor.connect(master);
    master.connect(ctx.destination);

    const now = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.74, now + 1.1);
  }

  function addOscillator(destination, time, spec) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(spec.f0, time);
    osc.frequency.exponentialRampToValueAtTime(
      spec.f1,
      time + spec.bendTime,
    );

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(spec.peak, time + spec.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + spec.dur);

    osc.connect(gain);
    gain.connect(destination);

    osc.start(time);
    osc.stop(time + spec.dur + 0.03);
  }

  function addNoise(destination, time, spec, duration) {
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const attackEnd = time + spec.attack;

    source.buffer = noiseBuffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(spec.freq, time);
    filter.frequency.exponentialRampToValueAtTime(
      spec.freq * 0.72,
      time + spec.dur,
    );
    filter.Q.value = spec.q;

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(spec.peak, attackEnd);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + spec.dur);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);

    source.start(time, Math.random() * Math.max(0, duration - spec.dur - 0.05));
    source.stop(time + spec.dur + 0.03);
  }

  function scheduleThump(time, spec) {
    const voice = ctx.createGain();
    voice.gain.value = 1;

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = spec.pan;
      voice.connect(panner);
      panner.connect(bus);
    } else {
      voice.connect(bus);
    }

    addOscillator(voice, time, {
      f0: spec.f0,
      f1: spec.f1,
      bendTime: spec.dur * 0.76,
      peak: spec.peak,
      attack: spec.attack,
      dur: spec.dur,
    });

    addOscillator(voice, time, {
      f0: spec.f0 * spec.harmonic.ratio0,
      f1: spec.f1 * spec.harmonic.ratio1,
      bendTime: spec.dur * spec.harmonic.dur * 0.72,
      peak: spec.peak * spec.harmonic.gain,
      attack: spec.attack * 0.92,
      dur: spec.dur * spec.harmonic.dur,
    });

    addOscillator(voice, time, {
      f0: spec.f0 * spec.shimmer.ratio0,
      f1: spec.f1 * spec.shimmer.ratio1,
      bendTime: spec.dur * spec.shimmer.dur * 0.7,
      peak: spec.peak * spec.shimmer.gain,
      attack: spec.attack,
      dur: spec.dur * spec.shimmer.dur,
    });

    addNoise(voice, time, spec.noise, noiseBuffer.duration);
  }

  function scheduleCycle(s1Time, cycleIndex) {
    scheduleThump(s1Time, LUB);
    scheduleThump(s1Time + (BEAT.audioS2 - BEAT.audioS1), DUB);
    scheduledCycles += 1;
    lastSchedule = {
      cycle: cycleIndex,
      audioTime: s1Time,
      scheduledAt: ctx.currentTime,
      dubGap: BEAT.audioS2 - BEAT.audioS1,
    };
  }

  async function enable() {
    if (enabled) {
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      if (!ctx) buildGraph();
      enabled = true;
      nextCycle = null;
      if (ctx.state !== 'running') await ctx.resume();
    } catch (error) {
      initError = error instanceof Error ? error.message : String(error);
    }
  }

  function update(elapsed) {
    if (!enabled || !ctx || ctx.state !== 'running') return;

    const currentCycle = Math.floor(
      Math.max(0, elapsed - BEAT.lead) / BEAT.cycle,
    );

    if (nextCycle === null || nextCycle < currentCycle) {
      nextCycle = currentCycle;
    }

    for (let guard = 0; guard < 4; guard += 1) {
      const s1Elapsed =
        BEAT.lead + nextCycle * BEAT.cycle + BEAT.audioS1;
      const delta = s1Elapsed - elapsed;

      if (delta > LOOKAHEAD) break;

      if (delta > 0.03) {
        scheduleCycle(ctx.currentTime + delta, nextCycle);
        lastSchedule = {
          ...lastSchedule,
          visualElapsed: s1Elapsed,
          wallElapsed: elapsed,
          delay: delta,
        };
      }

      nextCycle += 1;
    }
  }

  function resync() {
    nextCycle = null;
  }

  function getState() {
    return {
      enabled,
      state: ctx ? ctx.state : 'none',
      sampleRate: ctx ? ctx.sampleRate : 0,
      scheduledCycles,
      nextCycle,
      lastSchedule,
      initError,
    };
  }

  return { enable, update, resync, getState };
}
