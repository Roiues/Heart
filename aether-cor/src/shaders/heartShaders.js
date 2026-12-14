/**
 * WebGL2 GLSL ES 3.00 Shaders for AETHER COR.
 *
 * NOTE: Designed for THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3 }),
 * which automatically prepends `#version 300 es`. Do NOT prepend `#version 300 es` manually.
 */

const SHARED_HEART_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float SX = 1.04;
const float Y_SHIFT = 0.11;
const float SZ = 1.08;
const float Q_CENTER_Y = 0.12;
const float S2_OFFSET = 0.285;

mat3 rotY(float a) {
  float s = sin(a), c = cos(a);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

mat3 rotX(float a) {
  float s = sin(a), c = cos(a);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}

// Divergence-free 3D Curl Noise from smooth trigonometric potential
vec3 curlNoise3D(vec3 p, float t) {
  float a = 0.72, b = 0.61, c = 0.52;
  return vec3(
    a * sin(p.z * 2.15 + t) + c * cos(p.y * 2.15 - t * 0.78),
    b * sin(p.x * 2.15 - t * 0.88) + a * cos(p.z * 2.15 + t * 0.68),
    c * sin(p.y * 2.15 + t * 0.82) + b * cos(p.x * 2.15 - t * 0.94)
  );
}

// Helical myocardial muscle fiber direction wrapping upward around lobes toward cleft
vec3 myocardialFiberFlow(vec3 p, vec3 normal) {
  vec3 swirl = cross(vec3(0.0, 1.0, 0.0), p);
  float upwardBias = 0.34 + 0.18 * sin(p.x * 2.2);
  vec3 raw = swirl * 0.82 + vec3(0.0, upwardBias, 0.0);
  vec3 tangent = raw - normal * dot(raw, normal);
  float len = length(tangent);
  return len > 1e-4 ? tangent / len : vec3(0.0, 1.0, 0.0);
}

vec4 evalTaubinQ(vec3 q) {
  float u = q.x * q.x + 0.1125 * q.z * q.z + 0.00045;
  float c = pow(u, 0.33333333);
  float f = q.x * q.x + 2.25 * q.z * q.z + q.y * q.y - 1.0 - q.y * c;
  float k = (q.y * c) / (3.0 * u);
  vec3 g = vec3(
    2.0 * q.x * (1.0 - k),
    2.0 * q.y - c,
    q.z * (4.5 - 0.225 * k)
  );
  return vec4(g, f);
}

vec3 worldToQ(vec3 w) {
  return vec3(w.x / SX, w.y + Y_SHIFT, w.z / SZ);
}

vec3 qToWorld(vec3 q) {
  return vec3(q.x * SX, q.y - Y_SHIFT, q.z * SZ);
}

vec3 heartWorldNormal(vec3 worldPos, float shellScale) {
  vec3 q = worldToQ(worldPos);
  vec3 qScaled = (q - vec3(0.0, Q_CENTER_Y, 0.0)) / max(0.25, shellScale) + vec3(0.0, Q_CENTER_Y, 0.0);
  vec4 gf = evalTaubinQ(qScaled);
  vec3 wn = vec3(gf.x / SX, gf.y, gf.z / SZ);
  float l = length(wn);
  return l > 1e-5 ? wn / l : vec3(0.0, 1.0, 0.0);
}

vec3 projectWorldToShell(vec3 worldPos, float shellScale, out vec3 outNormal) {
  vec3 q = worldToQ(worldPos);
  float s = max(0.25, shellScale);
  vec3 qScaled = (q - vec3(0.0, Q_CENTER_Y, 0.0)) / s + vec3(0.0, Q_CENTER_Y, 0.0);

  for (int i = 0; i < 2; i++) {
    vec4 gf = evalTaubinQ(qScaled);
    float g2 = dot(gf.xyz, gf.xyz);
    if (g2 > 1e-7) {
      qScaled -= gf.xyz * (gf.w / g2);
    }
  }

  vec4 gfFinal = evalTaubinQ(qScaled);
  vec3 wn = vec3(gfFinal.x / SX, gfFinal.y, gfFinal.z / SZ);
  float l = length(wn);
  outNormal = l > 1e-5 ? wn / l : vec3(0.0, 1.0, 0.0);

  vec3 qNew = (qScaled - vec3(0.0, Q_CENTER_Y, 0.0)) * s + vec3(0.0, Q_CENTER_Y, 0.0);
  return qToWorld(qNew);
}

float cardiacKernelGLSL(float dt) {
  if (dt <= -0.11 || dt > 1.05) return 0.0;
  if (dt < 0.0) {
    float u = (dt + 0.11) / 0.11;
    return -0.026 * pow(sin(u * PI), 1.4);
  }
  float x1 = dt / 0.046;
  float s1 = x1 * exp(1.0 - x1);
  float dn = (dt - 0.19) / 0.055;
  s1 *= 1.0 - 0.12 * exp(-(dn * dn));

  float s2 = 0.0;
  float dt2 = dt - S2_OFFSET;
  if (dt2 > -0.05 && dt2 < 0.72) {
    if (dt2 < 0.0) {
      float u2 = (dt2 + 0.05) / 0.05;
      s2 = -0.012 * sin(u2 * PI);
    } else {
      float x2 = dt2 / 0.038;
      s2 = 0.48 * x2 * exp(1.0 - x2);
    }
  }
  return s1 + s2;
}

float evalHeartWave(vec3 p, float t, vec2 beatOrigins, vec2 beatGains) {
  // Wave propagates gently from apex (y = -1.1) toward upper crown (y = +1.1)
  float apexDelay = clamp((p.y + 1.12) * 0.032, 0.0, 0.095);
  float qt = t - apexDelay;
  return cardiacKernelGLSL(qt - beatOrigins.x) * beatGains.x
       + cardiacKernelGLSL(qt - beatOrigins.y) * beatGains.y;
}
`;

export const fullscreenSimVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const simCopyFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D uSourceTex;
out vec4 fragColor;

void main() {
  fragColor = texelFetch(uSourceTex, ivec2(gl_FragCoord.xy), 0);
}
`;

export const simVelFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uRestTex;
uniform sampler2D uSeedTex;

uniform float uTime;
uniform float uDt;
uniform float uCoalesce;
uniform float uBreath;
uniform float uCoreIgnition;
uniform float uDiastolePull;
uniform vec2 uBeatOrigins;
uniform vec2 uBeatGains;

// Interactive ray & ripple (already transformed into heart local space!)
uniform vec3 uLocalRayOrigin;
uniform vec3 uLocalRayDir;
uniform float uPointerActive;
uniform vec3 uLocalRippleCenter;
uniform float uRippleAge;

out vec4 fragColor;

${SHARED_HEART_GLSL}

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 posState = texelFetch(uPosTex, ij, 0);
  vec4 velState = texelFetch(uVelTex, ij, 0);
  vec4 restInfo = texelFetch(uRestTex, ij, 0);
  vec4 seedInfo = texelFetch(uSeedTex, ij, 0);

  vec3 pos = posState.xyz;
  float life = posState.w;
  vec3 prevVel = velState.xyz;
  vec3 restPos = restInfo.xyz;
  int role = int(restInfo.w + 0.5);

  float seedPhase = seedInfo.x;
  float scaleOrRad = seedInfo.y;
  float speedSeed = seedInfo.z;

  float dt = clamp(uDt, 0.001, 0.05);
  float localBeat = evalHeartWave(pos, uTime, uBeatOrigins, uBeatGains);

  // Staggered arrival per particle during genesis coalescence
  float stagger = seedPhase * 0.42;
  float arrival = smoothstep(stagger, min(1.0, stagger + 0.58), uCoalesce);

  vec3 targetVel = vec3(0.0);

  if (role == 2) {
    // ROLE 2: Inner Pacemaker Core
    vec3 coreCenter = vec3(0.0, 0.05, 0.0);
    vec3 rel = pos - coreCenter;
    vec3 swirl = cross(vec3(0.15, 1.0, -0.1), rel) * (1.2 + 0.8 * speedSeed);
    vec3 curl = curlNoise3D(rel * 3.8, uTime * 0.95 + seedPhase * 6.28) * 0.16;
    vec3 radialSpark = normalize(rel + vec3(1e-4)) * (uCoreIgnition * 0.28 + max(0.0, localBeat) * 0.12);
    vec3 home = (restPos - pos) * (3.2 + 1.5 * arrival);
    targetVel = swirl + curl + radialSpark + home;
  } else if (role == 3) {
    // ROLE 3: Eternal Emanation & Magnetic Return Loop
    vec3 N = heartWorldNormal(restPos, scaleOrRad);
    vec3 curl = curlNoise3D(pos * 1.45, uTime * 0.36 + seedPhase * 6.28);

    if (life < 0.28) {
      // Phase 1: Gentle omni-directional detachment along surface normal + slow curl
      float surge = 0.13 + max(0.0, localBeat) * 0.26 + 0.07 * speedSeed;
      targetVel = N * surge + vec3(0.0, 0.035 + 0.03 * speedSeed, 0.0) + curl * 0.15;
    } else if (life < 0.56) {
      // Phase 2: Weightless twilight drift in dark surrounding space
      targetVel = prevVel * 0.94 + curl * 0.11 + vec3(0.0, 0.015, 0.0);
    } else {
      // Phase 3: Diastolic gravitational homing along smooth helical arc back to heart
      vec3 toHome = restPos - pos;
      float dHome = length(toHome);
      vec3 dirHome = dHome > 1e-4 ? toHome / dHome : vec3(0.0);
      vec3 arcSwirl = cross(vec3(0.0, 1.0, 0.0), dirHome) * (0.28 * min(1.0, dHome));
      float pullStrength = (1.65 + 1.35 * uDiastolePull) * smoothstep(0.54, 0.92, life);
      targetVel = dirHome * pullStrength * min(1.8, 0.55 + dHome) + arcSwirl + curl * 0.08;
    }
  } else {
    // ROLE 0 & 1: Outer Myocardial Silk Epidermis & Inner Endocardial Chamber
    float targetScale = scaleOrRad * (1.0 + localBeat * 0.068 + uBreath * 0.014);
    vec3 N = heartWorldNormal(pos, targetScale);
    vec3 fiber = myocardialFiberFlow(pos, N);
    vec3 curl = curlNoise3D(pos * 1.65, uTime * 0.32 + seedPhase * 5.0);
    vec3 tangentCurl = curl - N * dot(curl, N);

    float flowSpeed = (role == 0 ? 0.22 : 0.17) * (0.72 + 0.56 * speedSeed) * (1.0 + max(0.0, localBeat) * 0.95);
    vec3 tangentialVel = normalize(fiber * 0.68 + tangentCurl * 0.45 + vec3(1e-4)) * flowSpeed;

    // Gentle myocardial torsion + radial systolic breathing
    vec3 torsion = cross(vec3(0.0, 1.0, 0.0), pos) * (localBeat * 0.14 * (pos.y + 0.35));
    vec3 radialPulse = N * (localBeat * 0.16);
    vec3 homeBias = (restPos * (1.0 + localBeat * 0.068 + uBreath * 0.014) - pos) * 0.22;

    targetVel = tangentialVel + torsion + radialPulse + homeBias;
  }

  // Genesis Vortex Coalescence blend for Roles 0, 1, 3
  if (role != 2 && arrival < 0.999) {
    vec3 toTarget = restPos - pos;
    float d = length(toTarget);
    vec3 dir = d > 1e-4 ? toTarget / d : vec3(0.0);
    vec3 vortex = cross(vec3(0.0, 1.0, 0.0), dir) * min(1.6, d * 0.85);
    float attractStrength = 1.6 + 2.8 * arrival;
    vec3 gatherVel = dir * min(4.2, d * attractStrength) + vortex * (1.0 - arrival * 0.65);
    targetVel = mix(gatherVel, targetVel, smoothstep(0.55, 1.0, arrival));
  }

  // Interactive 3D Pointer Ray Fluid Vortex & Gentle Repulsion
  if (uPointerActive > 0.005) {
    float tRay = dot(pos - uLocalRayOrigin, uLocalRayDir);
    vec3 closest = uLocalRayOrigin + uLocalRayDir * tRay;
    vec3 perp = pos - closest;
    float d2 = dot(perp, perp);
    float infl = exp(-d2 / 0.11) * uPointerActive;
    vec3 perpN = normalize(perp + vec3(1e-4));
    vec3 swirlDir = normalize(cross(uLocalRayDir, perpN) + vec3(1e-4));
    targetVel += (perpN * 0.58 + swirlDir * 0.82) * infl * 0.85;
  }

  // Interactive 3D Click/Tap Bioluminescent Ripple Impulse
  if (uRippleAge >= 0.0 && uRippleAge < 2.2) {
    vec3 toP = pos - uLocalRippleCenter;
    float distR = length(toP);
    float waveR = uRippleAge * 1.65;
    float ring = exp(-pow((distR - waveR) / 0.17, 2.0)) * (1.0 - smoothstep(0.85, 2.1, uRippleAge));
    targetVel += normalize(toP + vec3(1e-4)) * (ring * 0.85);
  }

  float damp = exp(-dt * (role == 2 ? 7.5 : 5.2));
  vec3 newVel = mix(targetVel, prevVel, damp);
  float spd = length(newVel);
  if (spd > 5.5) {
    newVel = (newVel / spd) * 5.5;
    spd = 5.5;
  }

  fragColor = vec4(newVel, spd);
}
`;

export const simPosFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uRestTex;
uniform sampler2D uSeedTex;

uniform float uTime;
uniform float uDt;
uniform float uCoalesce;
uniform float uBreath;
uniform vec2 uBeatOrigins;
uniform vec2 uBeatGains;

uniform vec3 uLocalRayOrigin;
uniform vec3 uLocalRayDir;
uniform float uPointerActive;
uniform vec3 uLocalRippleCenter;
uniform float uRippleAge;

out vec4 fragColor;

${SHARED_HEART_GLSL}

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 posState = texelFetch(uPosTex, ij, 0);
  vec4 velState = texelFetch(uVelTex, ij, 0);
  vec4 restInfo = texelFetch(uRestTex, ij, 0);
  vec4 seedInfo = texelFetch(uSeedTex, ij, 0);

  vec3 pos = posState.xyz;
  float prevLife = posState.w;
  vec3 vel = velState.xyz;
  vec3 restPos = restInfo.xyz;
  int role = int(restInfo.w + 0.5);

  float seedPhase = seedInfo.x;
  float scaleOrRad = seedInfo.y;
  float speedSeed = seedInfo.z;

  float dt = clamp(uDt, 0.001, 0.05);
  float lifeRate = (role == 3) ? (0.115 + 0.045 * speedSeed) : (0.085 + 0.055 * speedSeed);
  float nextLifeRaw = prevLife + dt * lifeRate;
  bool wrapped = nextLifeRaw >= 1.0;
  float nextLife = fract(nextLifeRaw);

  vec3 nextPos = pos + vel * dt;

  float stagger = seedPhase * 0.42;
  float arrival = smoothstep(stagger, min(1.0, stagger + 0.58), uCoalesce);

  if (role == 0 || role == 1) {
    if (wrapped && arrival > 0.95) {
      nextPos = restPos;
    }

    // Soft elastic compliance so cursor wakes & ripples displace shell up to +-0.09 before healing
    float compliance = 0.0;
    if (uPointerActive > 0.005) {
      float tRay = dot(nextPos - uLocalRayOrigin, uLocalRayDir);
      vec3 perp = nextPos - (uLocalRayOrigin + uLocalRayDir * tRay);
      compliance = max(compliance, exp(-dot(perp, perp) / 0.11) * uPointerActive * 0.72);
    }
    if (uRippleAge >= 0.0 && uRippleAge < 2.2) {
      float distR = length(nextPos - uLocalRippleCenter);
      float ring = exp(-pow((distR - uRippleAge * 1.65) / 0.17, 2.0)) * (1.0 - smoothstep(0.85, 2.1, uRippleAge));
      compliance = max(compliance, ring * 0.85);
    }

    float localBeat = evalHeartWave(nextPos, uTime, uBeatOrigins, uBeatGains);
    float targetScale = scaleOrRad * (1.0 + localBeat * 0.068 + uBreath * 0.014);

    vec3 outN;
    vec3 projected = projectWorldToShell(nextPos, targetScale, outN);
    float snapWeight = smoothstep(0.35, 1.0, arrival) * (1.0 - compliance * 0.82);
    nextPos = mix(nextPos, projected, clamp(snapWeight * 0.65, 0.0, 1.0));
  } else if (role == 3) {
    if (wrapped && arrival > 0.92) {
      nextPos = restPos;
    }
  } else if (role == 2) {
    // Keep core particles gently tethered inside inner chamber
    vec3 rel = nextPos - vec3(0.0, 0.05, 0.0);
    if (length(rel) > 0.42) {
      nextPos = mix(nextPos, restPos, 0.35);
    }
  }

  fragColor = vec4(nextPos, nextLife);
}
`;

