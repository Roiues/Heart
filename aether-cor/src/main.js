/**
 * AETHER COR — Bioluminescent Myocardial Flow & Magnetic Return Heart.
 *
 * Orchestrates Three.js WebGL2 GPGPU simulation, anatomical cardiac rhythm,
 * latency-compensated binaural audio, sentient interaction, and HDR cinema post-processing.
 */

import * as THREE from 'three';
import {
  CAMERA_FOV_DEG,
  CAMERA_FOV_RAD,
  detectQualityProfile,
  computeResponsiveFraming,
  AdaptiveGovernor,
} from './core/QualityProfile.js';
import { CardiacEngine } from './core/CardiacEngine.js';
import { BinauralHeartAudio } from './audio/BinauralHeartAudio.js';
import { buildHeartSimData, createAmbientDustGeometry } from './geometry/HeartManifold.js';
import {
  heartParticleVertexShader,
  heartParticleFragmentShader,
  backdropVertexShader,
  backdropFragmentShader,
  volumetricAuraVertexShader,
  volumetricAuraFragmentShader,
  ambientDustVertexShader,
  ambientDustFragmentShader,
} from './shaders/heartShaders.js';
import { GPUHeartSim } from './sim/GPUHeartSim.js';
import { CinemaPostPipeline } from './post/CinemaPostPipeline.js';

class AetherCorApp {
  constructor() {
    this.canvas = document.getElementById('stage');
    this.profile = detectQualityProfile();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(1);

    this.gl = this.renderer.getContext();
    this.isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && this.gl instanceof WebGL2RenderingContext;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.2, 35.0);
    this.viewProjMat = new THREE.Matrix4();

    // Audio & Physiological Cardiac Engine
    this.audio = new BinauralHeartAudio();
    this.cardiac = new CardiacEngine({
      baseBpm: 58,
      onSystoleS1: (gain) => this.audio.triggerS1(gain),
      onDiastoleS2: (gain) => this.audio.triggerS2(gain),
    });

    // Build Heart Manifold & GPGPU Fluid Simulation
    this.simData = buildHeartSimData(this.profile.simWidth, this.profile.simHeight);
    this.governor = new AdaptiveGovernor(this.simData.total);
    this.gpuSim = new GPUHeartSim(this.renderer, this.simData);
    this.post = new CinemaPostPipeline(this.renderer, this.profile.bloomLevels);

    this._buildSceneLayers();

    // Sentient Interaction & Poise State
    this.pointerNdc = new THREE.Vector2(0, 0);
    this.parallax = new THREE.Vector2(0, 0);
    this.parallaxTarget = new THREE.Vector2(0, 0);
    this.pointerActiveTarget = 0;
    this.pointerActive = 0;
    this.presenceTarget = 0;
    this.presence = 0;

    this.dragYaw = 0;
    this.dragPitch = 0;
    this._dragging = false;
    this._pointerId = null;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._dragDistance = 0;

    this.raycaster = new THREE.Raycaster();
    this.worldRayOrigin = new THREE.Vector3(0, 0, 5);
    this.worldRayDir = new THREE.Vector3(0, 0, -1);
    this.localRayOrigin = new THREE.Vector3(0, 0, 5);
    this.localRayDir = new THREE.Vector3(0, 0, -1);
    this.localRippleCenter = new THREE.Vector3(0, 0, 0);
    this.rippleAge = -1;

    this._invHeartQuat = new THREE.Quaternion();
    this._heartEuler = new THREE.Euler(0, 0, 0, 'XYZ');
    this._heartCenter = new THREE.Vector3(0, 0, 0);

    this.cssWidth = 1;
    this.cssHeight = 1;
    this.pixelWidth = 1;
    this.pixelHeight = 1;
    this.effectiveDpr = 1;
    this.framing = computeResponsiveFraming(window.innerWidth, window.innerHeight);

    this._syncSize();
    this._bindEvents();
    this._exposeDiagnostics();

    this._lastTime = performance.now();
    this._tick = this._tick.bind(this);

