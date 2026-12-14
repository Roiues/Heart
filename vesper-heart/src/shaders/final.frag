uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uAspect;
uniform float uBeat;
uniform float uGlow;
uniform float uTouch;
uniform float uFade;
uniform float uExposure;

varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  color *= 1.0 / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

float insideMask(vec2 uv) {
  vec2 s = smoothstep(vec2(-0.002), vec2(0.006), uv) * smoothstep(vec2(1.002), vec2(0.994), uv);
  return s.x * s.y;
}

void main() {
  vec2 c = vUv - 0.5;
  vec2 ca = c * vec2(uAspect, 1.0);
  float r2 = dot(ca, ca);

  // Barely-there lens breathing; stronger only for an instant on a beat or touch.
  float beatPos = clamp(uBeat, 0.0, 1.6);
  float bend = 0.012 + 0.004 * beatPos + 0.008 * uTouch;
  vec2 duv = 0.5 + c * (1.0 + bend * (r2 - 0.22));

  float chroma = (0.0008 + 0.0019 * beatPos + 0.0010 * uTouch) * (0.55 + 0.9 * r2);
  vec2 dir = duv - 0.5;
  vec2 uvR = 0.5 + dir * (1.0 + chroma);
  vec2 uvG = duv;
  vec2 uvB = 0.5 + dir * (1.0 - chroma);

  vec3 col;
  col.r = texture2D(tDiffuse, clamp(uvR, 0.001, 0.999)).r * insideMask(uvR);
  col.g = texture2D(tDiffuse, clamp(uvG, 0.001, 0.999)).g * insideMask(uvG);
  col.b = texture2D(tDiffuse, clamp(uvB, 0.001, 0.999)).b * insideMask(uvB);

  col = max(col, vec3(0.0)) * uExposure;
  col = acesFilmic(col);
  col = linearToSRGB(col);

  // Subtle grade: violet shadows, clean warm highlights, a touch of saturation.
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += vec3(0.006, 0.002, 0.013) * (1.0 - smoothstep(0.0, 0.30, lum));
  col = clamp(mix(vec3(lum), col, 1.1), 0.0, 1.0);

  // Cinematic vignette, consistent across aspect ratios.
  vec2 vc = c * 2.0 * vec2(0.76, 1.0);
  float vig = smoothstep(1.22, 0.34, length(vc));
  col *= mix(0.46, 1.0, vig);

  // Fine film grain; slightly more present in the shadows.
  float n = hash12(gl_FragCoord.xy + fract(uTime * 1.37) * vec2(137.0, 71.0));
  col += (n - 0.5) * (0.018 + 0.014 * (1.0 - lum));

  col *= uFade;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
