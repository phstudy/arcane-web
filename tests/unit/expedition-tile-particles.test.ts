// Expedition tiles' particle systems inside an animated model: each rides on its node (moved by the node's move from
// where it rests), shows while the node is on and starts over each time the node comes on.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaData } from "../../src/content/arena";
import type { Arena } from "../../src/three/arena";
import { TileParticles } from "../../src/three/expedition-board-world";
import type { Unit } from "../../src/three/unit";

/** a unit of two nodes (n0 the root, n1 a child 1 up) with their keys */
function unit(): Unit {
  const root = new THREE.Group();
  root.userData.nodeKeys = ["f:1", "f:2"];
  const n0 = new THREE.Bone();
  n0.name = "n0";
  const n1 = new THREE.Bone();
  n1.name = "n1";
  n1.position.set(0, 1, 0);
  n0.add(n1);
  root.add(n0);
  return { object3d: root, mixer: new THREE.AnimationMixer(root), clips: new Map(), dispose: () => {} };
}

/** an arena with one system (on node `key`) whose emitter records the times it is stepped to */
function arena(key: string): { arena: Arena; data: ArenaData; times: number[] } {
  const times: number[] = [];
  const root = new THREE.Group();
  const o = new THREE.Object3D();
  o.userData.particles = 0;
  o.userData.emitter = { update: (t: number) => times.push(t) };
  root.add(o);
  const data = { particles: [{ node: key }] } as unknown as ArenaData;
  return { arena: { object3d: root, dispose: () => {} } as unknown as Arena, data, times };
}

describe("tile particles on an animated model", () => {
  test("a system rides on its node and starts over when the node comes on", () => {
    const u = unit();
    const a = arena("f:2");
    const p = TileParticles.onNodes(a.arena, a.data, u, 0);
    const n1 = u.object3d.getObjectByName("n1")!;
    const system = n1.children[0]!;
    // at rest it stands where the built model put it
    u.object3d.updateMatrixWorld(true);
    expect(new THREE.Vector3().setFromMatrixPosition(system.matrixWorld).toArray()).toEqual([0, 0, 0]);
    // the node moves: the system moves with it
    n1.position.set(2, 1, 0);
    p.update(1);
    expect(new THREE.Vector3().setFromMatrixPosition(system.matrixWorld).toArray()).toEqual([2, 0, 0]);
    p.update(1.5);
    // switched off: not stepped; on again: from its start
    n1.visible = false;
    p.update(2);
    n1.visible = true;
    p.update(3);
    p.update(3.25);
    expect(a.times).toEqual([0, 0.5, 0, 0.25]);
  });

  test("a system whose node is not in the model is left out", () => {
    const u = unit();
    const a = arena("f:9");
    const p = TileParticles.onNodes(a.arena, a.data, u, 0);
    p.update(1);
    expect(a.arena.object3d.children[0]!.visible).toBe(false);
  });
});
