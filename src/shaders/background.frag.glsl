precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uBeat;
uniform float uReveal;
uniform float uCoreReveal;
uniform float uAspect;
uniform float uHeartRadius;
uniform vec2 uHeartUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));

  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);

  for (int i = 0; i < 4; i++) {
    sum += amp * noise(p);
    p = turn * p * 2.03 + vec2(1.7, 9.2);
    amp *= 0.5;
  }

  return sum;
}

void main() {
  vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec2 h = (vUv - uHeartUv) * vec2(uAspect, 1.0);
  float r = length(h) / max(uHeartRadius, 0.05);

  float t = uTime * 0.017;

  vec2 fp = q * vec2(1.12, 1.34) + vec2(31.7, 11.3);
  vec2 warp = vec2(
    fbm(fp + vec2(t * 10.0, -t * 6.0)),
    fbm(fp * 1.21 + vec2(5.2 - t * 7.0, 2.7 + t * 8.0))
  );
  float fog = fbm(fp * 0.9 + warp * 1.55 + vec2(t * 6.0, t * 2.0));
  float wisps = smoothstep(0.33, 0.82, fog);
  float haloMask = exp(-r * r * 0.16);

  vec3 col = vec3(0.0009, 0.00025, 0.0015);

  float aura = exp(-pow(r * 0.82, 2.3));
  float auraWide = exp(-r * 0.36);

  col += vec3(0.026, 0.0028, 0.011) * aura * (0.6 + 0.28 * uBeat + 0.06 * uCoreReveal);
  col += vec3(0.007, 0.0015, 0.018) * auraWide * (0.55 + 0.08 * uBeat);

  vec3 fogCool = vec3(0.007, 0.0022, 0.024);
  vec3 fogWarm = vec3(0.028, 0.0035, 0.015);
  col += mix(fogCool, fogWarm, clamp(aura * 1.2, 0.0, 1.0))
    * wisps * (0.36 + 0.5 * haloMask) * (0.82 + 0.08 * uBeat);

  col *= 0.84 + 0.16 * smoothstep(1.85, 0.2, length(q));
  col += vec3(0.012, 0.0012, 0.006) * exp(-r * r * 0.07) * uBeat * 0.5 * uCoreReveal;
  col *= uReveal;

  gl_FragColor = vec4(col, 1.0);
}
