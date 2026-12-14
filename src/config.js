export const TAU = Math.PI * 2;

export const HEART = {
  sx: 1.38,
  sy: 1.22,
  curveCy: -2.538374,
  center: [0, -0.03],
  halfDepth: 0.44,
  depthPower: 0.58,
  width: 2.76,
  height: 2.205,
};

export const CAMERA = {
  fov: 34,
  near: 0.1,
  far: 60,
  referenceZ: 4.86,
};

export const BEAT = {
  cycle: 2.4,
  lead: 0.34,
  pre: { center: 0.035, rise: 0.03, fall: 0.05, amp: 0.1 },
  s1: { center: 0.17, rise: 0.055, fall: 0.115, amp: 1.0 },
  s2: { center: 0.49, rise: 0.06, fall: 0.18, amp: 0.56 },
  dip: { center: 0.86, rise: 0.14, fall: 0.2, amp: 0.055 },
  audioS1: 0.112,
  audioS2: 0.402,
  waveS1: 0.142,
  waveS2: 0.468,
  shockS1: 0.15,
  shockS2: 0.47,
  waveLife: 1.35,
  shockLife: 1.25,
  assembleDelay: 0.02,
  assembleDuration: 2.45,
  cameraSettle: 4.1,
};
