import { BEAT, TAU } from './config.js';

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lobe(t, center, rise, fall) {
  const d = t - center;
  const width = (d < 0 ? rise : fall) * 0.46;
  return Math.exp(-0.5 * (d / width) * (d / width));
}

export function pulseAt(t) {
  const { pre, s1, s2, dip } = BEAT;
  return (
    pre.amp * lobe(t, pre.center, pre.rise, pre.fall) * -1 +
    s1.amp * lobe(t, s1.center, s1.rise, s1.fall) +
    s2.amp * lobe(t, s2.center, s2.rise, s2.fall) -
    dip.amp * lobe(t, dip.center, dip.rise, dip.fall)
  );
}

function ageSince(cycleTime, onset, life) {
  const age = cycleTime - onset;
  return age >= 0 && age < life ? age : -1;
}

export function sampleBeat(elapsed) {
  const beatTime = elapsed - BEAT.lead;

  if (beatTime < 0) {
    return {
      beatTime,
      cycleTime: beatTime,
      pulse: 0,
      wave1: -1,
      wave2: -1,
      shock1: -1,
      shock2: -1,
      breath: 0.5 + 0.5 * Math.sin((elapsed / 9.2) * TAU),
    };
  }

  const cycleTime = beatTime % BEAT.cycle;

  return {
    beatTime,
    cycleTime,
    pulse: pulseAt(cycleTime),
    wave1: ageSince(cycleTime, BEAT.waveS1, BEAT.waveLife),
    wave2: ageSince(cycleTime, BEAT.waveS2, BEAT.waveLife),
    shock1: ageSince(cycleTime, BEAT.shockS1, BEAT.shockLife),
    shock2: ageSince(cycleTime, BEAT.shockS2, BEAT.shockLife),
    breath: 0.5 + 0.5 * Math.sin((elapsed / 9.2) * TAU),
  };
}
