// The engine's vector and rotation helpers the camera system is built on, in the engine's own space (left-handed, a
// camera looks along its +z). The formulas are the engine's: a rotation from a forward and an up direction (basis x =
// up × forward), angles about an axis, Euler angles applied z, x then y. Every camera computes in that space and is
// turned into a three.js camera only at the end (three.ts), so screen left / right come out as the engine has them.
//
// Functions write into an `out` argument and use the module's scratch values: a camera update allocates nothing.
import * as THREE from "three";

export const EPSILON = 1e-4;
export const DEG = Math.PI / 180;
export const UP: Readonly<THREE.Vector3> = new THREE.Vector3(0, 1, 0);
export const FORWARD: Readonly<THREE.Vector3> = new THREE.Vector3(0, 0, 1);
export const RIGHT: Readonly<THREE.Vector3> = new THREE.Vector3(1, 0, 0);
export const LEFT: Readonly<THREE.Vector3> = new THREE.Vector3(-1, 0, 0);

const ax = new THREE.Vector3();
const ay = new THREE.Vector3();
const az = new THREE.Vector3();
const m4 = new THREE.Matrix4();
const e = new THREE.Euler();
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const qc = new THREE.Quaternion();
const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp01(t);

/** the engine's angle lerp: the short way round */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % 360;
  if (d < 0) d += 360;
  if (d > 180) d -= 360;
  return a + d * clamp01(t);
}

export const almostZero = (v: THREE.Vector3): boolean => v.lengthSq() < EPSILON * EPSILON;

/** `v` without its part along `n` (n of unit length) */
export function projectOntoPlane(v: THREE.Vector3, n: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = v.dot(n);
  return out.set(v.x - n.x * d, v.y - n.y * d, v.z - n.z * d);
}

/** the rotation that looks along `forward` with `up` as near up as it can */
export function lookRotation(forward: THREE.Vector3, up: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  az.copy(forward);
  if (az.lengthSq() < 1e-12) return out.identity();
  az.normalize();
  ax.crossVectors(up, az);
  if (ax.lengthSq() < 1e-12) {
    // looking straight along up: any right will do
    ax.set(1, 0, 0);
    if (Math.abs(az.x) > 0.9) ax.set(0, 0, 1);
    ay.crossVectors(az, ax).normalize();
    ax.crossVectors(ay, az);
  }
  ax.normalize();
  ay.crossVectors(az, ax);
  m4.makeBasis(ax, ay, az);
  return out.setFromRotationMatrix(m4);
}

