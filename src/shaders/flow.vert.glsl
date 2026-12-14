precision highp float;

#define TAU 6.28318530718
#define HEART_SX 1.38
#define HEART_SY 1.22
#define HEART_CY -2.538374
#define CENTER_X 0.0
#define CENTER_Y -0.03
#define INNER_SCALE 0.55
#define INNER_YAW 0.27
#define INNER_ROLL -0.045
#define INNER_OX 0.02
#define INNER_OY 0.055

uniform float uTime;
uniform float uBeat;
uniform float uWaveAge1;
uniform float uWaveAge2;
uniform float uIntro;
uniform float uProjScale;
uniform float uPointSize;
uniform vec3 uTouch;
uniform sampler2D uArc;
uniform float uArcSamples;

attribute vec4 aSeed;
attribute vec4 aFlow;
attribute vec2 aTrail;

varying vec3 vColor;
varying float vAlpha;

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

vec2 heartCurve(float t) {
  float s = sin(t);
  float c = cos(t);
  float x = 16.0 * s * s * s;
  float y = 13.0 * c - 5.0 * cos(2.0 * t) - 2.0 * cos(3.0 * t) - cos(4.0 * t);
  return vec2(x / 16.0 * HEART_SX, (y - HEART_CY) / 16.0 * HEART_SY);
}

float curveT(float s) {
  float f = fract(s) * uArcSamples;
  float i0 = floor(f);
  int a = int(i0);
  int b = min(a + 1, int(uArcSamples));
  float t0 = texelFetch(uArc, ivec2(a, 0), 0).r;
  float t1 = texelFetch(uArc, ivec2(b, 0), 0).r;
  return mix(t0, t1, f - i0);
}

float waveBand(vec2 p, float age, float seedOffset, float gain) {
  if (age < 0.0 || age > 1.35) return 0.0;

  float d = clamp((1.26 - p.y) / 2.46, 0.0, 1.0) + 0.065 * abs(p.x);
  float front = age * 1.42;
  float band = exp(-pow((d - front - seedOffset) / 0.092, 2.0));
  return band * exp(-age * 1.85) * gain;
}

