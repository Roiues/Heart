precision highp float;

#define TAU 6.28318530718

uniform float uTime;
uniform float uBeat;
uniform float uReveal;
uniform float uProjScale;
uniform float uPointSize;
uniform float uOrbitScale;
uniform float uRefZ;

attribute vec4 aOrbitA;
attribute vec4 aOrbitB;

varying vec3 vColor;
varying float vAlpha;

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  float angle = aOrbitB.x + uTime * aOrbitA.w;
  float radiusScale = uOrbitScale * (1.0 + uBeat * 0.035);

  vec3 p = vec3(
    cos(angle) * aOrbitA.x * radiusScale,
    sin(angle) * aOrbitA.y * radiusScale,
    aOrbitB.y * sin(angle * 1.3 + aOrbitB.x * 2.0) * radiusScale
  );
  p.xy = rot(aOrbitA.z) * p.xy;
  p.x += sin(uTime * 0.23 + aOrbitB.x * 2.0) * 0.05;
  p.y += 0.02;

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float glow = pow(0.5 + 0.5 * sin(uTime * (0.3 + aOrbitB.z * 0.5) + aOrbitB.x * 3.0), 2.0);

  vec3 wine = vec3(0.52, 0.06, 0.24);
  vec3 rose = vec3(0.98, 0.34, 0.45);
  vec3 violet = vec3(0.34, 0.16, 0.58);
  vec3 col = mix(wine, rose, aOrbitB.z);
  col = mix(col, violet, 0.3 * step(0.68, aOrbitB.z));

  float depthFade = mix(0.55, 1.0, smoothstep(0.3, 1.0, clamp(-mvPosition.z / max(uRefZ, 0.5), 0.25, 2.0)));

  vColor = col * (0.68 + 0.62 * glow) * (1.0 + 0.25 * uBeat) * 0.8;
  vAlpha = (0.16 + 0.34 * glow) * smoothstep(0.0, 1.0, uReveal) * depthFade;

  float worldSize = uPointSize * aOrbitB.w;
  float sizePx = worldSize * uProjScale / max(0.7, -mvPosition.z);
  gl_PointSize = clamp(sizePx, 1.0, 38.0);
}
