export const heartFragmentShader = /* glsl */ `
uniform float uDensityGain;
uniform float uCoreSpark;

varying float vEnergy;
varying float vCoreHeat;
varying float vRim;
varying float vAlpha;
varying float vDepthFade;
varying float vTouchGlow;
varying float vPop;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float r2 = dot(uv, uv);
  if (r2 > 0.25) discard;

  // Dual-exponential optical point-spread function: crisp luminous core + soft aura
  float psf = exp(-r2 * 19.5) * 0.78 + exp(-r2 * 4.5) * 0.25;

  // 5-stop bioluminescent crimson / wine / amethyst / rose / pearl-core palette (true linear light)
  vec3 cAbyssAmethyst = vec3(0.055, 0.004, 0.038);
  vec3 cBordeauxWine  = vec3(0.28, 0.008, 0.055);
  vec3 cVelvetCrimson = vec3(0.84, 0.032, 0.16);
  vec3 cRoseBlush     = vec3(1.00, 0.24, 0.44);
  vec3 cPearlCore     = vec3(1.00, 0.82, 0.88);

  float e = clamp(vEnergy, 0.0, 1.35);
  vec3 col = mix(cAbyssAmethyst, cBordeauxWine, smoothstep(0.05, 0.28, e));
  col = mix(col, cVelvetCrimson, smoothstep(0.24, 0.60, e));
  col = mix(col, cRoseBlush, smoothstep(0.56, 0.96, e));
  col = mix(col, cPearlCore, smoothstep(0.92, 1.32, e + vCoreHeat * 0.22 + uCoreSpark * 0.18));

  // Subtle rim rose iridescence and soft touch warmth
  col += cRoseBlush * (vRim * 0.28);
  col += cPearlCore * (vTouchGlow * 0.24);

  // Calibrated additive energy: vivid myocardial shell & streams, restrained core
  float popWeight = vPop > 1.5 && vPop < 2.5 ? 0.042 : 0.115;
  float intensity = psf * popWeight * (0.72 + e * 0.88) * uDensityGain * vAlpha * vDepthFade;

  gl_FragColor = vec4(col * intensity, 1.0);
}
`;