void main() {
  float s = fract(aFlow.x + uTime * aFlow.w);
  float t = curveT(s);
  vec2 curve = heartCurve(t);

  float radial = aFlow.y;
  float isContour = aFlow.z;
  float trailStrength = aTrail.x;
  float isComet = aTrail.y;
  float trailFade = mix(1.0, 0.18 + 0.82 * trailStrength, isComet);
  float sA = aSeed.x * TAU;
  float sB = aSeed.y * TAU;

  float innerStream = 1.0 - isContour;

  vec2 p2 = curve * radial;
  vec2 normalDir = normalize(curve + vec2(1e-5));
  p2 += normalDir * sin(t * 4.0 + uTime * 0.42 + sB) * mix(0.008, 0.006, isContour);

  float zLocal = mix(-0.25, 0.26, aSeed.z)
    + sin(t * 2.0 - uTime * 0.22 + aSeed.w * TAU) * 0.06;

  vec3 outerPos = vec3(p2, zLocal * 0.44);

  vec3 localInner = vec3((p2.x - CENTER_X) * INNER_SCALE, (p2.y - CENTER_Y) * INNER_SCALE, zLocal * INNER_SCALE);
  float cy = cos(INNER_YAW);
  float sy = sin(INNER_YAW);
  float cz = cos(INNER_ROLL);
  float sz = sin(INNER_ROLL);
  float irx = localInner.x * cy + localInner.z * sy;
  float irz = -localInner.x * sy + localInner.z * cy;
  vec3 innerPos = vec3(
    CENTER_X + INNER_OX + irx * cz - localInner.y * sz,
    CENTER_Y + INNER_OY + irx * sz + localInner.y * cz,
    irz
  );

  vec3 base = mix(innerPos, outerPos, isContour);

  float radialGain = mix(0.66, 1.0, smoothstep(0.15, 1.0, min(radial, 1.0)));
  base.xy *= 1.0 + uBeat * 0.062 * radialGain;
  base.z *= 1.0 + uBeat * 0.09;

  float wave1 = waveBand(base.xy, uWaveAge1, (aSeed.z - 0.5) * 0.05, 1.0);
  float wave2 = waveBand(base.xy, uWaveAge2, (aSeed.w - 0.5) * 0.05, 0.62);
  float wave = min(wave1 + wave2, 1.25);

  vec2 outDir = normalize(base.xy - vec2(0.0, CENTER_Y) + vec2(1e-5));
  base.xy += outDir * wave * 0.03;

  vec2 touchDelta = base.xy - uTouch.xy;
  float touchDist = length(touchDelta);
  float touchFall = exp(-touchDist * touchDist / 0.06) * uTouch.z;
  base.xy += normalize(touchDelta + vec2(1e-5)) * touchFall * 0.085;
  base.z += sin(uTime * 4.2 + sA) * touchFall * 0.05;

  float delay = 0.06 + aSeed.w * 0.36 + (1.0 - radial) * 0.06;
  float local = clamp((uIntro - delay) / 0.54, 0.0, 1.0);
  float ease = local * local * local * (local * (local * 6.0 - 15.0) + 10.0);

  float scatterAngle = aSeed.x * TAU * 1.6 + aSeed.z * 2.4 + radial * 0.8
    + (1.0 - trailStrength) * 0.32 * isComet;
  float scatterRadius = 1.8 + aSeed.y * 3.3;
  vec3 start = vec3(
    cos(scatterAngle) * scatterRadius,
    sin(scatterAngle) * scatterRadius * 0.72 + 0.12,
    (aSeed.z * 2.0 - 1.0) * 2.4
  );
  float swirl = (1.0 - ease) * (0.6 + 0.3 * sin(scatterAngle * 1.9 + uIntro * 2.0));
  start.xy = rot(swirl) * start.xy;

  vec3 p = mix(start, base, ease);
  p.z += sin(ease * 3.14159265) * (aSeed.y - 0.3) * 0.9;

  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float front = smoothstep(-0.24, 0.2, base.z);
  float flowTwinkle = pow(0.5 + 0.5 * sin(t * 2.0 - uTime * (0.72 + aSeed.y * 0.65) + aSeed.x * TAU * 2.0), 1.6);

  vec3 crimson = vec3(1.05, 0.052, 0.14);
  vec3 rose = vec3(1.12, 0.21, 0.35);
  vec3 blush = vec3(1.3, 0.62, 0.68);
  vec3 ember = vec3(1.28, 0.78, 0.7);

  float mixHeat = smoothstep(0.15, 0.95, aSeed.y * 0.58 + 0.42 * isContour);
  vec3 outerCol = mix(crimson, blush, mixHeat * 0.88);
  vec3 innerCol = mix(rose, ember, 0.2 + 0.55 * mixHeat);
  vec3 col = mix(innerCol, outerCol, isContour);
  col = mix(col, ember, clamp(wave * 0.68 + touchFall * 0.4, 0.0, 0.88));

  float brightness = (0.55 + 0.65 * front) * (0.55 + 0.72 * flowTwinkle);
  brightness *= 1.0 + uBeat * 0.85;
  brightness *= 1.0 + 0.12 * innerStream;
  brightness += wave * (1.0 + 0.5 * isContour);
  brightness += touchFall * 0.68;

  float alpha = (isContour * 0.62 + innerStream * 0.56) * smoothstep(0.0, 0.2, local);
  alpha *= (0.55 + 0.45 * front) * (0.55 + 0.45 * flowTwinkle) * trailFade;

  vColor = col * brightness * mix(1.0, 0.86 + 0.26 * trailStrength, isComet);
  vAlpha = alpha;

  float sizeMul = 0.62 + 0.52 * aSeed.x + 0.22 * isContour;
  sizeMul *= mix(1.0, 0.52 + 0.48 * trailStrength, isComet);
  float worldSize = uPointSize * sizeMul * mix(0.55, 1.0, ease);
  worldSize *= 1.0 + 0.12 * wave;
  float sizePx = worldSize * uProjScale / max(0.65, -mvPosition.z);
  gl_PointSize = clamp(sizePx, 1.0, 52.0);
}