/** a rotation of `degrees` about `axis` */
export const angleAxis = (degrees: number, axis: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion =>
  out.setFromAxisAngle(va.copy(axis).normalize(), degrees * DEG);

/** the engine's Euler rotation (degrees, applied z, x, y) */
export const euler = (x: number, y: number, z: number, out: THREE.Quaternion): THREE.Quaternion => out.setFromEuler(e.set(x * DEG, y * DEG, z * DEG, "YXZ"));

/** a rotation's Euler angles (degrees) as the engine reads them (each in 0..360) */
export function eulerAngles(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  e.setFromQuaternion(q, "YXZ");
  const wrap = (d: number) => ((d % 360) + 360) % 360;
  return out.set(wrap(e.x / DEG), wrap(e.y / DEG), wrap(e.z / DEG));
}

/** the angle between two directions, degrees (stable for small angles) */
export function angle(v1: THREE.Vector3, v2: THREE.Vector3): number {
  const a = vb.copy(v1).normalize();
  const b = vc.copy(v2).normalize();
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  const sx = a.x + b.x;
  const sy = a.y + b.y;
  const sz = a.z + b.z;
  return (Math.atan2(Math.sqrt(dx * dx + dy * dy + dz * dz), Math.sqrt(sx * sx + sy * sy + sz * sz)) / DEG) * 2;
}

/** the angle from `v1` to `v2`, signed by which side of `up` it turns */
export function signedAngle(v1: THREE.Vector3, v2: THREE.Vector3, up: THREE.Vector3): number {
  const cx = v1.y * v2.z - v1.z * v2.y;
  const cy = v1.z * v2.x - v1.x * v2.z;
  const cz = v1.x * v2.y - v1.y * v2.x;
  const neg = up.x * cx + up.y * cy + up.z * cz < 0;
  const a = angle(v1, v2);
  return neg ? -a : a;
}

/** the angle between two rotations, degrees */
export function quaternionAngle(a: THREE.Quaternion, b: THREE.Quaternion): number {
  const d = Math.min(Math.abs(a.dot(b)), 1);
  return d > 1 - 1e-6 ? 0 : (Math.acos(d) * 2) / DEG;
}

const lookDir = new THREE.Vector3();
const localUp = new THREE.Vector3();
const dirH = new THREE.Vector3();
const curH = new THREE.Vector3();
const inv = new THREE.Quaternion();

/**
 * The turn (x: about the camera's right, then y: about world up, degrees) that would bring a camera of rotation
 * `orient` to look along `lookAtDir`.
 */
export function cameraRotationToTarget(orient: THREE.Quaternion, lookAtDir: THREE.Vector3, worldUp: THREE.Vector3, out: THREE.Vector2): THREE.Vector2 {
  if (almostZero(lookAtDir)) return out.set(0, 0);
  inv.copy(orient).invert();
  localUp.copy(worldUp).applyQuaternion(inv);
  lookDir.copy(lookAtDir).applyQuaternion(inv);
  let angleH = 0;
  projectOntoPlane(lookDir, localUp, dirH);
  if (!almostZero(dirH)) {
    projectOntoPlane(FORWARD as THREE.Vector3, localUp, curH);
    if (almostZero(curH)) {
      // looking at a pole
      if (curH.dot(localUp) > 0) projectOntoPlane(va.set(0, -1, 0), localUp, curH);
      else projectOntoPlane(va.set(0, 1, 0), localUp, curH);
    }
    angleH = signedAngle(curH, dirH, localUp);
  }
  angleAxis(angleH, localUp, qa);
  // (angle() uses vb / vc: keep these apart)
  const fwd = curH.copy(FORWARD).applyQuaternion(qa);
  const right = dirH.copy(RIGHT).applyQuaternion(qa);
  const angleV = signedAngle(fwd, lookDir, right);
  return out.set(angleV, angleH);
}

/** Turns `orient` by `rot` (y about world up first, then x about the camera's right) into `out`. */
export function applyCameraRotation(orient: THREE.Quaternion, rot: THREE.Vector2, worldUp: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  angleAxis(rot.x, RIGHT as THREE.Vector3, qb);
  angleAxis(rot.y, worldUp, qc);
  // `out` may be `orient`
  return out.copy(qc.multiply(orient)).multiply(qb);
}

const sA = new THREE.Vector3();
const sB = new THREE.Vector3();
const base = new THREE.Quaternion();
const eA = new THREE.Vector3();
const eB = new THREE.Vector3();

/** A turn from `qa` to `qb` that keeps to `up` as a camera operator would (yaw and pitch eased as angles). */
export function slerpWithReferenceUp(from: THREE.Quaternion, to: THREE.Quaternion, t: number, up: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  projectOntoPlane(sA.copy(FORWARD).applyQuaternion(from), up, sA);
  projectOntoPlane(sB.copy(FORWARD).applyQuaternion(to), up, sB);
  if (almostZero(sA) || almostZero(sB)) return out.slerpQuaternions(from, to, clamp01(t));
  lookRotation(sA, up, base);
  inv.copy(base).invert();
  eulerAngles(qa.copy(inv).multiply(from), eA);
  eulerAngles(qb.copy(inv).multiply(to), eB);
  euler(lerpAngle(eA.x, eB.x, t), lerpAngle(eA.y, eB.y, t), lerpAngle(eA.z, eB.z, t), qc);
  return out.copy(base).multiply(qc);
}

/** The engine camera system's damping: the part of `v` that takes effect in `dt` (after `time` seconds 99% has). */
export function damp(v: number, time: number, dt: number): number {
  if (time < EPSILON || Math.abs(v) < EPSILON) return v;
  if (dt < EPSILON) return 0;
  return v - v / Math.exp((4.6051702 * dt) / time);
}

/** `damp` per component */
export function dampVector(v: THREE.Vector3, time: THREE.Vector3, dt: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(damp(v.x, time.x, dt), damp(v.y, time.y, dt), damp(v.z, time.z, dt));
}
