import './style.css';
import * as THREE from 'three';
import { createHeartWeave, HEART_SCALE, type HeartWeave } from './heart';
import {
  createFog,
  createDust,
  createMotes,
  createNucleus,
  createEcho,
  createBokeh,
  createCore,
  createShock,
  type FogSystem,
  type DustSystem,
  type MotesSystem,
  type EchoSystem,
  type BokehSystem,
  type CoreSystem,
  type ShockSystem,
} from './environment';
import { HeartAudio } from './audio';
import { Presence } from './input';
import { detectDevice } from './quality';
import { sampleBeat, assemblyAt, coreWake, smoothstep, clamp } from './heartbeat';
import { createPost, type PostSystem } from './post';

const FOV = 33;
const TAN_HALF = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const HEART_W = 2.08 * HEART_SCALE;
const HEART_H = 1.86 * HEART_SCALE;

interface DegradeStep {
  heart: number;
  motes: number;
  dust: number;
  bokeh: number;
  dpr: number;
}

const DEGRADE_STEPS: DegradeStep[] = [
  { heart: 0.8, motes: 0.88, dust: 0.9, bokeh: 0.9, dpr: 0.88 },
  { heart: 0.62, motes: 0.72, dust: 0.78, bokeh: 0.72, dpr: 0.9 },
  { heart: 0.46, motes: 0.52, dust: 0.6, bokeh: 0.5, dpr: 0.85 },
];

interface VesperState {
  version: string;
  fps: number;
  quality: string;
  degradeStep: number;
  dpr: number;
  width: number;
  height: number;
  aspect: number;
  baseDist: number;
  isMobile: boolean;
  software: boolean;
  reducedMotion: boolean;
  renderer: string;
  time: number;
  phase: number;
  beat: number;
  glow: number;
  assemble: number;
  core: number;
  particles: {
    heart: number;
    heartTotal: number;
    motes: number;
    motesTotal: number;
    nucleus: number;
    nucleusTotal: number;
    echo: number;
    echoTotal: number;
    dust: number;
    dustTotal: number;
    bokeh: number;
    bokehTotal: number;
  };
  audio: {
    state: string;
    active: boolean;
    s1: number;
    s2: number;
    latency: number;
    rms: number;
  };
  drawCalls: number;
  points: number;
}

declare global {
  interface Window {
    __vesper?: {
      version: string;
      getState: () => VesperState;
    };
  }
}

function showFallback(stage: HTMLElement, canvas: HTMLCanvasElement): void {
  canvas.style.display = 'none';
  if (stage.querySelector('.fallback')) return;
  const glow = document.createElement('div');
  glow.className = 'fallback';
  stage.appendChild(glow);
}

function fitDistance(aspect: number): number {
  let wFrac: number;
  let hFrac = 0.78;
  if (aspect < 0.82) {
    wFrac = aspect < 0.62 ? 0.88 : 0.82;
    hFrac = 0.62;
  } else if (aspect < 1.0) {
    wFrac = 0.8;
  } else {
    const k = smoothstep(1.0, 1.5, aspect);
    wFrac = 0.76 + (0.54 - 0.76) * k;
  }
  const dW = HEART_W / (wFrac * 2 * TAN_HALF * aspect);
  const dH = HEART_H / (hFrac * 2 * TAN_HALF);
  return Math.max(dW, dH);
}

