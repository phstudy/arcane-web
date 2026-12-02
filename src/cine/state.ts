// What a virtual camera produces each frame, and how two of them blend: position, rotation, lens, the up direction it
// framed with, the point it looks at (if any), and the corrections stacked on top (noise, shake, group dolly). A blend
// keeps what the shot is looking at in the same place on screen while it turns (when both cameras look at something),
// else turns as a camera operator would (yaw and pitch eased about the up direction).
import * as THREE from "three";
import {
  almostZero,
  applyCameraRotation,
  cameraRotationToTarget,
  clamp01,
  DEG,
  EPSILON,
  lerp,
  lookRotation,
  quaternionAngle,
  slerpWithReferenceUp,
} from "./math";

export interface LensSettings {
  /** vertical field of view, degrees */
  fov: number;
  near: number;
  far: number;
  /** roll about the view axis, degrees */
  dutch: number;
  /** the output screen's width over height */
  aspect: number;
}

/** how a blend treats a state */
export const BlendHint = {
  None: 0,
  SphericalPosition: 1,
  CylindricalPosition: 2,
  ScreenSpaceAimWhenTargetsDiffer: 4,
  NoPosition: 8,
  NoOrientation: 16,
  NoTransform: 24,
  IgnoreLookAtTarget: 32,
} as const;

export class CameraState {
  readonly rawPosition = new THREE.Vector3();
  readonly rawOrientation = new THREE.Quaternion();
  readonly lens: LensSettings = { fov: 60, near: 0.1, far: 5000, dutch: 0, aspect: 16 / 9 };
  readonly referenceUp = new THREE.Vector3(0, 1, 0);
  /** the point the camera frames; NaN when it looks at nothing */
  readonly referenceLookAt = new THREE.Vector3(NaN, NaN, NaN);
  readonly positionCorrection = new THREE.Vector3();
  readonly orientationCorrection = new THREE.Quaternion();
  /** a body that already moved the camera this frame (damping bypass for the aim) */
  readonly positionDampingBypass = new THREE.Vector3();
  blendHint = 0;

  get hasLookAt(): boolean {
    return !Number.isNaN(this.referenceLookAt.x);
  }

  clearLookAt(): void {
    this.referenceLookAt.set(NaN, NaN, NaN);
  }

  correctedPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.rawPosition).add(this.positionCorrection);
  }

  correctedOrientation(out: THREE.Quaternion): THREE.Quaternion {
    return out.copy(this.rawOrientation).multiply(this.orientationCorrection);
  }

  /** the rotation the output camera takes (the dutch roll applied) */
  finalOrientation(out: THREE.Quaternion): THREE.Quaternion {
    this.correctedOrientation(out);
    if (Math.abs(this.lens.dutch) > EPSILON) out.multiply(rollQ.setFromAxisAngle(zAxis, this.lens.dutch * DEG));
    return out;
  }

  /** back to the default state: at the origin, unturned, looking at nothing */
  reset(): this {
    this.rawPosition.set(0, 0, 0);
    this.rawOrientation.identity();
    this.referenceUp.set(0, 1, 0);
    this.clearLookAt();
    this.positionCorrection.set(0, 0, 0);
    this.orientationCorrection.identity();
    this.positionDampingBypass.set(0, 0, 0);
    this.blendHint = 0;
    return this;
  }

  copy(s: CameraState): this {
    this.rawPosition.copy(s.rawPosition);
    this.rawOrientation.copy(s.rawOrientation);
    Object.assign(this.lens, s.lens);
    this.referenceUp.copy(s.referenceUp);
    this.referenceLookAt.copy(s.referenceLookAt);
    this.positionCorrection.copy(s.positionCorrection);
    this.orientationCorrection.copy(s.orientationCorrection);
    this.positionDampingBypass.copy(s.positionDampingBypass);
    this.blendHint = s.blendHint;
    return this;
  }
}

