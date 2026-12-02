// The camera pipeline's components: the composer (turns the camera so its target sits at a screen position, eased
// through a soft zone), the group composer (also zooms to fit a target group), hard look-at, the transposer (follows
// a target at an offset) and multi-channel Perlin noise.
import * as THREE from "three";
import { Stage, type CineComponent, type VirtualCamera } from "./camera";
import type { CameraState } from "./state";
import {
  almostZero,
  angle,
  applyCameraRotation,
  cameraRotationToTarget,
  damp,
  dampVector,
  DEG,
  EPSILON,
  euler,
  eulerAngles,
  FORWARD,
  lookRotation,
  UP,
} from "./math";
import { TargetGroup } from "./target-group";
import type { NoiseProfile } from "./noise";
import { noiseAt } from "./noise";

interface Rect {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export interface ComposerSettings {
  trackedObjectOffset: [number, number, number];
  lookaheadTime: number;
  horizontalDamping: number;
  verticalDamping: number;
  screenX: number;
  screenY: number;
  deadZoneWidth: number;
  deadZoneHeight: number;
  softZoneWidth: number;
  softZoneHeight: number;
  biasX: number;
  biasY: number;
}

export const DEFAULT_COMPOSER_SETTINGS: ComposerSettings = {
  trackedObjectOffset: [0, 0, 0],
  lookaheadTime: 0,
  horizontalDamping: 0.5,
  verticalDamping: 0.5,
  screenX: 0.5,
  screenY: 0.5,
  deadZoneWidth: 0,
  deadZoneHeight: 0,
  softZoneWidth: 0.8,
  softZoneHeight: 0.8,
  biasX: 0,
  biasY: 0,
};

const t1 = new THREE.Vector3();
const t2 = new THREE.Vector3();
const t3 = new THREE.Vector3();
const r2 = new THREE.Vector2();
const q1 = new THREE.Quaternion();
const soft: Rect = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
const hard: Rect = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
const work: Rect = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };

/** a screen rectangle (0..1 across, y down) as fractions of the field of view's angles */
function screenToFov(r: Rect, fov: number, fovH: number, aspect: number, out: Rect): Rect {
  const tanV = Math.tan((fov * DEG) / 2);
  const tanH = tanV * aspect;
  const v = (y: number) => (fov / 2 + Math.atan((y * 2 - 1) * tanV) / DEG) / fov;
  const h = (x: number) => (fovH / 2 + Math.atan((x * 2 - 1) * tanH) / DEG) / fovH;
  out.yMin = v(r.yMin);
  out.yMax = v(r.yMax);
  out.xMin = h(r.xMin);
  out.xMax = h(r.xMax);
  return out;
}

/** Turns the camera so its target sits at a screen position: anywhere in the dead zone, eased in from the soft zone. */
export class Composer implements CineComponent {
  readonly stage = Stage.Aim;
  readonly trackedPoint = new THREE.Vector3();
  private readonly camPosPrev = new THREE.Vector3();
  private readonly lookAtPrev = new THREE.Vector3();
  private readonly screenOffsetPrev = new THREE.Vector2();
  private readonly orientPrev = new THREE.Quaternion();

  constructor(readonly s: ComposerSettings = { ...DEFAULT_COMPOSER_SETTINGS }) {}

  /** the point to frame: the target's plus the tracked offset (in the target's turn) */
  protected lookAtPoint(vcam: VirtualCamera, lookAt: THREE.Vector3): THREE.Vector3 {
    const target = vcam.lookAt;
    const o = this.s.trackedObjectOffset;
    this.trackedPoint.copy(lookAt);
    if (target && (o[0] || o[1] || o[2])) this.trackedPoint.add(t1.set(o[0], o[1], o[2]).applyQuaternion(target.rotation));
    return this.trackedPoint;
  }

  prePipeline(vcam: VirtualCamera, state: CameraState): void {
    if (vcam.lookAt && state.hasLookAt) state.referenceLookAt.copy(this.lookAtPoint(vcam, state.referenceLookAt));
  }

  private softRect(out: Rect): Rect {
    const s = this.s;
    out.xMin = s.screenX - s.deadZoneWidth / 2;
    out.yMin = s.screenY - s.deadZoneHeight / 2;
    out.xMax = out.xMin + s.deadZoneWidth;
    out.yMax = out.yMin + s.deadZoneHeight;
    return out;
  }

