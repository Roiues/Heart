precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform float uBeat;
uniform float uCoreLevel;

float heartField(vec2 p) {
  float x = p.x * 0.82;
  float y = p.y + 0.12;
  float q = x * x + y * y - 1.0;
  return q * q * q - x * x * y * y * y;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.72;
  float angle = atan(p.y, p.x);
  float wobble = 1.0
    + 0.018 * sin(angle * 3.0 + uTime * 0.5)
    + 0.012 * sin(angle * 5.0 - uTime * 0.37 + uBeat * 1.6);

  vec2 pw = p * wobble;
  float field = heartField(pw);
  float inside = smoothstep(0.24, -0.16, field);
  float halo = smoothstep(0.46, -0.22, field);
  float radial = 1.0 - smoothstep(1.02, 1.35, length(p));
  float ember = exp(-dot(pw - vec2(0.0, -0.04), pw - vec2(0.0, -0.04)) * 30.0);

  vec3 warm = vec3(1.25, 0.86, 0.72);
  vec3 rose = vec3(1.08, 0.2, 0.32);
  vec3 crimson = vec3(1.0, 0.05, 0.13);
  vec3 wine = vec3(0.36, 0.014, 0.058);

  float ripple = 0.5 + 0.5 * sin(uTime * 0.42 + pw.y * 2.6 - uBeat * 1.4);
  vec3 col = mix(wine, crimson, halo * 0.7);
  col = mix(col, rose, inside * (0.25 + 0.1 * ripple));
  col = mix(col, warm, ember * 0.25);

  float shape = clamp(halo * 0.16 + inside * 0.34 + ember * 0.16, 0.0, 1.0) * radial;
  float level = clamp(uCoreLevel, 0.0, 1.35);

  gl_FragColor = vec4(col * level * (0.95 + 0.2 * uBeat), shape * 0.62);
}
