#version 300 es
precision highp float;
layout(location = 0) in vec4 seed;
layout(location = 1) in vec4 rnd;
uniform vec2 viewport, gaze, touch;
uniform float unit, time, pulse, period, hit, motion, exposure;
uniform int field;
out vec3 tint;
out float kind;
out float blur;
const float tau = 6.2831853;
float bell(float x) {
  return exp(-x * x);
}
float wave(float x) {
  return sin(tau * x);
}
vec2 cubic(vec2 a, vec2 b, vec2 c, vec2 d, float t) {
  float u = 1.0 - t;
  return u * u * (u * a + 3.0 * t * b) + t * t * (3.0 * u * c + t * d);
}
// Each sheet follows a continuous arch. Its two ends cross the midline
// so that the two currents actually weave through one another.
vec2 arch(float t, float s) {
  vec2 a = vec2(-0.105 + 0.03 * s, 0.311 - 0.39 * s);
  vec2 b = vec2(0.477 - 0.17 * s, 0.835 - 0.57 * s);
  vec2 c = vec2(0.956 - 0.52 * s, 0.368 - 0.28 * s);
  vec2 d = vec2(-0.075 - 0.23 * s, -0.934 + 0.54 * s);
  if (t < 0.27) return cubic(a, a + vec2(0.207, 0.235), b - vec2(0.244, 0.0), b, t / 0.27);
  if (t < 0.54)
    return cubic(
      b,
      b + vec2(0.274 - 0.13 * s, 0),
      c + vec2(0, 0.287 - 0.18 * s),
      c,
      (t - 0.27) / 0.27
    );
  return cubic(
    c,
    c - vec2(0, 0.515 - 0.19 * s),
    d + vec2(0.281, 0.342 - 0.12 * s),
    d,
    (t - 0.54) / 0.46
  );
}
// Slight pre-tension, a fast pressure front, a notch and a softer echo.
float beat(float delay) {
  float x = pulse - delay;
  float pre = min(abs(x + 0.061), abs(x - period + 0.061));
  return -0.24 * bell(pre / 0.041) +
  bell((x - 0.06) / 0.065) -
  0.135 * bell((x - 0.176) / 0.058) +
  0.52 * bell((x - 0.323) / 0.079) +
  0.12 * bell((x - 0.43) / 0.18);
}
void main() {
  float clock = time * motion;
  float born = smoothstep(0.0, 0.66, time);
  float primary = beat(0.0);
  float sparkle = 0.79 + 0.21 * sin(clock * (1.6 + 3.5 * rnd.y) + tau * rnd.x);
  float px = clamp(unit / 360.0, 0.67, 2.72);
  kind = 0.0;
  blur = 0.0;
  if (field == 1) {
    // Separate focal planes for sharp dust and rare defocused embers.
    float z = rnd.y;
    vec2 p = (seed.xy - 0.5) * 1.22;
    p += 0.025 * vec2(sin(clock * 0.18 + 96.0 * seed.y), cos(clock * 0.12 + 44.0 * seed.x));
    p += gaze * (0.005 + z * 0.022);
    p *= 1.0 + primary * 0.009 * z * motion;
    float bokeh = smoothstep(0.96, 1.0, z);
    float bright = pow(seed.w, 4.0);
    gl_PointSize = max(1.4, (1.95 + bright * 5.7 + bokeh * 19.0) * px);
    gl_Position = vec4(2.0 * p, 0.0, 1.0);
    tint =
      mix(vec3(0.54, 0.4, 0.88), vec3(1.0, 0.198, 0.31), rnd.x) *
      (0.048 + 0.45 * bright) *
      sparkle *
      born *
      (1.0 - bokeh * 0.87);
    blur = bokeh;
    return;
  }
  bool thread = field == 2;
  float side = seed.x < 0.5 ? -1.0 : 1.0;
  bool inner = fract(seed.x * 2.0) < 0.206;
  bool veil = fract(seed.x * 2.0) > 0.944;
  float band = seed.y;
  float u = thread
    ? float(gl_VertexID) / 191.0
    : fract(seed.z + clock * (0.025 + 0.037 * rnd.z) * side);
  float edge = smoothstep(0.0, 0.113, u) * (1.0 - smoothstep(0.886, 1.0, u));
  float hair = thread ? 0.0 : rnd.w - 0.5;
  float flow = clock * 0.39 + side * 1.06;
  float ribbon = band * band;
  float fold = sin(12.0 * u + band * 9.0 - flow) + 0.58 * sin(18.0 * band - 7.0 * u + flow * 0.57);
  float s = 0.93 * ribbon + (0.045 + 0.099 * band) * fold;
  float fluff = thread ? 0.0 : pow(rnd.x, 6.0);
  float outsider = thread ? 0.0 : smoothstep(0.859, 1.0, seed.w);
  float life = wave(0.053 * clock + rnd.z) * 0.5 + 0.5;
  float escape = outsider * (0.062 + 0.71 * life * life);
  s += hair * (0.033 + 0.37 * fluff) - escape;
  vec2 p = arch(u, s);
  p.x *= side;
  if (inner) {
    // Two faint currents turn through the cavity between the lobes.
    float a = (u - 0.5) * 3.14159;
    float k = sin(a);
    float h = 0.12 + 0.24 * band + 0.08 * fold;
    p = vec2(0.74 * k, side * (h * sin(2.0 * a) + 0.17 * k));
    p.y += 0.13 * sin(band * 12.0 + 4.0 * u + flow * 0.66) + 0.085 * hair;
    p.x += 0.066 * fold;
    edge *= sin(3.14159 * u) * 0.61;
  }
  if (veil) {
    p = arch(u, -0.095 - 0.16 * band + 0.11 * sin(7.0 * u + band * 3.0 + flow));
    p.x *= side;
    edge *= 0.25;
  }
  float z = 0.31 * sin(band * 6.5 + 4.0 * u + flow * 0.5) + 0.12 * fold + hair * 0.37;
  float dust = 0.008 + 0.078 * fluff + 0.39 * escape;
  p +=
    dust *
    vec2(sin(91.0 * rnd.y + clock * 0.52), cos(37.0 * rnd.z + clock * 0.39)) *
    (thread
      ? 0.0
      : 1.0);
  p +=
    vec2(0.031 * sin(u * 13.0 + flow + side), 0.018 * cos(14.0 * u + band * 6.0 - flow)) *
    sin(3.14159 * u);
  if (inner) z *= 0.52;
  float arrival = length(p) * 0.071 + 0.021 * (1.0 - z);
  float pressure = beat(arrival);
  float breathing = sin(clock * 1.25);
  p *= 1.0 + 0.015 * breathing + motion * (pressure * (0.053 + 0.012 * z) + 0.015 * primary);
  p.y += 0.012 * breathing + 0.022 * motion * pressure * (0.5 - u);
  float yaw = 0.092 * sin(clock * 0.39) + 0.154 * gaze.x;
  p.x = p.x * cos(yaw) + z * sin(yaw);
  p.y += z * (0.048 * sin(clock * 0.46) + gaze.y * 0.111);
  p *= 1.0 + z * 0.086;
  p.y += 0.012;
  // A first small ember pulls in loose filaments from the dark.
  float start = 0.15 + 0.67 * band + 0.42 * rnd.y;
  float assemble = smoothstep(start, start + 1.44, time);
  float angle = tau * seed.z + 2.4 * (1.0 - assemble) * side + 2.1 * rnd.z;
  vec2 inlet = vec2(cos(angle), sin(angle)) * (0.38 + 1.51 * seed.w);
  if (!thread) {
    vec2 startPos = mix(inlet, vec2(0), pow(rnd.w, 2.0));
    p = mix(startPos, p, assemble);
  }
  vec2 diff = p - touch;
  float dist = length(diff);
  p += motion * hit * exp(-dist * dist * 7.0) * (diff * 0.19 + vec2(-diff.y, diff.x) * 0.25);
  gl_Position = vec4(p * 2.0 * unit / viewport, 0.0, 1.0);
  // Coral faces turn to garnet and iris in shadow.
  float warm = 0.5 + 0.5 * sin(7.0 * u + side * 1.52 + band * 4.0 - 0.32 * clock);
  vec3 color = mix(vec3(0.5, 0.064, 0.62), vec3(1.0, 0.16, 0.057), warm);
  color = mix(color, vec3(1.0, 0.063, 0.21), 0.33);
  float light = 0.56 + 0.39 * sin(u * 15.0 - band * 5.0 + side * 0.83 + clock * 0.55) + 0.26 * z;
  float flash = bell((pulse - 0.074 - 0.38 * u) / 0.083);
  float glow = 0.68 + 0.15 * primary + 0.27 * pressure + 0.29 * flash;
  if (thread) {
    kind = -1.0;
    tint =
      color *
      (veil
        ? 0.29
        : 0.027 + 0.087 * rnd.x) *
      edge *
      glow *
      smoothstep(0.86, 1.0, assemble) *
      exposure;
    gl_PointSize = 1.0;
    return;
  }
  float gem = pow(rnd.y, 12.0);
  float star = smoothstep(0.993, 1.0, rnd.y);
  float jewel = smoothstep(0.99923, 1.0, rnd.y) * (0.62 + 0.38 * sparkle);
  float hot = smoothstep(0.53, 1.21, light + gem * 0.71);
  color = mix(color, vec3(1.0, 0.61 + 0.19 * warm, 0.56 + 0.19 * (1.0 - warm)), 0.72 * hot);
  color = mix(color, vec3(1.0, 0.784, 0.64), 0.81 * jewel);
  float bright = (0.14 + 0.51 * light + 0.97 * gem) * (0.66 + 0.72 * seed.w);
  bright *= 1.0 - 0.65 * band * band;
  bright *= 1.0 - 0.57 * outsider * life;
  tint = color * bright * glow * edge * exposure * sparkle * born * mix(0.13, 1.0, assemble);
  float radius = 1.55 + 1.78 * seed.w + gem * 3.1 + z * 0.89;
  blur = smoothstep(0.39, 0.71, z) * 0.78;
  kind = star * (1.0 + 0.75 * jewel);
  tint *= 1.0 + jewel * 1.08;
  gl_PointSize = max(
    1.35,
    radius * px * (1.0 + 0.18 * pressure + 1.45 * blur + 3.0 * star + 2.95 * jewel)
  );
  tint *= 1.0 - blur * 0.68;
}
