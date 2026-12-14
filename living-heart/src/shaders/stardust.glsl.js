export const stardustVertexShader = /* glsl */ `
attribute vec4 aDustMeta;

uniform float uTime;
uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uBaseCameraZ;
uniform float uShockwave;
uniform float uIntro;

varying float vAlpha;
varying float vWarmth;
varying float vSoftness;

void main() {
  float seed = aDustMeta.x;
  float speed = aDustMeta.y;
  float sizeRand = aDustMeta.z;
  float warmth = aDustMeta.w;

  vec3 pos = position;

  // Weightless orbital and vertical drift wrapped smoothly
  float driftAngle = uTime * 0.022 * speed + seed * 6.28318;
  pos.x += sin(driftAngle) * 0.22;
  pos.z += cos(driftAngle * 0.85) * 0.18;
  pos.y = mod(pos.y + 4.5 + uTime * 0.038 * speed, 9.0) - 4.5;

  // Subtle radial ripple when S1 heartbeat shockwave passes particle radius
  vec3 rel = pos - vec3(0.0, 0.15, 0.0);
  float radial = length(rel);
  float waveRadius = mix(0.4, 5.2, uShockwave);
  float waveHit = exp(-pow((radial - waveRadius) / 0.55, 2.0)) * (1.0 - uShockwave) * step(uShockwave, 0.99);
  pos += normalize(rel + vec3(0.001)) * (waveHit * 0.085);

  vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  // Depth-of-field optical bokeh: sharp pinpoints near focal plane z=0, softer discs further away
  float focusDist = abs(pos.z);
  float bokeh = clamp(focusDist * 0.42, 0.0, 1.0);
  float pointScale = (uViewportHeight / 900.0) * (uBaseCameraZ / 4.68);
  float baseSize = mix(1.2, 3.6, bokeh) * (0.65 + sizeRand * 0.75);

  gl_PointSize = clamp(baseSize * uPixelRatio * pointScale * (4.4 / max(0.9, -mvPosition.z)), 1.0, 16.0 * uPixelRatio);

  float twinkle = 0.62 + 0.38 * sin(uTime * (0.9 + speed * 1.4) + seed * 25.13);
  float introFade = smoothstep(0.0, 0.45, uIntro);
  float dofDim = mix(0.22, 0.06, bokeh);

  vAlpha = dofDim * twinkle * introFade * (1.0 + waveHit * 0.85);
  vWarmth = clamp(warmth + waveHit * 0.35, 0.0, 1.0);
  vSoftness = bokeh;
}
`;

export const stardustFragmentShader = /* glsl */ `
varying float vAlpha;
varying float vWarmth;
varying float vSoftness;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float r2 = dot(uv, uv);
  if (r2 > 0.25) discard;

  float sharp = exp(-r2 * 20.0);
  float bokehDisc = smoothstep(0.25, 0.06, r2) * 0.65;
  float shape = mix(sharp, bokehDisc, vSoftness);

  vec3 cAmethystDust = vec3(0.52, 0.26, 0.68);
  vec3 cRoseDust = vec3(0.88, 0.28, 0.48);
  vec3 cWarmSilver = vec3(0.96, 0.84, 0.90);

  vec3 col = mix(cAmethystDust, cRoseDust, vWarmth);
  col = mix(col, cWarmSilver, smoothstep(0.75, 1.0, vWarmth) * (1.0 - vSoftness));

  gl_FragColor = vec4(col * shape * vAlpha, 1.0);
}
`;