export const heartParticleVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
in vec4 aRef;  // xy: sim texel coords, z: role, w: seedPhase
in vec2 aAux;  // x: scaleOrRad, y: colorTempSeed

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform int uGpuSimEnabled;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform vec2 uViewport;
uniform float uFocalPx;
uniform float uFocusDist;
uniform float uDpr;
uniform float uDistanceSizeComp;
uniform float uDensityComp;

uniform float uTime;
uniform float uCoreAwaken;
uniform float uCoalesce;
uniform float uBreath;
uniform float uCoreIgnition;
uniform vec2 uBeatOrigins;
uniform vec2 uBeatGains;
uniform vec2 uHeartRot; // x: yaw, y: pitch
uniform float uBobY;

uniform vec3 uLocalRayOrigin;
uniform vec3 uLocalRayDir;
uniform float uPointerActive;
uniform vec3 uLocalRippleCenter;
uniform float uRippleAge;

out vec3 vColor;
out vec2 vDir;
out float vStretch;
out float vSoft;

${SHARED_HEART_GLSL}

// 7-Tone Romantic Bioluminescent Palette (hue-pure Bordeaux -> Scarlet -> Damask Rose -> Blush -> Pearl)
vec3 romanticSpectrum(float heat, float amethystMix) {
  float h = clamp(heat, 0.0, 1.45);
  vec3 cBordeaux   = vec3(0.24, 0.012, 0.048);
  vec3 cCrimson    = vec3(0.76, 0.035, 0.120);
  vec3 cDamaskRose = vec3(0.98, 0.130, 0.330);
  vec3 cBlushSilk  = vec3(1.00, 0.450, 0.620);
  vec3 cPearlWhite = vec3(1.00, 0.880, 0.920);
  vec3 cAmethyst   = vec3(0.32, 0.065, 0.380);

  vec3 col = mix(cBordeaux, cCrimson, smoothstep(0.0, 0.36, h));
  col = mix(col, cDamaskRose, smoothstep(0.32, 0.74, h));
  col = mix(col, cBlushSilk, smoothstep(0.72, 1.08, h));
  col = mix(col, cPearlWhite, smoothstep(1.04, 1.42, h));
  col = mix(col, cAmethyst, clamp(amethystMix, 0.0, 0.85));
  return col;
}

