precision highp float;

#define TAU 6.28318530718
#define CENTER_Y -0.03

uniform float uTime;
uniform float uBeat;
uniform float uWaveAge1;
uniform float uWaveAge2;
uniform float uIntro;
uniform float uProjScale;
uniform float uPointSize;
uniform vec3 uTouch;

attribute vec4 aSeed;
attribute vec4 aInfo;

varying vec3 vColor;
varying float vAlpha;

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float waveBand(vec2 p, float age, float seedOffset, float gain) {
  if (age < 0.0 || age > 1.35) return 0.0;

  float d = clamp((1.26 - p.y) / 2.46, 0.0, 1.0) + 0.065 * abs(p.x);
  float front = age * 1.42;
  float band = exp(-pow((d - front - seedOffset) / 0.092, 2.0));
  return band * exp(-age * 1.85) * gain;
}

void main() {
  vec3 base = position;
  float type = aInfo.x;
  float sizeMul = aInfo.y;
  float rho = aInfo.z;
  float brightSeed = aInfo.w;

  float isInner = step(4.5, type);
  float isAura = step(3.5, type) * (1.0 - isInner);
  float isRim = step(2.5, type) * (1.0 - step(3.5, type));
  float isOuter = 1.0 - step(0.5, type);
  float isVeil = step(0.5, type) * (1.0 - step(1.5, type));
  float isInterior = step(1.5, type) * (1.0 - step(2.5, type));

  float sA = aSeed.x * TAU;
  float sB = aSeed.y * TAU;

  float driftAmp = (0.8 + 0.6 * isVeil + 0.45 * isInterior) * (1.0 - 0.45 * isRim)
    + 0.45 * isAura + 0.75 * isInner;
  vec3 drift = vec3(
    sin(uTime * 0.41 + base.y * 2.6 + sB) * 0.018,
    cos(uTime * 0.35 + base.x * 2.2 + sA) * 0.016,
    sin(uTime * 0.48 + base.x * 1.9 + sB) * 0.022
  ) * driftAmp;

  vec3 p = base + drift;

  float innerAngle = (0.055 * sin(uTime * 0.23 + sA * 0.17) + 0.05 * uBeat) * isInner;
  vec2 innerCenter = vec2(0.02, 0.025);
  vec2 relative = p.xy - innerCenter;
  p.xy = innerCenter + rot(innerAngle) * relative;

  float radialGain = mix(0.72, 1.0, smoothstep(0.15, 1.0, rho));
  p.xy *= 1.0 + uBeat * (0.062 * radialGain + 0.022 * isInner + 0.01 * isVeil);
  p.z *= 1.0 + uBeat * (0.09 + 0.025 * isInner);

  float wave1 = waveBand(base.xy, uWaveAge1, (aSeed.z - 0.5) * 0.05, 1.0);
  float wave2 = waveBand(base.xy, uWaveAge2, (aSeed.w - 0.5) * 0.05, 0.62);
  float wave = min(wave1 + wave2, 1.25);

  vec2 outDir = normalize(p.xy - vec2(0.0, CENTER_Y) + vec2(1e-5));
  p.xy += outDir * wave * 0.034;

  vec2 touchDelta = base.xy - uTouch.xy;
  float touchDist = length(touchDelta);
  float touchFall = exp(-touchDist * touchDist / 0.06) * uTouch.z;
  p.xy += normalize(touchDelta + vec2(1e-5)) * touchFall * 0.085;
  p.z += sin(uTime * 4.6 + sA) * touchFall * 0.055;

  float auraCycle = fract(uTime * (0.026 + aSeed.x * 0.03) + aSeed.y);
  float auraOut = pow(sin(auraCycle * 3.14159265), 1.3);
  vec2 auraSide = vec2(-outDir.y, outDir.x);
  p.xy += (outDir * (0.07 + 0.3 * aSeed.z)
    + auraSide * sin(auraCycle * TAU + aSeed.w * TAU) * 0.07) * auraOut * isAura;
  p.z += (sin(auraCycle * TAU * 1.5 + aSeed.w * 9.0) * 0.08
    + (aSeed.z - 0.5) * 0.14) * auraOut * isAura;
  float auraLife = smoothstep(0.0, 0.14, auraCycle) * smoothstep(1.0, 0.74, auraCycle);

  float delay = 0.02 + aSeed.w * 0.4 + (1.0 - rho) * 0.07;
  float local = clamp((uIntro - delay) / 0.54, 0.0, 1.0);
  float ease = local * local * local * (local * (local * 6.0 - 15.0) + 10.0);

  float scatterAngle = aSeed.x * TAU * 1.7 + aSeed.z * 3.1;
  float scatterRadius = 1.9 + aSeed.y * 3.3 + (1.0 - smoothstep(0.0, 0.35, uIntro)) * 0.9;
  vec3 start = vec3(
    cos(scatterAngle) * scatterRadius,
    sin(scatterAngle) * scatterRadius * 0.7 + 0.15,
    (aSeed.z * 2.0 - 1.0) * 2.6
  );
  float swirl = (1.0 - ease) * (0.55 + 0.28 * sin(scatterAngle * 1.7 + uIntro * 2.2));
  start.xy = rot(swirl) * start.xy;

  vec3 pIntro = mix(start, p, ease);
  pIntro.z += sin(ease * 3.14159265) * (aSeed.y - 0.28) * 0.95;
  p = pIntro;

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float front = smoothstep(-0.32, 0.3, base.z);
  float heat = aSeed.z;

  vec3 deepWine = vec3(0.11, 0.004, 0.03);
  vec3 wine = vec3(0.38, 0.009, 0.048);
  vec3 crimson = vec3(1.02, 0.028, 0.09);
  vec3 rose = vec3(1.12, 0.17, 0.3);
  vec3 blush = vec3(1.28, 0.56, 0.64);
  vec3 violet = vec3(0.25, 0.042, 0.48);
  vec3 ember = vec3(1.28, 0.8, 0.7);

  vec3 col;

  if (isRim > 0.5) {
    col = mix(crimson, blush, 0.24 + 0.42 * heat);
    col = mix(col, ember, 0.22 * heat * front);
    col *= 0.8 + 0.32 * front;
  } else if (isInner > 0.5) {
    col = mix(crimson, rose, 0.3 + 0.42 * heat);
    col = mix(col, ember, 0.42 * front * smoothstep(0.45, 1.0, heat));
    col = mix(col, blush, 0.28 * front * (1.0 - 0.35 * heat));
    col = mix(col, violet, 0.22 * smoothstep(0.62, 1.0, aSeed.y) * (1.0 - front));
    col *= 0.86 + 0.28 * front;
  } else if (isOuter > 0.5) {
    vec3 shadowCol = mix(deepWine, violet, 0.42);
    vec3 litCol = mix(wine, crimson, 0.35 + 0.45 * heat);
    col = mix(shadowCol, litCol, 0.3 + 0.7 * front);
    col = mix(col, rose, 0.42 * front * (0.25 + 0.75 * heat));
  } else if (isVeil > 0.5) {
    col = mix(deepWine, violet, 0.5);
    col = mix(col, crimson * 0.7, 0.3 + 0.4 * front);
    col *= 0.72 + 0.28 * front;
  } else if (isInterior > 0.5) {
    col = mix(deepWine, crimson, 0.28 + 0.46 * heat);
    col = mix(col, ember, 0.25 * front * smoothstep(0.55, 1.0, heat));
    col *= 0.76 + 0.3 * front;
  } else {
    col = mix(rose, blush, 0.22 + 0.5 * heat);
    col = mix(col, violet, 0.16 * (1.0 - front));
  }

  float brightness = brightSeed * mix(0.62, 1.06, front);
  brightness *= 1.0 + uBeat * (0.52 + 0.28 * front + 0.12 * isInner);
  brightness *= 0.82 + 0.26 * sin(uTime * (0.55 + aSeed.y * 1.1) + sA + base.y * 1.6);
  brightness += wave * (0.78 + 0.55 * front + 0.25 * heat) * (1.0 - 0.65 * isAura);
  brightness += touchFall * 0.45;
  brightness *= 1.0 + 0.2 * auraOut * isAura;

  col = mix(col, vec3(1.3, 0.72, 0.64), clamp(wave * 0.55, 0.0, 0.82));
  col = mix(col, vec3(1.2, 0.55, 0.62), clamp(touchFall * 0.55, 0.0, 0.7));

  float typeAlpha = isRim * 0.78 + isOuter * 0.56 + isVeil * 0.22 + isInterior * 0.24
    + isAura * 0.42 + isInner * 0.46;
  typeAlpha *= mix(1.0, auraLife, isAura);
  float appear = smoothstep(0.0, 0.2, local);
  float alpha = typeAlpha * appear * (0.62 + 0.38 * front);

  vColor = col * brightness;
  vAlpha = alpha;

  float worldSize = uPointSize * sizeMul * mix(0.55, 1.0, ease);
  worldSize *= 1.0 + 0.12 * wave + 0.2 * isAura * auraOut;
  float sizePx = worldSize * uProjScale / max(0.65, -mvPosition.z);
  gl_PointSize = clamp(sizePx, 1.0, 64.0);
}
