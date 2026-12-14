import { NOISE_GLSL } from './noise.glsl.js';

export const backgroundVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.999, 1.0);
}
`;

export const backgroundFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uCoreSpark;
uniform float uBreath;
uniform vec2 uResolution;

varying vec2 vUv;

${NOISE_GLSL}

float fbm(vec3 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    value += amp * snoise(p);
    p = p * 2.03 + vec3(11.3, 7.1, 19.7);
    amp *= 0.5;
  }
  return value;
}

float ignDither(vec2 fragCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(fragCoord, magic.xy))) - 0.5;
}

void main() {
  vec2 centered = vUv - vec2(0.5);
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 aspectUv = vec2(centered.x * aspect, centered.y);

  float r = length(aspectUv);
  // True linear-space obsidian & deep wine/amethyst (sRGB gamma 2.2 applied in composite pass)
  vec3 abyss = vec3(0.0006, 0.0002, 0.0014);
  vec3 deepWine = vec3(0.0085, 0.0007, 0.0042);
  vec3 deepAmethyst = vec3(0.0042, 0.0008, 0.0095);

  float n1 = fbm(vec3(aspectUv * 1.45, uTime * 0.035));
  float n2 = fbm(vec3(aspectUv * 2.35 + vec2(4.2, -3.1), -uTime * 0.025));

  float radialMask = exp(-r * r * 2.6);
  float outerNebula = exp(-r * r * 1.15);

  vec3 col = abyss;
  col += deepAmethyst * (outerNebula * smoothstep(-0.35, 0.65, n1) * 0.55);
  col += deepWine * (radialMask * (0.45 + 0.55 * smoothstep(-0.3, 0.6, n2)) * (0.55 + uCoreSpark * 0.35 + uBreath * 0.06));

  // Soft center ambient warmth behind the heart
  float centerGlow = exp(-r * r * 6.0) * (0.024 + uCoreSpark * 0.022);
  col += vec3(0.045, 0.003, 0.014) * centerGlow;

  // Interleaved gradient noise dither eliminates dark-tone banding
  col += ignDither(gl_FragCoord.xy) * (0.7 / 255.0);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;
