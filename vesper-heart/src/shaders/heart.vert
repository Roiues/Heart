attribute vec4 aSeed;
attribute vec4 aStyle; // x: size (local), y: brightness, z: flow speed, w: kind (0 rim, 1 weave, 2 body, 3 inner)
attribute vec4 aTint;  // x: palette mix, y: gold mix, z: escape speed, w: lane phase

uniform sampler2D uOutline;
uniform float uTime;
uniform float uFlow;
uniform float uProjScale;
uniform float uHeartScale;
uniform float uAssemble;
uniform float uBeat;
uniform float uBeatLag;
uniform float uGlow;
uniform float uWaveR;
uniform float uWaveAmp;
uniform vec3 uPointer;

varying vec3 vColor;
varying float vAlpha;

const float TAU = 6.28318530718;
const float PI = 3.14159265359;
const float LUT_W = 512.0;
const float R_MAX = 1.25;
const vec2 C = vec2(0.0, -0.041352);

const vec3 C_DEEP = vec3(0.055, 0.0020, 0.011);
const vec3 C_CRIMSON = vec3(0.62, 0.011, 0.042);
const vec3 C_ROSE = vec3(1.0, 0.045, 0.135);
const vec3 C_PINK = vec3(1.0, 0.25, 0.36);
const vec3 C_BLUSH = vec3(1.0, 0.55, 0.62);
const vec3 C_GOLD = vec3(1.0, 0.48, 0.19);
const vec3 C_HOT = vec3(1.0, 0.64, 0.38);
const vec3 C_VIOLET = vec3(0.20, 0.06, 0.68);

float lutRadius(float idx) {
  vec2 uv = vec2((idx + 0.5) / LUT_W, 0.5);
  vec4 s = texture2D(uOutline, uv);
  return (floor(s.r * 255.0 + 0.5) * 256.0 + floor(s.g * 255.0 + 0.5)) / 65535.0;
}

float outlineRadius(float phi) {
  float u = clamp(phi / PI, 0.0, 1.0) * (LUT_W - 1.0);
  float i = floor(u);
  float fr = u - i;
  float r0 = lutRadius(i);
  float r1 = lutRadius(min(i + 1.0, LUT_W - 1.0));
  return mix(r0, r1, fr) * R_MAX;
}

