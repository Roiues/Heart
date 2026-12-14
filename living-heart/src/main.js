import * as THREE from 'three';
import { detectQualityTier, FpsGovernor } from './config/quality.js';
import { HeartbeatEngine } from './core/HeartbeatEngine.js';
import { AudioEngine } from './core/AudioEngine.js';
import { InteractionController } from './core/InteractionController.js';
import { HeartSystem } from './scene/HeartSystem.js';
import { AmbientSpace } from './scene/AmbientSpace.js';
import { PostPipeline } from './scene/PostPipeline.js';

class CorLuminisApp {
  constructor() {
    this.canvas = document.getElementById('stage');
    this.scene = new THREE.Scene();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: false
    });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x030106, 1.0);

    this.quality = detectQualityTier(this.renderer);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.quality.maxDpr);

    const width = window.innerWidth;
    const height = window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(42, width / Math.max(1, height), 0.1, 60);
    this.baseCameraZ = this._computeBaseCameraZ(width, height);
    this.camera.position.set(0, 0.1, this.baseCameraZ);

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(width, height, false);

    // Audio & Biophysical Heartbeat Engine
    this.audio = new AudioEngine();
    this.audio.attachUnlockListeners();

    this.heartbeat = new HeartbeatEngine({
      onS1: (strength) => this.audio.triggerS1(strength),
      onS2: (strength) => this.audio.triggerS2(strength)
    });

    // Scene Layers
    this.ambientSpace = new AmbientSpace({
      stardustCount: this.quality.stardustParticles,
      pixelRatio: this.dpr,
      viewportWidth: width,
      viewportHeight: height,
      baseCameraZ: this.baseCameraZ
    });
    this.scene.add(this.ambientSpace.group);

    this.heartSystem = new HeartSystem({
      particleCount: this.quality.heartParticles,
      pixelRatio: this.dpr,
      viewportHeight: height,
      baseCameraZ: this.baseCameraZ
    });
    this.scene.add(this.heartSystem.group);

    // Post-processing pipeline
    this.post = new PostPipeline({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      width,
      height,
      dpr: this.dpr,
      bloomRatio: this.quality.bloomRatio
    });

    // Interaction & Camera Breathing
    this.interaction = new InteractionController(this.canvas, this.camera);

    // Dynamic FPS Governor
    this.governor = new FpsGovernor({
      totalParticles: this.quality.heartParticles,
      initialDpr: this.dpr,
      onQualityAdjust: (newRatio, newDpr) => {
        this.dpr = Math.min(this.dpr, newDpr);
        this.heartSystem.setDrawRatio(newRatio);
        this._applyResize();
      }
    });

    this.clock = new THREE.Clock();
    this._rafId = 0;

    this._onResize = this._applyResize.bind(this);
    window.addEventListener('resize', this._onResize, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResize, { passive: true });
    }

    this._animate = this._animate.bind(this);
    this._rafId = requestAnimationFrame(this._animate);
  }

  _computeBaseCameraZ(width, height) {
    const aspect = width / Math.max(1, height);
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * aspect);

    const widthFill = aspect < 0.85 ? 0.8 : 0.68;
    const distForWidth = 1.62 / (Math.tan(hFovRad * 0.5) * widthFill);
    const distForHeight = 1.62 / (Math.tan(vFovRad * 0.5) * 0.67);
    return Math.max(distForWidth, distForHeight, 4.35);
  }

  _applyResize() {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.quality.maxDpr, this.governor ? this.governor.currentDpr : 2.0);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.baseCameraZ = this._computeBaseCameraZ(width, height);

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(width, height, false);

    this.ambientSpace.resize(this.dpr, width, height, this.baseCameraZ);
    this.heartSystem.resize(this.dpr, height, this.baseCameraZ);
    this.post.resize(width, height, this.dpr);
  }

  _animate() {
    this._rafId = requestAnimationFrame(this._animate);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.governor.update(dt);

    this.heartbeat.update(dt, this.interaction.arousal);
    this.interaction.update(dt, this.heartbeat.elapsed, this.heartbeat.introProgress, this.baseCameraZ);
    this.audio.updateBreath(this.heartbeat.breathValue);

    const state = {
      elapsed: this.heartbeat.elapsed,
      beatPhase: this.heartbeat.beatPhase,
      beatEnvelope: this.heartbeat.beatEnvelope,
      coreSpark: this.heartbeat.coreSpark,
      breathValue: this.heartbeat.breathValue,
      flowIntegrated: this.heartbeat.flowIntegrated,
      introProgress: this.heartbeat.introProgress,
      shockwaveProgress: this.heartbeat.shockwaveProgress,
      pointerWorld: this.interaction.pointerWorld,
      pointerActive: this.interaction.pointerActive
    };

    this.ambientSpace.update(state);
    this.heartSystem.update(state, this.camera);
    this.post.render(this.heartbeat.beatWave, this.heartbeat.coreSpark);
  }

  dispose() {
    cancelAnimationFrame(this._rafId);
    window.removeEventListener('resize', this._onResize);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this._onResize);
    }
    this.interaction.dispose();
    this.audio.dispose();
    this.ambientSpace.dispose();
    this.heartSystem.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new CorLuminisApp();
});