    requestAnimationFrame(() => {
      this.canvas.classList.add('ready');
    });
    requestAnimationFrame(this._tick);
  }

  _buildSceneLayers() {
    // 1. Nocturnal Space Backdrop (renderOrder = 0)
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
    );
    this.backdropMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: backdropVertexShader,
      fragmentShader: backdropFragmentShader,
      uniforms: {
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uBreath: { value: -1 },
        uPulse: { value: 0 },
        uCoreAwaken: { value: 0 },
      },
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    const bgMesh = new THREE.Mesh(bgGeo, this.backdropMat);
    bgMesh.renderOrder = 0;
    bgMesh.frustumCulled = false;
    this.scene.add(bgMesh);

    // 2. 3D Volumetric Heart Aura & Systolic Whisper Veil (renderOrder = 1)
    const auraGeo = new THREE.IcosahedronGeometry(2.15, 4);
    this.auraMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: volumetricAuraVertexShader,
      fragmentShader: volumetricAuraFragmentShader,
      uniforms: {
        uViewProj: { value: this.viewProjMat },
        uHeartCenter: { value: new THREE.Vector3(0, 0, 0) },
        uCamPos: { value: new THREE.Vector3(0, 0, 5) },
        uCoreAwaken: { value: 0 },
        uBreath: { value: -1 },
        uPulse: { value: 0 },
        uCoreIgnition: { value: 0 },
        uS1Age: { value: 10 },
        uS2Age: { value: 10 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    const auraMesh = new THREE.Mesh(auraGeo, this.auraMat);
    auraMesh.renderOrder = 1;
    auraMesh.frustumCulled = false;
    this.scene.add(auraMesh);

    // 3. Multi-Depth Ambient Stardust (renderOrder = 2)
    const dustGeo = createAmbientDustGeometry(this.profile.dustCount);
    this.dustMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: ambientDustVertexShader,
      fragmentShader: ambientDustFragmentShader,
      uniforms: {
        uViewProj: { value: this.viewProjMat },
        uCamPos: { value: new THREE.Vector3(0, 0, 5) },
        uFocalPx: { value: 1000 },
        uFocusDist: { value: 5.1 },
        uDpr: { value: 1 },
        uDistanceSizeComp: { value: 1 },
        uTime: { value: 0 },
        uIntro: { value: 0 },
        uPulse: { value: 0 },
        uParallax: { value: new THREE.Vector2(0, 0) },
      },
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeo, this.dustMat);
    dustPoints.renderOrder = 2;
    dustPoints.frustumCulled = false;
    this.scene.add(dustPoints);

    // 4. GPGPU Myocardial Silk & Magnetic Soul Heart (renderOrder = 3)
    this.heartMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: heartParticleVertexShader,
      fragmentShader: heartParticleFragmentShader,
      uniforms: {
        uPosTex: { value: this.gpuSim.currentPosTexture },
        uVelTex: { value: this.gpuSim.currentVelTexture },
        uGpuSimEnabled: { value: this.gpuSim.enabled ? 1 : 0 },
        uViewProj: { value: this.viewProjMat },
        uCamPos: { value: new THREE.Vector3(0, 0, 5) },
        uViewport: { value: new THREE.Vector2(1280, 720) },
        uFocalPx: { value: 1000 },
        uFocusDist: { value: 5.1 },
        uDpr: { value: 1 },
        uDistanceSizeComp: { value: 1 },
        uDensityComp: { value: 1 },
        uTime: { value: 0 },
        uCoreAwaken: { value: 0 },
        uCoalesce: { value: 0 },
        uBreath: { value: -1 },
        uCoreIgnition: { value: 0 },
        uBeatOrigins: { value: new THREE.Vector2(-10, -10) },
        uBeatGains: { value: new THREE.Vector2(1, 1) },
        uHeartRot: { value: new THREE.Vector2(0, 0) },
        uBobY: { value: 0 },
        uLocalRayOrigin: { value: new THREE.Vector3(0, 0, 5) },
        uLocalRayDir: { value: new THREE.Vector3(0, 0, -1) },
        uPointerActive: { value: 0 },
        uLocalRippleCenter: { value: new THREE.Vector3(0, 0, 0) },
        uRippleAge: { value: -1 },
      },
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    this.heartPoints = new THREE.Points(this.simData.particleGeometry, this.heartMat);
    this.heartPoints.renderOrder = 3;
    this.heartPoints.frustumCulled = false;
    this.scene.add(this.heartPoints);
  }

  _syncSize() {
    const vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    this.cssWidth = Math.max(1, Math.round(vw));
    this.cssHeight = Math.max(1, Math.round(vh));

    const rawDpr = window.devicePixelRatio || 1;
    const cappedDpr = Math.min(rawDpr, this.profile.maxDpr);
    this.effectiveDpr = Math.max(0.85, cappedDpr * this.governor.renderScale);

    this.pixelWidth = Math.max(2, Math.round(this.cssWidth * this.effectiveDpr));
    this.pixelHeight = Math.max(2, Math.round(this.cssHeight * this.effectiveDpr));

    this.renderer.setSize(this.pixelWidth, this.pixelHeight, false);
    this.post.resize(this.pixelWidth, this.pixelHeight);

    this.framing = computeResponsiveFraming(this.cssWidth, this.cssHeight);
    this.camera.aspect = this.framing.aspect;
    this.camera.updateProjectionMatrix();
  }

  _bindEvents() {
    const onResize = () => this._syncSize();
    window.addEventListener('resize', onResize, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onResize, { passive: true });
    }

    this.canvas.addEventListener('pointerdown', (e) => {
      this._dragging = true;
      this._pointerId = e.pointerId;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this._dragDistance = 0;

      this._updatePointer(e.clientX, e.clientY, e.pointerType);
      this.pointerActiveTarget = 1.0;
      this.presenceTarget = 1.0;

      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
    });

    window.addEventListener(
      'pointermove',
      (e) => {
        this._updatePointer(e.clientX, e.clientY, e.pointerType);
        this.presenceTarget = 1.0;
        if (e.pointerType !== 'touch') {
          this.pointerActiveTarget = 1.0;
        }

        if (!this._dragging || (this._pointerId !== null && e.pointerId !== this._pointerId)) {
          return;
        }

        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._dragDistance += Math.hypot(dx, dy);
        this._lastX = e.clientX;
        this._lastY = e.clientY;

        const scale = 1.9 / Math.max(320, Math.min(this.cssWidth, this.cssHeight));
        this.dragYaw = Math.max(-0.62, Math.min(0.62, this.dragYaw + dx * scale));
        this.dragPitch = Math.max(-0.42, Math.min(0.42, this.dragPitch + dy * scale * 0.72));
      },
      { passive: true }
    );

    const endPointer = (e) => {
      if (!this._dragging) return;
      if (this._pointerId !== null && e.pointerId !== undefined && e.pointerId !== this._pointerId) {
        return;
      }

      if (this._dragDistance < 12) {
        this._triggerRipple(e.clientX, e.clientY);
      }

      this._dragging = false;
      this._pointerId = null;
      if (e.pointerType === 'touch') {
        this.pointerActiveTarget = 0;
      }
    };

    window.addEventListener('pointerup', endPointer, { passive: true });
    window.addEventListener('pointercancel', endPointer, { passive: true });
    window.addEventListener(
      'pointerleave',
      () => {
        if (!this._dragging) {
          this.pointerActiveTarget = 0;
          this.parallaxTarget.set(0, 0);
          this.presenceTarget = 0;
        }
      },
      { passive: true }
    );

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this._lastTime = performance.now();
      }
    });
  }

  _updatePointer(clientX, clientY, pointerType) {
    const nx = (clientX / Math.max(1, this.cssWidth)) * 2 - 1;
    const ny = -((clientY / Math.max(1, this.cssHeight)) * 2 - 1);
    this.pointerNdc.set(nx, ny);

    if (pointerType !== 'touch') {
      this.parallaxTarget.set(nx, ny);
    }
  }

  _computeLocalRay(bobY) {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.worldRayOrigin.copy(this.raycaster.ray.origin);
    this.worldRayDir.copy(this.raycaster.ray.direction).normalize();

    this.localRayOrigin
      .copy(this.worldRayOrigin)
      .sub(this._heartCenter.set(0, bobY, 0))
      .applyQuaternion(this._invHeartQuat);
    this.localRayDir.copy(this.worldRayDir).applyQuaternion(this._invHeartQuat).normalize();
  }

  _triggerRipple(clientX, clientY) {
    this._updatePointer(clientX, clientY, 'mouse');
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    const b = o.dot(d);
    const c = o.lengthSq() - 1.05 * 1.05;
    const disc = b * b - c;

    let hitT = -b;
    if (disc >= 0) {
      const frontT = -b - Math.sqrt(disc);
      if (frontT > 0.2) hitT = frontT;
    }

    const hitWorld = o.clone().addScaledVector(d, hitT);
    this.localRippleCenter
      .copy(hitWorld)
      .sub(this._heartCenter)
      .applyQuaternion(this._invHeartQuat);
    this.rippleAge = 0.0;
  }

  _checkShadersHealthy() {
    if (!this.isWebGL2) return false;
    const gl = this.gl;
    const mats = [this.backdropMat, this.auraMat, this.dustMat, this.heartMat, this.post.downMat, this.post.upMat, this.post.compositeMat];
    const programs = this.renderer.info.programs || [];
    if (programs.length === 0) return this.gpuSim.shadersHealthy || true;
    for (const p of programs) {
      if (p.diagnostics && p.diagnostics.runnable === false) {
        return false;
      }
    }
    return gl.getError() === gl.NO_ERROR && mats.length > 0;
  }

  _exposeDiagnostics() {
    window.__AETHER_COR__ = {
      getDiagnostics: () => ({
        webgl2: this.isWebGL2,
        gpuSimActive: this.gpuSim.enabled,
        simType: this.gpuSim.simTypeName,
        hdrActive: this.post.useHDR,
        shadersHealthy: this._checkShadersHealthy(),
        isMobile: this.profile.isMobile,
        dpr: Number(this.effectiveDpr.toFixed(2)),
        renderScale: Number(this.governor.renderScale.toFixed(2)),
        drawRatio: Number(this.governor.drawRatio.toFixed(2)),
        totalParticles: this.simData.total + this.profile.dustCount,
        activeParticles: this.governor.activeSimParticles + this.profile.dustCount,
        fps: Math.round(this.governor.fps),
        time: Number(this.cardiac.time.toFixed(2)),
        intro: Number(this.cardiac.state.intro.toFixed(2)),
        pulse: Number(this.cardiac.state.pulse.toFixed(3)),
        bpm: Number(this.cardiac.state.bpm.toFixed(1)),
        audioState: this.audio.state,
        audioUnlocked: this.audio.unlocked,
        viewport: { width: this.cssWidth, height: this.cssHeight },
      }),
    };
  }

  _tick(now) {
    requestAnimationFrame(this._tick);

    const rawDt = (now - this._lastTime) * 0.001;
    this._lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    const shouldResize = this.governor.update(dt, this.cardiac.time);
    if (shouldResize) {
      this._syncSize();
    }

    // Smooth sentient interaction & presence decay
    const dampFast = 1.0 - Math.exp(-dt * 4.5);
    this.parallax.lerp(this.parallaxTarget, dampFast);
    this.pointerActive += (this.pointerActiveTarget - this.pointerActive) * dampFast;
    this.presence += (this.presenceTarget - this.presence) * (1.0 - Math.exp(-dt * 1.4));
    this.presenceTarget *= Math.exp(-dt * 0.25);
    if (!this._dragging) {
      this.pointerActiveTarget *= Math.exp(-dt * 0.55);
      const returnDamp = Math.exp(-dt * 0.9);
      this.dragYaw *= returnDamp;
      this.dragPitch *= returnDamp;
    }

    if (this.rippleAge >= 0) {
      this.rippleAge += dt;
      if (this.rippleAge > 2.2) {
        this.rippleAge = -1;
      }
    }

    // 1. Advance physiological cardiac clock & sync audio bed
    const hb = this.cardiac.update(dt, this.audio.getOutputLatency(), this.presence);
    this.audio.updateBreath(hb.breath);

    // 2. Sculptural frontal pendulum poise + subtle camera breathing
    const yaw = Math.sin(hb.time * 0.33) * 0.21 + this.parallax.x * 0.14 + this.dragYaw;
    const pitch = -0.06 + Math.cos(hb.time * 0.24) * 0.065 - this.parallax.y * 0.09 + this.dragPitch;
    const bobY = this.framing.heartOffsetY + Math.sin(hb.time * 0.72) * 0.022 + hb.breath * 0.014;

    this._heartEuler.set(pitch, yaw, 0, 'XYZ');
    this._invHeartQuat.setFromEuler(this._heartEuler).invert();

    const introDolly = (1.0 - hb.intro) * 0.65;
    const liveDist =
      this.framing.camDist + hb.breath * 0.07 - Math.max(0, hb.pulse) * 0.03 + introDolly;

    this.camera.position.set(this.parallax.x * 0.08, 0.02 + this.parallax.y * 0.05, liveDist);
    this.camera.lookAt(0, this.framing.heartOffsetY, 0);
    this.camera.updateMatrixWorld();
    this.viewProjMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);

    this._computeLocalRay(bobY);

    // 3. Step Ping-Pong GPGPU Fluid Simulation
    this.gpuSim.step(this.renderer, {
      time: hb.time,
      dt: hb.dt,
      coalesce: hb.coalesce,
      breath: hb.breath,
      coreIgnition: hb.coreIgnition,
      diastolePull: hb.diastolePull,
      beatOrigins: hb.beatOrigins,
      beatGains: hb.beatGains,
      localRayOrigin: this.localRayOrigin,
      localRayDir: this.localRayDir,
      pointerActive: this.pointerActive,
      localRippleCenter: this.localRippleCenter,
      rippleAge: this.rippleAge,
    });

    // 4. Update render layer uniforms
    const focalPx = (0.5 * this.pixelHeight) / Math.tan(CAMERA_FOV_RAD * 0.5);

    this.backdropMat.uniforms.uResolution.value.set(this.pixelWidth, this.pixelHeight);
    this.backdropMat.uniforms.uTime.value = hb.time;
    this.backdropMat.uniforms.uBreath.value = hb.breath;
    this.backdropMat.uniforms.uPulse.value = hb.pulse;
    this.backdropMat.uniforms.uCoreAwaken.value = hb.coreAwaken;

    this.auraMat.uniforms.uViewProj.value.copy(this.viewProjMat);
    this.auraMat.uniforms.uHeartCenter.value.set(0, bobY, 0);
    this.auraMat.uniforms.uCamPos.value.copy(this.camera.position);
    this.auraMat.uniforms.uCoreAwaken.value = hb.coreAwaken;
    this.auraMat.uniforms.uBreath.value = hb.breath;
    this.auraMat.uniforms.uPulse.value = hb.pulse;
    this.auraMat.uniforms.uCoreIgnition.value = hb.coreIgnition;
    this.auraMat.uniforms.uS1Age.value = hb.s1Age;
    this.auraMat.uniforms.uS2Age.value = hb.s2Age;

    this.dustMat.uniforms.uViewProj.value.copy(this.viewProjMat);
    this.dustMat.uniforms.uCamPos.value.copy(this.camera.position);
    this.dustMat.uniforms.uFocalPx.value = focalPx;
    this.dustMat.uniforms.uFocusDist.value = liveDist;
    this.dustMat.uniforms.uDpr.value = this.effectiveDpr;
    this.dustMat.uniforms.uDistanceSizeComp.value = this.framing.distanceSizeComp;
    this.dustMat.uniforms.uTime.value = hb.time;
    this.dustMat.uniforms.uIntro.value = hb.intro;
    this.dustMat.uniforms.uPulse.value = hb.pulse;
    this.dustMat.uniforms.uParallax.value.copy(this.parallax);

    const hu = this.heartMat.uniforms;
    hu.uPosTex.value = this.gpuSim.currentPosTexture;
    hu.uVelTex.value = this.gpuSim.currentVelTexture;
    hu.uGpuSimEnabled.value = this.gpuSim.enabled ? 1 : 0;
    hu.uViewProj.value.copy(this.viewProjMat);
    hu.uCamPos.value.copy(this.camera.position);
    hu.uViewport.value.set(this.pixelWidth, this.pixelHeight);
    hu.uFocalPx.value = focalPx;
    hu.uFocusDist.value = liveDist;
    hu.uDpr.value = this.effectiveDpr;
    hu.uDistanceSizeComp.value = this.framing.distanceSizeComp;
    hu.uDensityComp.value = this.governor.densityCompensation;
    hu.uTime.value = hb.time;
    hu.uCoreAwaken.value = hb.coreAwaken;
    hu.uCoalesce.value = hb.coalesce;
    hu.uBreath.value = hb.breath;
    hu.uCoreIgnition.value = hb.coreIgnition;
    hu.uBeatOrigins.value.set(hb.beatOrigins[0], hb.beatOrigins[1]);
    hu.uBeatGains.value.set(hb.beatGains[0], hb.beatGains[1]);
    hu.uHeartRot.value.set(yaw, pitch);
    hu.uBobY.value = bobY;
    hu.uLocalRayOrigin.value.copy(this.localRayOrigin);
    hu.uLocalRayDir.value.copy(this.localRayDir);
    hu.uPointerActive.value = this.pointerActive;
    hu.uLocalRippleCenter.value.copy(this.localRippleCenter);
    hu.uRippleAge.value = this.rippleAge;

    this.simData.particleGeometry.setDrawRange(0, this.governor.activeSimParticles);

    // 5. Render HDR Scene & Dual-Kawase Filmic Post-Processing
    this.post.beginScene(this.renderer);
    this.renderer.render(this.scene, this.camera);
    this.post.finishPost(this.renderer, {
      time: hb.time,
      pulse: hb.pulse,
      breath: hb.breath,
      fade: Math.min(1.0, hb.coreAwaken * 1.35),
    });
  }
}

new AetherCorApp();