void main() {
  float theta = position.x; // angle around the polar centre, 0 = top cleft, clockwise
  float f = position.y;     // radial fill, 0 = centre, 1 = outline
  float side = position.z;  // +1 front, -1 back
  float kind = aStyle.w;

  // ---------------------------------------------------------------
  // 1. Slow circulation (in polar angle) and a living shimmer in fill
  // ---------------------------------------------------------------
  float flow = uFlow;
  if (kind > 0.5 && kind < 1.5) {
    theta += flow * aStyle.z;
    f += 0.008 * sin(flow * (0.42 + 0.26 * aSeed.x) + aTint.w * TAU);
  } else if (kind > 1.5 && kind < 2.5) {
    theta += flow * aStyle.z * 0.5 + 0.018 * sin(flow * 0.55 + aSeed.y * TAU);
    f += 0.016 * sin(flow * 0.78 + aSeed.z * TAU);
  } else if (kind > 2.5) {
    theta += flow * aStyle.z * 0.7 + 0.022 * sin(flow * 0.4 + aSeed.z * TAU);
    f += 0.022 * sin(flow * 0.7 + aSeed.y * TAU);
  } else {
    theta += flow * aStyle.z + 0.008 * sin(flow * 0.6 + aSeed.y * TAU);
    f += 0.005 * sin(flow * 0.5 + aSeed.x * 31.0);
  }
  f = clamp(f, 0.0, 1.0);

  float phi = acos(clamp(cos(theta), -1.0, 1.0));
  float radius = outlineRadius(phi);
  vec2 dir = vec2(sin(theta), cos(theta));
  vec2 rel = dir * radius * f;
  vec2 p2 = C + rel;

  float zProf = cos(f * 1.5707963);
  float thickness = 0.335 * (0.54 + 0.46 * abs(dir.x)) * (0.94 + 0.08 * sin(theta * 2.0 + 0.7));
  float z = side * thickness * zProf;

  // ---------------------------------------------------------------
  // 2. Heartbeat: expansion + pressure wave rolling from the core outward
  // ---------------------------------------------------------------
  float radialLen = radius * f;
  vec2 radial = radialLen > 0.0001 ? rel / radialLen : dir;

  float wave = exp(-pow((radialLen - uWaveR) / 0.16, 2.0)) * uWaveAmp;
  float pulse = uBeat + 0.42 * uBeatLag;

  p2 += radial * (pulse * (0.016 + 0.018 * f) + wave * 0.055);
  z *= 1.0 + pulse * 0.10 + wave * 0.16;
  z += side * wave * 0.032;

  // ---------------------------------------------------------------
  // 3. A small fraction of embers detach, orbit, and are drawn back
  // ---------------------------------------------------------------
  float esc = smoothstep(0.895, 1.0, aSeed.w);
  if (kind > 0.5 && kind < 1.5) esc *= 0.22;
  float cyc = fract(flow * aTint.z + aSeed.y * 23.0 + aSeed.x * 5.0);
  float env = sin(cyc * PI);
  env *= env;
  float drift = env * esc * (0.11 + 0.46 * aSeed.z);
  float spin = env * esc * (0.5 + 0.8 * aSeed.x) * (aSeed.y > 0.5 ? 1.0 : -1.0);
  float cs = cos(spin);
  float sn = sin(spin);
  rel = mat2(cs, sn, -sn, cs) * rel;
  p2 = C + rel + radial * drift;
  rel = p2 - C;
  z += env * esc * (aSeed.y - 0.35) * 0.52;

  // ---------------------------------------------------------------
  // 4. Palette: hot gold core -> crimson body -> rose rim -> violet backs
  // ---------------------------------------------------------------
  vec3 n = normalize(vec3(rel * 1.35, side * (0.22 + 0.95 * zProf) + 0.001));
  vec3 L = normalize(vec3(-0.44, 0.58, 0.70));
  float lam = smoothstep(0.04, 0.95, max(dot(n, L), 0.0));

  float rimness = smoothstep(0.92, 1.0, f);
  vec3 col = mix(C_DEEP, C_CRIMSON, smoothstep(0.04, 0.62, f));
  col = mix(col, C_ROSE, smoothstep(0.66, 0.995, f) * 0.86);
  col = mix(col, C_GOLD, smoothstep(0.72, 0.0, f) * 0.46);
  col = mix(col, C_PINK, smoothstep(0.70, 1.0, aTint.x) * 0.16 * f);
  col = mix(col, C_GOLD, smoothstep(0.78, 1.0, aTint.y) * 0.24);

  float lit = 0.25 + 1.0 * lam;
  col *= lit;
  col += C_GOLD * (lam * lam) * 0.15;

  vec3 backCol = col * vec3(0.40, 0.34, 0.70) + C_VIOLET * 0.09;
  col = mix(backCol, col, smoothstep(-0.2, 0.3, side));
  col = mix(col, C_PINK, rimness * 0.28 * (0.35 + 0.65 * lam));

  // Escaping embers warm into rose-gold.
  float ember = env * esc;
  col = mix(col, mix(C_PINK, C_GOLD, aTint.x), clamp(ember * 0.68, 0.0, 0.7));
  col *= 1.0 + ember * 0.3;

  // A travelling shimmer inside the woven fibres.
  float weave = step(0.5, kind) * step(kind, 1.5);
  float flowWave = 0.5 + 0.5 * sin(theta * 3.0 - flow * (0.75 + 0.7 * aTint.w) + aTint.w * 19.0 + aSeed.z * 2.0);
  flowWave = flowWave * flowWave * flowWave;
  float cuspFade = mix(1.0, smoothstep(0.0, 0.14, abs(dir.x)), weave);
  float weaveBoost = mix(1.0, 0.62 + 0.95 * flowWave, weave) * cuspFade;

  float tw = 0.76 + 0.24 * sin(flow * (0.7 + 2.1 * aSeed.z) + aSeed.x * 47.0 + aSeed.y * 13.0);

  // ---------------------------------------------------------------
  // 5. Pointer / touch: a soft gravitational dimple and a warm blush
  // ---------------------------------------------------------------
  vec2 pd = p2 - uPointer.xy;
  float pdist = length(pd);
  float preg = exp(-pdist * pdist / 0.10) * uPointer.z;
  p2 += (pd / (pdist + 0.025)) * preg * 0.048;
  z += side * preg * 0.06;
  col = mix(col, C_BLUSH, clamp(preg * 0.2, 0.0, 0.24));

  // ---------------------------------------------------------------
  // 6. Light energy on the beat
  // ---------------------------------------------------------------
  float heat = clamp(uGlow, 0.0, 1.4);
  col = mix(col, C_HOT, clamp(heat * (0.07 + 0.15 * (1.0 - f)) + wave * 0.36, 0.0, 0.46));
  // The rim is not a neon tube: it swells and thins gently around the lobes.
  float rimWeight = smoothstep(0.9, 0.995, f) * (1.0 - 0.75 * weave);
  float rimMod = 0.70 + 0.30 * sin(theta * 2.0 + 0.8 + 0.35 * sin(theta * 3.0 - flow * 0.1));

  float bright = aStyle.y * tw * weaveBoost * (0.84 + 0.38 * heat + wave * 1.3 + ember * 0.22);
  bright *= mix(1.0, rimMod, rimWeight);
  bright *= 1.0 + preg * 0.34;
  bright *= 1.0 + ember * 0.35;

  // ---------------------------------------------------------------
  // 7. Opening: every fiber is spun out of the ember core in a spiral
  // ---------------------------------------------------------------
  // Contour and weave first, then the inner tissue: the heart is drawn in
  // light from its outline inward, like a filament lamp being spun.
  float delay = 0.035 + 0.60 * (1.0 - f) + 0.05 * aSeed.z;
  float prog = clamp((uAssemble - delay) / 0.22, 0.0, 1.0);
  float e = prog * prog * (3.0 - 2.0 * prog);

  vec2 relT = p2 - C;
  float tr = length(relT);
  float thetaT = tr > 0.001 ? atan(relT.x, relT.y) : aSeed.x * TAU;
  float startAng = thetaT - (1.35 + 1.6 * aSeed.y);
  float curAng = mix(startAng, thetaT, e);
  float curR = mix(0.045 + 0.16 * aSeed.x, tr, pow(e, 0.9));
  p2 = C + vec2(sin(curAng), cos(curAng)) * curR;
  float startZ = (aSeed.w - 0.5) * 0.42;
  z = mix(startZ, z, e);

  float spawn = smoothstep(0.02, 0.32, e);
  col = mix(C_GOLD * 0.95, col, smoothstep(0.15, 0.95, e));

  float size = aStyle.x * mix(1.06, 1.0, e) * (0.88 + 0.24 * tw);
  size *= 1.0 + 0.07 * clamp(preg, 0.0, 1.0);

  vColor = col * bright * mix(0.42, 1.0, smoothstep(0.0, 0.8, e));
  vAlpha = spawn * mix(0.82, 1.0, e);

  vec4 mvPosition = modelViewMatrix * vec4(p2.x, p2.y, z, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float px = size * uHeartScale * uProjScale / max(0.35, -mvPosition.z);
  gl_PointSize = clamp(px, 1.0, 64.0);
}