  private hardRect(out: Rect): Rect {
    const s = this.s;
    out.xMin = s.screenX - s.softZoneWidth / 2 + s.biasX * (s.softZoneWidth - s.deadZoneWidth);
    out.yMin = s.screenY - s.softZoneHeight / 2 + s.biasY * (s.softZoneHeight - s.deadZoneHeight);
    out.xMax = out.xMin + s.softZoneWidth;
    out.yMax = out.yMin + s.softZoneHeight;
    return out;
  }

  mutate(vcam: VirtualCamera, state: CameraState, dt: number): void {
    if (!vcam.lookAt || !state.hasLookAt) return;
    const corrected = state.correctedPosition(t3);
    const targetDistance = t1.copy(this.trackedPoint).sub(corrected).length();
    if (targetDistance < EPSILON) {
      if (dt >= 0) state.rawOrientation.copy(this.orientPrev);
      return;
    }
    const fov = state.lens.fov;
    const aspect = state.lens.aspect;
    const fovH = (2 * Math.atan(Math.tan((fov * DEG) / 2) * aspect)) / DEG;
    const rig = q1.copy(state.rawOrientation);
    const softFov = screenToFov(this.softRect(soft), fov, fovH, aspect, soft);
    if (dt < 0) {
      // snap: the target to the centre of the dead zone
      const cx = (softFov.xMin + softFov.xMax) / 2;
      const cy = (softFov.yMin + softFov.yMax) / 2;
      work.xMin = work.xMax = cx;
      work.yMin = work.yMax = cy;
      this.rotateToScreenBounds(state, work, rig, fov, fovH, -1);
    } else {
      // from last frame's framing (with this frame's up)
      t1.copy(this.lookAtPrev).sub(t2.copy(this.camPosPrev).add(state.positionDampingBypass));
      if (almostZero(t1)) lookRotation(t2.copy(FORWARD).applyQuaternion(this.orientPrev), state.referenceUp, rig);
      else {
        lookRotation(t1, state.referenceUp, rig);
        applyCameraRotation(rig, r2.copy(this.screenOffsetPrev).negate(), state.referenceUp, rig);
      }
      const hardFov = screenToFov(this.hardRect(hard), fov, fovH, aspect, hard);
      this.rotateToScreenBounds(state, hardFov, rig, fov, fovH, -1);
      this.rotateToScreenBounds(state, softFov, rig, fov, fovH, dt);
    }
    this.camPosPrev.copy(state.correctedPosition(t3));
    this.lookAtPrev.copy(this.trackedPoint);
    this.orientPrev.copy(rig).normalize();
    cameraRotationToTarget(this.orientPrev, t1.copy(this.lookAtPrev).sub(this.camPosPrev), state.referenceUp, this.screenOffsetPrev);
    state.rawOrientation.copy(this.orientPrev);
  }

  private rotateToScreenBounds(state: CameraState, rect: Rect, rig: THREE.Quaternion, fov: number, fovH: number, dt: number): void {
    const dir = t2.copy(this.trackedPoint).sub(state.correctedPosition(t3));
    const rot = cameraRotationToTarget(rig, dir, state.referenceUp, r2);
    const r = clampVertical(rect, dir, state.referenceUp, fov);
    let min = (r.yMin - 0.5) * fov;
    let max = (r.yMax - 0.5) * fov;
    rot.x = rot.x < min ? rot.x - min : rot.x > max ? rot.x - max : 0;
    min = (r.xMin - 0.5) * fovH;
    max = (r.xMax - 0.5) * fovH;
    rot.y = rot.y < min ? rot.y - min : rot.y > max ? rot.y - max : 0;
    if (dt >= 0) {
      rot.x = damp(rot.x, this.s.verticalDamping, dt);
      rot.y = damp(rot.y, this.s.horizontalDamping, dt);
    }
    applyCameraRotation(rig, rot, state.referenceUp, rig);
  }
}

const clamped: Rect = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };

/** keeps a screen rectangle off the poles when the camera looks nearly straight up or down */
function clampVertical(r: Rect, dir: THREE.Vector3, up: THREE.Vector3, fov: number): Rect {
  Object.assign(clamped, r);
  const a = angle(dir, up);
  const half = fov / 2 + 1;
  if (a < half) {
    const maxY = 1 - (half - a) / fov;
    if (clamped.yMax > maxY) {
      clamped.yMin = Math.min(clamped.yMin, maxY);
      clamped.yMax = Math.min(clamped.yMax, maxY);
      return clamped;
    }
  }
  if (a > 180 - half) {
    const minY = (a - (180 - half)) / fov;
    if (minY > clamped.yMin) {
      clamped.yMin = Math.max(clamped.yMin, minY);
      clamped.yMax = Math.max(clamped.yMax, minY);
    }
  }
  return clamped;
}

