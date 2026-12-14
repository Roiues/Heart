import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { compositeShader } from '../shaders/composite.glsl.js';

export class PostPipeline {
  constructor({ renderer, scene, camera, width, height, dpr, bloomRatio = 0.5 }) {
    this.renderer = renderer;
    this.bloomRatio = bloomRatio;

    const rtWidth = Math.max(1, Math.floor(width * dpr));
    const rtHeight = Math.max(1, Math.floor(height * dpr));

    const gl = renderer.getContext();
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const targetType = isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    const bloomW = Math.max(64, Math.floor(width * bloomRatio));
    const bloomH = Math.max(64, Math.floor(height * bloomRatio));
    this.baseBloomStrength = 0.52;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(bloomW, bloomH),
      this.baseBloomStrength,
      0.68,
      0.10
    );
    this.composer.addPass(this.bloomPass);

    this.compositePass = new ShaderPass(compositeShader);
    this.compositePass.uniforms.uResolution.value = new THREE.Vector2(rtWidth, rtHeight);
    this.composer.addPass(this.compositePass);
  }

  resize(width, height, dpr) {
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(
      Math.max(64, Math.floor(width * this.bloomRatio)),
      Math.max(64, Math.floor(height * this.bloomRatio))
    );
    this.compositePass.uniforms.uResolution.value.set(
      Math.max(1, Math.floor(width * dpr)),
      Math.max(1, Math.floor(height * dpr))
    );
  }

  render(beatWave, coreSpark) {
    const pulse = Math.max(0, beatWave);
    this.bloomPass.strength = this.baseBloomStrength + pulse * 0.16 + coreSpark * 0.06;
    this.compositePass.uniforms.uBeatPulse.value = pulse;
    this.composer.render();
  }

  dispose() {
    this.bloomPass.dispose();
    this.compositePass.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
