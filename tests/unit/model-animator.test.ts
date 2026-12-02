// The views' stage models play their own controller (three/model-animator.ts): a detail model's store intro, then its
// store idle loop, moving the bones; a model without a controller loops its idle.
import * as THREE from "three";
import { expect, test } from "vitest";
import type { AnimatorTransition, ControllerData } from "../../src/content/animator";
import { ModelAnimator } from "../../src/three/model-animator";
import { motionClock } from "../../src/motion/clock";
import type { Unit } from "../../src/three/unit";

function model(controller: ControllerData | undefined): { unit: Unit; bone: THREE.Bone } {
  const bone = new THREE.Bone();
  bone.name = "n1";
  const root = new THREE.Group();
  root.add(bone);
  const clip = (name: string, duration: number, from: number, to: number, loop: boolean) => {
    const c = new THREE.AnimationClip(name, duration, [new THREE.VectorKeyframeTrack("n1.position", [0, duration], [from, 0, 0, to, 0, 0])]);
    c.userData.loop = loop;
    return c;
  };
  const clips = new Map([
    ["store_intro", clip("store_intro", 2, 0, 10, false)],
    ["store_idle", clip("store_idle", 4, 100, 104, true)],
  ]);
  return { unit: { object3d: root, mixer: new THREE.AnimationMixer(root), clips, ...(controller ? { controller } : {}), dispose() {} }, bone };
}

const exit = (to: number, at: number): AnimatorTransition => ({ to, conditions: [], duration: 0, fixed: true, exitTime: at, hasExitTime: true, offset: 0, canSelf: false });
const state = (name: string, clip: number, transitions: AnimatorTransition[]) => ({ name, path: `Base Layer.${name}`, speed: 1, motion: { kind: "clip" as const, clip }, transitions, behaviours: [] });
const CONTROLLER: ControllerData = {
  name: "detail",
  params: [{ name: "store_idle", type: "trigger", value: 0 }],
  layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
  machines: [{ states: [state("store_idle_intro", 0, [exit(1, 1)]), state("store_idle", 1, [])], any: [], selectors: [], defaultState: 0 }],
  clips: ["store_intro", "store_idle"],
};

test("a detail model plays its intro from the controller's default state, then loops its idle", () => {
  const { unit, bone } = model(CONTROLLER);
  const a = new ModelAnimator(unit, "store_idle");
  a.update(0);
  expect(a.state).toBe("store_idle_intro");
  a.update(1);
  expect(bone.position.x).toBeCloseTo(5);
  a.update(1.5); // past the intro's end: the idle
  expect(a.state).toBe("store_idle");
  const at = bone.position.x;
  expect(at).toBeGreaterThanOrEqual(100);
  a.update(0.5);
  expect(bone.position.x).toBeCloseTo(at + 0.5);
  a.update(4); // looped
  expect(bone.position.x).toBeCloseTo(at + 0.5);
});

test("a model without a controller loops the idle it is given", () => {
  const { unit, bone } = model(undefined);
  const a = new ModelAnimator(unit, "store_idle");
  a.update(1);
  expect(bone.position.x).toBeCloseTo(101);
  a.update(4);
  expect(bone.position.x).toBeCloseTo(101);
});

test("restarted at a time, the model is where it is that long after it began, whatever it did before", () => {
  const { unit, bone } = model(CONTROLLER);
  const a = new ModelAnimator(unit, "store_idle");
  a.update(7.3);
  a.restart(1);
  a.update(0);
  expect(a.state).toBe("store_idle_intro");
  expect(bone.position.x).toBeCloseTo(5);
  a.restart(2.5);
  a.update(0);
  expect(a.state).toBe("store_idle");
  const posed = bone.position.x;
  a.update(9);
  a.restart(2.5);
  a.update(0);
  expect(bone.position.x).toBeCloseTo(posed);
  const plain = model(undefined);
  const b = new ModelAnimator(plain.unit, "store_idle");
  b.update(3);
  b.restart(1);
  expect(plain.bone.position.x).toBeCloseTo(101);
});

test("an Animator in the unscaled update mode steps on real time, whatever step the stage gives", () => {
  const { unit, bone } = model(CONTROLLER);
  let now = 50;
  const was = motionClock.now;
  motionClock.now = () => now;
  try {
    const a = new ModelAnimator({ ...unit, animatorUnscaled: true }, "store_idle");
    a.update(0); // the first step counts from here
    now += 0.3;
    a.update(0); // the game's time stopped (the stage's step 0): real time still moves it
    expect(bone.position.x).toBeCloseTo(1.5);
    now += 0.25;
    a.update(10);
    expect(bone.position.x).toBeCloseTo(2.75);
  } finally {
    motionClock.now = was;
  }
});