const zAxis = new THREE.Vector3(0, 0, 1);
const rollQ = new THREE.Quaternion();
const pa = new THREE.Vector3();
const pb = new THREE.Vector3();
const pc = new THREE.Vector3();
const dir = new THREE.Vector3();
const da = new THREE.Vector2();
const db = new THREE.Vector2();
const qn = new THREE.Quaternion();
const oa = new THREE.Vector3();
/** slerpUnit's own scratch */
const su1 = new THREE.Vector3();
const su2 = new THREE.Vector3();
const ob = new THREE.Vector3();

/** the field of view that keeps the shot's height at the look-at point changing evenly between two shots */
function interpolateFov(fovA: number, fovB: number, dA: number, dB: number, t: number): number {
  const hA = dA * 2 * Math.tan((fovA * DEG) / 2);
  const hB = dB * 2 * Math.tan((fovB * DEG) / 2);
  const h = lerp(hA, hB, t);
  const d = lerp(dA, dB, t);
  let fov = 179;
  if (d > EPSILON) fov = (2 * Math.atan(h / (2 * d))) / DEG;
  return Math.min(Math.max(fov, Math.min(fovA, fovB)), Math.max(fovA, fovB));
}

function slerpUnit(a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const dot = Math.min(1, Math.max(-1, a.dot(b) / Math.max(1e-12, a.length() * b.length())));
  const theta = Math.acos(dot) * t;
  if (theta < 1e-6) return out.copy(a).lerp(b, t);
  const len = lerp(a.length(), b.length(), t);
  const rel = su1.copy(b).normalize().addScaledVector(su2.copy(a).normalize(), -dot);
  if (rel.lengthSq() < 1e-12) return out.copy(a).lerp(b, t);
  rel.normalize();
  return out.copy(su2).multiplyScalar(Math.cos(theta)).addScaledVector(rel, Math.sin(theta)).multiplyScalar(len);
}

/** Writes the blend of `a` into `b` at `t` (0: a, 1: b) into `out` (which may be neither). */
export function lerpState(a: CameraState, b: CameraState, t: number, out: CameraState): CameraState {
  t = clamp01(t);
  let adjustedT = t;
  out.reset();
  const lens = out.lens;
  lens.fov = lerp(a.lens.fov, b.lens.fov, t);
  lens.near = lerp(a.lens.near, b.lens.near, t);
  lens.far = lerp(a.lens.far, b.lens.far, t);
  lens.dutch = lerp(a.lens.dutch, b.lens.dutch, t);
  lens.aspect = lerp(a.lens.aspect, b.lens.aspect, t);
  slerpUnit(a.referenceUp, b.referenceUp, t, out.referenceUp);
  const both = a.blendHint & b.blendHint;
  const either = a.blendHint | b.blendHint;
  if (both & BlendHint.NoPosition) out.blendHint |= BlendHint.NoPosition;
  if (both & BlendHint.NoOrientation) out.blendHint |= BlendHint.NoOrientation;
  out.blendHint |= either & (BlendHint.SphericalPosition | BlendHint.CylindricalPosition);

  // corrections
  pickPos(a.positionCorrection, a.blendHint, b.positionCorrection, b.blendHint, out.positionCorrection, t);
  pickRot(a.orientationCorrection, a.blendHint, b.orientationCorrection, b.blendHint, out.orientationCorrection, t);

  // look-at point, keeping the shot's height even through a change of field of view
  if (a.hasLookAt && b.hasLookAt) {
    const fovA = a.lens.fov;
    const fovB = b.lens.fov;
    if (Math.abs(fovA - fovB) > 1e-6) {
      lens.fov = interpolateFov(
        fovA,
        fovB,
        Math.max(pa.copy(a.referenceLookAt).sub(a.correctedPosition(pb)).length(), a.lens.near),
        Math.max(pa.copy(b.referenceLookAt).sub(b.correctedPosition(pb)).length(), b.lens.near),
        t,
      );
      adjustedT = Math.abs((lens.fov - fovA) / (fovB - fovA));
    }
    out.referenceLookAt.copy(a.referenceLookAt).lerp(b.referenceLookAt, adjustedT);
  }

  // position
  if (either & BlendHint.NoPosition && !(both & BlendHint.NoPosition)) out.rawPosition.copy(a.blendHint & BlendHint.NoPosition ? b.rawPosition : a.rawPosition);
  else if (!(either & BlendHint.NoPosition)) interpolatePosition(a, b, t, out);

  if (out.hasLookAt && either & BlendHint.ScreenSpaceAimWhenTargetsDiffer) {
    slerpUnit(pa.copy(a.referenceLookAt).sub(out.rawPosition), pb.copy(b.referenceLookAt).sub(out.rawPosition), adjustedT, pc);
    out.referenceLookAt.copy(out.rawPosition).add(pc);
  }

  // rotation
  if (!(either & BlendHint.NoOrientation)) {
    dir.set(0, 0, 0);
    if (out.hasLookAt && quaternionAngle(a.rawOrientation, b.rawOrientation) > EPSILON) dir.copy(out.referenceLookAt).sub(out.correctedPosition(pa));
    if (almostZero(dir) || either & BlendHint.IgnoreLookAtTarget) slerpWithReferenceUp(a.rawOrientation, b.rawOrientation, t, out.referenceUp, qn);
    else {
      dir.normalize();
      if (almostZero(pa.copy(dir).sub(out.referenceUp)) || almostZero(pa.copy(dir).add(out.referenceUp)))
        slerpWithReferenceUp(a.rawOrientation, b.rawOrientation, t, out.referenceUp, qn);
      else {
        lookRotation(dir, out.referenceUp, qn);
        cameraRotationToTarget(a.rawOrientation, pa.copy(a.referenceLookAt).sub(a.correctedPosition(pb)), a.referenceUp, da).negate();
        cameraRotationToTarget(b.rawOrientation, pa.copy(b.referenceLookAt).sub(b.correctedPosition(pb)), b.referenceUp, db).negate();
        da.lerp(db, adjustedT);
        applyCameraRotation(qn, da, out.referenceUp, qn);
      }
    }
    out.rawOrientation.copy(qn);
  } else if (!(both & BlendHint.NoOrientation)) out.rawOrientation.copy(a.blendHint & BlendHint.NoOrientation ? b.rawOrientation : a.rawOrientation);
  return out;
}