void main() {
  int role = int(aRef.z + 0.5);
  float seedPhase = aRef.w;
  float scaleOrRad = aAux.x;
  float tempSeed = aAux.y;

  vec3 localPos = position;
  vec3 localVel = vec3(0.0);
  float life = fract(uTime * 0.1 + seedPhase);

  if (uGpuSimEnabled == 1) {
    ivec2 ij = ivec2(aRef.xy + 0.5);
    vec4 pTex = texelFetch(uPosTex, ij, 0);
    vec4 vTex = texelFetch(uVelTex, ij, 0);
    localPos = pTex.xyz;
    life = pTex.w;
    localVel = vTex.xyz;
  } else {
    float beatFb = evalHeartWave(localPos, uTime, uBeatOrigins, uBeatGains);
    localPos *= 1.0 + beatFb * 0.065 + uBreath * 0.014;
    localPos += curlNoise3D(localPos * 1.5, uTime * 0.35 + seedPhase * 6.28) * 0.04;
  }

  float localBeat = evalHeartWave(localPos, uTime, uBeatOrigins, uBeatGains);
  mat3 heartMat = rotX(uHeartRot.y) * rotY(uHeartRot.x);

  vec3 worldPos = heartMat * localPos + vec3(0.0, uBobY, 0.0);
  vec3 worldVel = heartMat * localVel;
  vec3 localNormal = (role == 2)
    ? normalize(localPos - vec3(0.0, 0.05, 0.0) + vec3(1e-4))
    : heartWorldNormal(localPos, scaleOrRad);
  vec3 worldNormal = normalize(heartMat * localNormal);

  vec3 viewDir = normalize(uCamPos - worldPos);
  float rim = clamp(1.0 - abs(dot(worldNormal, viewDir)), 0.0, 1.0);
  float fresnelSoft = pow(rim, 1.55);
  float fresnelRim  = pow(rim, 3.0);
  float fresnelEdge = pow(rim, 5.4);

  // Electrical conduction wave: inner spark sweeps core -> apex right before S1, then systolic flush apex -> crown
  float distCore = length(localPos - vec3(0.0, 0.05, 0.0));
  float apexSpark = uCoreIgnition * exp(-pow((localPos.y + 0.45) * 1.6, 2.0)) * 0.45;

  float energy = 0.0;
  float heat = 0.32;
  float amethystMix = 0.0;
  float basePx = 1.9;
  float dofMult = 0.16;

  float stagger = seedPhase * 0.42;
  float arrival = smoothstep(stagger, min(1.0, stagger + 0.58), uCoalesce);

  if (role == 0) {
    // Outer Myocardial Silk Epidermis: rich flowing crimson-rose surface + restrained luminous rim
    float lifeFade = 0.38 + 0.62 * sin(life * PI);
    float pulseBoost = 1.0 + max(0.0, localBeat) * 0.52;
    float sheen = 0.82 + 0.18 * sin(uTime * (1.7 + tempSeed * 1.8) + seedPhase * 12.0);
    energy = (0.048 + 0.24 * fresnelSoft + 0.34 * fresnelRim + 0.24 * fresnelEdge)
           * lifeFade * sheen * pulseBoost * (0.28 + 0.72 * arrival);
    heat = 0.16 + 0.28 * fresnelSoft + 0.26 * fresnelRim + 0.18 * fresnelEdge + max(0.0, localBeat) * 0.14 + apexSpark * 0.26;
    basePx = 1.85 + 1.35 * pow(tempSeed, 1.8) + 0.45 * fresnelEdge;
    dofMult = 0.14;
  } else if (role == 1) {
    // Inner Endocardial Double-Heart Chamber
    float chamberDepth = smoothstep(0.54, 0.85, scaleOrRad);
    float pulseBoost = 1.0 + max(0.0, localBeat) * 0.55 + uCoreIgnition * 0.38;
    energy = (0.016 + 0.15 * fresnelSoft + 0.28 * fresnelRim) * (0.55 + 0.45 * chamberDepth) * pulseBoost * (0.22 + 0.78 * arrival);
    heat = 0.10 + 0.28 * chamberDepth + 0.24 * fresnelRim + uCoreIgnition * 0.26;
    amethystMix = (1.0 - chamberDepth) * 0.22;
    basePx = 1.85 + 1.35 * tempSeed;
    dofMult = 0.24;
  } else if (role == 2) {
    // Incandescent Inner Pacemaker Core: intimate ember at rest, pearl-rose spark before S1
    float radialCore = 1.0 - smoothstep(0.03, 0.31, scaleOrRad);
    float spark = pow(uCoreIgnition, 1.65);
    float breatheCore = 0.50 + 0.50 * (uBreath * 0.5 + 0.5);
    energy = uCoreAwaken * (0.009 + 0.036 * breatheCore + 0.24 * spark) * (0.30 + 0.70 * radialCore);
    heat = 0.28 + 0.32 * radialCore + 0.62 * spark;
    basePx = 1.65 + 1.75 * radialCore + 1.15 * spark;
    dofMult = 0.22;
  } else {
    // Role 3: Detaching & Magnetically Homing Soul Particles (delicate amethyst-rose wisps)
    float phaseFade = sin(life * PI);
    float outwardCool = smoothstep(0.15, 0.62, life) * (1.0 - smoothstep(0.70, 0.98, life));
    energy = (0.038 + 0.16 * fresnelSoft + 0.18 * (1.0 - outwardCool)) * phaseFade * (0.85 + 0.42 * max(0.0, localBeat)) * arrival;
    heat = mix(0.54, 0.14, outwardCool) + tempSeed * 0.18;
    amethystMix = outwardCool * 0.68;
    basePx = 1.45 + 1.35 * pow(tempSeed, 1.6);
    dofMult = 0.48;
  }

  // Genesis emergence mask (only Role 2 glows before Beat #1 at t = 0.75s)
  if (role != 2) {
    energy *= smoothstep(0.68, 1.15, uTime);
  }

  // Interactive cursor ray illumination & ripple luminescence
  if (uPointerActive > 0.005) {
    float tRay = dot(localPos - uLocalRayOrigin, uLocalRayDir);
    vec3 perp = localPos - (uLocalRayOrigin + uLocalRayDir * tRay);
    float hoverInfl = exp(-dot(perp, perp) / 0.10) * uPointerActive;
    energy *= 1.0 + hoverInfl * 0.75;
    heat += hoverInfl * 0.38;
  }
  if (uRippleAge >= 0.0 && uRippleAge < 2.2) {
    float distR = length(localPos - uLocalRippleCenter);
    float ring = exp(-pow((distR - uRippleAge * 1.65) / 0.17, 2.0)) * (1.0 - smoothstep(0.85, 2.1, uRippleAge));
    energy *= 1.0 + ring * 1.35;
    heat += ring * 0.48;
  }

  vec4 clipPos = uViewProj * vec4(worldPos, 1.0);
  gl_Position = clipPos;

  float camDist = length(uCamPos - worldPos);
  if (clipPos.w <= 0.05 || energy <= 1e-5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    vDir = vec2(1.0, 0.0);
    vStretch = 1.0;
    vSoft = 0.0;
    return;
  }

  // Project live 3D velocity vector into screen space for anisotropic silk micro-filaments
  vec4 clipVel = uViewProj * vec4(worldPos + worldVel * 0.045, 1.0);
  vec2 ndc0 = clipPos.xy / clipPos.w;
  vec2 ndc1 = clipVel.xy / max(0.05, clipVel.w);
  vec2 deltaPx = (ndc1 - ndc0) * uViewport * 0.5;
  float screenSpeed = length(deltaPx);
  vDir = screenSpeed > 1e-3 ? (deltaPx / screenSpeed) : vec2(1.0, 0.0);
  vStretch = clamp(1.0 + screenSpeed * 0.14, 1.0, 2.35);

  float perspScale = uFocusDist / max(0.5, camDist);
  float idealPx = basePx * uDpr * uDistanceSizeComp * perspScale;
  float cocPx = abs(camDist - uFocusDist) * (uFocalPx * 0.0018) * dofMult;
  float blurredPx = sqrt(idealPx * idealPx + cocPx * cocPx);

  float minPx = 1.35 * uDpr;
  float finalRadiusPx = clamp(blurredPx, minPx, 36.0 * uDpr);

  float areaRatio = idealPx / max(1e-3, finalRadiusPx);
  float areaConservation = pow(areaRatio, 1.45) / sqrt(vStretch);

  gl_PointSize = clamp(finalRadiusPx * vStretch, minPx, 58.0 * uDpr);
  vSoft = clamp(cocPx / max(1.0, finalRadiusPx), 0.0, 1.0);
  vColor = romanticSpectrum(heat, amethystMix) * (energy * areaConservation * uDensityComp);
}
`;

export const heartParticleFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 vColor;
in vec2 vDir;
in float vStretch;
in float vSoft;

out vec4 fragColor;

void main() {
  // Orient uv to match screen-space NDC (+Y up)
  vec2 uv = vec2(gl_PointCoord.x * 2.0 - 1.0, 1.0 - gl_PointCoord.y * 2.0);

  // Rotate into particle velocity frame
  vec2 dir = vDir;
  vec2 perp = vec2(-dir.y, dir.x);

  // Scale uv so minor axis fits snugly inside [-1, 1] and major axis stretches cleanly without quad clipping
  float along = dot(uv, dir);
  float across = dot(uv, perp) * vStretch;

  float r2 = along * along + across * across;
  if (r2 > 1.0) discard;

  float sharpOrb = exp(-r2 * 4.5) * (1.0 - r2);
  float softBokeh = smoothstep(1.0, 0.14, r2) * (0.76 + 0.24 * smoothstep(0.25, 0.80, r2));
  float mask = mix(sharpOrb, softBokeh, vSoft);

  fragColor = vec4(vColor * mask, 1.0);
}
`;

