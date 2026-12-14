attribute vec4 aSeed;

uniform float uFlow;
uniform float uProjScale;
uniform float uFade;
uniform float uGlow;
uniform float uConverge;
uniform vec2 uPointer;

varying vec3 vColor;
varying float vAlpha;

const float TAU = 6.28318530718;

void main() {
  vec3 p = position;
  float sp = 0.35 + 0.65 * aSeed.x;

  p.x += sin(uFlow * 0.052 * sp + aSeed.y * TAU) * 0.24 + uFlow * 0.008 * (aSeed.z - 0.5);
  p.x += sin(uFlow * 0.017 * sp + p.y * 0.35) * 0.55;
  p.y += cos(uFlow * 0.041 * sp + aSeed.z * TAU) * 0.20 + uFlow * 0.005 * (aSeed.w - 0.3);
  p.y += cos(uFlow * 0.015 * sp + p.x * 0.28) * 0.38;
  p.z += sin(uFlow * 0.03 * sp + aSeed.x * TAU) * 0.28;

  // Intro: the dust field is farther away and settles gently inward.
  p *= 1.0 + (1.0 - uConverge) * 0.45;

  // Parallax layer.
  float depth = clamp((p.z + 7.0) / 11.0, 0.0, 1.0);
  p.xy += uPointer * mix(0.08, 0.30, depth);

  float tw = 0.55 + 0.45 * sin(uFlow * (0.5 + 1.7 * aSeed.z) + aSeed.x * 43.0 + aSeed.y * 17.0);

  vec3 col = mix(vec3(0.30, 0.10, 0.56), vec3(1.0, 0.36, 0.52), smoothstep(0.10, 0.80, aSeed.w));
  col = mix(col, vec3(1.0, 0.70, 0.44), smoothstep(0.80, 1.0, aSeed.x) * 0.75);

  vColor = col * (0.16 + 0.46 * tw * (0.72 + 0.42 * uGlow));
  vAlpha = uFade * (0.22 + 0.4 * aSeed.y) * mix(1.0, 0.66, depth);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float size = mix(0.007, 0.024, aSeed.x * aSeed.x);
  gl_PointSize = clamp(size * uProjScale / max(0.6, -mv.z), 1.0, 22.0);
}