function interpolatePosition(a: CameraState, b: CameraState, t: number, out: CameraState): void {
  const posA = pa.copy(a.rawPosition);
  const posB = pb.copy(b.rawPosition);
  if (!Number.isNaN(a.referenceLookAt.x) && !Number.isNaN(b.referenceLookAt.x)) {
    if (out.blendHint & BlendHint.CylindricalPosition) {
      const up = out.referenceUp;
      oa.subVectors(posA, a.referenceLookAt);
      ob.subVectors(posB, b.referenceLookAt);
      oa.addScaledVector(up, -oa.dot(up));
      ob.addScaledVector(up, -ob.dot(up));
      slerpUnit(oa, ob, t, pc);
      posA.sub(oa).add(pc);
      posB.sub(ob).add(pc);
    } else if (out.blendHint & BlendHint.SphericalPosition) {
      slerpUnit(oa.subVectors(posA, a.referenceLookAt), ob.subVectors(posB, b.referenceLookAt), t, pc);
      posA.copy(a.referenceLookAt).add(pc);
      posB.copy(b.referenceLookAt).add(pc);
    }
  }
  out.rawPosition.copy(posA).lerp(posB, t);
}

function pickPos(a: THREE.Vector3, ha: number, b: THREE.Vector3, hb: number, out: THREE.Vector3, t: number): void {
  if (!((ha | hb) & BlendHint.NoPosition)) out.copy(a).lerp(b, t);
  else if ((ha & hb) & BlendHint.NoPosition) out.set(0, 0, 0);
  else out.copy(ha & BlendHint.NoPosition ? b : a);
}

function pickRot(a: THREE.Quaternion, ha: number, b: THREE.Quaternion, hb: number, out: THREE.Quaternion, t: number): void {
  if (!((ha | hb) & BlendHint.NoOrientation)) out.slerpQuaternions(a, b, t);
  else if ((ha & hb) & BlendHint.NoOrientation) out.identity();
  else out.copy(ha & BlendHint.NoOrientation ? b : a);
}
