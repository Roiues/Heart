attribute vec4 aSeed; // four random values
attribute vec4 aEcho; // x: angle, y: fill, z: side, w: spare

uniform sampler2D uOutline;
uniform float uFlow;
uniform float uProjScale;
uniform float uHeartScale;
uniform float uEcho;
uniform float uEchoAmp;

varying vec3 vColor;
varying float vAlpha;

const float TAU = 6.28318530718;
const float PI = 3.14159265359;
const float LUT_W = 512.0;
const float R_MAX = 1.25;
const vec2 C = vec2(0.0, -0.041352);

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
  float dirSign = aSeed.y > 0.5 ? 1.0 : -1.0;
  float theta = aEcho.x + uFlow * (0.045 + 0.05 * aSeed.x) * (aSeed.z > 0.5 ? 1.0 : -1.0);
  theta += uEcho * (0.22 + 0.42 * aSeed.z) * dirSign;

  float phi = acos(clamp(cos(theta), -1.0, 1.0));
  float radius = outlineRadius(phi);
  float f = aEcho.y + 0.012 * sin(uFlow * 0.33 + aSeed.x * 23.0) + uEcho * 0.018 * (aSeed.y - 0.5);

  // The spirit shell breathes outward from the living heart, opening a gap
  // that widens as it dissolves.
  float grow = 1.0 + uEcho * (0.27 + 0.09 * aSeed.z);
  vec2 dir = vec2(sin(theta), cos(theta));
  vec2 rel = dir * radius * f * grow;

  float depth = aEcho.z * (0.07 + 0.22 * (1.0 - f) + 0.10 * aSeed.x) * (1.0 + 0.55 * uEcho);
  vec3 p = vec3(C.x + rel.x, C.y + rel.y, depth);

  float shimmer = 0.5 + 0.5 * sin(theta * 4.0 - uFlow * 0.75 + aSeed.w * 21.0);
  shimmer = 0.45 + 0.55 * shimmer;

  vec3 rose = vec3(1.0, 0.28, 0.38);
  vec3 gold = vec3(1.0, 0.58, 0.32);
  vec3 violet = vec3(0.62, 0.28, 0.94);
  vec3 col = mix(rose, gold, smoothstep(0.42, 0.9, aSeed.y) * 0.55);
  col = mix(col, violet, clamp(uEcho * 0.62 + smoothstep(0.8, 1.0, aSeed.z) * 0.25, 0.0, 0.85));

  float born = smoothstep(0.0, 0.14, uEcho);
  float dissolve = 1.0 - 0.34 * uEcho;
  vColor = col * shimmer * (0.78 + 0.45 * aSeed.w);
  vAlpha = uEchoAmp * born * dissolve * (0.26 + 0.48 * aSeed.z);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float size = mix(0.0065, 0.014, aSeed.w) * (1.0 + 0.42 * uEcho);
  gl_PointSize = clamp(size * uHeartScale * uProjScale / max(0.35, -mv.z), 1.0, 44.0);
}
