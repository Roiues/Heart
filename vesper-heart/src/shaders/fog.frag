uniform float uTime;
uniform float uAspect;
uniform float uFade;
uniform float uGlow;
uniform float uCore;
uniform vec2 uHeartUv;
uniform float uHaloRadius;
uniform vec2 uPointer;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < OCTAVES; i++) {
    sum += amp * vnoise(p);
    p = rot * p * 2.04 + vec2(17.3, 9.1);
    amp *= 0.5;
  }
  return sum;
}

void main() {
  vec2 res = vec2(uAspect, 1.0);
  vec2 p = (vUv - 0.5) * res * 2.3;
  vec2 drift = vec2(uTime * 0.011, -uTime * 0.007);
  vec2 q = p + uPointer * 0.11;

  float w1 = fbm(q * 1.1 + drift + vec2(0.0, 1.3));
  float w2 = fbm(q * 2.05 - drift * 1.5 + vec2(w1 * 1.45, 4.7));
  float w3 = fbm(q * 3.8 + drift * 0.6 + vec2(8.2, w2 * 1.15));

  float clouds = smoothstep(0.30, 0.88, w1 * 0.72 + w2 * 0.46);
  float wisps = smoothstep(0.46, 0.86, w2 * 0.58 + w3 * 0.52);

  vec3 ink = vec3(0.0032, 0.0019, 0.0085);
  vec3 wine = vec3(0.060, 0.010, 0.038);
  vec3 plum = vec3(0.028, 0.012, 0.072);
  vec3 col = ink;
  col = mix(col, wine, clouds * 0.58);
  col += plum * wisps * (0.26 + 0.34 * smoothstep(-0.9, 0.9, q.y - q.x * 0.35));

  // A breath of cool violet in the upper right keeps the darkness from feeling flat.
  col += vec3(0.018, 0.012, 0.050) * smoothstep(-0.4, 1.4, q.x - q.y * 0.8) * 0.35;

  // Quiet atmospheric halo cradling the heart.
  vec2 hp = (vUv - uHeartUv) * res;
  float hr = length(hp) / max(0.05, uHaloRadius);
  float haloWide = exp(-hr * hr * 1.15);
  float haloNear = exp(-hr * hr * 4.6);
  col += vec3(0.22, 0.018, 0.048) * haloWide * (0.16 + 0.30 * uGlow) * uFade;
  col += vec3(0.40, 0.072, 0.068) * haloNear * (0.10 + 0.28 * uCore + 0.20 * uGlow);

  // Pull the far corners into darkness.
  float edge = smoothstep(1.32, 0.30, length((vUv - 0.5) * res * 1.28));
  col *= mix(0.42, 1.0, edge);

  gl_FragColor = vec4(col * uFade, 1.0);
}
