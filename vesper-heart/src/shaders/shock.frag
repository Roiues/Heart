uniform float uSize;
uniform float uTime;
uniform float uS1Age;
uniform float uS1Amp;
uniform float uS2Age;
uniform float uS2Amp;
uniform float uGlow;

varying vec2 vUv;

float ringBand(float r, float rad, float width, float ang, float seed, float age) {
  float wobble = 0.050 * sin(ang * 3.0 + seed + age * 1.3) + 0.024 * sin(ang * 5.0 - age * 1.7 + seed * 2.3);
  float d = r - rad + wobble;
  float main = exp(-(d * d) / (width * width));
  float echo = exp(-pow((d - width * 2.4) / (width * 0.8), 2.0)) * 0.18;
  return main + echo;
}

vec3 shockRing(float r, float ang, float age, float amp, float seed, float maxR, float speed, vec3 tint) {
  if (amp < 0.0005) return vec3(0.0);

  float grow = 1.0 - exp(-age * speed);
  float rad = 0.46 + (maxR - 0.46) * grow;
  float width = 0.045 + 0.085 * age;
  float energy = amp * (0.5 + 0.5 * exp(-age * 1.1));

  // The ripple is not a perfect circle: it is brighter in soft arcs and
  // almost vanishes elsewhere, like a pressure wave crossing moving tissue.
  float lobes = 0.14 + 0.86 * sin(ang * 2.0 + seed * 1.7 + age * 0.7) * sin(ang * 4.0 - seed * 0.6 + 0.8);
  lobes = max(lobes, 0.0);
  energy *= 0.18 + 0.82 * lobes;

  float ca = 0.010 + 0.008 * age;
  vec3 bands = vec3(
    ringBand(r - ca, rad, width, ang, seed, age),
    ringBand(r, rad, width, ang, seed, age),
    ringBand(r + ca * 1.25, rad, width, ang, seed, age)
  );

  float pressure = exp(-pow((r - rad + width * 0.7) / (width * 7.0), 2.0)) * 0.05;
  bands += pressure;
  return tint * bands * energy * 0.34;
}

void main() {
  vec2 p = (vUv - 0.5) * uSize;
  float r = length(p);
  float ang = atan(p.y, p.x);

  vec3 col = vec3(0.0);
  col += shockRing(r, ang, uS1Age, uS1Amp, 0.4, 3.9, 2.35, vec3(1.0, 0.27, 0.30));
  col += shockRing(r, ang, uS2Age, uS2Amp, 2.1, 3.05, 2.9, vec3(0.82, 0.26, 0.62));
  col *= 0.52 + 0.34 * uGlow;

  float edge = 1.0 - smoothstep(0.86, 0.985, r / (uSize * 0.5));
  gl_FragColor = vec4(col * edge, 1.0);
}
