uniform float uTime;
uniform float uGlow;
uniform float uCore;

varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float rr = r * 2.1; // approximate world radius, plane spans 4.2 units

  // Slow, organic flicker; never a strobe.
  float flick = 1.0 + 0.05 * sin(uTime * 2.1) + 0.032 * sin(uTime * 4.7 + 1.3) + 0.022 * sin(uTime * 7.3 + 0.4);
  float surge = uCore * (0.74 + 0.42 * uGlow) * flick;

  float inner = exp(-rr * rr * 70.0) * 1.75;
  float mid = exp(-rr * rr * 14.0) * 0.34;
  float outer = exp(-rr * rr * 3.0) * 0.085;

  vec3 col = vec3(1.0, 0.72, 0.42) * inner
           + vec3(1.0, 0.27, 0.16) * mid
           + vec3(0.62, 0.045, 0.13) * outer;

  // Faint rotating petals of warmth inside the corona.
  float ang = atan(p.y, p.x);
  float petals = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.3 + 1.2 * sin(ang * 3.0 - uTime * 0.17));
  petals = petals * petals;
  float halo = exp(-rr * rr * 2.8) * 0.060 * petals * (0.45 + 0.7 * uGlow) * uCore;
  col += vec3(1.0, 0.34, 0.26) * halo;

  col *= surge;

  float edge = 1.0 - smoothstep(0.66, 1.0, r);
  gl_FragColor = vec4(col * edge, 1.0);
}
