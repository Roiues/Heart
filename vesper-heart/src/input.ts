/** Pointer, mouse and touch, reduced to one quiet stream of influence. */
export class Presence {
  /** Target normalized device coordinates, x right, y up, both in [-1, 1]. */
  targetX = 0;
  targetY = 0;
  /** Smoothed coordinates actually used by the camera and shaders. */
  x = 0;
  y = 0;
  targetStrength = 0;
  strength = 0;
  /** A short, soft burst triggered by a tap or click. */
  pulse = 0;
  touching = false;
  mouseInside = false;

  private gestureSent = false;

  constructor(
    private readonly el: HTMLElement,
    private readonly onGesture: () => void,
  ) {
    el.addEventListener('pointerdown', this.onDown, { passive: true });
    el.addEventListener('pointermove', this.onMove, { passive: true });
    el.addEventListener('pointerup', this.onUp, { passive: true });
    el.addEventListener('pointercancel', this.onUp, { passive: true });
    el.addEventListener('pointerleave', this.onLeave, { passive: true });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey, { passive: true });
  }

  private gesture(): void {
    if (this.gestureSent) return;
    this.gestureSent = true;
    this.onGesture();
  }

  private setFromEvent(e: PointerEvent): void {
    const rect = this.el.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.targetX = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / w) * 2 - 1));
    this.targetY = Math.max(-1, Math.min(1, -(((e.clientY - rect.top) / h) * 2 - 1)));
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.gesture();
    this.setFromEvent(e);
    this.targetStrength = this.touching ? 1.35 : 1;
    this.pulse = 1;
    if (e.pointerType === 'touch') {
      this.touching = true;
      this.targetStrength = 1;
    } else {
      this.mouseInside = true;
    }
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (!this.touching) return;
    } else {
      this.mouseInside = true;
    }
    this.setFromEvent(e);
    this.targetStrength = 1;
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || this.touching) {
      this.touching = false;
      this.targetStrength = 0;
      this.targetX = 0;
      this.targetY = 0;
      this.pulse = Math.max(this.pulse, 0.7);
    }
  };

  private readonly onLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    this.mouseInside = false;
    this.targetStrength = 0;
    this.targetX = 0;
    this.targetY = 0;
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    this.gesture();
  };

  update(dt: number): void {
    const speed = this.touching ? 6.5 : 2.6;
    const k = 1 - Math.exp(-dt * speed);
    this.x += (this.targetX - this.x) * k;
    this.y += (this.targetY - this.y) * k;
    const sk = 1 - Math.exp(-dt * (this.targetStrength > this.strength ? 5.5 : 2.2));
    this.strength += (this.targetStrength - this.strength) * sk;
    this.pulse *= Math.exp(-dt * 2.4);
    if (this.pulse < 0.001) this.pulse = 0;
  }
}