export const backdropVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.999, 1.0);
}
`;

export const backdropFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec2 vUv;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBreath;
uniform float uPulse;
uniform float uCoreAwaken;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * noise2(p);
    p = p * 2.03 + vec2(17.1, 31.4);
    amp *= 0.5;
  }
  return v;
}

void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float r = length(p);

  // Slow-breathing nocturnal FBM nebula mist
  vec2 drift = vec2(uTime * 0.012, -uTime * 0.009);
  float mistA = fbm(p * 1.45 + drift);
  float mistB = fbm(p * 2.30 - drift * 1.3 + vec2(4.2, 1.7));

  vec3 obsidian = vec3(0.0020, 0.0006, 0.0032);
  vec3 plumMist = vec3(0.013, 0.0026, 0.018) * smoothstep(0.32, 0.85, mistA) * exp(-r * 0.78);
  vec3 wineAura = vec3(0.026, 0.0022, 0.009) * smoothstep(0.28, 0.82, mistB) * exp(-r * 1.22);

  float coreRadius = 0.44 + uBreath * 0.03 + max(0.0, uPulse) * 0.06;
  float radialHeart = exp(-(r * r) / max(0.04, coreRadius * coreRadius));
  vec3 centerGlow = vec3(0.030, 0.003, 0.010) * radialHeart * (0.35 + 0.65 * uCoreAwaken) * (0.75 + 0.42 * max(0.0, uPulse));

  fragColor = vec4(obsidian + plumMist + wineAura + centerGlow, 1.0);
}
`;

