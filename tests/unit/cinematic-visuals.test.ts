// A cinematic's particle systems play from their start each time their object comes on (a system that plays on awake
// starts when its object is activated), not on the scene's clock from when the scene began.
import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import type { CinematicData } from "../../src/content/cinematic";
import type { CameraRig } from "../../src/cine/rig";
import type { CineRig as RigData } from "../../src/content/cinematic";
import { UnityEnv } from "../../src/three/unity-material";

const stepped: (number | null)[] = [];
const emitter = { update: () => undefined };
vi.mock("../../src/three/arena", () => ({
  buildArena: () => {
    const root = new THREE.Group();
    const o = new THREE.Object3D();
    o.userData.particles = 0;
    o.userData.emitter = emitter;
    root.add(o);
    return { object3d: root, setTime: (_t: number, _stop: number | undefined, clockOf: (e: unknown) => number | null) => stepped.push(clockOf(emitter)), dispose: () => {} };
  },
}));

const { CinematicVisuals } = await import("../../src/three/cinematic-visuals");

describe("a cinematic's particle systems", () => {
  test("play from their start when their object comes on, and are left as they are while it is off", () => {
    const poses = [{ active: true }, { active: false }];
    const rig = { poses, placeNodes: () => undefined, worldMatrix: (_n: number, out: THREE.Matrix4) => out.identity() } as unknown as CameraRig;
    const data = { rig: { nodes: [{ key: "f:root", parent: -1, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, { key: "f:fail", parent: 0, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }] }, scene: { particles: [{ node: "f:fail" }], meshes: [] }, texts: [] } as unknown as CinematicData;
    const v = new CinematicVisuals(data, rig, new UnityEnv());
    v.update(100);
    poses[1]!.active = true;
    v.update(101);
    v.update(101.5);
    poses[1]!.active = false;
    v.update(102);
    poses[1]!.active = true;
    v.update(103);
    expect(stepped).toEqual([null, 0, 0.5, null, 0]);
  });
});

describe("a particle system of a prefab hung under another object", () => {
  test("stands where its object is: its rest is the prefab's own placement, not where the rig stood when built", () => {
    // the prefab's root at its own origin; the rig placed it under an object 500 to the side before the visuals came
    const node = (name: string, parent: number) => ({ name, parent, key: `f:${name}`, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], active: true });
    const rigData = { nodes: [node("root", -1), node("fail", 0)], groups: [], cameras: [], tracks: [] } as unknown as RigData;
    const shifted = new THREE.Matrix4().makeTranslation(500, -500, 0);
    const rig = { poses: [{ active: true }, { active: true }], placeNodes: () => undefined, worldMatrix: (_n: number, out: THREE.Matrix4) => out.copy(shifted) } as unknown as CameraRig;
    const data = { rig: rigData, scene: { particles: [{ node: "f:fail" }], meshes: [] }, texts: [] } as unknown as CinematicData;
    const v = new CinematicVisuals(data, rig, new UnityEnv());
    v.update(0);
    const o = v.arena.object3d.children[0]!;
    // engine x is mirrored in the client's space
    expect(new THREE.Vector3().setFromMatrixPosition(o.matrix).toArray()).toEqual([-500, -500, 0]);
  });
});
