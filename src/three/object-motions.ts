// A scene object's idle motion (content/object-motions.ts) as the world-space change it makes at a time: an object's
// place at time t is the change of each motion moving it (outermost first) applied to where it is placed.
import * as THREE from "three";
import type { ObjectMotion } from "../content/object-motions";

const pingPong = (t: number, length: number): number => {
  const m = ((t % (2 * length)) + 2 * length) % (2 * length);
  return length - Math.abs(m - length);
};

const smoothStep = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** A bob's height offset at time `t` (seconds): an eased swing of ±range/2, a full swing every 2 / speed seconds. */
export function bobOffset(m: Extract<ObjectMotion, { kind: "bob" }>, t: number): number {
  return (2 * smoothStep(pingPong(t * m.speed + 2 * m.phase, 1)) - 1) * (m.range / 2);
}

/** A swing's turn about its parent's up axis at time `t` (degrees, Unity's sense). */
export function swingAngle(m: Extract<ObjectMotion, { kind: "swing" }>, t: number): number {
  return m.angle * Math.sin(t * m.speed) + m.offset;
}

const TURN = new THREE.Matrix4();
const BACK = new THREE.Matrix4();
const FRAME = new THREE.Matrix4();
const REST = new THREE.Quaternion();

/** The world-space change a motion makes at time `t` (three.js space). */
export function motionMatrix(m: ObjectMotion, t: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  if (m.kind === "bob") {
    const d = bobOffset(m, t);
    return out.makeTranslation(m.axis[0] * d, m.axis[1] * d, m.axis[2] * d);
  }
  if (m.kind === "spin") {
    // mirrored on x, a turn about y runs the other way
    const angle = (-m.speed * t * Math.PI) / 180;
    const [x, y, z] = m.pivot;
    return out.makeTranslation(x, y, z).multiply(TURN.makeRotationY(angle)).multiply(BACK.makeTranslation(-x, -y, -z));
  }
  // the object's turn replaces the one it is placed with: frame · turn(t) · rest⁻¹ · frame⁻¹
  FRAME.fromArray(m.frame);
  REST.fromArray(m.rest).invert();
  return out
    .copy(FRAME)
    .multiply(TURN.makeRotationY((-swingAngle(m, t) * Math.PI) / 180))
    .multiply(BACK.makeRotationFromQuaternion(REST))
    .multiply(FRAME.invert());
}

/** The change of a chain of motions (indices into `motions`, outermost first) at time `t`. */
export function chainMatrix(motions: readonly ObjectMotion[], chain: readonly number[], t: number, out = new THREE.Matrix4(), step = new THREE.Matrix4()): THREE.Matrix4 {
  out.identity();
  for (const i of chain) out.multiply(motionMatrix(motions[i]!, t, step));
  return out;
}
