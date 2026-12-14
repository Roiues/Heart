import * as THREE from 'three';
import { HEART_ORIGIN_Y } from './HeartGeometryBuilder.js';

/**
 * Handles damped desktop mouse parallax, mobile touch presence field,
 * autonomous figure-8 camera breathing, and opening zoom pull-in.
 */
export class InteractionController {
  constructor(domElement, camera) {
    this.domElement = domElement;
    this.camera = camera;

    this.ndcTarget = new THREE.Vector2(0, 0);
    this.ndcSmooth = new THREE.Vector2(0, 0);

    this.pointerWorld = new THREE.Vector3(0, HEART_ORIGIN_Y, 0);
    this.pointerActive = 0;
    this.pointerDown = false;
    this.lastMoveTime = -10;
    this.arousal = 0;

    this.raycaster = new THREE.Raycaster();
    this.heartPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.rayHit = new THREE.Vector3();

    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerLeave = this._handlePointerLeave.bind(this);
    this._onTouchMove = this._handleTouchMove.bind(this);

    this.domElement.addEventListener('pointermove', this._onPointerMove, { passive: true });
    this.domElement.addEventListener('pointerdown', this._onPointerDown, { passive: true });
    window.addEventListener('pointerup', this._onPointerUp, { passive: true });
    window.addEventListener('pointercancel', this._onPointerUp, { passive: true });
    this.domElement.addEventListener('pointerleave', this._onPointerLeave, { passive: true });
    this.domElement.addEventListener('touchmove', this._onTouchMove, { passive: false });
  }

  _updateNdc(clientX, clientY) {
    const rect = this.domElement.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    this.ndcTarget.x = ((clientX - rect.left) / w) * 2 - 1;
    this.ndcTarget.y = -((clientY - rect.top) / h) * 2 + 1;
    this.lastMoveTime = performance.now() * 0.001;
  }

  _handlePointerMove(e) {
    this._updateNdc(e.clientX, e.clientY);
  }

  _handlePointerDown(e) {
    this.pointerDown = true;
    this._updateNdc(e.clientX, e.clientY);
  }

  _handlePointerUp() {
    this.pointerDown = false;
  }

  _handlePointerLeave() {
    this.pointerDown = false;
    this.ndcTarget.set(0, 0);
  }

  _handleTouchMove(e) {
    if (e.cancelable) e.preventDefault();
    if (e.touches && e.touches.length > 0) {
      this._updateNdc(e.touches[0].clientX, e.touches[0].clientY);
    }
  }

  update(dt, elapsed, introProgress, baseCameraZ) {
    const nowSec = performance.now() * 0.001;
    const recentlyMoved = nowSec - this.lastMoveTime < 1.6;
    const targetActive = this.pointerDown ? 1.0 : recentlyMoved ? 0.72 : 0.0;

    const activeRate = targetActive > this.pointerActive ? 6.0 : 1.4;
    this.pointerActive += (targetActive - this.pointerActive) * (1 - Math.exp(-activeRate * dt));

    // Gentle arousal increases BPM slightly when user lingers near the heart
    const distFromCenter = Math.hypot(this.ndcSmooth.x, this.ndcSmooth.y);
    const targetArousal =
      this.pointerActive * Math.max(0, 1.0 - distFromCenter * 0.85) * (this.pointerDown ? 1.0 : 0.65);
    this.arousal += (targetArousal - this.arousal) * (1 - Math.exp(-1.8 * dt));

    // Heavily damped parallax smoothing
    const damp = 1 - Math.exp(-2.4 * dt);
    this.ndcSmooth.x += (this.ndcTarget.x - this.ndcSmooth.x) * damp;
    this.ndcSmooth.y += (this.ndcTarget.y - this.ndcSmooth.y) * damp;

    // Autonomous cinematic camera breathing (incommensurate periods)
    const breatheX = Math.sin(elapsed * ((Math.PI * 2) / 13.7)) * 0.09;
    const breatheY = Math.sin(elapsed * ((Math.PI * 2) / 11.3) + 0.9) * 0.06;
    const breatheZ = Math.sin(elapsed * ((Math.PI * 2) / 16.9) + 1.7) * 0.08;

    // Opening pull-in from deeper space
    const invIntro = 1.0 - introProgress;
    const introZOffset = 1.25 * (invIntro * invIntro);

    this.camera.position.x = this.ndcSmooth.x * 0.42 + breatheX;
    this.camera.position.y = HEART_ORIGIN_Y * 0.65 + this.ndcSmooth.y * 0.26 + breatheY;
    this.camera.position.z = baseCameraZ + breatheZ + introZOffset;
    this.camera.lookAt(0, HEART_ORIGIN_Y * 0.82, 0);
    this.camera.updateMatrixWorld();

    // Project pointer onto z = 0 heart plane for subtle particle presence field
    this.raycaster.setFromCamera(this.ndcSmooth, this.camera);
    if (this.raycaster.ray.intersectPlane(this.heartPlane, this.rayHit)) {
      this.pointerWorld.copy(this.rayHit);
    }
  }

  dispose() {
    this.domElement.removeEventListener('pointermove', this._onPointerMove);
    this.domElement.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.domElement.removeEventListener('pointerleave', this._onPointerLeave);
    this.domElement.removeEventListener('touchmove', this._onTouchMove);
  }
}
