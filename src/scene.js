import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { BEAT, CAMERA, HEART } from './config.js';
import { clamp, sampleBeat, smoothstep } from './heartbeat.js';
import { ARC_SAMPLES } from './heartMath.js';
import {
  buildArcTexture,
  buildCoreGeometry,
  buildDustGeometry,
  buildFlowGeometry,
  buildMembraneGeometry,
  buildMoteGeometry,
  buildShockGeometry,
  updateDustPositions,
} from './heartGeometry.js';
import { createHeartAudio } from './audio.js';
import {
  DEGRADE_STEPS,
  detectQuality,
  getPreset,
  readOptions,
} from './quality.js';

import membraneVert from './shaders/membrane.vert.glsl?raw';
import membraneFrag from './shaders/membrane.frag.glsl?raw';
import flowVert from './shaders/flow.vert.glsl?raw';
import flowFrag from './shaders/flow.frag.glsl?raw';
import coreVert from './shaders/core.vert.glsl?raw';
import simpleVert from './shaders/simple.vert.glsl?raw';
import coreGlowFrag from './shaders/coreGlow.frag.glsl?raw';
import shockVert from './shaders/shock.vert.glsl?raw';
import dustVert from './shaders/dust.vert.glsl?raw';
import dustFrag from './shaders/dust.frag.glsl?raw';
import motesVert from './shaders/motes.vert.glsl?raw';
import backgroundVert from './shaders/background.vert.glsl?raw';
import backgroundFrag from './shaders/background.frag.glsl?raw';
import gradeVert from './shaders/grade.vert.glsl?raw';
import gradeFrag from './shaders/grade.frag.glsl?raw';

const tmpNdc = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpHit = new THREE.Vector3();

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function computeFit(width, height) {
  const aspect = width / height;
  const fovRad = THREE.MathUtils.degToRad(CAMERA.fov);
  const portrait = aspect < 0.82;
  const widthFrac = portrait ? (aspect < 0.68 ? 0.9 : 0.84) : 0.64;
  const heightFrac = 0.83;
  const visH = Math.max(
    HEART.height / heightFrac,
    HEART.width / (widthFrac * aspect),
  );
  const z = visH / (2 * Math.tan(fovRad / 2));
  const targetY = portrait ? -visH * 0.018 : 0;

  return {
    width,
    height,
    aspect,
    fovRad,
    portrait,
    widthFrac: HEART.width / (visH * aspect),
    heightFrac: HEART.height / visH,
    visH,
    z,
    targetY,
    heartUvY: 0.5 - targetY / visH,
    heartRadius: HEART.width / (2 * visH),
  };
}

