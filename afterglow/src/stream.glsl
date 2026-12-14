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
// Parameterize a single half from the cleft to the tip. The endpoints
// stay on the axis through every beat and every layer of the volume.
vec2 arch(float t) {
  vec2 a = vec2(0.0, 0.418),
    b = vec2(0.467, 0.84);
  vec2 c = vec2(0.977, 0.353),
    d = vec2(0.0, -0.895);
  if (t < 0.215) return cubic(a, vec2(0.099, 0.679), vec2(0.228, 0.84), b, t / 0.215);
  if (t < 0.475) return cubic(b, vec2(0.756, 0.84), vec2(0.977, 0.639), c, (t - 0.215) / 0.26);
  return cubic(c, vec2(0.977, -0.165), vec2(0.327, -0.495), d, (t - 0.475) / 0.525);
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
  float sparkle = 0.765 + 0.235 * sin(clock * (1.6 + 3.5 * rnd.y) + tau * rnd.x);
  float px = clamp(unit / 360.0, 0.67, 2.72);
  kind = 0.0;
  blur = 0.0;
  if (field == 1) {
    // Separate focal planes for sharp dust and rare defocused embers.
    float z = rnd.y;
    vec2 p = (vec2(seed.x, seed.y) - 0.5) * 1.22;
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

  bool thread = field == 2,
    trail = field == 3;
  float side = seed.x < 0.5 ? -1.0 : 1.0;
  float group = fract(2.0 * seed.x);
  bool mist = group < 0.138 && !trail && !thread;
  bool veil = (group > 0.933 || trail) && !mist;
  float band = seed.y;
  float flow = clock * 0.61;
  float tail = trail ? float(gl_VertexID) / 23.0 : 0.0;
  float travel = clock * (0.046 + 0.058 * rnd.z) + 0.016 * motion * bell((pulse - 0.22) / 0.15);
  float path = seed.z * 2.0 + travel * (band > 0.61 ? -1.0 : 1.0);
  // A few sparks slip free with the pulse and dissolve in the next rest.
  float age = clamp((pulse - 0.065 - 0.15 * rnd.w) / 0.68, 0.0, 1.0);
  float shed = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.44, 1.0, age)) * motion;
  bool drift = mist && rnd.x > 0.76;
  if (trail) path = seed.z * 2.0 + rnd.w * 0.29 + clock * (0.124 + 0.159 * rnd.z) - 0.032 * tail;
  float u = thread ? float(gl_VertexID) / 191.0 : 1.0 - abs(mod(path, 2.0) - 1.0);
  float seam = smoothstep(0.0, 0.08, min(u, 1.0 - u));
  float ripple =
    sin(14.0 * u + band * 11.0 - flow) + 0.55 * sin(26.0 * band - 8.0 * u + flow * 1.22);
  float fluff = pow(rnd.x, 5.0);
  float hair = thread || trail ? 0.0 : rnd.w - 0.5;
  float life = 0.5 + 0.5 * wave(0.185 * clock + rnd.z);
  float z = sin(band * 7.0 + u * 4.5 + flow * 0.43) * 0.32 + hair * 0.39;
  float s = 0.91 * pow(band, 1.83) + (0.017 + 0.055 * band) * ripple * seam;
  float core = smoothstep(0.49, 0.93, band);
  s += 0.2 * hair * core;
  s += hair * (0.023 + 0.26 * fluff);
  if (veil) s = -0.017 - 0.102 * band + 0.04 * sin(u * 9.0 - flow + band * 4.0);
  if (mist) s = -0.013 - life * life * (0.04 + 0.38 * rnd.y);
  if (drift) s = -0.018 - age * (0.15 + 0.38 * seed.w);
  vec2 p = arch(u) * (1.0 - s);
  if (drift) p += age * vec2(0.075 * wave(2.0 * rnd.z + age * 0.74), 0.125);
  // The interior follows the outer curve, with rounded folds instead
  // of a second geometric outline in the center.
  p.y += seam * s * (0.036 * sin(flow + band * 9.0 + u * 5.0) - 0.018);
  if (!mist && !veil) {
    p.y -= 0.23 * core * (1.0 - u) * (1.0 - s);
    p.x += 0.125 * core * seam * (1.0 - s);
    if (!thread) p += core * vec2(0.14 * sin(19.0 * rnd.x + flow), 0.16 * cos(31.0 * rnd.y + flow));
  }
  p.y += 0.025;
  float dust = thread || trail ? 0.0 : 0.006 + 0.046 * fluff + (mist ? 0.13 * life : 0.0);
  p += dust * vec2(sin(clock * 0.78 + seed.w * 31.0), cos(clock * 0.72 + rnd.w * 26.0));
  float pressure = beat(0.012 + length(p) * 0.043);
  float breathing = sin(clock * 1.22);
  p.x *= 1.0 + 0.014 * breathing + motion * (0.017 * primary + 0.052 * pressure);
  p.y *= 1.0 + 0.011 * breathing + motion * (0.017 * primary + 0.038 * pressure);
  p.y += 0.01 * breathing + motion * 0.012 * pressure * (0.5 - u);
  p.x *= side;
  p += z * vec2(0.047 * gaze.x, 0.065 * gaze.y + 0.024 * sin(clock * 0.59)) * seam;
  p *= 1.0 + 0.033 * z * seam;
  float start = 0.15 + 0.67 * band + 0.42 * rnd.y;
  float assemble = smoothstep(start, start + 1.44, time);
  if (!thread && !trail) {
    float angle = tau * seed.z + 2.4 * (1.0 - assemble) + 2.1 * rnd.z + 1.6 * rnd.w;
    vec2 inlet = vec2(side * cos(angle), sin(angle)) * (0.38 + 1.51 * seed.w);
    p = mix(inlet * (1.0 - pow(rnd.w, 2.0)), p, assemble);
  }
  vec2 diff = p - touch;
  p += motion * hit * exp(-dot(diff, diff) * 7.0) * (diff * 0.19 + vec2(-diff.y, diff.x) * 0.25);
  gl_Position = vec4(p * 2.0 * unit / viewport, 0.0, 1.0);
  float warm = 0.5 + 0.5 * sin(9.0 * u + band * 4.0 - 0.44 * clock);
  vec3 color = mix(vec3(0.76, 0.044, 0.385), vec3(1.0, 0.14, 0.088), warm);
  color = mix(color, vec3(0.47, 0.061, 0.67), smoothstep(0.55, 1.0, band) * 0.72);
  float light = 0.59 + 0.24 * sin(u * 13.0 - band * 7.0 + flow) + 0.2 * z;
  float flash = bell((pulse - 0.072 - 0.42 * u) / 0.079);
  float glow = 0.72 + 0.13 * primary + 0.21 * pressure + 0.55 * flash;
  float edge = mix(0.59, 1.0, seam);
  if (thread) {
    kind = -1.0;
    tint =
      color * (veil ? 0.076 : 0.043) * glow * seam * exposure * smoothstep(0.86, 1.0, assemble);
    gl_PointSize = 1.0;
    return;
  }
  if (trail) {
    float head = 1.0 - tail;
    tint =
      mix(color, vec3(1.0, 0.68, 0.45), pow(head, 9.0)) *
      head *
      head *
      (0.37 + 0.63 * flash + pow(head, 9.0) * 0.52) *
      smoothstep(0.8, 1.0, assemble) *
      seam;
    gl_PointSize = max(1.35, px * (1.61 + pow(head, 5.0) * 5.6));
    return;
  }
  float gem = pow(rnd.y, 12.0);
  float star = smoothstep(0.994, 1.0, rnd.y);
  float jewel = smoothstep(0.99949, 1.0, rnd.y);
  float hot = smoothstep(0.61, 1.23, light + gem * 0.68 + 0.24 * flash);
  color = mix(color, vec3(1.0, 0.62 + 0.17 * warm, 0.67), 0.67 * hot);
  float bright = (0.14 + 0.49 * light + 0.95 * gem) * (0.64 + 0.76 * seed.w);
  bright *= 1.0 - 0.86 * band * band;
  if (mist) bright *= drift ? 1.8 * shed : 0.97 - 0.63 * life;
  if (veil) bright *= 0.52;
  tint = color * bright * glow * edge * exposure * sparkle * born * mix(0.13, 1.0, assemble);
  float radius = 1.52 + 1.71 * seed.w + gem * 3.2 + z * 0.74;
  blur = smoothstep(0.33, 0.58, z) * 0.72 * (1.0 - star);
  kind = star * (1.0 + 0.65 * jewel);
  tint *= (1.0 + jewel) * (1.0 - blur * 0.68);
  gl_PointSize = max(
    1.35,
    radius * px * (1.0 + 0.15 * pressure + 1.45 * blur + 3.0 * star + 2.95 * jewel)
  );
}
