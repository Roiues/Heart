precision highp float;

uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uBeat;
uniform float uAspect;

varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 c = vUv - 0.5;
  vec2 ca = c * vec2(uAspect, 1.0);
  float r2 = dot(ca, ca);

  vec2 uv = 0.5 + c * (1.0 + 0.008 * smoothstep(0.05, 0.5, r2));

  float split = (0.00065 + 0.00105 * max(uBeat, 0.0)) * (0.25 + r2 * 1.35);
  vec2 dir = normalize(c + vec2(1e-6));
  vec2 off = dir * split;

  vec3 col;
  col.r = texture2D(tDiffuse, uv + off).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - off).b;

  float vc = length(c * vec2(1.06, 1.0));
  float vig = smoothstep(0.9, 0.28, vc);
  col *= mix(0.52, 1.0, vig);

  float n = hash12(gl_FragCoord.xy + vec2(fract(uTime * 0.37) * 131.0, fract(uTime * 0.61) * 197.0));
  col *= 1.0 + (n - 0.5) * 0.05;
  col += (n - 0.5) * 0.0013;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
