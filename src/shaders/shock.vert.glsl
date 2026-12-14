precision highp float;

#define HEART_SX 1.38
#define HEART_SY 1.22
#define HEART_CY -2.538374
#define CENTER_Y -0.03

uniform float uBeat;
uniform float uShockAge1;
uniform float uShockAge2;
uniform float uShockOn;
uniform float uSpread;
uniform float uProjScale;
uniform float uPointSize;
uniform sampler2D uArc;
uniform float uArcSamples;

attribute vec4 aSeed;
attribute vec4 aShock;

varying vec3 vColor;
varying float vAlpha;

vec2 heartCurve(float t) {
  float s = sin(t);
  float c = cos(t);
  float x = 16.0 * s * s * s;
  float y = 13.0 * c - 5.0 * cos(2.0 * t) - 2.0 * cos(3.0 * t) - cos(4.0 * t);
  return vec2(x / 16.0 * HEART_SX, (y - HEART_CY) / 16.0 * HEART_SY);
}

float curveT(float s) {
  float f = fract(s) * uArcSamples;
  float i0 = floor(f);
  int a = int(i0);
  int b = min(a + 1, int(uArcSamples));
  float t0 = texelFetch(uArc, ivec2(a, 0), 0).r;
  float t1 = texelFetch(uArc, ivec2(b, 0), 0).r;
  return mix(t0, t1, f - i0);
}

vec4 shockLayer(float age, float gain, float delay, vec2 dir, float zSeed, float spread) {
  if (age < 0.0 || age > 1.25) return vec4(0.0);

  float l = (age - delay) / 1.0;
  if (l <= 0.0) return vec4(0.0);

  l = clamp(l, 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - l, 3.0);
  float radius = spread * (0.012 + 0.22 * ease);
  float alpha = smoothstep(0.0, 0.1, l) * pow(1.0 - l, 1.7) * gain;
  float zoff = zSeed * (0.03 + 0.12 * l);

  return vec4(dir * radius, zoff, alpha);
}

void main() {
  float t = curveT(aShock.x);
  vec2 base = heartCurve(t) * aShock.y;
  vec2 center = vec2(0.0, CENTER_Y);
  vec2 dir = normalize(base - center + vec2(1e-5));

  float tangentJitter = (aSeed.w - 0.5) * 0.055 * (0.3 + length(base));
  base += vec2(-dir.y, dir.x) * tangentJitter;
  base *= 1.0 + uBeat * 0.062;

  vec4 w1 = shockLayer(uShockAge1, 1.0, aSeed.x * 0.055, dir, aSeed.z * 2.0 - 1.0, uSpread);
  vec4 w2 = shockLayer(uShockAge2, 0.5, aSeed.y * 0.055, dir, aSeed.w * 2.0 - 1.0, uSpread * 1.05);

  vec3 p = vec3(base + w1.xy + w2.xy, (aSeed.z * 2.0 - 1.0) * 0.12 + w1.z + w2.z);

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float alpha = (w1.a + w2.a) * uShockOn;
  float total = clamp(alpha, 0.0, 1.0);

  vec3 col = mix(vec3(1.02, 0.15, 0.3), vec3(1.28, 0.66, 0.7), aSeed.y);
  col *= 0.9 + 0.85 * aShock.w;

  vColor = col * (1.05 + 0.22 * uBeat);
  vAlpha = total * (0.36 + 0.32 * aSeed.x);

  float worldSize = uPointSize * (0.55 + 0.8 * aShock.w) * smoothstep(0.0, 0.12, total);
  float sizePx = worldSize * uProjScale / max(0.65, -mvPosition.z);
  gl_PointSize = total < 0.002 ? 0.0 : clamp(sizePx, 1.0, 46.0);
}