export interface GroupComposerSettings extends ComposerSettings {
  groupFramingSize: number;
  /** 0 horizontal, 1 vertical, 2 both */
  framingMode: number;
  frameDamping: number;
  /** 0 zoom only, 1 dolly only, 2 dolly then zoom */
  adjustmentMode: number;
  maxDollyIn: number;
  maxDollyOut: number;
  minimumDistance: number;
  maximumDistance: number;
  minimumFov: number;
  maximumFov: number;
}

const gc = new THREE.Vector3();
const fwd = new THREE.Vector3();
const obs = new THREE.Vector3();
const near = new THREE.Vector3();
const mat = new THREE.Matrix4();
const one = new THREE.Vector3(1, 1, 1);
const minA = new THREE.Vector2();
const maxA = new THREE.Vector2();
const zr = new THREE.Vector2();
const bCenter = new THREE.Vector3();
const bSize = new THREE.Vector3();
const offset = new THREE.Vector3();
const dampT = new THREE.Vector3();

/** The composer for a target group: it also zooms (and / or dollies) so the group fills the framing size. */
export class GroupComposer extends Composer {
  private prevHeight = 0;
  private readonly prevOffset = new THREE.Vector3();

  constructor(readonly g: GroupComposerSettings) {
    super(g);
  }

  private height(sizeX: number, sizeY: number, aspect: number): number {
    switch (this.g.framingMode) {
      case 0:
        return Math.max(EPSILON, sizeX) / aspect;
      case 1:
        return Math.max(EPSILON, sizeY);
      default:
        return Math.max(Math.max(EPSILON, sizeX) / aspect, Math.max(EPSILON, sizeY));
    }
  }

  override mutate(vcam: VirtualCamera, state: CameraState, dt: number): void {
    const group = vcam.lookAt;
    if (!(group instanceof TargetGroup)) return super.mutate(vcam, state, dt);
    if (!state.hasLookAt) {
      this.prevHeight = 0;
      this.prevOffset.set(0, 0, 0);
      return;
    }
    const g = this.g;
    const canMove = g.adjustmentMode !== 0;
    const observer = obs.copy(state.rawPosition);
    group.sphere(gc);
    fwd.copy(gc).sub(observer);
    let distance = fwd.length();
    if (distance < EPSILON) return;
    fwd.divideScalar(distance);
    mat.compose(observer, lookRotation(fwd, state.referenceUp, q1), one);
    if (canMove) {
      // an upper bound on the distance, then closer
      viewBox(group, mat, bCenter, bSize);
      gc.copy(bCenter).applyMatrix4(mat);
      const d = this.height(bSize.x, bSize.y, state.lens.aspect) / (2 * Math.tan((state.lens.fov * DEG) / 2));
      near.set(bCenter.x, bCenter.y, bCenter.z - bSize.z / 2).applyMatrix4(mat);
      t1.copy(gc).sub(near).normalize();
      if (!almostZero(t1)) fwd.copy(t1);
      observer.copy(near).addScaledVector(fwd, -d);
      mat.compose(observer, lookRotation(fwd, state.referenceUp, q1), one);
    }
    // the box as the group's angles span it
    group.angularBounds(mat, minA, maxA, zr);
    const sx = (minA.x + maxA.x) / 2;
    const sy = (minA.y + maxA.y) / 2;
    applyCameraRotation(q1.identity(), r2.set(sx, sy), UP as THREE.Vector3, q1);
    fwd.copy(FORWARD).applyQuaternion(q1).transformDirection(mat);
    const depth = zr.y + zr.x;
    const ax = Math.min((maxA.x - sx) * DEG, 89.5);
    const ay = Math.min((maxA.y - sy) * DEG, 89.5);
    bCenter.set(0, 0, depth / 2);
    bSize.set(Math.tan(ay) * depth, Math.tan(ax) * depth, zr.y - zr.x);
    mat.compose(observer, lookRotation(fwd, state.referenceUp, q1), one);
    gc.copy(bCenter).applyMatrix4(mat);
    distance = t1.copy(gc).sub(state.rawPosition).length();
    // the framing size
    const ext = t2.copy(bSize).multiplyScalar(0.5 / g.groupFramingSize);
    ext.z = Math.min(bSize.z / 2, ext.z);
    let height = this.height(ext.x * 2, ext.y * 2, state.lens.aspect);
    if (dt >= 0) height = this.prevHeight + damp(height - this.prevHeight, g.frameDamping, dt);
    this.prevHeight = height;
    if (canMove) {
      const extZ = ext.z;
      const d = gc.distanceTo(observer);
      const nearHeight = (height * (d - extZ)) / d;
      let camDist = nearHeight / (2 * Math.tan((state.lens.fov * DEG) / 2));
      camDist = Math.min(Math.max(camDist, distance - g.maxDollyIn), distance + g.maxDollyOut);
      camDist -= extZ;
      camDist = Math.min(Math.max(camDist, g.minimumDistance), g.maximumDistance);
      camDist += extZ;
      offset.copy(gc).addScaledVector(fwd, -(camDist + extZ)).sub(state.rawPosition);
      if (dt >= 0) {
        t1.copy(offset).sub(this.prevOffset);
        dampVector(t1, dampT.set(g.frameDamping, g.frameDamping, g.frameDamping), dt, t1);
        offset.copy(this.prevOffset).add(t1);
      }
      this.prevOffset.copy(offset);
      state.positionCorrection.add(offset);
    }
    if (g.adjustmentMode !== 1) {
      const nearDist = gc.distanceTo(state.correctedPosition(t3));
      let fov = 179;
      if (nearDist > EPSILON) fov = (2 * Math.atan(height / (2 * nearDist))) / DEG;
      state.lens.fov = Math.min(Math.max(fov, g.minimumFov), g.maximumFov);
    }
    state.referenceLookAt.copy(this.lookAtPoint(vcam, gc));
    super.mutate(vcam, state, dt);
  }
}

