import { NOISE_GLSL } from './noise.glsl.js';

export const heartVertexShader = /* glsl */ `
attribute vec3 aNormal;
attribute vec4 aMeta;
attribute vec4 aRandom;

uniform sampler2D uLoopTex;
uniform float uTime;
uniform float uBeatPhase;
uniform float uBeatEnvelope;
uniform float uCoreSpark;
uniform float uBreath;
uniform float uFlowIntegrated;
uniform float uIntro;
uniform float uPixelRatio;
uniform float uViewportHeight;
uniform float uBaseCameraZ;
uniform vec3 uPointerWorld;
uniform float uPointerActive;

varying float vEnergy;
varying float vCoreHeat;
varying float vRim;
varying float vAlpha;
varying float vDepthFade;
varying float vTouchGlow;
varying float vPop;

${NOISE_GLSL}

float evalCardiacWave(float phi) {
  float p = fract(phi);
  float dPre = (p - 0.055) / 0.028;
  float pre = -0.032 * exp(-dPre * dPre);

  float rise = smoothstep(0.088, 0.132, p);
  float decay = exp(-max(0.0, p - 0.132) * 18.5);
  float s1 = rise * decay;

  float dS2 = (p - 0.335) / 0.048;
  float s2 = 0.46 * exp(-dS2 * dS2);

  return pre + s1 + s2;
}

vec4 fetchStreamPoint(float loopIndex, float uCoord) {
  float sFloat = fract(uCoord) * 128.0;
  float s0 = floor(sFloat);
  float frac = sFloat - s0;
  float s1 = mod(s0 + 1.0, 128.0);

  float vCoord = (loopIndex + 0.5) / 64.0;
  vec4 p0 = texture2D(uLoopTex, vec2((s0 + 0.5) / 128.0, vCoord));
  vec4 p1 = texture2D(uLoopTex, vec2((s1 + 0.5) / 128.0, vCoord));
  return mix(p0, p1, frac);
}

mat2 rot2(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat2(c, -s, s, c);
}

void main() {
  float popType = aMeta.x;
  float loopOrShell = aMeta.y;
  float phase = aMeta.z;
  float speed = aMeta.w;

  vec3 pos = position;
  vec3 nrm = normalize(aNormal);
  float coreHeat = 0.0;
  float popAlpha = 1.0;
  float soulCool = 0.0;

  if (popType < 0.5) {
    // Pop 0: Circulatory Myocardial Streams
    float uStream = phase + uFlowIntegrated * speed;
    vec4 streamData = fetchStreamPoint(loopOrShell, uStream);
    pos = streamData.xyz;
    coreHeat = streamData.w;

    vec3 tangentRef = normalize(cross(nrm, vec3(0.0, 1.0, 0.015)) + vec3(0.001, 0.0, 0.0));
    float spreadAmp = 0.036 + 0.024 * (1.0 - coreHeat);
    pos += (nrm * aRandom.x + tangentRef * aRandom.y) * spreadAmp;
    pos += curlOffset(pos * 1.65, uTime * 0.25) * (0.022 + 0.014 * (1.0 - coreHeat));

    vec3 radialVec = pos - vec3(0.0, 0.15, 0.0);
    if (length(radialVec) > 0.001) {
      nrm = normalize(radialVec);
    }
  } else if (popType < 1.5) {
    // Pop 1: Gossamer Velvet Membrane
    pos = position + curlOffset(position * 1.85, uTime * 0.22) * 0.032;
    coreHeat = 0.08 * (1.0 - smoothstep(0.3, 1.1, length(pos - vec3(0.0, 0.15, 0.0))));
  } else if (popType < 2.5) {
    // Pop 2: Incandescent Pacemaker Core
    vec3 rel = position - vec3(0.0, 0.15, 0.0);
    float swirlAngle = uTime * 0.35 * speed + phase * 6.28318;
    rel.xz = rot2(swirlAngle * 0.25) * rel.xz;
    pos = vec3(0.0, 0.15, 0.0) + rel + curlOffset(rel * 3.8, uTime * 0.42) * 0.028;
    coreHeat = 0.72 + 0.28 * (1.0 - loopOrShell);
  } else {
    // Pop 3: Exhaled & Returning Soul Particles (7-11s cycle)
    float life = fract(phase + uTime * 0.11 * speed);
    if (life < 0.42) {
      pos = position + curlOffset(position * 1.7, uTime * 0.22) * 0.028;
      popAlpha = 0.9;
    } else if (life < 0.76) {
      float t = (life - 0.42) / 0.34;
      float easeOut = 1.0 - pow(1.0 - t, 2.2);
      vec3 swirlDrift = curlOffset(position * 1.35 + vec3(phase * 4.0), uTime * 0.3);
      pos = position
        + nrm * (easeOut * (0.42 + 0.40 * abs(aRandom.z)))
        + vec3(aRandom.x * 0.14, easeOut * 0.22, aRandom.y * 0.14)
        + swirlDrift * (0.14 * easeOut);
      soulCool = easeOut;
      popAlpha = mix(0.92, 0.26, easeOut);
    } else {
      float t = (life - 0.76) / 0.24;
      float easeBack = t * t * (3.0 - 2.0 * t);
      vec3 outerPos = position
        + nrm * (0.42 + 0.40 * abs(aRandom.z))
        + vec3(aRandom.x * 0.14, 0.22, aRandom.y * 0.14);
      vec3 returnTarget = mix(position, vec3(0.0, 0.15, 0.0), 0.35 * sin(t * 3.14159));
      vec3 spiraled = mix(outerPos, returnTarget, easeBack);
      spiraled.xz = rot2((1.0 - easeBack) * 0.85 * sign(aRandom.x + 0.001)) * spiraled.xz;
      pos = spiraled + curlOffset(spiraled * 1.5, uTime * 0.28) * (0.06 * (1.0 - easeBack));
      soulCool = 1.0 - easeBack;
      coreHeat = 0.35 * sin(easeBack * 3.14159);
      popAlpha = mix(0.26, 0.95, easeBack);
    }
  }

  // Spatially propagating 3D heartbeat wave from pacemaker core outward
  vec3 relCore = pos - vec3(0.0, 0.15, 0.0);
  float rDist = length(relCore);
  float localPhi = fract(uBeatPhase - rDist * 0.072);
  float beatWave = evalCardiacWave(localPhi) * uBeatEnvelope;

  // Breathing expansion
  pos = vec3(0.0, 0.15, 0.0) + relCore * (1.0 + uBreath * 0.024);

  // Mechanical contraction/expansion + subtle 3D ventricular torsion twist
  vec3 pulseDir = mix(normalize(relCore + vec3(1e-4)), nrm, 0.55);
  pos += pulseDir * (beatWave * (0.085 + 0.035 * rDist));

  float twistAngle = beatWave * 0.042 * (1.0 - pos.y * 0.5);
  pos.xz = rot2(twistAngle) * pos.xz;

  // 5.2-second opening spiral coalescence from dark nebula
  float introFade = 1.0;
  if (uIntro < 0.9999) {
    if (popType > 1.5 && popType < 2.5) {
      // Pacemaker core awakens first
      introFade = smoothstep(0.03, 0.24, uIntro);
      float coreScale = mix(0.25, 1.0, smoothstep(0.03, 0.32, uIntro));
      pos = vec3(0.0, 0.15, 0.0) + (pos - vec3(0.0, 0.15, 0.0)) * coreScale;
    } else {
      float stagger = 0.06 + 0.28 * fract(phase * 1.7 + abs(aRandom.x) * 0.45);
      float localIntro = clamp((uIntro - stagger) / max(0.01, 1.0 - stagger), 0.0, 1.0);
      float easeGather = 1.0 - pow(1.0 - localIntro, 3.2);

      vec3 nebulaDir = normalize(position - vec3(0.0, 0.15, 0.0) + aRandom.xyz * 0.85 + vec3(0.001));
      float nebulaRadius = 2.4 + abs(aRandom.z) * 3.2;
      vec3 nebulaPos = vec3(0.0, 0.15, 0.0) + nebulaDir * nebulaRadius;
      float spiralAngle = (1.0 - easeGather) * (2.6 + phase * 1.4);
      nebulaPos.xz = rot2(spiralAngle) * nebulaPos.xz;
      nebulaPos.y += (1.0 - easeGather) * aRandom.y * 1.1;

      pos = mix(nebulaPos, pos, easeGather);
      introFade = smoothstep(0.04, 0.36, localIntro);
    }
  }

  // Transform to world space first for pointer presence field
  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vec3 worldNormal = normalize(mat3(modelMatrix) * nrm);

  // Subtle pointer presence field (particles gently part and warm near cursor/touch)
  float touchGlow = 0.0;
  if (uPointerActive > 0.001) {
    vec3 toParticle = worldPos.xyz - uPointerWorld;
    float pDist = length(toParticle);
    float influence = exp(-pDist * pDist * 2.6) * uPointerActive;
    vec3 pushDir = normalize(toParticle + vec3(0.0, 0.0, 0.35));
    worldPos.xyz += pushDir * (0.085 * influence);
    touchGlow = influence;
  }

  vec4 mvPosition = viewMatrix * worldPos;
  gl_Position = projectionMatrix * mvPosition;

  // View-space Fresnel grazing rim for volumetric 3D contour luminosity
  vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
  float ndv = abs(dot(worldNormal, viewDir));
  float rim = pow(clamp(1.0 - ndv, 0.0, 1.0), 2.1);

  float depthFactor = clamp(smoothstep(-7.5, -2.5, mvPosition.z), 0.25, 1.0);

  // Perspective-consistent sizing across both desktop and pulled-back portrait mobile
  float sizeBase = 4.35 * aRandom.w;
  if (popType > 1.5 && popType < 2.5) {
    sizeBase *= 0.88;
  }
  float pointScale = (uViewportHeight / 900.0) * (uBaseCameraZ / 4.68);
  float computedSize = sizeBase * uPixelRatio * pointScale * (4.2 / max(0.75, -mvPosition.z));
  computedSize *= (1.0 + max(0.0, beatWave) * 0.24 + touchGlow * 0.18);
  gl_PointSize = clamp(computedSize, 1.35, 52.0 * uPixelRatio);

  float shimmer = 0.86 + 0.14 * sin(uTime * (1.8 + speed * 1.1) + phase * 6.28318);
  float energy = clamp(
    0.42
    + max(0.0, beatWave) * 0.58
    + coreHeat * 0.34
    + uCoreSpark * (0.22 * coreHeat + 0.14)
    + rim * 0.44
    + touchGlow * 0.35
    - soulCool * 0.45,
    0.06,
    1.35
  );

  vEnergy = energy * shimmer;
  vCoreHeat = coreHeat;
  vRim = rim;
  vAlpha = popAlpha * introFade;
  vDepthFade = depthFactor;
  vTouchGlow = touchGlow;
  vPop = popType;
}
`;
