precision highp float;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d = length(q) * 2.0;

  if (d > 1.0) discard;

  float halo = exp(-d * d * 2.6);
  float core = exp(-d * d * 9.0);
  float a = (halo * 0.36 + core * 0.78) * smoothstep(1.0, 0.72, d);

  gl_FragColor = vec4(vColor, a * vAlpha);
}