const s4 = new THREE.Vector4();
const vb = new THREE.Vector3();
const inv = new THREE.Matrix4();

/** the group's box in the observer's space: centre and size */
function viewBox(group: TargetGroup, observer: THREE.Matrix4, center: THREE.Vector3, size: THREE.Vector3): void {
  inv.copy(observer).invert();
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  // the box starts at the members' weighted average
  vb.copy(group.averagePosition).applyMatrix4(inv);
  minX = maxX = vb.x;
  minY = maxY = vb.y;
  minZ = maxZ = vb.z;
  for (const m of group.members) {
    group.memberSphere(m, s4);
    vb.set(s4.x, s4.y, s4.z).applyMatrix4(inv);
    minX = Math.min(minX, vb.x - s4.w);
    minY = Math.min(minY, vb.y - s4.w);
    minZ = Math.min(minZ, vb.z - s4.w);
    maxX = Math.max(maxX, vb.x + s4.w);
    maxY = Math.max(maxY, vb.y + s4.w);
    maxZ = Math.max(maxZ, vb.z + s4.w);
  }
  center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  size.set(maxX - minX, maxY - minY, maxZ - minZ);
}

/** Looks straight at the target. */
export class HardLookAt implements CineComponent {
  readonly stage = Stage.Aim;
  mutate(vcam: VirtualCamera, state: CameraState, _dt: number): void {
    if (!vcam.lookAt || !state.hasLookAt) return;
    const dir = t1.copy(state.referenceLookAt).sub(state.correctedPosition(t3));
    if (dir.length() <= EPSILON) return;
    if (t2.crossVectors(t3.copy(dir).normalize(), state.referenceUp).length() < EPSILON) state.rawOrientation.setFromUnitVectors(FORWARD as THREE.Vector3, t3);
    else lookRotation(dir, state.referenceUp, state.rawOrientation);
  }
}

export interface TransposerSettings {
  /** 0 on assign, 1 with world up, 2 no roll, 3 lock, 4 world space, 5 simple follow */
  bindingMode: number;
  followOffset: [number, number, number];
  damping: [number, number, number];
  /** pitch, yaw, roll */
  angularDamping: [number, number, number];
}

const prevInv = new THREE.Quaternion();
const rel = new THREE.Vector3();
const ref = new THREE.Quaternion();
const space = new THREE.Quaternion();

/** Places the camera at an offset from its follow target (in the target's frame by the binding mode), eased. */
export class Transposer implements CineComponent {
  readonly stage = Stage.Body;
  private readonly prevTargetPos = new THREE.Vector3();
  private readonly prevRef = new THREE.Quaternion();
  private readonly onAssign = new THREE.Quaternion();
  private prevTarget: unknown = null;

  constructor(readonly s: TransposerSettings) {}

