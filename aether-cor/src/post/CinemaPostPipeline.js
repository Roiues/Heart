/**
 * Cinema HDR Post-Processing Pipeline for AETHER COR:
 *   1. HDR Scene Render Target (HalfFloat16 with automatic RGBA8 fallback)
 *   2. 4..5-Level Soft-Knee Dual-Kawase Downsample + 9-Tap Tent Upsample Bloom
 *   3. Master Cinema Composite with Romantic Hue-Preserving Filmic Tone Mapping
 */

import * as THREE from 'three';

const postVertexShader = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const bloomDownFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexelSize;
uniform int uFirstPass;
uniform float uThreshold;
uniform float uKnee;

out vec4 fragColor;

vec3 softThreshold(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = (soft * soft) / (4.0 * uKnee + 1e-4);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  return c * max(0.0, contrib);
}

void main() {
  vec2 h = uTexelSize;
  vec3 c  = texture(uTex, vUv).rgb * 0.5;
  vec3 tl = texture(uTex, vUv + vec2(-h.x,  h.y)).rgb * 0.125;
  vec3 tr = texture(uTex, vUv + vec2( h.x,  h.y)).rgb * 0.125;
  vec3 bl = texture(uTex, vUv + vec2(-h.x, -h.y)).rgb * 0.125;
  vec3 br = texture(uTex, vUv + vec2( h.x, -h.y)).rgb * 0.125;

  vec3 sum = c + tl + tr + bl + br;
  if (uFirstPass == 1) {
    sum = softThreshold(sum);
  }

  fragColor = vec4(sum, 1.0);
}
`;

const bloomUpFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec2 vUv;
uniform sampler2D uLowMip;
uniform sampler2D uHighMip;
uniform vec2 uTexelSize;
uniform float uBlendWeight;

out vec4 fragColor;

void main() {
  vec2 h = uTexelSize * 1.15;
  vec3 s = vec3(0.0);
  s += texture(uLowMip, vUv + vec2(-h.x,  h.y)).rgb * 1.0;
  s += texture(uLowMip, vUv + vec2( 0.0,  h.y)).rgb * 2.0;
  s += texture(uLowMip, vUv + vec2( h.x,  h.y)).rgb * 1.0;
  s += texture(uLowMip, vUv + vec2(-h.x,  0.0)).rgb * 2.0;
  s += texture(uLowMip, vUv).rgb                    * 4.0;
  s += texture(uLowMip, vUv + vec2( h.x,  0.0)).rgb * 2.0;
  s += texture(uLowMip, vUv + vec2(-h.x, -h.y)).rgb * 1.0;
  s += texture(uLowMip, vUv + vec2( 0.0, -h.y)).rgb * 2.0;
  s += texture(uLowMip, vUv + vec2( h.x, -h.y)).rgb * 1.0;
  s *= (1.0 / 16.0);

  vec3 base = texture(uHighMip, vUv).rgb;
  fragColor = vec4(base + s * uBlendWeight, 1.0);
}
`;

const compositeFragmentShader = /* glsl */ `
precision highp float;
precision highp int;

in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uTime;
uniform float uPulse;
uniform float uBreath;
uniform float uFade;

out vec4 fragColor;

// Romantic Hue-Preserving Filmic Tone Mapper:
// Preserves Bordeaux/crimson/rose chromatic purity while smoothly pearling extreme peaks.
vec3 romanticFilmic(vec3 x) {
  float lum = dot(x, vec3(0.2126, 0.7152, 0.0722));
  if (lum < 1e-5) return vec3(0.0);

  // Soft shoulder compression on luminance
  float mappedLum = (lum * (1.18 + 0.14 * lum)) / (1.0 + 0.92 * lum + 0.14 * lum * lum);
  vec3 huePreserved = x * (mappedLum / lum);

  // Subtle pearl-blush desaturation only on incandescent highlights (lum > 1.65)
  float bleach = smoothstep(1.65, 4.8, lum) * 0.42;
  vec3 pearlWhite = vec3(1.0, 0.91, 0.94) * min(1.0, mappedLum);
  return clamp(mix(huePreserved, pearlWhite, bleach), 0.0, 1.0);
}

float triangularDither(vec2 p) {
  float n1 = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  float n2 = fract(sin(dot(p + 17.13, vec2(39.346, 11.135))) * 24634.6345);
  return (n1 + n2 - 1.0) / 255.0;
}

void main() {
  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);

  // Micro-lens breathing radial warp (restrained glass depth)
  float lensScale = 1.0 - (0.008 + 0.004 * max(0.0, uPulse)) * r2;
  vec2 lensUv = 0.5 + centered * lensScale;

  // Ultra-subtle peripheral radial chromatic dispersion
  vec2 caOffset = centered * (0.00085 + 0.0006 * max(0.0, uPulse)) * r2;
  float sceneR = texture(uScene, clamp(lensUv + caOffset, vec2(0.001), vec2(0.999))).r;
  float sceneG = texture(uScene, clamp(lensUv, vec2(0.001), vec2(0.999))).g;
  float sceneB = texture(uScene, clamp(lensUv - caOffset, vec2(0.001), vec2(0.999))).b;
  vec3 scene = vec3(sceneR, sceneG, sceneB);

  vec3 bloom = texture(uBloom, clamp(lensUv, vec2(0.001), vec2(0.999))).rgb;

  vec3 hdr = scene + bloom * (0.58 + 0.14 * max(0.0, uPulse) + 0.03 * uBreath);

  // Soft museum vignette
  float vig = smoothstep(1.16, 0.24, length(centered * vec2(1.06, 0.96)));
  hdr *= (0.56 + 0.44 * vig);
  hdr *= uFade;

  vec3 mapped = romanticFilmic(hdr * 1.06);
  vec3 srgb = pow(max(vec3(0.0), mapped), vec3(1.0 / 2.2));
  srgb += triangularDither(gl_FragCoord.xy + fract(uTime) * 100.0);

  fragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
`;

