import * as THREE from 'three';
import {
  HEART_ORIGIN_Y,
  buildCirculationTexture,
  buildHeartGeometry
} from '../core/HeartGeometryBuilder.js';
import { computeDensityGain } from '../config/quality.js';
import { heartVertexShader } from '../shaders/heart.vert.js';
import { heartFragmentShader } from '../shaders/heart.frag.js';
import {
  coreGlowVertexShader,
  innerCoreFragmentShader,
  shockwaveFragmentShader
} from '../shaders/coreGlow.glsl.js';

export class HeartSystem {
  constructor({ particleCount, pixelRatio, viewportHeight, baseCameraZ }) {
    this.totalCount = particleCount;
    this.group = new THREE.Group();
    this.group.scale.setScalar(1.3);
    this.baseTiltZ = THREE.MathUtils.degToRad(3.5);
    this.group.rotation.z = this.baseTiltZ;

    this.loopTexture = buildCirculationTexture(64, 128);
    this.geometry = buildHeartGeometry(particleCount, 64);

    this.uniforms = {
      uLoopTex: { value: this.loopTexture },
      uTime: { value: 0 },
      uBeatPhase: { value: 0 },
      uBeatEnvelope: { value: 0 },
      uCoreSpark: { value: 0 },
      uBreath: { value: 0 },
      uFlowIntegrated: { value: 0 },
      uIntro: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uViewportHeight: { value: viewportHeight },
      uBaseCameraZ: { value: baseCameraZ },
      uPointerWorld: { value: new THREE.Vector3(0, HEART_ORIGIN_Y, 0) },
      uPointerActive: { value: 0 },
      uDensityGain: { value: computeDensityGain(particleCount) }
    };

    this.material = new THREE.ShaderMaterial({
      vertexShader: heartVertexShader,
      fragmentShader: heartFragmentShader,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.group.add(this.points);

    // Subtle internal volumetric pacemaker glow billboard
    this.coreUniforms = {
      uCoreSpark: { value: 0 },
      uIntro: { value: 0 },
      uBreath: { value: 0 }
    };
    this.coreMaterial = new THREE.ShaderMaterial({
      vertexShader: coreGlowVertexShader,
      fragmentShader: innerCoreFragmentShader,
      uniforms: this.coreUniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });
    this.coreMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), this.coreMaterial);
    this.coreMesh.position.set(0, HEART_ORIGIN_Y, 0);
    this.coreMesh.renderOrder = 1;
    this.group.add(this.coreMesh);

    // Ultra-soft S1 heartbeat shockwave whisper billboard
    this.shockwaveUniforms = {
      uShockwave: { value: 1.0 },
      uIntro: { value: 0 }
    };
    this.shockwaveMaterial = new THREE.ShaderMaterial({
      vertexShader: coreGlowVertexShader,
      fragmentShader: shockwaveFragmentShader,
      uniforms: this.shockwaveUniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });
    this.shockwaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 5.2), this.shockwaveMaterial);
    this.shockwaveMesh.position.set(0, HEART_ORIGIN_Y, 0);
    this.shockwaveMesh.renderOrder = 0;
    this.group.add(this.shockwaveMesh);
  }

  setDrawRatio(ratio) {
    const active = Math.max(2000, Math.floor(this.totalCount * ratio));
    this.geometry.setDrawRange(0, active);
    this.uniforms.uDensityGain.value = computeDensityGain(active);
  }

  resize(pixelRatio, viewportHeight, baseCameraZ) {
    this.uniforms.uPixelRatio.value = pixelRatio;
    this.uniforms.uViewportHeight.value = viewportHeight;
    this.uniforms.uBaseCameraZ.value = baseCameraZ;
  }

  update(state, camera) {
    this.uniforms.uTime.value = state.elapsed;
    this.uniforms.uBeatPhase.value = state.beatPhase;
    this.uniforms.uBeatEnvelope.value = state.beatEnvelope;
    this.uniforms.uCoreSpark.value = state.coreSpark;
    this.uniforms.uBreath.value = state.breathValue;
    this.uniforms.uFlowIntegrated.value = state.flowIntegrated;
    this.uniforms.uIntro.value = state.introProgress;
    this.uniforms.uPointerWorld.value.copy(state.pointerWorld);
    this.uniforms.uPointerActive.value = state.pointerActive;

    this.coreUniforms.uCoreSpark.value = state.coreSpark;
    this.coreUniforms.uIntro.value = state.introProgress;
    this.coreUniforms.uBreath.value = state.breathValue;

    this.shockwaveUniforms.uShockwave.value = state.shockwaveProgress;
    this.shockwaveUniforms.uIntro.value = state.introProgress;

    // Gentle living suspended sway
    this.group.rotation.y = Math.sin(state.elapsed * 0.23) * 0.14;
    this.group.rotation.x = Math.sin(state.elapsed * 0.17 + 0.6) * 0.045;
    this.group.rotation.z = this.baseTiltZ + Math.sin(state.elapsed * 0.19) * 0.018;

    // Keep atmospheric billboards facing the camera in world space
    const parentQuatInv = this.group.quaternion.clone().invert();
    const billboardQuat = parentQuatInv.multiply(camera.quaternion);
    this.coreMesh.quaternion.copy(billboardQuat);
    this.shockwaveMesh.quaternion.copy(billboardQuat);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.loopTexture.dispose();
    this.coreMesh.geometry.dispose();
    this.coreMaterial.dispose();
    this.shockwaveMesh.geometry.dispose();
    this.shockwaveMaterial.dispose();
  }
}
