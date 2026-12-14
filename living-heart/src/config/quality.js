/**
 * Hardware tier detection and dynamic FPS governor.
 * Preserves identical visual luminance across particle budgets via densityGain.
 */

export function computeDensityGain(activeHeartParticles) {
  return Math.pow(24000 / Math.max(1000, activeHeartParticles), 0.56);
}

export function detectQualityTier(renderer) {
  const ua = navigator.userAgent || '';
  const coarsePointer =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches &&
    window.innerWidth < 1024;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || coarsePointer;

  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;

  let rendererName = '';
  try {
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      rendererName = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '');
    }
  } catch {
    rendererName = '';
  }

  const isSoftware = /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(rendererName);

  let preset;
  if (isMobile) {
    if (cores <= 4 || memory <= 3 || isSoftware) {
      preset = {
        tier: 'mobile-efficiency',
        isMobile: true,
        heartParticles: 10500,
        stardustParticles: 380,
        maxDpr: 1.5,
        bloomRatio: 0.4
      };
    } else {
      preset = {
        tier: 'mobile-high',
        isMobile: true,
        heartParticles: 16000,
        stardustParticles: 600,
        maxDpr: 2.0,
        bloomRatio: 0.5
      };
    }
  } else {
    if (cores <= 4 || memory <= 4 || isSoftware) {
      preset = {
        tier: 'desktop-balanced',
        isMobile: false,
        heartParticles: 24000,
        stardustParticles: 950,
        maxDpr: 1.75,
        bloomRatio: 0.5
      };
    } else {
      preset = {
        tier: 'desktop-high',
        isMobile: false,
        heartParticles: 36000,
        stardustParticles: 1400,
        maxDpr: 2.0,
        bloomRatio: 0.5
      };
    }
  }

  return {
    ...preset,
    densityGain: computeDensityGain(preset.heartParticles)
  };
}

export class FpsGovernor {
  constructor({ totalParticles, initialDpr, onQualityAdjust }) {
    this.totalParticles = totalParticles;
    this.currentDpr = initialDpr;
    this.currentRatio = 1.0;
    this.onQualityAdjust = onQualityAdjust;

    this.warmupSeconds = 2.5;
    this.elapsed = 0;
    this.deltas = [];
    this.windowSize = 90;
    this.adjustments = 0;
    this.maxAdjustments = 2;
    this.cooldown = 0;
  }

  update(dt) {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.adjustments >= this.maxAdjustments) return;

    this.elapsed += dt;
    if (this.elapsed < this.warmupSeconds) return;

    if (this.cooldown > 0) {
      this.cooldown -= dt;
      return;
    }

    this.deltas.push(dt);
    if (this.deltas.length < this.windowSize) return;

    let sum = 0;
    for (let i = 0; i < this.deltas.length; i++) {
      sum += this.deltas[i];
    }
    const avgDt = sum / this.deltas.length;
    const avgFps = avgDt > 0 ? 1 / avgDt : 60;
    this.deltas.length = 0;

    if (avgFps < 44) {
      this.adjustments++;
      this.currentRatio = Number((this.currentRatio * 0.72).toFixed(3));
      this.currentDpr = Math.max(1.0, Number((this.currentDpr - 0.25).toFixed(2)));
      this.cooldown = 2.5;
      if (this.onQualityAdjust) {
        this.onQualityAdjust(this.currentRatio, this.currentDpr);
      }
    }
  }
}