export const volumetricAuraVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
uniform mat4 uViewProj;
uniform vec3 uHeartCenter;

out vec3 vWorldPos;
out vec3 vHeartCenter;

void main() {
  vWorldPos = position + uHeartCenter;
  vHeartCenter = uHeartCenter;
  gl_Position = uViewProj * vec4(vWorldPos, 1.0);
}
`;

export const volumetricAuraFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vHeartCenter;

uniform vec3 uCamPos;
uniform float uCoreAwaken;
uniform float uBreath;
uniform float uPulse;
uniform float uCoreIgnition;
uniform float uS1Age;
uniform float uS2Age;

out vec4 fragColor;

void main() {
  vec3 ro = uCamPos - vHeartCenter;
  vec3 rd = normalize(vWorldPos - vHeartCenter - ro);

  // Closest distance from view ray to heart center
  float tClosest = max(0.0, -dot(ro, rd));
  vec3 pClosest = ro + rd * tClosest;
  float d = length(vec3(pClosest.x * 0.92, pClosest.y * 0.96, pClosest.z * 1.15));

  // Sub-surface luminous aura
  float innerGlow = exp(-(d * d) / (0.14 + 0.04 * uCoreIgnition)) * (0.045 + 0.08 * uCoreIgnition);
  float bodyAura = exp(-(d * d) / (0.58 + 0.08 * max(0.0, uPulse))) * (0.038 + 0.025 * max(0.0, uPulse) + 0.008 * uBreath);

  // Gossamer Systolic & Diastolic Whisper Shockwave Veils (pure, restrained, zero hard rings)
  float veil = 0.0;
  if (uS1Age >= 0.0 && uS1Age < 0.95) {
    float rWave = 0.68 + uS1Age * 1.15;
    float env = sin(clamp(uS1Age / 0.95, 0.0, 1.0) * 3.14159265) * (1.0 - uS1Age * 0.65);
    veil += exp(-pow((d - rWave) / 0.14, 2.0)) * env * 0.032;
  }
  if (uS2Age >= 0.0 && uS2Age < 0.72) {
    float rWave2 = 0.62 + uS2Age * 0.95;
    float env2 = sin(clamp(uS2Age / 0.72, 0.0, 1.0) * 3.14159265) * (1.0 - uS2Age * 0.75);
    veil += exp(-pow((d - rWave2) / 0.12, 2.0)) * env2 * 0.018;
  }

  vec3 col = vec3(0.85, 0.07, 0.24) * bodyAura
           + vec3(1.00, 0.56, 0.72) * innerGlow
           + vec3(0.78, 0.14, 0.42) * veil;

  fragColor = vec4(col * uCoreAwaken, 1.0);
}
`;

