precision highp float;

uniform float uTime;
uniform float uBeat;
uniform float uReveal;
uniform float uProjScale;
uniform float uPointSize;
uniform float uRefZ;

attribute vec4 aSeed;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.045 + aSeed.x * 6.2831) * 0.34 + sin(uTime * 0.021 + aSeed.y * 6.2831) * 0.2;
  p.y += cos(uTime * 0.038 + aSeed.y * 6.2831) * 0.24 + sin(uTime * 0.018 + aSeed.z * 6.2831) * 0.16;
  p.z += sin(uTime * 0.032 + aSeed.w * 6.2831) * 0.3;

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float twinkle = 0.5 + 0.5 * sin(
    uTime * (0.35 + aSeed.x * 0.9) + aSeed.y * 6.2831 + sin(uTime * 0.11 + aSeed.z * 6.2831) * 1.5
  );
  float pulse = pow(twinkle, 2.2);

  vec3 dustyWine = vec3(0.42, 0.07, 0.22);
  vec3 dustyRose = vec3(0.92, 0.3, 0.46);
  vec3 violetDust = vec3(0.34, 0.18, 0.6);
  vec3 paleDust = vec3(1.15, 0.72, 0.74);

  vec3 col = mix(dustyWine, dustyRose, smoothstep(0.35, 0.85, aSeed.z));
  col = mix(col, violetDust, 0.4 * step(0.68, aSeed.w));
  col = mix(col, paleDust, step(0.94, aSeed.w));

  float depthRatio = clamp(-mvPosition.z / max(uRefZ, 0.5), 0.25, 2.0);
  float depthAlpha = mix(0.5, 1.0, smoothstep(0.3, 1.0, depthRatio));
  depthAlpha *= mix(1.0, 0.62, smoothstep(1.0, 1.9, depthRatio));

  float bokeh = smoothstep(0.72, 0.98, aSeed.w);
  vColor = col * (0.72 + 0.58 * pulse) * (0.92 + 0.22 * uBeat) * 0.82;
  vAlpha = (0.14 + 0.82 * pulse) * smoothstep(0.0, 1.0, uReveal)
    * (0.42 + 0.58 * aSeed.x) * 0.72 * depthAlpha * mix(1.0, 0.55, bokeh);

  float sizeMul = mix(0.55, 2.0, pow(aSeed.w, 2.3));
  float sizePx = uPointSize * sizeMul * uProjScale / max(0.75, -mvPosition.z);
  gl_PointSize = clamp(sizePx, 1.0, 42.0);
}