// A tile's model: its Animator switches the broken model below on (a GameObject switch); the broken model's own
// Animator then plays from its default state, and can be held at its end.
test("an Animator below plays while its object shows, from its default state each time it comes on; play and playSub jump to a state", () => {
  const root = new THREE.Group();
  const broken = new THREE.Group();
  broken.name = "n1";
  broken.visible = false;
  const piece = new THREE.Bone();
  piece.name = "n2";
  broken.add(piece);
  root.add(broken);
  const swap = new THREE.AnimationClip("swap", 1, [new THREE.BooleanKeyframeTrack("n1.visible", [0, 0.5], [false, true])]);
  swap.userData.loop = false;
  const idle = new THREE.AnimationClip("idle", 1, [new THREE.BooleanKeyframeTrack("n1.visible", [0], [false])]);
  idle.userData.loop = true;
  const destroy = new THREE.AnimationClip("destroy", 2, [new THREE.VectorKeyframeTrack("n2.position", [0, 2], [0, 0, 0, 20, 0, 0])]);
  destroy.userData.loop = false;
  const trigger = (to: number): AnimatorTransition => ({ to, conditions: [{ param: 0, mode: 1, threshold: 0 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false });
  const main: ControllerData = {
    name: "node",
    params: [{ name: "Complete", type: "trigger", value: 0 }],
    layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
    machines: [{ states: [state("idle", 0, [trigger(1)]), state("complete", 1, [])], any: [], selectors: [], defaultState: 0 }],
    clips: ["idle", "swap"],
  };
  const sub: ControllerData = {
    name: "destroy",
    params: [],
    layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
    machines: [{ states: [state("destroy", 0, [])], any: [], selectors: [], defaultState: 0 }],
    clips: ["destroy"],
  };
  const unit: Unit = { object3d: root, mixer: new THREE.AnimationMixer(root), clips: new Map([["idle", idle], ["swap", swap], ["destroy", destroy]]), controller: main, subAnimators: [{ object: broken, controller: sub }], dispose() {} };
  const a = new ModelAnimator(unit, undefined);
  a.update(0);
  expect(broken.visible).toBe(false);
  a.update(1);
  expect(piece.position.x).toBe(0); // its object is off: it does not play
  a.setTrigger("Complete");
  a.update(0.1); // the swap starts
  a.update(0.5); // past the switch: the broken model comes on and plays from its start
  expect(broken.visible).toBe(true);
  expect(a.state).toBe("complete");
  a.update(1);
  expect(piece.position.x).toBeCloseTo(10, 0);
  // snapped: the completed state at its end, the broken model held at its end
  const b = new ModelAnimator({ ...unit, mixer: new THREE.AnimationMixer(root) }, undefined);
  b.play("complete", 1);
  b.playSub("destroy", 1, 0);
  expect(broken.visible).toBe(true);
  expect(piece.position.x).toBeCloseTo(20, 1);
  b.update(3);
  expect(piece.position.x).toBeCloseTo(20, 1);
});

test("a clip's material swap shows the swapped material's draws in its slot while the clip plays, the own one after", () => {
  const { unit } = model(CONTROLLER);
  // the renderer on node 1 (holder "r1"): slot 0 drawn with its own material 3, and material 5 built for the swap
  const holder = new THREE.Group();
  holder.name = "r1";
  const own = new THREE.Mesh();
  own.userData = { slot: 0, material: 3 };
  const swapped = new THREE.Mesh();
  swapped.userData = { slot: 0, material: 5 };
  swapped.visible = false;
  holder.add(own, swapped);
  unit.object3d.add(holder);
  // the intro swaps slot 0 to material 5 for its first second, then to one not built (the own one shows)
  unit.clips.get("store_intro")!.userData.materialSwaps = [{ node: 1, slot: 0, times: new Float32Array([0, 1, 2]), values: new Float32Array([5, -1, -1]) }];
  const a = new ModelAnimator(unit, "store_idle");
  a.update(0);
  expect([own.visible, swapped.visible]).toEqual([false, true]);
  a.update(1.2);
  expect([own.visible, swapped.visible]).toEqual([true, false]);
  a.restart(0.5);
  a.update(0);
  expect([own.visible, swapped.visible]).toEqual([false, true]);
  // the idle does not drive the slot: its own material
  a.update(3);
  expect(a.state).toBe("store_idle");
  expect([own.visible, swapped.visible]).toEqual([true, false]);
});
