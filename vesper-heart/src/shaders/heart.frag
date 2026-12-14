varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float core = exp(-r * r * 11.0);
  float halo = exp(-r * r * 3.1) * (1.0 - smoothstep(0.5, 1.0, r)) * 0.34;
  float a = core + halo;

  gl_FragColor = vec4(vColor, clamp(a * vAlpha, 0.0, 1.0));
}
