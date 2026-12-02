// The battle camera's aim (the game's own composer on the battle camera): it never moves the camera; each frame it
// frames the tracked units by their spawn points (feet and head: unit height plus the arena's height offset) and the
// open spawn points while a summon is placed. The points are seen from the camera onto a plane through the world
// origin facing the camera and boxed (both boxes start at the last aim point); the box in the plane's own axes, each
// point a unit radius wide, gives the height to frame. The aim point is the box's centre pulled a little toward the
// focus unit (whose turn it is, or the target being picked), eased by the frame damping, and so is the height; the
// field of view frames that height at the aim point's distance (clamped), then the composer turns the camera to put
// the aim point at its screen position. Without tracked units it is just the composer.
import * as THREE from "three";
import { Composer, type ComposerSettings } from "./components";
import type { VirtualCamera } from "./camera";
import type { CameraState } from "./state";
import { damp, DEG, lookRotation } from "./math";

export interface BattleComposerSettings extends ComposerSettings {
  groupFramingSize: number;
  frameDamping: number;
  minimumFov: number;
  maximumFov: number;
  focusWeight: number;
  unitHeight: number;
  unitRadius: number;
}

/** what the composer frames this frame (engine space); the caller fills it */
export interface BattleFraming {
  /** spawn points of the tracked units */
  units: THREE.Vector3[];
  unitCount: number;
  /** open spawn points while a summon is placed */
  extra: THREE.Vector3[];
  extraCount: number;
  /** the focus unit's spawn point, or null */
  focus: THREE.Vector3 | null;
  /** the arena's height offset (added to the unit height) */
  heightModifier: number;
}

const normal = new THREE.Vector3();
const q = new THREE.Quaternion();
const view = new THREE.Matrix4();
const inverse = new THREE.Matrix4();
const one = new THREE.Vector3(1, 1, 1);
const zero = new THREE.Vector3();
const ray = new THREE.Vector3();
const hit = new THREE.Vector3();
const local = new THREE.Vector3();
const head = new THREE.Vector3();
const want = new THREE.Vector3();
const camPos = new THREE.Vector3();
const bb = new THREE.Box3();
const aligned = new THREE.Box3();
const size = new THREE.Vector3();

export class BattleComposer extends Composer {
  private readonly prevLookAt = new THREE.Vector3();
  private prevHeight = 0;
  /** the field of view it set last (an ability camera zooms relative to it) */
  currentFov = 0;

  constructor(
    readonly b: BattleComposerSettings,
    private readonly framing: () => BattleFraming,
  ) {
    super(b);
  }

  private add(t: THREE.Vector3): void {
    // the point seen from the camera, on the plane through the origin facing it
    ray.copy(t).sub(camPos);
    const denom = normal.dot(ray);
    if (Math.abs(denom) < 1e-6) return;
    const d = -normal.dot(camPos) / denom;
    if (d < 0) return;
    hit.copy(camPos).addScaledVector(ray, d);
    bb.expandByPoint(hit);
    local.copy(hit).applyMatrix4(inverse);
    const r = this.b.unitRadius;
    aligned.expandByPoint(head.set(local.x - r, local.y, local.z));
    aligned.expandByPoint(head.set(local.x + r, local.y, local.z));
  }

  override mutate(vcam: VirtualCamera, state: CameraState, dt: number): void {
    const f = this.framing();
    if (!f.unitCount) return super.mutate(vcam, state, dt);
    const b = this.b;
    state.correctedPosition(camPos);
    normal.copy(this.prevLookAt).sub(camPos).normalize();
    view.compose(zero, lookRotation(normal, state.referenceUp, q), one);
    inverse.copy(view).invert();
    bb.min.copy(this.prevLookAt);
    bb.max.copy(this.prevLookAt);
    aligned.min.copy(this.prevLookAt);
    aligned.max.copy(this.prevLookAt);
    const lift = b.unitHeight + f.heightModifier;
    for (let i = 0; i < f.unitCount; i++) {
      const s = f.units[i]!;
      this.add(s);
      this.add(want.set(s.x, s.y + lift, s.z));
    }
    for (let i = 0; i < f.extraCount; i++) this.add(f.extra[i]!);
    bb.getCenter(want);
    if (f.focus) want.lerp(f.focus, b.focusWeight);
    if (dt >= 0) {
      want.sub(this.prevLookAt);
      want.set(damp(want.x, b.frameDamping, dt), damp(want.y, b.frameDamping, dt), damp(want.z, b.frameDamping, dt)).add(this.prevLookAt);
    }
    this.prevLookAt.copy(want);
    state.referenceLookAt.copy(this.lookAtPoint(vcam, want));
    aligned.getSize(size);
    const framing = Math.max(1e-4, b.groupFramingSize);
    let height = Math.max(Math.max(1e-4, size.x) / (framing * state.lens.aspect), Math.max(1e-4, size.y) / framing);
    if (dt >= 0) height = this.prevHeight + damp(height - this.prevHeight, b.frameDamping, dt);
    this.prevHeight = height;
    const d = this.trackedPoint.distanceTo(camPos);
    const fov = d < 1e-4 ? 179 : (2 * Math.atan((height * 0.5) / d)) / DEG;
    state.lens.fov = Math.min(Math.max(fov, b.minimumFov), b.maximumFov);
    this.currentFov = state.lens.fov;
    super.mutate(vcam, state, dt);
  }
}

/** a framing record to fill each frame without allocating */
export function framingBuffer(): BattleFraming {
  return { units: [], unitCount: 0, extra: [], extraCount: 0, focus: null, heightModifier: 0 };
}

/** puts `n` points into a framing list, growing it as needed */
export function setPoint(list: THREE.Vector3[], i: number, x: number, y: number, z: number): void {
  const v = list[i] ?? (list[i] = new THREE.Vector3());
  v.set(x, y, z);
}