  private offset(out: THREE.Vector3): THREE.Vector3 {
    const o = this.s.followOffset;
    out.set(o[0], o[1], o[2]);
    if (this.s.bindingMode === 5) {
      out.x = 0;
      out.z = -Math.abs(out.z);
    }
    return out;
  }

  private reference(vcam: VirtualCamera, state: CameraState, up: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    const f = vcam.follow;
    if (!f) return out.identity();
    switch (this.s.bindingMode) {
      case 0:
        return out.copy(this.onAssign);
      case 1:
        return out.setFromUnitVectors(t1.copy(UP).applyQuaternion(f.rotation), up).multiply(f.rotation);
      case 2:
        return lookRotation(t1.copy(FORWARD).applyQuaternion(f.rotation), up, out);
      case 3:
        return out.copy(f.rotation);
      case 5: {
        const dir = t1.copy(f.position).sub(state.rawPosition);
        dir.addScaledVector(up, -dir.dot(up));
        if (almostZero(dir)) return out.identity();
        return lookRotation(dir.normalize(), up, out);
      }
      default:
        return out.identity();
    }
  }

  mutate(vcam: VirtualCamera, state: CameraState, dt: number): void {
    const f = vcam.follow;
    if (this.prevTarget !== f || dt < 0) {
      this.prevTarget = f;
      if (f) this.onAssign.copy(f.rotation);
      else this.onAssign.identity();
    }
    if (dt < 0 && f) {
      this.prevTargetPos.copy(f.position);
      this.reference(vcam, state, state.referenceUp, this.prevRef);
    }
    if (!f) return;
    const s = this.s;
    const off = this.offset(t2);
    const target = this.reference(vcam, state, state.referenceUp, ref);
    const damped = q1.copy(target);
    if (dt >= 0) {
      eulerAngles(prevInv.copy(this.prevRef).invert().multiply(target), rel);
      if (rel.x > 180) rel.x -= 360;
      if (rel.y > 180) rel.y -= 360;
      if (rel.z > 180) rel.z -= 360;
      const ang = s.bindingMode === 2 ? dampT.set(s.angularDamping[0], s.angularDamping[1], 0) : s.bindingMode === 1 ? dampT.set(0, s.angularDamping[1], 0) : s.bindingMode === 3 ? dampT.set(...s.angularDamping) : dampT.set(0, 0, 0);
      dampVector(rel, ang, dt, rel);
      damped.copy(this.prevRef).multiply(euler(rel.x, rel.y, rel.z, space));
    }
    this.prevRef.copy(damped);
    const world = t1.copy(f.position).sub(this.prevTargetPos);
    if (dt >= 0) {
      if (almostZero(off)) space.copy(state.rawOrientation);
      else lookRotation(t3.copy(off).normalize().applyQuaternion(damped), state.referenceUp, space);
      world.applyQuaternion(prevInv.copy(space).invert());
      const d = s.bindingMode === 5 ? dampT.set(0, s.damping[1], s.damping[2]) : dampT.set(...s.damping);
      dampVector(world, d, dt, world);
      world.applyQuaternion(space);
    }
    this.prevTargetPos.add(world);
    state.rawPosition.copy(this.prevTargetPos).add(off.applyQuaternion(damped));
    state.referenceUp.copy(UP).applyQuaternion(damped);
  }
}

/** Shakes the camera by its noise profile's Perlin channels, scaled by the amplitude and frequency gains. */
export class MultiChannelPerlin implements CineComponent {
  readonly stage = Stage.Noise;
  private time = 0;
  private readonly offsets = new THREE.Vector3();

  constructor(
    readonly profile: NoiseProfile,
    public amplitudeGain: number,
    public frequencyGain: number,
    random: () => number = Math.random,
  ) {
    this.offsets.set(random() * 2000 - 1000, random() * 2000 - 1000, random() * 2000 - 1000);
  }

  mutate(_vcam: VirtualCamera, state: CameraState, dt: number): void {
    if (dt < 0) return;
    this.time += dt * this.frequencyGain;
    noiseAt(this.profile.position, this.time, this.offsets, t1).multiplyScalar(this.amplitudeGain);
    state.positionCorrection.add(t1.applyQuaternion(state.correctedOrientation(q1)));
    noiseAt(this.profile.orientation, this.time, this.offsets, t1).multiplyScalar(this.amplitudeGain);
    state.orientationCorrection.multiply(euler(t1.x, t1.y, t1.z, q1));
  }
}