function boot(): void {
  const stage = document.getElementById('stage');
  const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
  if (!stage || !canvas) return;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
  } catch {
    showFallback(stage, canvas);
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = true;
  renderer.setClearColor(0x020105, 1);

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    window.location.reload();
  });

  const profile = detectDevice(renderer);
  const preset = profile.preset;

  // ------------------------------------------------------------------
  // Scene graph
  // ------------------------------------------------------------------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 120);
  camera.position.set(0, 0.02, 8);

  const heartGroup = new THREE.Group();
  heartGroup.scale.setScalar(HEART_SCALE);
  scene.add(heartGroup);

  let heart: HeartWeave;
  let motes: MotesSystem;
  let nucleus: MotesSystem;
  let echo: EchoSystem;
  let dust: DustSystem;
  let bokeh: BokehSystem;
  let core: CoreSystem;
  let shock: ShockSystem;
  let fog: FogSystem;
  let post: PostSystem;

  try {
    heart = createHeartWeave(preset.heartCount);
    motes = createMotes(preset.motesCount);
    nucleus = createNucleus(preset.nucleusCount);
    echo = createEcho(preset.echoCount);
    dust = createDust(preset.dustCount);
    bokeh = createBokeh(preset.bokehCount);
    core = createCore();
    shock = createShock();
    fog = createFog(preset.fogOctaves);
    post = createPost(renderer, scene, camera, preset);
  } catch {
    showFallback(stage, canvas);
    return;
  }

  heartGroup.add(heart.points);
  heartGroup.add(motes.points);
  heartGroup.add(nucleus.points);
  heartGroup.add(echo.points);
  scene.add(fog.mesh);
  scene.add(shock.mesh);
  scene.add(bokeh.points);
  scene.add(dust.points);
  scene.add(core.mesh);

  // ------------------------------------------------------------------
  // Viewport, DPR, fitting
  // ------------------------------------------------------------------
  let viewW = 1;
  let viewH = 1;
  let aspect = 1;
  let baseDist = 7;
  let currentDpr = profile.dpr;
  let degradeStep = 0;
  let heartFrac = 1;
  let motesFrac = 1;
  let dustFrac = 1;
  let bokehFrac = 1;
  let snapCamera = true;

  const applyDrawRanges = (): void => {
    heart.geometry.setDrawRange(0, Math.max(1, Math.floor(heart.count * heartFrac)));
    motes.geometry.setDrawRange(0, Math.max(1, Math.floor(motes.count * motesFrac)));
    nucleus.geometry.setDrawRange(0, Math.max(1, Math.floor(nucleus.count * motesFrac)));
    echo.geometry.setDrawRange(0, Math.max(1, Math.floor(echo.count * heartFrac)));
    dust.geometry.setDrawRange(0, Math.max(1, Math.floor(dust.count * dustFrac)));
    bokeh.geometry.setDrawRange(0, Math.max(1, Math.floor(bokeh.count * bokehFrac)));
  };

  const applyResize = (): void => {
    viewW = Math.max(1, Math.round(window.innerWidth));
    viewH = Math.max(1, Math.round(window.innerHeight));
    aspect = viewW / Math.max(1, viewH);
    baseDist = fitDistance(aspect);

    camera.aspect = aspect;
    camera.fov = FOV;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(currentDpr);
    renderer.setSize(viewW, viewH, false);
    post.setSize(viewW, viewH, currentDpr);

    const heightPx = viewH * currentDpr;
    const projScale = heightPx / (2 * TAN_HALF);
    heart.uniforms.uProjScale.value = projScale;
    motes.uniforms.uProjScale.value = projScale;
    nucleus.uniforms.uProjScale.value = projScale;
    echo.uniforms.uProjScale.value = projScale;
    dust.uniforms.uProjScale.value = projScale;
    bokeh.uniforms.uHeightPx.value = heightPx;
    fog.uniforms.uAspect.value = aspect;
    fog.uniforms.uHaloRadius.value = 1.55 / (2 * TAN_HALF * baseDist);
    snapCamera = true;
  };

  let resizeQueued = false;
  const queueResize = (): void => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (degradeStep === 0) {
        currentDpr = Math.min(window.devicePixelRatio || 1, profile.dprCap);
      }
      applyResize();
    });
  };

  window.addEventListener('resize', queueResize, { passive: true });
  window.addEventListener('orientationchange', queueResize, { passive: true });
  window.visualViewport?.addEventListener('resize', queueResize, { passive: true });
  applyResize();
  applyDrawRanges();

  // ------------------------------------------------------------------
  // Audio + presence
  // ------------------------------------------------------------------
  let startPerf = performance.now();
  const clockSkew = profile.reducedMotion ? 5.0 : 0.0;
  const freezeParam = new URLSearchParams(window.location.search).get('freeze');
  const parsedFreeze = freezeParam !== null ? Number.parseFloat(freezeParam) : NaN;
  const freezeTime = Number.isFinite(parsedFreeze) ? parsedFreeze : null;
  const transportNow = (): number =>
    freezeTime !== null ? freezeTime : clockSkew + (performance.now() - startPerf) / 1000;

  const audio = new HeartAudio();
  const presence = new Presence(canvas, () => audio.unlock(transportNow()));

  const reduced = profile.reducedMotion;
  const flowRate = reduced ? 0.55 : 1.0;
  const governorEnabled = !profile.explicit && !reduced;

  // ------------------------------------------------------------------
  // Frame state
  // ------------------------------------------------------------------
  const smoothCam = new THREE.Vector3(0, 0.02, baseDist);
  const smoothLook = new THREE.Vector3(0, 0, 0);
  const tmpNdc = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpWorld = new THREE.Vector3();
  const heartPointer = new THREE.Vector3();
  const heartUv = new THREE.Vector2(0.5, 0.5);

  let lastPerf = performance.now();
  let flowTime = 0;
  let lastTime = 0;
  let lastBeat = 0;
  let lastGlow = 0;
  let lastAssemble = 0;
  let lastCore = 0;
  let fps = 60;
  let perfFrames = 0;
  let perfTime = 0;
  let perfWindowStart = performance.now();
  let lowWindows = 0;

  const degrade = (): void => {
    if (degradeStep >= DEGRADE_STEPS.length) return;
    const step = DEGRADE_STEPS[degradeStep++];
    heartFrac *= step.heart;
    motesFrac *= step.motes;
    dustFrac *= step.dust;
    bokehFrac *= step.bokeh;
    currentDpr = Math.max(0.7, currentDpr * step.dpr);
    applyDrawRanges();
    applyResize();
  };

  const updatePointerLocal = (): void => {
    tmpNdc.set(presence.x, presence.y, 0.5).unproject(camera);
    tmpDir.copy(tmpNdc).sub(camera.position).normalize();
    if (tmpDir.z > -0.01) {
      heartPointer.set(0, 0, 0);
      return;
    }
    const dist = (0.1 - camera.position.z) / tmpDir.z;
    tmpWorld.copy(camera.position).addScaledVector(tmpDir, dist);
    heartGroup.worldToLocal(tmpWorld);
    heartPointer.set(tmpWorld.x, tmpWorld.y, presence.strength);
  };

  const frame = (nowMs: number): void => {
    requestAnimationFrame(frame);

    const rawDt = (nowMs - lastPerf) / 1000;
    lastPerf = nowMs;
    if (document.hidden) return;

    const dt = clamp(rawDt, 0.001, 0.05);
    const t = transportNow();
    flowTime += dt;
    presence.update(dt);

    // ----------------------------------------------------------------
    // Cardiac signals
    // ----------------------------------------------------------------
    const beat = sampleBeat(t);
    const beatPos = clamp(beat.beat, 0, 1.6);
    const assemble = reduced ? 1 : assemblyAt(t);
    const converge = reduced ? 1 : smoothstep(0.05, 1.7, t);
    const fogFade = reduced ? 1 : smoothstep(0.0, 1.5, t);
    const finalFade = reduced ? 1 : smoothstep(0.0, 0.55, t);
    const dustFade = reduced ? 1 : smoothstep(0.05, 1.5, t);
    const motesFade = reduced ? 1 : smoothstep(0.12, 1.5, t);
    const bokehFade = reduced ? 1 : smoothstep(0.1, 1.7, t);
    const wake = coreWake(t);
    const coreLevel = wake * (0.55 + 0.52 * beat.glow);
    const flow = flowTime * flowRate;

    // ----------------------------------------------------------------
    // Camera: breathing, parallax, a slow push-in during the opening
    // ----------------------------------------------------------------
    const idle = reduced ? 0 : 1;
    const viewDamp = aspect < 0.82 ? 0.55 : aspect < 1.0 ? 0.78 : 1.0;
    const px = presence.x * presence.strength;
    const py = presence.y * presence.strength;
    const autoX = Math.sin(t * 0.105) * 0.085 + Math.sin(t * 0.047 + 1.2) * 0.05;
    const autoY = Math.sin(t * 0.083 + 0.7) * 0.05 + Math.sin(t * 0.039) * 0.03;
    const introCam = reduced ? 0 : 1 - smoothstep(0.0, 3.4, t);

    const targetCamX = (px * 0.36 + autoX * idle * 0.65) * viewDamp;
    const targetCamY = (py * 0.24 + autoY * idle * 0.65) * viewDamp + 0.02;
    const targetCamZ =
      baseDist * (1.0 + 0.075 * introCam) -
      beat.glow * 0.05 -
      presence.pulse * 0.03 +
      (idle ? Math.sin(t * 0.09) * 0.045 : 0);

    if (snapCamera) {
      smoothCam.set(targetCamX, targetCamY, targetCamZ);
      smoothLook.set(px * 0.09 * viewDamp, py * 0.05 * viewDamp, 0);
      snapCamera = false;
    } else {
      const camK = 1 - Math.exp(-dt * 1.9);
      smoothCam.x += (targetCamX - smoothCam.x) * camK;
      smoothCam.y += (targetCamY - smoothCam.y) * camK;
      smoothCam.z += (targetCamZ - smoothCam.z) * (1 - Math.exp(-dt * 1.35));
      smoothLook.x += (px * 0.09 * viewDamp - smoothLook.x) * camK;
      smoothLook.y += (py * 0.05 * viewDamp - smoothLook.y) * camK;
    }

    camera.position.copy(smoothCam);
    camera.lookAt(smoothLook);
    camera.updateMatrixWorld();

    // ----------------------------------------------------------------
    // Heart orientation: only a whisper of rotation
    // ----------------------------------------------------------------
    const yawAuto = idle * (Math.sin(t * 0.12) * 0.07 + Math.sin(t * 0.053 + 0.9) * 0.03);
    const pitchAuto = idle * Math.sin(t * 0.094 + 0.4) * 0.02;
    heartGroup.rotation.y = (px * 0.11 + yawAuto) * viewDamp;
    heartGroup.rotation.x = -py * 0.075 * viewDamp + pitchAuto * viewDamp;
    heartGroup.rotation.z = idle * Math.sin(t * 0.07) * 0.01;
    heartGroup.updateMatrixWorld(true);

    updatePointerLocal();

    // Fog halo follows the heart's centre on screen.
    tmpNdc.set(0, 0, 0).project(camera);
    heartUv.set(tmpNdc.x * 0.5 + 0.5, tmpNdc.y * 0.5 + 0.5);

    // ----------------------------------------------------------------
    // Uniforms: heart weave
    // ----------------------------------------------------------------
    const hu = heart.uniforms;
    hu.uTime.value = t;
    hu.uFlow.value = flow;
    hu.uAssemble.value = assemble;
    hu.uBeat.value = beat.beat;
    hu.uBeatLag.value = beat.beatLag;
    hu.uGlow.value = beat.glow;
    hu.uWaveR.value = beat.waveR;
    hu.uWaveAmp.value = beat.waveAmp;
    (hu.uPointer.value as THREE.Vector3).copy(heartPointer);

    // Motes
    const mu = motes.uniforms;
    mu.uFlow.value = flow;
    mu.uFade.value = motesFade;
    mu.uBeat.value = beatPos;
    mu.uGlow.value = beat.glow;
    mu.uConverge.value = converge;
    (mu.uPointer.value as THREE.Vector3).copy(heartPointer);

    // Nucleus
    const nu = nucleus.uniforms;
    nu.uFlow.value = flow;
    nu.uFade.value = smoothstep(0.18, 0.9, t);
    nu.uBeat.value = beatPos;
    nu.uGlow.value = beat.glow;
    nu.uConverge.value = converge;
    (nu.uPointer.value as THREE.Vector3).copy(heartPointer);

    // Spectral echo: a ghost heart exhaled on each strong beat.
    const echoProgress = 1 - Math.exp(-beat.s1Age * 2.9);
    const echoGate = beat.beatIndex >= 0 ? 1 : 0;
    const echoPulse =
      smoothstep(0, 0.05, beat.s1Age) * Math.exp(-beat.s1Age * 3.1) * echoGate;
    const eu = echo.uniforms;
    eu.uFlow.value = flow;
    eu.uEcho.value = echoProgress;
    eu.uEchoAmp.value = echoPulse * (0.4 + 0.6 * assemble) * (reduced ? 0.7 : 1.0) * 1.0;

    // Dust
    const du = dust.uniforms;
    du.uFlow.value = flowTime;
    du.uFade.value = dustFade;
    du.uGlow.value = beat.glow;
    du.uConverge.value = converge;
    (du.uPointer.value as THREE.Vector2).set(presence.x * presence.strength, presence.y * presence.strength);

    // Bokeh
    const bu = bokeh.uniforms;
    bu.uFlow.value = flowTime;
    bu.uFade.value = bokehFade;
    bu.uGlow.value = beat.glow;
    bu.uConverge.value = converge;
    (bu.uPointer.value as THREE.Vector2).set(presence.x * presence.strength, presence.y * presence.strength);

    // Core
    core.uniforms.uTime.value = t;
    core.uniforms.uGlow.value = beat.glow;
    core.uniforms.uCore.value = clamp(coreLevel, 0, 1.6);

    // Shock rings
    const su = shock.uniforms;
    su.uTime.value = t;
    su.uS1Age.value = beat.s1Age;
    su.uS1Amp.value = beat.s1Amp;
    su.uS2Age.value = beat.s2Age;
    su.uS2Amp.value = beat.s2Amp;
    su.uGlow.value = beat.glow;

    // Atmosphere
    const fu = fog.uniforms;
    fu.uTime.value = t;
    fu.uFade.value = fogFade;
    fu.uGlow.value = beat.glow;
    fu.uCore.value = clamp(coreLevel, 0, 1.2);
    (fu.uHeartUv.value as THREE.Vector2).copy(heartUv);
    (fu.uPointer.value as THREE.Vector2).set(presence.x * 0.65, presence.y * 0.65);

    // Post
    const pu = post.uniforms;
    pu.uTime.value = t;
    pu.uBeat.value = beatPos;
    pu.uGlow.value = beat.glow;
    pu.uTouch.value = clamp(presence.pulse, 0, 1);
    pu.uFade.value = finalFade;

    // ----------------------------------------------------------------
    // Sound, image, bookkeeping
    // ----------------------------------------------------------------
    audio.update(t, beat.glow, clamp(beat.beat, 0, 1.2));
    post.composer.render();

    lastTime = t;
    lastBeat = beat.beat;
    lastGlow = beat.glow;
    lastAssemble = assemble;
    lastCore = coreLevel;

    if (rawDt > 0 && rawDt < 0.25) {
      perfFrames++;
      perfTime += rawDt;
    } else {
      perfWindowStart = nowMs;
      perfFrames = 0;
      perfTime = 0;
    }
    if (nowMs - perfWindowStart > 2500 && perfTime > 0.4) {
      fps = perfFrames / perfTime;
      perfFrames = 0;
      perfTime = 0;
      perfWindowStart = nowMs;
      if (governorEnabled && t > 4.5) {
        const floor = profile.isMobile ? 38 : 48;
        if (fps < floor) lowWindows++;
        else lowWindows = 0;
        if (lowWindows >= 2) {
          degrade();
          lowWindows = 0;
          perfWindowStart = nowMs + 1200;
        }
      }
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.suspend();
    } else {
      lastPerf = performance.now();
      perfWindowStart = lastPerf;
      perfFrames = 0;
      perfTime = 0;
      lowWindows = 0;
      audio.resume();
    }
  });
  window.addEventListener('pagehide', () => audio.suspend(), { passive: true });

  // Start the transport exactly when the first frame is requested.
  startPerf = performance.now();
  lastPerf = startPerf;
  perfWindowStart = startPerf;
  smoothCam.set(0, 0.02, baseDist);
  smoothLook.set(0, 0, 0);

  window.__vesper = {
    version: '1.0.0',
    getState: (): VesperState => ({
      version: '1.0.0',
      fps,
      quality: preset.name,
      degradeStep,
      dpr: currentDpr,
      width: viewW,
      height: viewH,
      aspect,
      baseDist,
      isMobile: profile.isMobile,
      software: profile.software,
      reducedMotion: reduced,
      renderer: profile.rendererName,
      time: lastTime,
      phase: sampleBeat(lastTime).phase,
      beat: lastBeat,
      glow: lastGlow,
      assemble: lastAssemble,
      core: lastCore,
      particles: {
        heart: Math.floor(heart.count * heartFrac),
        heartTotal: heart.count,
        motes: Math.floor(motes.count * motesFrac),
        motesTotal: motes.count,
        nucleus: Math.floor(nucleus.count * motesFrac),
        nucleusTotal: nucleus.count,
        echo: Math.floor(echo.count * heartFrac),
        echoTotal: echo.count,
        dust: Math.floor(dust.count * dustFrac),
        dustTotal: dust.count,
        bokeh: Math.floor(bokeh.count * bokehFrac),
        bokehTotal: bokeh.count,
      },
      audio: {
        state: audio.state,
        active: audio.active,
        s1: audio.info.s1,
        s2: audio.info.s2,
        latency: audio.info.latency,
        rms: audio.info.rms,
      },
      drawCalls: renderer.info.render.calls,
      points: renderer.info.render.points,
    }),
  };

  requestAnimationFrame(frame);
}

boot();