function makePointsMaterial(vertexShader, fragmentShader, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function makePoints(geometry, material, renderOrder, parent) {
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = renderOrder;
  parent.add(points);
  return points;
}

export function createHeartExperience(container) {
  const options = readOptions();
  const tierName = detectQuality(options.forcedQuality);
  const tier = getPreset(tierName);
  const adaptive = options.adaptive;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    depth: true,
    powerPreference: 'high-performance',
  });

  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  container.appendChild(canvas);
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.location.reload();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    CAMERA.fov,
    1,
    CAMERA.near,
    CAMERA.far,
  );
  const heart = new THREE.Group();
  scene.add(heart);

  const arcTexture = buildArcTexture();

  const U = {
    time: { value: 0 },
    beat: { value: 0 },
    wave1: { value: -1 },
    wave2: { value: -1 },
    intro: { value: 0 },
    projScale: { value: 1 },
    touch: { value: new THREE.Vector3(0, 0, 0) },
    spread: { value: 1 },
    shock1: { value: -1 },
    shock2: { value: -1 },
    shockOn: { value: 0 },
    coreLevel: { value: 0 },
    arc: { value: arcTexture },
    arcSamples: { value: ARC_SAMPLES },
  };

  const bgReveal = { value: 0 };
  const dustReveal = { value: 0 };
  const motesReveal = { value: 0 };
  const coreReveal = { value: 0 };

  const bgUniforms = {
    uTime: U.time,
    uBeat: U.beat,
    uReveal: bgReveal,
    uCoreReveal: coreReveal,
    uAspect: { value: 1 },
    uHeartRadius: { value: 0.5 },
    uHeartUv: { value: new THREE.Vector2(0.5, 0.5) },
  };
  const background = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: bgUniforms,
      vertexShader: backgroundVert,
      fragmentShader: backgroundFrag,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  background.frustumCulled = false;
  background.renderOrder = -1000;
  scene.add(background);

  const coreGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.72, 2.72),
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: U.time,
        uBeat: U.beat,
        uCoreLevel: U.coreLevel,
      },
      vertexShader: simpleVert,
      fragmentShader: coreGlowFrag,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  const innerFrame = new THREE.Matrix4()
    .makeTranslation(HEART.center[0] + 0.02, HEART.center[1] + 0.055, 0)
    .multiply(new THREE.Matrix4().makeRotationZ(-0.045))
    .multiply(new THREE.Matrix4().makeRotationY(0.27))
    .multiply(new THREE.Matrix4().makeScale(0.55, 0.55, 0.55));
  coreGlow.matrixAutoUpdate = false;
  coreGlow.matrix.copy(innerFrame);
  coreGlow.matrixWorldNeedsUpdate = true;
  coreGlow.renderOrder = -20;
  heart.add(coreGlow);

  const dustGeometry = buildDustGeometry(tier.dust);
  const dustMaterial = makePointsMaterial(dustVert, dustFrag, {
    uTime: U.time,
    uBeat: U.beat,
    uReveal: dustReveal,
    uProjScale: U.projScale,
    uPointSize: { value: 0.0075 },
    uRefZ: { value: CAMERA.referenceZ },
  });
  const dust = makePoints(dustGeometry, dustMaterial, -10, scene);

  const moteGeometry = buildMoteGeometry(tier.motes);
  const moteMaterial = makePointsMaterial(motesVert, flowFrag, {
    uTime: U.time,
    uBeat: U.beat,
    uReveal: motesReveal,
    uProjScale: U.projScale,
    uPointSize: { value: 0.0135 },
    uOrbitScale: { value: 1 },
    uRefZ: { value: CAMERA.referenceZ },
  });
  const motes = makePoints(moteGeometry, moteMaterial, -5, scene);

  const membraneGeometry = buildMembraneGeometry(tier.membrane);
  const membraneMaterial = makePointsMaterial(membraneVert, membraneFrag, {
    uTime: U.time,
    uBeat: U.beat,
    uWaveAge1: U.wave1,
    uWaveAge2: U.wave2,
    uIntro: U.intro,
    uProjScale: U.projScale,
    uPointSize: { value: 0.0105 },
    uTouch: U.touch,
  });
  const membrane = makePoints(membraneGeometry, membraneMaterial, 0, heart);

  const flowGeometry = buildFlowGeometry(tier.flow);
  const flowMaterial = makePointsMaterial(flowVert, flowFrag, {
    uTime: U.time,
    uBeat: U.beat,
    uWaveAge1: U.wave1,
    uWaveAge2: U.wave2,
    uIntro: U.intro,
    uProjScale: U.projScale,
    uPointSize: { value: 0.0112 },
    uTouch: U.touch,
    uArc: U.arc,
    uArcSamples: U.arcSamples,
  });
  const flow = makePoints(flowGeometry, flowMaterial, 1, heart);

  const coreGeometry = buildCoreGeometry(tier.core);
  const coreMaterial = makePointsMaterial(coreVert, flowFrag, {
    uTime: U.time,
    uBeat: U.beat,
    uIntro: U.intro,
    uCoreLevel: U.coreLevel,
    uProjScale: U.projScale,
    uPointSize: { value: 0.016 },
  });
  const core = makePoints(coreGeometry, coreMaterial, 2, heart);

  const shockGeometry = buildShockGeometry(tier.shock);
  const shockMaterial = makePointsMaterial(shockVert, membraneFrag, {
    uBeat: U.beat,
    uShockAge1: U.shock1,
    uShockAge2: U.shock2,
    uShockOn: U.shockOn,
    uSpread: U.spread,
    uProjScale: U.projScale,
    uPointSize: { value: 0.0115 },
    uArc: U.arc,
    uArcSamples: U.arcSamples,
  });
  const shock = makePoints(shockGeometry, shockMaterial, 3, heart);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    tier.bloomStrength,
    tier.bloomRadius,
    tier.bloomThreshold,
  );
  composer.addPass(bloomPass);

  const gradePass = new ShaderPass({
    name: 'HeartGradeShader',
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uAspect: { value: 1 },
    },
    vertexShader: gradeVert,
    fragmentShader: gradeFrag,
  });
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());

  const audio = createHeartAudio();

  let fit = computeFit(1, 1);
  let pixelRatio = 1;
  let lastWidth = 0;
  let lastHeight = 0;
  let qualityLevel = 0;
  let raf = 0;
  let startPerf = 0;
  let lastFramePerf = 0;
  let elapsed = 0;
  let running = false;
  let disposed = false;
  let frozenElapsed = null;

  const pointer = {
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    held: false,
    pointerId: null,
  };
  let touchStrength = 0;

  const perf = {
    fps: 0,
    frames: 0,
    windowStart: 0,
    slowStreak: 0,
    lastMeasuredAt: 0,
  };

  const gl = renderer.getContext();
  let gpuName = 'unknown';
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  if (debugInfo) {
    gpuName = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
  }

  const counts = {
    membrane: tier.membrane,
    flow: tier.flow,
    core: tier.core,
    shock: tier.shock,
    dust: tier.dust,
    motes: tier.motes,
  };

  function computePixelRatio(nextFit) {
    const step = DEGRADE_STEPS[qualityLevel];
    const dpr = window.devicePixelRatio || 1;
    const raw = Math.min(
      dpr,
      tier.dprCap,
      Math.sqrt(tier.maxPixels / (nextFit.width * nextFit.height)),
    );
    return Math.max(0.6, raw * step.renderScale);
  }

  function applyDrawRanges() {
    const fraction = adaptive ? DEGRADE_STEPS[qualityLevel].fraction : 1;
    const setRange = (points, count, extra = 1) => {
      points.geometry.setDrawRange(
        0,
        Math.max(1, Math.floor(count * fraction * extra)),
      );
    };

    setRange(membrane, counts.membrane);
    setRange(flow, counts.flow);
    setRange(core, counts.core);
    setRange(shock, counts.shock);
    setRange(dust, counts.dust, 0.9 + 0.1 * fraction);
    setRange(motes, counts.motes);
  }

  function applySize(force = false) {
    const width = Math.max(1, Math.round(container.clientWidth || window.innerWidth));
    const height = Math.max(1, Math.round(container.clientHeight || window.innerHeight));

    if (!force && width === lastWidth && height === lastHeight) return;

    lastWidth = width;
    lastHeight = height;
    fit = computeFit(width, height);
    pixelRatio = computePixelRatio(fit);

    camera.aspect = fit.aspect;
    camera.fov = CAMERA.fov;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);

    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);

    U.projScale.value =
      (height * pixelRatio) / (2 * Math.tan(fit.fovRad / 2));
    U.spread.value = fit.portrait ? 0.55 : 1.0;

    bgUniforms.uAspect.value = fit.aspect;
    bgUniforms.uHeartRadius.value = fit.heartRadius;
    bgUniforms.uHeartUv.value.set(0.5, fit.heartUvY);

    updateDustPositions(dustGeometry, counts.dust, fit);

    const distanceRatio = fit.z / CAMERA.referenceZ;
    const densityBoost = fit.portrait ? 1.1 : 1.0;

    dustMaterial.uniforms.uPointSize.value =
      0.0075 * distanceRatio * tier.pointScale;
    dustMaterial.uniforms.uRefZ.value = fit.z;

    moteMaterial.uniforms.uPointSize.value =
      0.0135 * distanceRatio * tier.pointScale * (fit.portrait ? 1.08 : 1.0);
    moteMaterial.uniforms.uOrbitScale.value =
      tier.orbitScale * (fit.portrait ? 0.58 : 1.0);
    moteMaterial.uniforms.uRefZ.value = fit.z;

    membraneMaterial.uniforms.uPointSize.value =
      0.0105 * tier.pointScale * densityBoost;
    flowMaterial.uniforms.uPointSize.value =
      0.0112 * tier.pointScale * densityBoost;
    coreMaterial.uniforms.uPointSize.value =
      0.016 * tier.pointScale * densityBoost;
    shockMaterial.uniforms.uPointSize.value =
      0.0115 * tier.pointScale * densityBoost;

    gradePass.uniforms.uAspect.value = fit.aspect;
  }

  function requestResize() {
    if (disposed) return;
    requestAnimationFrame(() => applySize(false));
  }

  function releasePointer(event) {
    if (
      event &&
      pointer.pointerId !== null &&
      event.pointerId !== pointer.pointerId
    ) {
      return;
    }
    pointer.held = false;
    pointer.pointerId = null;

    if (event && event.pointerType === 'touch') {
      pointer.tx = 0;
      pointer.ty = 0;
    }
  }

  function handlePointerMove(event) {
    const rect = container.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) return;

    if (event.pointerType === 'touch' && !pointer.held) return;

    pointer.tx = clamp(((event.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    pointer.ty = clamp(-(((event.clientY - rect.top) / rect.height) * 2 - 1), -1, 1);
  }

  function handlePointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointer.held = true;
    pointer.pointerId = event.pointerId;
    handlePointerMove(event);
  }

  function handlePointerUp(event) {
    releasePointer(event);
  }

  function handlePointerLeave(event) {
    if (event.pointerType === 'mouse') {
      pointer.tx = 0;
      pointer.ty = 0;
    }
  }

  function handleBlur() {
    pointer.held = false;
    pointer.pointerId = null;
    pointer.tx = 0;
    pointer.ty = 0;
    touchStrength = 0;
  }

  container.addEventListener('pointermove', handlePointerMove, {
    passive: true,
  });
  window.addEventListener('pointerdown', handlePointerDown, { passive: true });
  window.addEventListener('pointerup', handlePointerUp, { passive: true });
  window.addEventListener('pointercancel', handlePointerUp, { passive: true });
  container.addEventListener('pointerleave', handlePointerLeave, {
    passive: true,
  });
  window.addEventListener('blur', handleBlur);
  window.addEventListener('resize', requestResize, { passive: true });
  window.addEventListener('orientationchange', requestResize, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', requestResize, {
      passive: true,
    });
  }
  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(requestResize);
    resizeObserver.observe(container);
  }

  function updatePointerUniform(dt) {
    const parallax = fit.portrait ? 0.5 : 1.0;
    pointer.x = damp(pointer.x, pointer.tx, 3.0, dt);
    pointer.y = damp(pointer.y, pointer.ty, 3.0, dt);

    const targetTouch = pointer.held ? 0.86 : 0;
    touchStrength = damp(
      touchStrength,
      targetTouch,
      targetTouch > touchStrength ? 13 : 2.8,
      dt,
    );

    if (touchStrength > 0.001) {
      tmpNdc.set(pointer.x, pointer.y, 0.5).unproject(camera);
      tmpDir.copy(tmpNdc).sub(camera.position).normalize();
      const distance = -camera.position.z / tmpDir.z;
      tmpHit.copy(camera.position).addScaledVector(tmpDir, distance);
      heart.worldToLocal(tmpHit);
      U.touch.value.set(tmpHit.x, tmpHit.y, touchStrength);
    } else {
      U.touch.value.set(0, 0, 0);
    }

    return parallax;
  }

  function updateCamera(elapsedNow, pulse, breath, introCam, parallax) {
    const beatPos = Math.max(pulse, 0);
    const idleX = Math.sin(elapsedNow * 0.07) * 0.085 * parallax;
    const idleY = Math.sin(elapsedNow * 0.09 + 1.3) * 0.05 * parallax;

    const targetX = pointer.x * 0.055 * parallax;
    const targetY = fit.targetY + pointer.y * 0.045 * parallax;

    camera.position.set(
      pointer.x * 0.32 * parallax + idleX,
      targetY + pointer.y * 0.07 * parallax + idleY + (breath - 0.5) * 0.03,
      fit.z * (1 + 0.38 * introCam) +
        Math.sin(elapsedNow * 0.12) * 0.09 -
        pulse * 0.055,
    );
    camera.lookAt(targetX, targetY, 0);

    const baseYaw = -0.16;
    heart.rotation.set(
      0.035 - pointer.y * 0.07 * parallax + Math.sin(elapsedNow * 0.17) * 0.018,
      baseYaw +
        pointer.x * 0.135 * parallax +
        Math.sin(elapsedNow * 0.13) * 0.04 +
        beatPos * 0.008,
      Math.sin(elapsedNow * 0.09 + 0.6) * 0.014,
    );
    heart.position.y = Math.sin(elapsedNow * 0.11) * 0.012;
  }

  function update(elapsedNow, dt) {
    const beat = sampleBeat(elapsedNow);
    const introRaw = clamp(
      (elapsedNow - BEAT.lead - BEAT.assembleDelay) / BEAT.assembleDuration,
      0,
      1,
    );
    const introCam =
      1 - smoothstep(0, BEAT.cameraSettle, elapsedNow);
    const revealBg = smoothstep(0.0, 1.05, elapsedNow);
    const revealCore = smoothstep(0.08, 0.46, elapsedNow);
    const revealDust = smoothstep(0.12, 1.55, elapsedNow);
    const revealMotes = smoothstep(0.45, 2.25, elapsedNow);
    const beatPos = Math.max(beat.pulse, 0);

    bgReveal.value = revealBg;
    dustReveal.value = revealDust;
    motesReveal.value = revealMotes;
    coreReveal.value = revealCore;

    U.time.value = elapsedNow;
    U.beat.value = beat.pulse;
    U.wave1.value = beat.wave1;
    U.wave2.value = beat.wave2;
    U.intro.value = introRaw;
    U.shock1.value = beat.shock1;
    U.shock2.value = beat.shock2;
    U.shockOn.value = smoothstep(0.6, 0.96, introRaw);
    U.coreLevel.value =
      revealCore * (0.09 + 0.17 * beatPos + 0.025 * beat.breath);

    const parallax = updatePointerUniform(dt);
    updateCamera(elapsedNow, beat.pulse, beat.breath, introCam, parallax);

    const step = DEGRADE_STEPS[qualityLevel];
    const bloomReveal = 0.18 + 0.82 * smoothstep(0.0, 1.0, elapsedNow);
    bloomPass.strength =
      tier.bloomStrength *
      step.bloomScale *
      bloomReveal *
      (1 + 0.2 * beatPos + 0.06 * beat.breath);

    gradePass.uniforms.uTime.value = elapsedNow;
    gradePass.uniforms.uBeat.value = beat.pulse;

    audio.update(elapsedNow);
  }

  function stepQuality() {
    if (!adaptive || qualityLevel >= DEGRADE_STEPS.length - 1) return;
    qualityLevel += 1;
    applySize(true);
    applyDrawRanges();
  }

  function monitorPerf(now) {
    if (perf.windowStart === 0) perf.windowStart = now;
    perf.frames += 1;

    const span = now - perf.windowStart;
    if (span < 2200) return;

    const fps = (perf.frames * 1000) / span;
    perf.fps = fps;
    perf.frames = 0;
    perf.windowStart = now;
    perf.lastMeasuredAt = elapsed;

    if (
      adaptive &&
      document.visibilityState === 'visible' &&
      elapsed > 4.5
    ) {
      if (fps < 45) {
        perf.slowStreak += 1;
        if (perf.slowStreak >= 2) {
          perf.slowStreak = 0;
          stepQuality();
        }
      } else if (fps > 54) {
        perf.slowStreak = 0;
      }
    }
  }

  function frame(now) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);

    if (startPerf === 0) {
      startPerf = now;
      lastFramePerf = now;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - lastFramePerf) / 1000));
    lastFramePerf = now;
    elapsed =
      frozenElapsed !== null ? frozenElapsed : (now - startPerf) / 1000;

    update(elapsed, dt);
    composer.render();
    monitorPerf(now);
  }

  function start() {
    if (running) return;
    running = true;
    applySize(true);
    applyDrawRanges();
    raf = requestAnimationFrame(frame);
  }

  function enableAudio() {
    audio.enable();
  }

  function setPageVisible(visible) {
    if (visible) {
      perf.windowStart = 0;
      perf.frames = 0;
      perf.slowStreak = 0;
      lastFramePerf = performance.now();
      startPerf = performance.now() - elapsed * 1000;
      audio.resync();
    }
  }

  function getDebugInfo() {
    const beat = sampleBeat(elapsed);
    const step = DEGRADE_STEPS[qualityLevel];

    return {
      elapsed,
      tier: tierName,
      adaptive,
      qualityLevel,
      measureFps: perf.fps,
      measuredAt: perf.lastMeasuredAt,
      pixelRatio,
      drawingBuffer: { width: canvas.width, height: canvas.height },
      fit: { ...fit },
      beat: {
        pulse: beat.pulse,
        cycleTime: beat.cycleTime,
        wave1: beat.wave1,
        wave2: beat.wave2,
        shock1: beat.shock1,
        shock2: beat.shock2,
      },
      bloom: {
        strength: bloomPass.strength,
        radius: bloomPass.radius,
        threshold: bloomPass.threshold,
      },
      drawRanges: {
        membrane: membrane.geometry.drawRange.count,
        flow: flow.geometry.drawRange.count,
        core: core.geometry.drawRange.count,
        shock: shock.geometry.drawRange.count,
        dust: dust.geometry.drawRange.count,
        motes: motes.geometry.drawRange.count,
      },
      counts,
      fraction: adaptive ? step.fraction : 1,
      touch: {
        strength: touchStrength,
        x: U.touch.value.x,
        y: U.touch.value.y,
      },
      pointer: { x: pointer.x, y: pointer.y, held: pointer.held },
      audio: audio.getState(),
      gpu: gpuName,
      renderer: {
        calls: renderer.info.render.calls,
        points: renderer.info.render.points,
        programs: renderer.info.programs ? renderer.info.programs.length : 0,
      },
      arcSamples: ARC_SAMPLES,
    };
  }

  function forceQuality(level) {
    if (!Number.isInteger(level)) return;
    qualityLevel = clamp(level, 0, DEGRADE_STEPS.length - 1);
    applySize(true);
    applyDrawRanges();
  }

  return {
    start,
    enableAudio,
    setPageVisible,
    forceQuality,
    debug: {
      get info() {
        return getDebugInfo();
      },
      freeze(time) {
        frozenElapsed = Math.max(0, Number(time) || 0);
        elapsed = frozenElapsed;
      },
      resume() {
        frozenElapsed = null;
        startPerf = performance.now() - elapsed * 1000;
        lastFramePerf = performance.now();
      },
    },
  };
}
