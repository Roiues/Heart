/**
 * Responsive Quality Profile, Camera Framing & Adaptive Performance Governor for AETHER COR.
 */

export const CAMERA_FOV_DEG = 36;
export const CAMERA_FOV_RAD = (CAMERA_FOV_DEG * Math.PI) / 180;
export const DESKTOP_SIM_TOTAL = 320 * 256; // 81,920 GPGPU particles

export function detectQualityProfile() {
  const ua = navigator.userAgent || '';
  const isTouch = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
  const minDim = Math.min(window.innerWidth || 1280, window.innerHeight || 720);
  const isMobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || (isTouch && minDim <= 900);

  if (isMobile) {
    return {
      isMobile: true,
      simWidth: 200,
      simHeight: 180, // 36,000 GPGPU particles
      dustCount: 1500,
      maxDpr: 1.65,
      bloomLevels: 4,
    };
  }

  return {
    isMobile: false,
    simWidth: 320,
    simHeight: 256, // 81,920 GPGPU particles
    dustCount: 3200,
    maxDpr: 2.0,
    bloomLevels: 5,
  };
}

/**
 * Computes responsive camera distance and particle optical compensation so the heart
 * looks monumental and unclipped across ultrawide monitors and iPhone portrait screens.
 */
export function computeResponsiveFraming(width, height) {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const aspect = Math.max(0.32, safeW / safeH);
  const tanHalf = Math.tan(CAMERA_FOV_RAD * 0.5);

  const distH = 1.13 / (tanHalf * 0.68);
  const distW = 1.19 / (tanHalf * aspect * 0.83);
  const camDist = Math.max(distH, distW, 4.95);

  const heartOffsetY = aspect < 0.75 ? 0.04 : 0.01;
  const distanceSizeComp = Math.pow(camDist / 5.11, 0.58);

  return {
    camDist,
    aspect,
    heartOffsetY,
    distanceSizeComp,
  };
}

/**
 * Monitors frame rate after opening sequence and gracefully trims renderScale / drawRatio
 * while compensating per-particle optical density so perceived luminance remains steady.
 */
export class AdaptiveGovernor {
  constructor(totalSimParticles) {
    this.totalSimParticles = totalSimParticles;
    this.renderScale = 1.0;
    this.drawRatio = 1.0;
    this.fps = 60;

    this._frames = 0;
    this._accum = 0;
    this._renderScaleSteps = [1.0, 0.86, 0.74];
    this._drawRatioSteps = [1.0, 0.82, 0.66];
    this._renderStepIdx = 0;
    this._drawStepIdx = 0;
  }

  get activeSimParticles() {
    return Math.max(1, Math.floor(this.totalSimParticles * this.drawRatio));
  }

  get densityCompensation() {
    return Math.pow(DESKTOP_SIM_TOTAL / this.activeSimParticles, 0.58);
  }

  update(dt, elapsedTime) {
    this._frames += 1;
    this._accum += dt;

    if (this._accum < 1.5) {
      return false;
    }

    this.fps = this._frames / this._accum;
    this._frames = 0;
    this._accum = 0;

    if (elapsedTime <= 5.2) {
      return false;
    }

    if (this.fps < 46 && this._renderStepIdx < this._renderScaleSteps.length - 1) {
      this._renderStepIdx += 1;
      this.renderScale = this._renderScaleSteps[this._renderStepIdx];
      return true;
    }

    if (this.fps < 44 && this._drawStepIdx < this._drawRatioSteps.length - 1) {
      this._drawStepIdx += 1;
      this.drawRatio = this._drawRatioSteps[this._drawStepIdx];
    }

    return false;
  }
}
