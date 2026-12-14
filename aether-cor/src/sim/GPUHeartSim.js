/**
 * Symplectic Ping-Pong GPGPU Particle Fluid Simulation using Three.js WebGLRenderTargets.
 *
 * Probes WebGL2 FloatType renderability first, falling back to HalfFloatType, or graceful
 * analytical fallback (`enabled = false`) if float FBOs are unsupported.
 */

import * as THREE from 'three';
import {
  fullscreenSimVertexShader,
  simCopyFragmentShader,
  simVelFragmentShader,
  simPosFragmentShader,
} from '../shaders/heartShaders.js';

function createSimQuadGeometry() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
  );
  return geo;
}

function createDataTex(data, width, height) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class GPUHeartSim {
  constructor(renderer, simData) {
    this.width = simData.simWidth;
    this.height = simData.simHeight;
    this.enabled = false;
    this.simTypeName = 'fallback';
    this.shadersHealthy = false;

    const gl = renderer.getContext();
    this.isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    if (!this.isWebGL2) {
      return;
    }

    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');

    const chosenType = this._probeRenderableType(renderer, gl);
    if (chosenType === null) {
      return;
    }

    this.simType = chosenType;
    this.simTypeName = chosenType === THREE.FloatType ? 'Float32' : 'HalfFloat16';

    const rtOptions = {
      type: chosenType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };

    this.posTargets = [
      new THREE.WebGLRenderTarget(this.width, this.height, rtOptions),
      new THREE.WebGLRenderTarget(this.width, this.height, rtOptions),
    ];
    this.velTargets = [
      new THREE.WebGLRenderTarget(this.width, this.height, rtOptions),
      new THREE.WebGLRenderTarget(this.width, this.height, rtOptions),
    ];

    this.restTex = createDataTex(simData.restData, this.width, this.height);
    this.seedTex = createDataTex(simData.seedData, this.width, this.height);
    this.initPosTex = createDataTex(simData.initPosData, this.width, this.height);
    this.zeroVelTex = createDataTex(new Float32Array(this.width * this.height * 4), this.width, this.height);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = createSimQuadGeometry();

    this.copyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenSimVertexShader,
      fragmentShader: simCopyFragmentShader,
      uniforms: {
        uSourceTex: { value: this.initPosTex },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.velMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenSimVertexShader,
      fragmentShader: simVelFragmentShader,
      uniforms: {
        uPosTex: { value: null },
        uVelTex: { value: null },
        uRestTex: { value: this.restTex },
        uSeedTex: { value: this.seedTex },
        uTime: { value: 0 },
        uDt: { value: 0.016 },
        uCoalesce: { value: 0 },
        uBreath: { value: -1 },
        uCoreIgnition: { value: 0 },
        uDiastolePull: { value: 0 },
        uBeatOrigins: { value: new THREE.Vector2(-10, -10) },
        uBeatGains: { value: new THREE.Vector2(1, 1) },
        uLocalRayOrigin: { value: new THREE.Vector3(0, 0, 5) },
        uLocalRayDir: { value: new THREE.Vector3(0, 0, -1) },
        uPointerActive: { value: 0 },
        uLocalRippleCenter: { value: new THREE.Vector3(0, 0, 0) },
        uRippleAge: { value: -1 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.posMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenSimVertexShader,
      fragmentShader: simPosFragmentShader,
      uniforms: {
        uPosTex: { value: null },
        uVelTex: { value: null },
        uRestTex: { value: this.restTex },
        uSeedTex: { value: this.seedTex },
        uTime: { value: 0 },
        uDt: { value: 0.016 },
        uCoalesce: { value: 0 },
        uBreath: { value: -1 },
        uBeatOrigins: { value: new THREE.Vector2(-10, -10) },
        uBeatGains: { value: new THREE.Vector2(1, 1) },
        uLocalRayOrigin: { value: new THREE.Vector3(0, 0, 5) },
        uLocalRayDir: { value: new THREE.Vector3(0, 0, -1) },
        uPointerActive: { value: 0 },
        uLocalRippleCenter: { value: new THREE.Vector3(0, 0, 0) },
        uRippleAge: { value: -1 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(this.quadGeo, this.copyMat);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);

    this.readIndex = 0;

    // Seed initial position & zero velocity into ping-pong buffer 0
    this._runCopy(renderer, this.initPosTex, this.posTargets[0]);
    this._runCopy(renderer, this.zeroVelTex, this.velTargets[0]);
    renderer.setRenderTarget(null);

    this.enabled = true;
    this.shadersHealthy = true;
  }

  _probeRenderableType(renderer, gl) {
    const candidates = [THREE.FloatType, THREE.HalfFloatType];
    for (const type of candidates) {
      const probe = new THREE.WebGLRenderTarget(4, 4, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
      renderer.setRenderTarget(probe);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      renderer.setRenderTarget(null);
      probe.dispose();
      if (status === gl.FRAMEBUFFER_COMPLETE) {
        return type;
      }
    }
    return null;
  }

  _runCopy(renderer, srcTex, dstTarget) {
    this.copyMat.uniforms.uSourceTex.value = srcTex;
    this.mesh.material = this.copyMat;
    renderer.setRenderTarget(dstTarget);
    renderer.render(this.scene, this.camera);
  }

  get currentPosTexture() {
    return this.enabled ? this.posTargets[this.readIndex].texture : null;
  }

  get currentVelTexture() {
    return this.enabled ? this.velTargets[this.readIndex].texture : null;
  }

  step(renderer, params) {
    if (!this.enabled) return;

    const writeIndex = 1 - this.readIndex;
    const posRead = this.posTargets[this.readIndex];
    const velRead = this.velTargets[this.readIndex];
    const posWrite = this.posTargets[writeIndex];
    const velWrite = this.velTargets[writeIndex];

    // 1. Velocity integration pass
    const vu = this.velMat.uniforms;
    vu.uPosTex.value = posRead.texture;
    vu.uVelTex.value = velRead.texture;
    vu.uTime.value = params.time;
    vu.uDt.value = params.dt;
    vu.uCoalesce.value = params.coalesce;
    vu.uBreath.value = params.breath;
    vu.uCoreIgnition.value = params.coreIgnition;
    vu.uDiastolePull.value = params.diastolePull;
    vu.uBeatOrigins.value.set(params.beatOrigins[0], params.beatOrigins[1]);
    vu.uBeatGains.value.set(params.beatGains[0], params.beatGains[1]);
    vu.uLocalRayOrigin.value.copy(params.localRayOrigin);
    vu.uLocalRayDir.value.copy(params.localRayDir);
    vu.uPointerActive.value = params.pointerActive;
    vu.uLocalRippleCenter.value.copy(params.localRippleCenter);
    vu.uRippleAge.value = params.rippleAge;

    this.mesh.material = this.velMat;
    renderer.setRenderTarget(velWrite);
    renderer.render(this.scene, this.camera);

    // 2. Position integration & GPU manifold projection pass
    const pu = this.posMat.uniforms;
    pu.uPosTex.value = posRead.texture;
    pu.uVelTex.value = velWrite.texture;
    pu.uTime.value = params.time;
    pu.uDt.value = params.dt;
    pu.uCoalesce.value = params.coalesce;
    pu.uBreath.value = params.breath;
    pu.uBeatOrigins.value.set(params.beatOrigins[0], params.beatOrigins[1]);
    pu.uBeatGains.value.set(params.beatGains[0], params.beatGains[1]);
    pu.uLocalRayOrigin.value.copy(params.localRayOrigin);
    pu.uLocalRayDir.value.copy(params.localRayDir);
    pu.uPointerActive.value = params.pointerActive;
    pu.uLocalRippleCenter.value.copy(params.localRippleCenter);
    pu.uRippleAge.value = params.rippleAge;

    this.mesh.material = this.posMat;
    renderer.setRenderTarget(posWrite);
    renderer.render(this.scene, this.camera);

    this.readIndex = writeIndex;
  }

  dispose() {
    if (!this.enabled) return;
    this.posTargets.forEach((t) => t.dispose());
    this.velTargets.forEach((t) => t.dispose());
    this.restTex.dispose();
    this.seedTex.dispose();
    this.initPosTex.dispose();
    this.zeroVelTex.dispose();
    this.quadGeo.dispose();
    this.copyMat.dispose();
    this.velMat.dispose();
    this.posMat.dispose();
  }
}
