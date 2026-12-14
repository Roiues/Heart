import * as THREE from 'three';
import { backgroundVertexShader, backgroundFragmentShader } from '../shaders/background.glsl.js';
import { stardustVertexShader, stardustFragmentShader } from '../shaders/stardust.glsl.js';

export class AmbientSpace {
  constructor({ stardustCount, pixelRatio, viewportWidth, viewportHeight, baseCameraZ }) {
    this.group = new THREE.Group();

    // 1. Deep obsidian-wine-amethyst nebula background quad
    this.bgUniforms = {
      uTime: { value: 0 },
      uCoreSpark: { value: 0 },
      uBreath: { value: 0 },
      uResolution: { value: new THREE.Vector2(viewportWidth, viewportHeight) }
    };
    this.bgMaterial = new THREE.ShaderMaterial({
      vertexShader: backgroundVertexShader,
      fragmentShader: backgroundFragmentShader,
      uniforms: this.bgUniforms,
      depthWrite: false,
      depthTest: false
    });
    this.bgMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMaterial);
    this.bgMesh.frustumCulled = false;
    this.bgMesh.renderOrder = -10;
    this.group.add(this.bgMesh);

    // 2. Depth-of-field ambient stardust field
    this.stardustCount = stardustCount;
    const positions = new Float32Array(stardustCount * 3);
    const meta = new Float32Array(stardustCount * 4);

    for (let i = 0; i < stardustCount; i++) {
      const i3 = i * 3;
      const i4 = i * 4;

      // Distribute across wide deep-space cylinder avoiding direct overcrowding at core
      const angle = Math.random() * Math.PI * 2;
      const radius = 1.2 + Math.pow(Math.random(), 0.72) * 5.8;
      positions[i3] = Math.cos(angle) * radius;
      positions[i3 + 1] = (Math.random() - 0.5) * 9.0;
      positions[i3 + 2] = -7.5 + Math.random() * 10.7; // z in [-7.5, +3.2]

      meta[i4] = Math.random(); // seed
      meta[i4 + 1] = 0.5 + Math.random() * 0.9; // speed
      meta[i4 + 2] = Math.random(); // sizeRand
      meta[i4 + 3] = Math.random(); // warmth
    }

    this.dustGeometry = new THREE.BufferGeometry();
    this.dustGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.dustGeometry.setAttribute('aDustMeta', new THREE.BufferAttribute(meta, 4));
    this.dustGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 14.0);

    this.dustUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uViewportHeight: { value: viewportHeight },
      uBaseCameraZ: { value: baseCameraZ },
      uShockwave: { value: 1.0 },
      uIntro: { value: 0 }
    };

    this.dustMaterial = new THREE.ShaderMaterial({
      vertexShader: stardustVertexShader,
      fragmentShader: stardustFragmentShader,
      uniforms: this.dustUniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });

    this.dustPoints = new THREE.Points(this.dustGeometry, this.dustMaterial);
    this.dustPoints.frustumCulled = false;
    this.dustPoints.renderOrder = -2;
    this.group.add(this.dustPoints);
  }

  resize(pixelRatio, viewportWidth, viewportHeight, baseCameraZ) {
    this.bgUniforms.uResolution.value.set(viewportWidth, viewportHeight);
    this.dustUniforms.uPixelRatio.value = pixelRatio;
    this.dustUniforms.uViewportHeight.value = viewportHeight;
    this.dustUniforms.uBaseCameraZ.value = baseCameraZ;
  }

  update(state) {
    this.bgUniforms.uTime.value = state.elapsed;
    this.bgUniforms.uCoreSpark.value = state.coreSpark;
    this.bgUniforms.uBreath.value = state.breathValue;

    this.dustUniforms.uTime.value = state.elapsed;
    this.dustUniforms.uShockwave.value = state.shockwaveProgress;
    this.dustUniforms.uIntro.value = state.introProgress;
  }

  dispose() {
    this.bgMesh.geometry.dispose();
    this.bgMaterial.dispose();
    this.dustGeometry.dispose();
    this.dustMaterial.dispose();
  }
}
