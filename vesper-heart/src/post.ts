import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import finalFrag from './shaders/final.frag?raw';
import screenVert from './shaders/screen.vert?raw';
import type { QualityPreset } from './quality';

type FinalUniforms = {
  tDiffuse: THREE.IUniform<THREE.Texture | null>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uTime: THREE.IUniform<number>;
  uAspect: THREE.IUniform<number>;
  uBeat: THREE.IUniform<number>;
  uGlow: THREE.IUniform<number>;
  uTouch: THREE.IUniform<number>;
  uFade: THREE.IUniform<number>;
  uExposure: THREE.IUniform<number>;
};

export interface PostSystem {
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  uniforms: FinalUniforms;
  setSize: (width: number, height: number, pixelRatio: number) => void;
  setBloomStrength: (strength: number) => void;
}

export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  preset: QualityPreset,
): PostSystem {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
  });
  target.texture.minFilter = THREE.LinearFilter;
  target.texture.magFilter = THREE.LinearFilter;

  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    preset.bloomStrength,
    preset.bloomRadius,
    preset.bloomThreshold,
  );
  composer.addPass(bloom);

  const finalMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uAspect: { value: 1 },
      uBeat: { value: 0 },
      uGlow: { value: 0 },
      uTouch: { value: 0 },
      uFade: { value: 0 },
      uExposure: { value: 1.1 },
    },
    vertexShader: screenVert,
    fragmentShader: finalFrag,
    depthTest: false,
    depthWrite: false,
  });

  const finalPass = new ShaderPass(finalMaterial);
  composer.addPass(finalPass);

  const uniforms = finalMaterial.uniforms as unknown as FinalUniforms;

  const setSize = (width: number, height: number, pixelRatio: number): void => {
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    uniforms.uAspect.value = width / Math.max(1, height);
  };

  return {
    composer,
    bloom,
    uniforms,
    setSize,
    setBloomStrength: (strength: number) => {
      bloom.strength = strength;
    },
  };
}
