attribute vec4 aSeed;  // x: random, y: random, z: radius bias, w: colour mix
attribute vec4 aStyle; // x: size (local), y: brightness, z: speed, w: colour mix

uniform float uFlow;
uniform float uSpin;
uniform float uProjScale;
uniform float uHeartScale;
uniform float uFade;
uniform float uBeat;
uniform float uGlow;
uniform float uConverge;
uniform vec3 uPointer;

varying vec3 vColor;
varying float vAlpha;

const float TAU = 6.28318530718;

void main() {
  float dir = aSeed.y > 0.5 ? 1.0 : -1.0;
  float spinUp = (1.0 - uConverge) * (0.9 + 0.7 * aSeed.z);
  float ang = position.x + dir * uFlow * uSpin * (0.065 + 0.10 * aSeed.x) + spinUp;

  float gather = mix(1.42, 1.0, uConverge);
  float beatPull = 1.0 - 0.042 * clamp(uBeat, 0.0, 1.6);
  float rx = position.y * gather * beatPull;
  float ry = position.y * (0.50 + 0.34 * aSeed.z) * gather;

  float thickness = clamp(position.y, 0.14, 1.0);
  vec3 p;
  p.x = cos(ang) * rx;
  p.y = sin(ang) * ry + position.z * thickness + 0.045 * thickness * sin(uFlow * 0.23 + aSeed.x * 20.0);
  p.z = sin(ang + aSeed.w * TAU) * (0.40 + 0.55 * aSeed.y) * thickness + (aSeed.z - 0.5) * 0.55 * thickness;

  // A gentle dimple around the pointer / finger.
  vec2 d = p.xy - uPointer.xy;
  float d2 = dot(d, d);
  float preg = exp(-d2 / 0.22) * uPointer.z;
  p.xy += (d / (sqrt(d2) + 0.03)) * preg * 0.11;
  p.z += preg * (aSeed.x - 0.5) * 0.12;

  float tw = 0.62 + 0.38 * sin(uFlow * (0.65 + 1.5 * aSeed.x) + aSeed.y * 31.0);

  vec3 rose = vec3(1.0, 0.36, 0.52);
  vec3 gold = vec3(1.0, 0.66, 0.40);
  vec3 lilac = vec3(0.46, 0.24, 0.86);
  vec3 col = mix(rose, gold, smoothstep(0.26, 0.74, aStyle.w));
  col = mix(col, lilac, smoothstep(0.78, 1.0, aStyle.w) * 0.80);

  float glow = 0.78 + 0.46 * uGlow + 0.20 * clamp(uBeat, 0.0, 1.6);
  vColor = col * aStyle.y * (0.55 + 0.62 * tw) * glow * (1.0 + preg * 0.5);
  vAlpha = uFade * (0.34 + 0.52 * aSeed.y) * (0.78 + 0.22 * uConverge);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float size = aStyle.x * uHeartScale * uProjScale / max(0.35, -mv.z);
  gl_PointSize = clamp(size * (0.9 + 0.2 * tw), 1.0, 28.0);
}
