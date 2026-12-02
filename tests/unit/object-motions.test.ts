import * as THREE from "three";
import { expect, test } from "vitest";
import type { ObjectMotion } from "../../src/content/object-motions";
import { bobOffset, chainMatrix, motionMatrix, swingAngle } from "../../src/three/object-motions";

// A scene object's idle motions as world-space changes: a bob, a spin about the world's up, a swing about its parent's up
// replacing its own turn; nested motions apply outermost first.

test("a bob swings ±range/2, eased, a full swing every 2 / speed seconds, starting phase into it", () => {
  const bob: Extract<ObjectMotion, { kind: "bob" }> = { kind: "bob", axis: [0, 1, 0], speed: 0.5, phase: 0, range: 3 };
  expect(bobOffset(bob, 0)).toBeCloseTo(-1.5);
  expect(bobOffset(bob, 1)).toBeCloseTo(0); // half way up: pingpong 0.5, smoothstep 0.5
  expect(bobOffset(bob, 2)).toBeCloseTo(1.5);
  expect(bobOffset(bob, 4)).toBeCloseTo(-1.5);
  // phase 0.5 starts at the top
  expect(bobOffset({ ...bob, phase: 0.5 }, 0)).toBeCloseTo(1.5);
  // the offset moves along the parent's up (its scale included)
  const m = motionMatrix({ ...bob, axis: [0, 2, 0] }, 2);
  expect(new THREE.Vector3().setFromMatrixPosition(m).toArray()).toEqual([0, 3, 0]);
});

test("a spin turns about the world's up through its pivot, mirrored: a Unity turn to +x heads to three.js -x", () => {
  const spin: ObjectMotion = { kind: "spin", pivot: [10, 0, 0], speed: 90 };
  const p = new THREE.Vector3(10, 0, 1).applyMatrix4(motionMatrix(spin, 1));
  // Unity: +90° about y takes +z to +x; mirrored on x that is -x around the pivot
  expect(p.x).toBeCloseTo(9);
  expect(p.z).toBeCloseTo(0);
  expect(new THREE.Vector3(10, 5, 0).applyMatrix4(motionMatrix(spin, 3)).toArray().map((v) => Math.round(v))).toEqual([10, 5, 0]);
});

test("a swing turns the object to angle × sin(t × speed) + offset about its parent's up, in place of its own turn", () => {
  const at = new THREE.Matrix4().makeTranslation(5, 0, 0);
  const swing: Extract<ObjectMotion, { kind: "swing" }> = { kind: "swing", frame: Float32Array.from(at.elements), rest: [0, 0, 0, 1], speed: Math.PI / 2, angle: 90, offset: 0 };
  expect(swingAngle(swing, 1)).toBeCloseTo(90);
  // at rest at t = 0
  expect(new THREE.Vector3(5, 0, 1).applyMatrix4(motionMatrix(swing, 0)).toArray().map((v) => Math.round(v) + 0)).toEqual([5, 0, 1]);
  // +90° (Unity) takes +z to +x; mirrored that is -x, about the object's own place
  const p = new THREE.Vector3(5, 0, 1).applyMatrix4(motionMatrix(swing, 1));
  expect([p.x, p.y, p.z].map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([4, 0, 0]);
  // an object placed turned by its offset stands still at t = 0: the swing replaces that turn, it does not add to it
  const placed = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (-30 * Math.PI) / 180);
  const turned: typeof swing = { ...swing, rest: placed.toArray() as [number, number, number, number], angle: 10, offset: 30 };
  const still = motionMatrix(turned, 0);
  expect(still.elements.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual(new THREE.Matrix4().elements);
});

test("a chain applies its motions outermost first", () => {
  const spin: ObjectMotion = { kind: "spin", pivot: [0, 0, 0], speed: 90 };
  const bob: ObjectMotion = { kind: "bob", axis: [0, 1, 0], speed: 0.5, phase: 0, range: 2 };
  // at t = 2 the bob is at its top (+1) and the spin half way round: the lifted point turned about the up axis
  const p = new THREE.Vector3(0, 0, 1).applyMatrix4(chainMatrix([spin, bob], [0, 1], 2));
  expect([p.x, p.y, p.z].map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([0, 1, -1]);
});
