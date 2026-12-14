varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float disc = smoothstep(1.0, 0.58, r);
  float rim = smoothstep(0.50, 0.90, r);
  float inner = exp(-r * r * 3.5) * 0.35;
  float a = disc * (0.42 + 0.58 * rim) + inner;

  gl_FragColor = vec4(vColor, clamp(a * vAlpha, 0.0, 1.0));
}