export const ambientDustVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
in vec4 aDustSeed;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uFocalPx;
uniform float uFocusDist;
uniform float uDpr;
uniform float uDistanceSizeComp;

uniform float uTime;
uniform float uIntro;
uniform float uPulse;
uniform vec2 uParallax;

out vec3 vColor;
out float vSoft;

void main() {
  float s1 = aDustSeed.x;
  float s2 = aDustSeed.y;
  float s3 = aDustSeed.z;
  float s4 = aDustSeed.w;

  vec3 p = position;
  p.x += sin(uTime * (0.11 + 0.09 * s1) + s2 * 6.283) * 0.22 + uParallax.x * (0.18 + 0.12 * s3);
  p.y += mod(uTime * (0.025 + 0.03 * s2) + s3 * 6.8, 6.8) - 3.4 + uParallax.y * (0.14 + 0.10 * s4);
  p.z += cos(uTime * (0.10 + 0.08 * s3) + s1 * 6.283) * 0.18;

  // Clear immediate heart silhouette zone so background motes remain deep atmospheric context
  float clearMask = smoothstep(1.45, 2.25, length(p));
  float twinkle = 0.52 + 0.48 * sin(uTime * (0.85 + s1 * 1.45) + s2 * 10.0);
  float pulseSympathy = 1.0 + max(0.0, uPulse) * 0.34;

  vec4 clipPos = uViewProj * vec4(p, 1.0);
  gl_Position = clipPos;

  float camDist = length(uCamPos - p);
  if (clipPos.w <= 0.05 || clearMask <= 0.005) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    vSoft = 0.0;
    return;
  }

  float idealPx = (1.6 + 2.3 * pow(s1, 2.1)) * uDpr * uDistanceSizeComp * (uFocusDist / max(0.5, camDist));
  float cocPx = abs(camDist - uFocusDist) * (uFocalPx * 0.0020);
  float finalPx = clamp(sqrt(idealPx * idealPx + cocPx * cocPx), 1.4 * uDpr, 38.0 * uDpr);

  float areaRatio = idealPx / max(1e-3, finalPx);
  float areaConservation = pow(areaRatio, 1.45);

  // Exponential atmospheric depth fog shifting far motes toward twilight amethyst
  float depthFog = exp(-max(0.0, camDist - uFocusDist) * 0.16);
  vec3 nearDust = vec3(0.76, 0.10, 0.28);
  vec3 farAmethyst = vec3(0.28, 0.07, 0.36);
  vec3 dustHue = mix(farAmethyst, nearDust, depthFog * (0.35 + 0.65 * s4));

  float energy = (0.16 + 0.28 * pow(s2, 1.9)) * clearMask * twinkle * pulseSympathy * smoothstep(0.15, 0.95, uIntro);

  gl_PointSize = finalPx;
  vSoft = clamp(cocPx / max(1.0, finalPx), 0.0, 1.0);
  vColor = dustHue * (energy * areaConservation);
}
`;

export const ambientDustFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 vColor;
in float vSoft;
out vec4 fragColor;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;

  float sharpOrb = exp(-r2 * 4.5) * (1.0 - r2);
  float softBokeh = smoothstep(1.0, 0.16, r2) * (0.76 + 0.24 * smoothstep(0.25, 0.80, r2));
  float mask = mix(sharpOrb, softBokeh, vSoft);

  fragColor = vec4(vColor * mask, 1.0);
}
`;
