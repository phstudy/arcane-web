import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { healthBarPoint } from "../../src/three/unit";

/** a unit's model root at (10, 0, 0), turned a quarter about y and scaled 2, with a head node 1.5 up */
function unit() {
  const root = new THREE.Group();
  root.position.set(10, 0, 0);
  root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  root.scale.setScalar(2);
  const head = new THREE.Object3D();
  head.position.set(0, 1.5, 0);
  root.add(head);
  return { root, nodes: [root, head] };
}

describe("health bar point", () => {
  test("the reference's position plus the offset in scene space plus the local offset turned and scaled with the unit", () => {
    const { root, nodes } = unit();
    const out = new THREE.Vector3();
    expect(healthBarPoint({ node: 1, horizontal: -1, offset: [0.3, 0.65, 0], localOffset: [0, 0, -0.25] }, nodes, root, out)).toBe(true);
    // head at (10, 3, 0); offset not turned; local (0, 0, -0.25) turned a quarter about y -> (-0.25, 0, 0), scaled 2
    expect(out.x).toBeCloseTo(10 + 0.3 - 0.5);
    expect(out.y).toBeCloseTo(3 + 0.65);
    expect(out.z).toBeCloseTo(0);
  });

  test("no reference: no point (the bar stands at the scene's origin); no fallback to the head or the model's top", () => {
    const { root, nodes } = unit();
    const out = new THREE.Vector3(7, 7, 7);
    expect(healthBarPoint({ node: -1, horizontal: -1, offset: [0, 2, 0], localOffset: [0, 0, 0] }, nodes, root, out)).toBe(false);
    expect(healthBarPoint(undefined, nodes, root, out)).toBe(false);
  });
});
