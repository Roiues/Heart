export const compositeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBeatPulse: { value: 0.0 },
    uResolution: { value: null }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBeatPulse;
    uniform vec2 uResolution;

    varying vec2 vUv;

    vec3 acesFilmic(vec3 x) {
      float a = 2.51;
      float b = 0.03;
      float c = 2.43;
      float d = 0.59;
      float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    float ignDither(vec2 fragCoord) {
      vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
      return fract(magic.z * fract(dot(fragCoord, magic.xy))) - 0.5;
    }

    void main() {
      vec2 centered = vUv - vec2(0.5);
      float r2 = dot(centered, centered);

      // Subtle optical lens micro-curve
      vec2 curvedUv = vec2(0.5) + centered * (1.0 - 0.028 * r2);

      // Edge-only micro chromatic dispersion (strictly 0 at heart center)
      vec2 dir = r2 > 1e-6 ? normalize(centered) : vec2(0.0);
      float caStrength = r2 * (0.0010 + max(0.0, uBeatPulse) * 0.0014);
      vec2 caOffset = dir * caStrength;

      vec3 col;
      col.r = texture2D(tDiffuse, clamp(curvedUv + caOffset, 0.001, 0.999)).r;
      col.g = texture2D(tDiffuse, clamp(curvedUv, 0.001, 0.999)).g;
      col.b = texture2D(tDiffuse, clamp(curvedUv - caOffset, 0.001, 0.999)).b;

      // Subtle vignette
      float vignette = 1.0 - smoothstep(0.24, 0.85, r2) * 0.28;
      col *= vignette;

      // ACES filmic tonemapping + sRGB gamma
      col = acesFilmic(col * 1.12);
      col = pow(col, vec3(1.0 / 2.2));

      // Final anti-banding dither
      col += ignDither(gl_FragCoord.xy) * (0.9 / 255.0);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `
};
