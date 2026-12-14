precision highp float;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d = length(q) * 2.0;

  if (d > 1.0) discard;

  float halo = exp(-d * d * 4.8);
  float core = exp(-d * d * 18.0);
  float a = (halo * 0.7 + core * 0.42) * smoothstep(1.0, 0.78, d);

  gl_FragColor = vec4(vColor, a * vAlpha);
}
