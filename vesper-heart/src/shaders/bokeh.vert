attribute vec4 aSeed; // x,y: random, z: size fraction, w: random

uniform float uFlow;
uniform float uHeightPx;
uniform float uFade;
uniform float uGlow;
uniform float uConverge;
uniform vec2 uPointer;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 p = position.xy;
  p *= mix(1.32, 1.0, uConverge);
  p.x += sin(uFlow * 0.035 + aSeed.x * 21.0) * 0.055;
  p.y += cos(uFlow * 0.03 + aSeed.y * 19.0) * 0.04 - (1.0 - uConverge) * 0.08;
  p += uPointer * vec2(0.035, 0.025);

  gl_Position = vec4(p, 0.0, 1.0);

  float sizeFrac = mix(0.045, 0.115, aSeed.z * aSeed.z);
  gl_PointSize = clamp(sizeFrac * uHeightPx * (1.0 + 0.06 * uGlow), 2.0, 240.0);

  vec3 col = mix(vec3(0.62, 0.10, 0.28), vec3(0.44, 0.18, 0.62), smoothstep(0.3, 0.8, aSeed.x));
  col = mix(col, vec3(0.95, 0.50, 0.32), smoothstep(0.82, 1.0, aSeed.y) * 0.55);

  vColor = col * (0.55 + 0.5 * aSeed.y);
  vAlpha = uFade * (0.035 + 0.08 * aSeed.w) * (0.75 + 0.45 * uGlow);
}
