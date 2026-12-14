export const coreGlowVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const innerCoreFragmentShader = /* glsl */ `
uniform float uCoreSpark;
uniform float uIntro;
uniform float uBreath;

varying vec2 vUv;

void main() {
  vec2 p = (vUv - vec2(0.5)) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;

  float inner = exp(-r * r * 9.5);
  float halo = exp(-r * r * 2.8);
  float introGain = smoothstep(0.03, 0.35, uIntro);

  vec3 coreCol = mix(vec3(0.55, 0.02, 0.14), vec3(1.0, 0.38, 0.56), inner);
  coreCol = mix(coreCol, vec3(1.0, 0.84, 0.89), pow(inner, 2.8) * (0.35 + 0.55 * uCoreSpark));

  float alpha = (inner * 0.048 + halo * 0.026) * (0.62 + uCoreSpark * 0.65 + uBreath * 0.05) * introGain;
  gl_FragColor = vec4(coreCol * alpha, 1.0);
}
`;

export const shockwaveFragmentShader = /* glsl */ `
uniform float uShockwave;
uniform float uIntro;

varying vec2 vUv;

void main() {
  if (uShockwave >= 0.999 || uIntro < 0.15) discard;

  vec2 p = (vUv - vec2(0.5)) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ringRadius = mix(0.10, 0.96, pow(uShockwave, 0.72));
  float width = mix(0.06, 0.12, uShockwave);
  float dist = (r - ringRadius) / width;
  float ring = exp(-dist * dist * 2.5);

  float fade = pow(max(0.0, 1.0 - uShockwave), 2.2) * smoothstep(0.0, 0.08, uShockwave);
  vec3 ringCol = mix(vec3(0.68, 0.06, 0.24), vec3(1.0, 0.44, 0.62), 1.0 - uShockwave);

  float energy = ring * fade * 0.085 * smoothstep(0.15, 0.45, uIntro);
  gl_FragColor = vec4(ringCol * energy, 1.0);
}
`;