export class CinemaPostPipeline {
  constructor(renderer, bloomLevels = 5) {
    this.bloomLevels = bloomLevels;
    this.useHDR = this._probeHalfFloat(renderer);

    this.sceneTarget = null;
    this.downMips = [];
    this.upMips = [];
    this.width = 1;
    this.height = 1;

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.BufferGeometry();
    this.quadGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
    );

    this.downMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: postVertexShader,
      fragmentShader: bloomDownFragmentShader,
      uniforms: {
        uTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uFirstPass: { value: 1 },
        uThreshold: { value: 0.32 },
        uKnee: { value: 0.22 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.upMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: postVertexShader,
      fragmentShader: bloomUpFragmentShader,
      uniforms: {
        uLowMip: { value: null },
        uHighMip: { value: null },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uBlendWeight: { value: 0.80 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: postVertexShader,
      fragmentShader: compositeFragmentShader,
      uniforms: {
        uScene: { value: null },
        uBloom: { value: null },
        uTime: { value: 0 },
        uPulse: { value: 0 },
        uBreath: { value: -1 },
        uFade: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.mesh.frustumCulled = false;
    this.postScene = new THREE.Scene();
    this.postScene.add(this.mesh);
  }

  _probeHalfFloat(renderer) {
    const gl = renderer.getContext();
    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_half_float_linear');

    const probe = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    renderer.setRenderTarget(probe);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    renderer.setRenderTarget(null);
    probe.dispose();
    return status === gl.FRAMEBUFFER_COMPLETE;
  }

  _makeTarget(w, h) {
    return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      type: this.useHDR ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
  }

  _disposeTargets() {
    if (this.sceneTarget) this.sceneTarget.dispose();
    for (const m of this.downMips) m.dispose();
    for (const m of this.upMips) m.dispose();
    this.sceneTarget = null;
    this.downMips = [];
    this.upMips = [];
  }

  resize(pixelWidth, pixelHeight) {
    const w = Math.max(2, Math.floor(pixelWidth));
    const h = Math.max(2, Math.floor(pixelHeight));
    if (w === this.width && h === this.height && this.sceneTarget) return;

    this.width = w;
    this.height = h;
    this._disposeTargets();

    this.sceneTarget = this._makeTarget(w, h);

    let mw = Math.max(1, w >> 1);
    let mh = Math.max(1, h >> 1);
    for (let i = 0; i < this.bloomLevels; i++) {
      this.downMips.push(this._makeTarget(mw, mh));
      if (Math.min(mw, mh) <= 12) break;
      mw = Math.max(1, mw >> 1);
      mh = Math.max(1, mh >> 1);
    }

    for (let i = 0; i < this.downMips.length - 1; i++) {
      this.upMips.push(this._makeTarget(this.downMips[i].width, this.downMips[i].height));
    }
  }

  beginScene(renderer) {
    renderer.setRenderTarget(this.sceneTarget);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
  }

  finishPost(renderer, { time, pulse, breath, fade }) {
    // 1. Dual-Kawase Downsample Passes
    this.mesh.material = this.downMat;
    let prev = this.sceneTarget;
    for (let i = 0; i < this.downMips.length; i++) {
      const dst = this.downMips[i];
      this.downMat.uniforms.uTex.value = prev.texture;
      this.downMat.uniforms.uTexelSize.value.set(1.0 / prev.width, 1.0 / prev.height);
      this.downMat.uniforms.uFirstPass.value = i === 0 ? 1 : 0;

      renderer.setRenderTarget(dst);
      renderer.render(this.postScene, this.camera);
      prev = dst;
    }

    // 2. 9-Tap Tent Upsample Passes
    let bloomTex = this.downMips[0].texture;
    if (this.upMips.length > 0) {
      this.mesh.material = this.upMat;
      let lowSrc = this.downMips[this.downMips.length - 1];
      for (let i = this.upMips.length - 1; i >= 0; i--) {
        const dst = this.upMips[i];
        const highSrc = this.downMips[i];
        this.upMat.uniforms.uLowMip.value = lowSrc.texture;
        this.upMat.uniforms.uHighMip.value = highSrc.texture;
        this.upMat.uniforms.uTexelSize.value.set(1.0 / lowSrc.width, 1.0 / lowSrc.height);

        renderer.setRenderTarget(dst);
        renderer.render(this.postScene, this.camera);
        lowSrc = dst;
      }
      bloomTex = this.upMips[0].texture;
    }

    // 3. Final Cinema Filmic Composite to Screen
    this.mesh.material = this.compositeMat;
    this.compositeMat.uniforms.uScene.value = this.sceneTarget.texture;
    this.compositeMat.uniforms.uBloom.value = bloomTex;
    this.compositeMat.uniforms.uTime.value = time;
    this.compositeMat.uniforms.uPulse.value = pulse;
    this.compositeMat.uniforms.uBreath.value = breath;
    this.compositeMat.uniforms.uFade.value = fade;

    renderer.setRenderTarget(null);
    renderer.render(this.postScene, this.camera);
  }

  dispose() {
    this._disposeTargets();
    this.quadGeo.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.compositeMat.dispose();
  }
}
