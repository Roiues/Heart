precision highp float;

uniform float uTime;
uniform float uBeat;
uniform float uIntro;
uniform float uCoreLevel;
uniform float uProjScale;
uniform float uPointSize;

attribute vec4 aSeed;

varying vec3 vColor;
varying float vAlpha;

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vec3 p = position;

  float direction = aSeed.y > 0.5 ? 1.0 : -1.0;
  float angle = uTime * (0.16 + aSeed.x * 0.38) * direction;
  p.xz = rot(angle) * p.xz;
  p.yz = rot(angle * 0.72 + aSeed.z * 1.4) * p.yz;

  p.xy += vec2(
    sin(uTime * (0.7 + aSeed.y * 0.6) + aSeed.z * 6.2831),
    cos(uTime * (0.6 + aSeed.x * 0.5) + aSeed.w * 6.2831)
  ) * 0.032;

  float form = smoothstep(0.04, 0.7, uIntro);
  p *= mix(0.18, 1.0, form) * (1.0 + uBeat * 0.12);

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float inner = smoothstep(0.35, 0.95, aSeed.w);
  vec3 rose = vec3(1.05, 0.17, 0.3);
  vec3 warmWhite = vec3(1.32, 0.88, 0.74);
  vec3 col = mix(rose, warmWhite, inner * 0.88 + 0.1);

  float level = max(uCoreLevel, 0.001);
  float brightness = (0.45 + 0.55 * inner) * (0.35 + 0.75 * level);
  brightness *= 0.86 + 0.22 * sin(uTime * (0.8 + aSeed.x) + aSeed.z * 6.2831);

  vColor = col * brightness;
  vAlpha = form * (0.25 + 0.42 * inner) * clamp(level, 0.0, 1.25);

  float worldSize = uPointSize * (0.62 + 0.85 * aSeed.x) * (0.85 + 0.3 * inner);
  float sizePx = worldSize * uProjScale / max(0.65, -mvPosition.z);
  gl_PointSize = clamp(sizePx, 1.0, 48.0);
}
