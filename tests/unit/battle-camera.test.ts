import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BattleComposer, framingBuffer, type BattleComposerSettings } from "../../src/cine/battle-composer";
import { DEFAULT_COMPOSER_SETTINGS } from "../../src/cine/components";
import { Pose, VirtualCamera } from "../../src/cine/camera";
import { BattleCamera, type FramedUnit } from "../../src/three/battle-camera";
import type { UnitVisuals } from "../../src/three/battle-cinematic";
import type { CinematicData } from "../../src/content/cinematic";
import type { ArenaCamera } from "../../src/content/arena";
import type { CineRig } from "../../src/content/cinematic";
import { DEFAULT_COMPOSER } from "../../src/content/plain";
import { motion } from "../../src/motion/clock";
import type { CameraRig } from "../../src/cine/rig";

const SETTINGS: BattleComposerSettings = { ...DEFAULT_COMPOSER_SETTINGS, screenX: 0.5, screenY: 0.42, groupFramingSize: 0.75, frameDamping: 4, minimumFov: 3, maximumFov: 90, focusWeight: 0.08, unitHeight: 3.2, unitRadius: 1 };
const group = [new THREE.Vector3(-4, 0, 0), new THREE.Vector3(4, 0, 0), new THREE.Vector3(-4, 0, 3), new THREE.Vector3(4, 0, 3)];

/** a battle camera at `at` (engine space) aiming with the battle composer at `points` */
function battleCam(at: THREE.Vector3, settings = SETTINGS) {
  const framing = framingBuffer();
  const composer = new BattleComposer(settings, () => framing);
  const target = new Pose("group");
  const pose = new Pose("cam");
  pose.position.copy(at);
  const vc = new VirtualCamera("battle", 100, pose, { fov: 60, aspect: 16 / 9 }, target);
  vc.add(composer);
  let t = 0;
  const frame = (points: THREE.Vector3[], dt: number, extra: THREE.Vector3[] = [], focus: THREE.Vector3 | null = null, aspect = 16 / 9) => {
    framing.units = points;
    framing.unitCount = points.length;
    framing.extra = extra;
    framing.extraCount = extra.length;
    framing.focus = focus;
    vc.lens.aspect = aspect;
    t += 1;
    vc.update(dt, t);
    return vc.state;
  };
  return { vc, composer, frame };
}

/** where a point lands on screen (0..1, y from the top) */
function screenOf(state: { rawPosition: THREE.Vector3; rawOrientation: THREE.Quaternion; lens: { fov: number; aspect: number } }, p: THREE.Vector3): [number, number] {
  const local = p.clone().sub(state.rawPosition).applyQuaternion(state.rawOrientation.clone().invert());
  const tanV = Math.tan((state.lens.fov * Math.PI) / 360);
  return [0.5 + local.x / local.z / (tanV * state.lens.aspect) / 2, 0.5 - local.y / local.z / tanV / 2];
}

describe("battle composer", () => {
  it("the first frame aims at once: the aim point at 42% from the top of the screen, centred left-right", () => {
    const c = battleCam(new THREE.Vector3(0, 6, -14));
    const s = c.frame(group, 0.016);
    const [x, y] = screenOf(s, c.composer.trackedPoint);
    expect(x).toBeCloseTo(0.5, 2);
    expect(y).toBeCloseTo(0.42, 2);
  });

  it("frames the feet and heads, each a unit radius wide: the wider of width / aspect and height fills the framing size", () => {
    const c = battleCam(new THREE.Vector3(0, 0, -20), { ...SETTINGS, unitHeight: 2 });
    const row = [new THREE.Vector3(-3, 0, 0), new THREE.Vector3(3, 0, 0)];
    let s = c.frame(row, -1, [], null, 2);
    for (let i = 0; i < 400; i++) s = c.frame(row, 0.05, [], null, 2);
    const h = 8 / (0.75 * 2);
    const dist = c.composer.trackedPoint.distanceTo(s.rawPosition);
    expect(s.lens.fov).toBeCloseTo(THREE.MathUtils.radToDeg(2 * Math.atan(h / 2 / dist)), 1);
  });

  it("eases toward a change with the frame damping and pulls toward the focus unit", () => {
    const c = battleCam(new THREE.Vector3(0, 6, -14));
    c.frame(group, -1, [], null, 1.5);
    const before = c.composer.trackedPoint.clone();
    const moved = group.map((p) => p.clone().add(new THREE.Vector3(10, 0, 0)));
    c.frame(moved, 0.1, [], null, 1.5);
    const dx = c.composer.trackedPoint.x - before.x;
    expect(dx).toBeGreaterThan(0);
    expect(dx).toBeLessThan(1);
    const d = battleCam(new THREE.Vector3(0, 6, -14));
    const e = battleCam(new THREE.Vector3(0, 6, -14));
    for (let i = 0; i < 300; i++) {
      d.frame(group, 0.05, [], null, 1.5);
      e.frame(group, 0.05, [], new THREE.Vector3(4, 0, 0), 1.5);
    }
    expect(e.composer.trackedPoint.x - d.composer.trackedPoint.x).toBeGreaterThan(0.2);
  });

  it("clamps the field of view; open spawn points widen the framing", () => {
    const c = battleCam(new THREE.Vector3(0, 6, -14));
    const far = [new THREE.Vector3(-200, 0, 0), new THREE.Vector3(200, 0, 0)];
    expect(c.frame(far, -1, [], null, 1).lens.fov).toBe(90);
    const a = battleCam(new THREE.Vector3(0, 6, -14));
    const b = battleCam(new THREE.Vector3(0, 6, -14));
    const fa = a.frame(group, -1, [], null, 1.5).lens.fov;
    const fb = b.frame(group, -1, [new THREE.Vector3(-12, 0, 0)], null, 1.5).lens.fov;
    expect(fb).toBeGreaterThan(fa);
  });
});

/** the battle camera prefab's shape: the battle camera, the transition group, the celebration blend list of two */
function prefabRig(): CineRig {
  const n = (name: string, parent: number, position: [number, number, number] = [0, 0, 0], active = true) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active });
  const battleAim = { kind: "battle" as const, ...SETTINGS, trackedObjectOffset: [0, 0, 0] as [number, number, number] };
  const groupAim = { kind: "group" as const, ...DEFAULT_COMPOSER_SETTINGS, screenY: 0.7, groupFramingSize: 1.3, framingMode: 2, frameDamping: 2, adjustmentMode: 0, maxDollyIn: 5000, maxDollyOut: 5000, minimumDistance: 6, maximumDistance: 5000, minimumFov: 37, maximumFov: 80 };
  const vcam = (node: number, name: string, priority: number, aim: never, lookAt = -1) => ({ kind: "vcam" as const, node, name, priority, lookAt, follow: -1, shake: true, enabled: true, lens: { fov: 60, near: 0.1, far: 5000, dutch: 0 }, body: null, aim, noise: null });
  return {
    nodes: [n("battle_cam_standard", -1), n("offset", 0), n("CM vcam - Battle", 1, [6, 4, -10]), n("CM Transition Target Group", 1, [-3.43, 0, -1.5]), n("Celebration", 1), n("CM vcam - Celebration_a", 4, [0, 1, -6.2]), n("CM vcam - Celebration_b", 4, [0, 1, -6])],
    cameras: [
      vcam(2, "CM vcam - Battle", 100, battleAim as never, 3),
      { kind: "blendList", node: 4, name: "Celebration", priority: 101, lookAt: 3, follow: -1, shake: false, enabled: true, instructions: [{ camera: 2, hold: 0.2, blend: { style: 0, time: 0, curve: null } }, { camera: 3, hold: 0, blend: { style: 2, time: 5, curve: null } }] },
      vcam(5, "CM vcam - Celebration_a", 102, groupAim as never),
      vcam(6, "CM vcam - Celebration_b", 102, groupAim as never),
    ],
    groups: [{ node: 3, positionMode: 0, members: [] }],
    paths: [],
    carts: [],
    brain: null,
  };
}

const arena = (rig: CineRig | null): ArenaCamera => ({ position: [-6, 4, -10], quaternion: [0, 0, 0, 1], fov: 60, composer: DEFAULT_COMPOSER, rig: rig && { rig, directors: [], clips: [], components: [] }, brainBlend: { style: 1, time: 2, curve: null }, intro: null });
const unit = (x: number, team: number): FramedUnit => {
  const o = new THREE.Object3D();
  o.position.set(x, 0, 0);
  return { id: x, spawn: new THREE.Vector3(x, 0, 0), model: { object3d: o }, team, tracked: true };
};


describe("battle camera", () => {
  it("frames from the battle camera, then the victory blends to the celebration cameras looking at the player's units", () => {
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cam = new THREE.PerspectiveCamera();
    const units = new Map([
      [1, unit(-4, 0)],
      [2, unit(-2, 0)],
      [3, unit(4, 1)],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    // client space is mirrored on x: the battle camera stands at x = -6
    expect(cam.position.x).toBeCloseTo(-6);
    expect(bc.currentFov).toBeGreaterThan(3);
    bc.victory();
    for (let i = 0; i < 10; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    // blending (the brain's 2 s ease) from the battle camera toward the celebration
    expect(cam.position.x).toBeGreaterThan(-6);
    expect(cam.position.x).toBeLessThan(0);
    for (let i = 0; i < 100; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.x).toBeCloseTo(0, 1);
    expect(cam.position.z).toBeCloseTo(-6, 1);
    bc.dispose();
  });

  it("the victory's celebration frames the group's members left: units released (deaths played out) are not framed", () => {
    const ndcX = (released: number[]) => {
      const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
      const cam = new THREE.PerspectiveCamera();
      const units = new Map([
        [1, unit(-4, 0)],
        [2, unit(-2, 0)],
        [3, unit(4, 1)],
      ]);
      bc.frame(units, [], null, 0.016, cam, 16 / 9);
      bc.victory();
      // a loss: the player's dead units leave the group as the battle's end finishes their deaths
      // (the scene keeps their units, untracked)
      for (const id of released) {
        bc.release(id);
        units.get(id)!.tracked = false;
      }
      for (let i = 0; i < 200; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
      cam.updateMatrixWorld(true);
      const x = new THREE.Vector3(4, 0, 0).project(cam).x;
      bc.dispose();
      return x;
    };
    // the winner alone stands at the centre of the picture; with the dead units kept it would be off to one side
    expect(Math.abs(ndcX([1, 2]))).toBeLessThan(0.05);
    expect(Math.abs(ndcX([]))).toBeGreaterThan(0.1);
  });

  it("shakes: a critical hit plays the low shake on the battle camera", () => {
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cam = new THREE.PerspectiveCamera();
    const units = new Map([[1, unit(-4, 0)]]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const rest = cam.position.clone();
    bc.shake.damage(true);
    motion.update(0.03);
    bc.frame(units, [], null, 0.03, cam, 16 / 9);
    expect(cam.position.distanceTo(rest)).toBeGreaterThan(0.01);
    motion.update(1);
    bc.frame(units, [], null, 0.03, cam, 16 / 9);
    expect(cam.position.distanceTo(rest)).toBeLessThan(1e-6);
    bc.dispose();
  });

  it("an arena without the camera prefab still frames from its battle camera", () => {
    const bc = new BattleCamera(arena(null), { fov: 60, physical: null });
    const cam = new THREE.PerspectiveCamera();
    bc.frame(new Map([[1, unit(-4, 0)]]), [], null, 0.016, cam, 16 / 9);
    expect(cam.position.toArray().map((v) => +v.toFixed(3))).toEqual([-6, 4, -10]);
    bc.dispose();
  });
});

describe("battle cinematics", () => {
  it("a cinematic's shot overrides the battle camera until its timeline ends, then the battle camera is back", async () => {
    const { BattleCinematics } = await import("../../src/three/battle-cinematic");
    const node = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("intro", -1, [0, 0, 0]), node("Intro vcam", 0, [10, 2, 3]), node("director", 0, [0, 0, 0])], cameras: [{ kind: "vcam" as const, node: 1, name: "Intro vcam", priority: 10, lookAt: -1, follow: -1, shake: false, enabled: true, lens: { fov: 40, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: null, noise: null }], groups: [], paths: [], carts: [], brain: null },
      directors: [{ node: 2, wrap: 2, playOnAwake: false, timeline: { name: "intro", duration: 1, tracks: [{ kind: "cinemachine" as const, script: "CinemachineTrack", name: "", muted: false, node: -1, markers: [], clips: [{ name: "", start: 0, duration: 1, clipIn: 0, timeScale: 1, mixIn: 0, mixInCurve: [], mixOut: 0, mixOutCurve: [], pre: 0, preTime: 0, post: 0, postTime: 0, camera: 0 }] }] } }],
      clips: [],
      components: [{ node: 0, script: "BattleIntroCinematic", fields: { _director: { node: 2 }, _useEncounterPosition: 0 } }],
    };
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cine = new BattleCinematics({ cinematic: async () => data }, bc);
    const cam = new THREE.PerspectiveCamera();
    const units = new Map([[1, unit(-4, 0)]]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    let ended = false;
    const done = cine.play({ bundle: "cin_intro_x", prefab: "intro_x" }).then(() => (ended = true));
    await Promise.resolve();
    await Promise.resolve();
    bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.toArray().map((v) => +v.toFixed(3))).toEqual([-10, 2, 3]);
    for (let i = 0; i < 10; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    await done;
    expect(ended).toBe(true);
    bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.x).toBeCloseTo(-6);
    bc.dispose();
  });
});

describe("ability cameras", () => {
  it("films with the caster's side rig while the action plays, its markers on the units", async () => {
    const { AbilityCameras } = await import("../../src/three/battle-ability-camera");
    const node = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("rig", -1, [0, 0, 0]), node("vcam", 0, [0, 3, -5]), node("Source", 0, [0, 0, 0]), node("Target", 0, [0, 0, 0])], cameras: [{ kind: "vcam" as const, node: 1, name: "vcam", priority: 150, lookAt: 3, follow: -1, shake: false, enabled: true, lens: { fov: 40, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: { kind: "hardLookAt" as const }, noise: null }], groups: [], paths: [], carts: [], brain: null },
      directors: [],
      clips: [],
      components: [{ node: 0, script: "AbilityCameraActionComponent", fields: { VirtualCamera: { node: 1 }, Source: { node: 2 }, Target: { node: 3 } } }],
    };
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cams = new AbilityCameras(bc, () => true);
    const cam = new THREE.PerspectiveCamera();
    const caster = unit(-4, 0);
    const target = unit(4, 1);
    const units = new Map([
      [1, caster],
      [2, target],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const leftRig = new THREE.Object3D();
    leftRig.userData.cinematic = data;
    const rightRig = new THREE.Object3D();
    const shot = cams.play({ source: caster.model.object3d, sourcePos: null, target: target.model.object3d, targetPos: null, leftCamera: leftRig, rightCamera: rightRig, lookAtOverride: null, sourceLooksAtTarget: false, targetLooksAtSource: false, flat: false, applyBattleCameraTransform: false, fovZoomPercent: 1, cullingMode: 0, cullingOffset: 0, cullingReference: null })!;
    expect(shot).not.toBeNull();
    expect(rightRig.visible).toBe(false);
    for (let i = 0; i < 40; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    // at the rig's camera, looking at the target marker (on the target unit)
    expect(cam.position.toArray().map((x) => +x.toFixed(2))).toEqual([0, 3, -5]);
    const toTarget = new THREE.Vector3(4, 0, 0).sub(cam.position).normalize();
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).dot(toTarget)).toBeCloseTo(1, 3);
    shot.exit();
    for (let i = 0; i < 40; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.x).toBeCloseTo(-6);
    bc.dispose();
  });
});

describe("battle cinematic sounds and held frames", () => {
  it("plays the cinematic's music and sounds as it starts; a held one keeps its shot until let go", async () => {
    const { BattleCinematics } = await import("../../src/three/battle-cinematic");
    const node = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("exit", -1, [0, 0, 0]), node("vcam", 0, [10, 2, 3]), node("director", 0, [0, 0, 0])], cameras: [{ kind: "vcam" as const, node: 1, name: "vcam", priority: 10, lookAt: -1, follow: -1, shake: false, enabled: true, lens: { fov: 40, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: null, noise: null }], groups: [], paths: [], carts: [], brain: null },
      directors: [{ node: 2, wrap: 2, playOnAwake: false, timeline: { name: "exit", duration: 0.5, tracks: [{ kind: "cinemachine" as const, script: "CinemachineTrack", name: "", muted: false, node: -1, markers: [], clips: [{ name: "", start: 0, duration: 0.5, clipIn: 0, timeScale: 1, mixIn: 0, mixInCurve: [], mixOut: 0, mixOutCurve: [], pre: 0, preTime: 0, post: 0, postTime: 0, camera: 0 }] }] } }],
      clips: [],
      components: [{ node: 0, script: "BattleCinematic", fields: { _director: { node: 2 }, _useEncounterPosition: 1, _cinematicMusicClip: { key: "audio_music:5" }, _cinematicStingerClip: { key: "audio_sfx:6" }, _cinematicCharacterClip: null } }],
    };
    const heard: string[] = [];
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cine = new BattleCinematics({ cinematic: async () => data }, bc, null, 0, { focus: () => -4, audio: { play: (k) => heard.push(`sound ${k}`), playMusic: (k) => heard.push(`music ${k}`) } });
    const cam = new THREE.PerspectiveCamera();
    const units = new Map([[1, unit(-4, 0)]]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const done = cine.play({ bundle: "cin_exit_x", prefab: "exit_x" }, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(heard).toEqual(["music audio_music:5", "sound audio_sfx:6"]);
    for (let i = 0; i < 10; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    await done;
    bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.x).toBeCloseTo(-10);
    cine.stopHolding();
    bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(cam.position.x).toBeCloseTo(-6);
    bc.dispose();
  });
});

describe("battle cinematic unit tracks", () => {
  it("hides the bound unit while a hide clip plays and triggers its animator as a trigger clip starts", async () => {
    const { BattleCinematics } = await import("../../src/three/battle-cinematic");
    const node = (name: string, parent: number) => ({ name, parent, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const clip = (start: number, mode: number, trigger = "") => ({ name: "", start, duration: 0.5, clipIn: 0, timeScale: 1, mixIn: 0, mixInCurve: [], mixOut: 0, mixOutCurve: [], pre: 0, preTime: 0, post: 0, postTime: 0, script: "BattleCinematicUnitAnimationClip", fields: { _template: { _mode: mode, _animatorTriggerName: trigger } } });
    const track = (unitType: number, clips: ReturnType<typeof clip>[]) => ({ kind: "custom" as const, script: "BattleCinematicUnitAnimationTrack", name: "", muted: false, node: -1, markers: [], clips, fields: { _unitType: unitType } });
    const data = {
      rig: { nodes: [node("boss", -1), node("director", 0)], cameras: [], groups: [], paths: [], carts: [], brain: null },
      directors: [{ node: 1, wrap: 2, playOnAwake: false, timeline: { name: "boss", duration: 2, tracks: [track(1, [clip(0, 1, "roar")]), track(0, [clip(0.5, 0)])] } }],
      clips: [],
      components: [{ node: 0, script: "BattleCinematic", fields: { _director: { node: 1 } } }],
    };
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cine = new BattleCinematics({ cinematic: async () => data }, bc, null, 0, { focus: () => 4, audio: { play: () => {}, playMusic: () => {} } });
    const cam = new THREE.PerspectiveCamera();
    const triggers: string[] = [];
    const friend = { ...unit(-4, 0), animator: { setTrigger: (n: string) => triggers.push(`friend ${n}`) } };
    const foe = { ...unit(4, 1), animator: { setTrigger: (n: string) => triggers.push(`foe ${n}`) } };
    const units = new Map([
      [1, friend],
      [2, foe],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const done = cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await Promise.resolve();
    await Promise.resolve();
    bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(triggers).toEqual(["foe roar"]);
    for (let i = 0; i < 5; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(friend.model.object3d.visible).toBe(false);
    expect(cine.hides(friend.model.object3d)).toBe(true);
    for (let i = 0; i < 20; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    await done;
    expect(friend.model.object3d.visible).toBe(true);
    expect(cine.hides(friend.model.object3d)).toBe(false);
    bc.dispose();
  });
});

describe("boss cinematic focus", () => {
  const node = (name: string, parent: number, position: [number, number, number] = [0, 0, 0]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
  const clip = (extra: object = {}) => ({ name: "", start: 0, duration: 0.5, clipIn: 0, timeScale: 1, mixIn: 0, mixInCurve: [], mixOut: 0, mixOutCurve: [], pre: 0, preTime: 0, post: 0, postTime: 0, ...extra });
  const boss = (fields: object, tracks: object[] = []) => ({
    rig: { nodes: [node("boss", -1), node("director", 0)], cameras: [], groups: [], paths: [], carts: [], brain: null },
    directors: [{ node: 1, wrap: 2, playOnAwake: false, timeline: { name: "boss", duration: 1, tracks } }],
    clips: [],
    components: [{ node: 0, script: "BattleCinematic", fields: { _director: { node: 1 }, _cinematicMusicClip: { key: "audio_music:5" }, ...fields } }],
  });
  const setup = async (data: ReturnType<typeof boss>, options: { focus: () => number | null; unitVisuals?: UnitVisuals }) => {
    const { BattleCinematics } = await import("../../src/three/battle-cinematic");
    const heard: string[] = [];
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cine = new BattleCinematics({ cinematic: async () => data as unknown as CinematicData }, bc, null, 0, { ...options, audio: { play: () => {}, playMusic: (k) => heard.push(k) } });
    const cam = new THREE.PerspectiveCamera();
    const ally = unit(-4, 0);
    const foe = unit(4, 1);
    const other = unit(6, 1);
    const units = new Map([
      [1, ally],
      [2, foe],
      [3, other],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const settle = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };
    return { bc, cine, cam, ally, foe, other, units, heard, settle };
  };

  it("is not played when the battle has no focus unit", async () => {
    const t = await setup(boss({}), { focus: () => null });
    await t.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    expect(t.heard).toEqual([]);
    t.bc.dispose();
  });

  it("outside a battle (alone, as a raid's completion plays it) it needs no focus unit: it plays to its timeline's end", async () => {
    const t = await setup(boss({}), { focus: () => null });
    let ended = false;
    const done = t.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" }, false, true).then(() => (ended = true));
    await t.settle();
    expect(t.heard).toEqual(["audio_music:5"]);
    expect(ended).toBe(false);
    for (let i = 0; i < 15; i++) t.bc.frame(t.units, [], null, 0.1, t.cam, 16 / 9);
    await done;
    expect(ended).toBe(true);
    t.bc.dispose();
  });

  it("hide-all-except-focus hides every other unit while it plays and shows them as they were", async () => {
    const t = await setup(boss({ _hideAllExceptFocus: 1 }), { focus: () => 4 });
    t.other.model.object3d.visible = false;
    const done = t.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await t.settle();
    expect(t.foe.model.object3d.visible).toBe(true);
    expect(t.ally.model.object3d.visible).toBe(false);
    expect(t.cine.hides(t.ally.model.object3d)).toBe(true);
    expect(t.other.model.object3d.visible).toBe(false);
    for (let i = 0; i < 15; i++) t.bc.frame(t.units, [], null, 0.1, t.cam, 16 / 9);
    await done;
    expect(t.ally.model.object3d.visible).toBe(true);
    expect(t.cine.hides(t.ally.model.object3d)).toBe(false);
    expect(t.other.model.object3d.visible).toBe(false);
    t.bc.dispose();
  });

  it("hide everyone hides the focus unit too", async () => {
    const t = await setup(boss({ _focusType: 2 }), { focus: () => 4 });
    const done = t.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await t.settle();
    for (const u of [t.ally, t.foe, t.other]) expect(u.model.object3d.visible).toBe(false);
    for (let i = 0; i < 15; i++) t.bc.frame(t.units, [], null, 0.1, t.cam, 16 / 9);
    await done;
    for (const u of [t.ally, t.foe, t.other]) expect(u.model.object3d.visible).toBe(true);
    t.bc.dispose();
  });

  it("units stay as they are with neither flag; its unit track plays the focus unit's boss intro as the clip starts", async () => {
    const intro = { name: "boss_intro", exitDuration: 0, actions: [] };
    const played: string[] = [];
    const track = { kind: "custom" as const, script: "UnitVisualSequencerTimelineTrack", name: "unit", muted: false, node: -1, markers: [], clips: [clip({ script: "UnitVisualSequencerTimelineClip" })] };
    const t = await setup(boss({}, [track]), { focus: () => 4, unitVisuals: { bossIntro: async (id) => (id === 4 ? intro : null), play: (id, seq) => played.push(`${id} ${seq.name}`) } });
    const done = t.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await t.settle();
    t.bc.frame(t.units, [], null, 0.1, t.cam, 16 / 9);
    expect(played).toEqual(["4 boss_intro"]);
    expect(t.ally.model.object3d.visible).toBe(true);
    for (let i = 0; i < 15; i++) t.bc.frame(t.units, [], null, 0.1, t.cam, 16 / 9);
    await done;
    expect(played).toEqual(["4 boss_intro"]);
    t.bc.dispose();
  });

  it("without the encounter's position it sits at the focus unit's cinematic position, else where the unit stands", async () => {
    const rootAt = (t: Awaited<ReturnType<typeof setup>>) => ((([...t.bc.guests][0] as unknown) as { rig: { nodes: { position: THREE.Vector3 }[] } }).rig.nodes[0]!.position as THREE.Vector3).toArray();
    const placed = await setup(boss({ _useEncounterPosition: 0 }), { focus: () => 4 });
    placed.foe.model.refs = { abilityCameraPosition: () => false, cinematicPosition: (out) => !!out.set(5, 1, 2) };
    const first = placed.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await placed.settle();
    expect(rootAt(placed)).toEqual([-5, 1, 2]);
    placed.bc.dispose();
    void first;
    const plain = await setup(boss({ _useEncounterPosition: 0 }), { focus: () => 4 });
    plain.foe.model.object3d.position.set(4, 0, 3);
    void plain.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await plain.settle();
    expect(rootAt(plain)).toEqual([-4, 0, 3]);
    plain.bc.dispose();
    const encounter = await setup(boss({ _useEncounterPosition: 1 }), { focus: () => 4 });
    void encounter.cine.play({ bundle: "cin_boss_x", prefab: "boss_x" });
    await encounter.settle();
    expect(rootAt(encounter)).toEqual([0, 0, 0]);
    encounter.bc.dispose();
  });
});

describe("ability camera culling", () => {
  it("hides the units on the camera's side of the caster-target plane, never the caster or target, until the shot ends", async () => {
    const { AbilityCameras } = await import("../../src/three/battle-ability-camera");
    const node = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("rig", -1, [0, 0, 0]), node("vcam", 0, [0, 2, -8]), node("Source", 0, [0, 0, 0]), node("Target", 0, [0, 0, 0])], cameras: [{ kind: "vcam" as const, node: 1, name: "vcam", priority: 150, lookAt: -1, follow: -1, shake: false, enabled: true, lens: { fov: 40, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: null, noise: null }], groups: [], paths: [], carts: [], brain: null },
      directors: [],
      clips: [],
      components: [{ node: 0, script: "AbilityCameraActionComponent", fields: { VirtualCamera: { node: 1 }, Source: { node: 2 }, Target: { node: 3 } } }],
    };
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cams = new AbilityCameras(bc, () => true);
    const cam = new THREE.PerspectiveCamera();
    const caster = unit(-4, 0);
    const target = unit(4, 1);
    // client space: a unit in front (toward the camera at z -8 in the engine's space) and one behind
    const front = unit(0, 1);
    front.model.object3d.position.z = -3;
    const behind = unit(0, 1);
    behind.model.object3d.position.z = 3;
    const units = new Map([
      [1, caster],
      [2, target],
      [3, front],
      [4, behind],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const rig = new THREE.Object3D();
    rig.userData.cinematic = data;
    const shot = cams.play({ source: caster.model.object3d, sourcePos: null, target: target.model.object3d, targetPos: null, leftCamera: rig, rightCamera: null, lookAtOverride: null, sourceLooksAtTarget: false, targetLooksAtSource: false, flat: false, applyBattleCameraTransform: false, fovZoomPercent: 1, cullingMode: 2, cullingOffset: 0, cullingReference: null })!;
    for (let i = 0; i < 40; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    expect(front.model.object3d.visible).toBe(false);
    expect(cams.hides(front.model.object3d)).toBe(true);
    expect(behind.model.object3d.visible).toBe(true);
    expect(caster.model.object3d.visible).toBe(true);
    shot.exit();
    expect(front.model.object3d.visible).toBe(true);
    expect(cams.hides(front.model.object3d)).toBe(false);
    bc.dispose();
  });
});

describe("ability camera health bars", () => {
  it("hides all bars while a shot plays and shows them all as the current shot ends, not as a replaced one does", async () => {
    const { AbilityCameras } = await import("../../src/three/battle-ability-camera");
    const node = (name: string, parent: number) => ({ name, parent, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("rig", -1), node("vcam", 0)], cameras: [{ kind: "vcam" as const, node: 1, name: "vcam", priority: 150, lookAt: -1, follow: -1, shake: false, enabled: true, lens: { fov: 40, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: null, noise: null }], groups: [], paths: [], carts: [], brain: null },
      directors: [],
      clips: [],
      components: [{ node: 0, script: "AbilityCameraActionComponent", fields: { VirtualCamera: { node: 1 }, Source: null, Target: null } }],
    };
    const calls: boolean[] = [];
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cams = new AbilityCameras(bc, () => true, (hidden) => calls.push(hidden));
    const cue = () => {
      const rig = new THREE.Object3D();
      rig.userData.cinematic = data;
      return { source: null, sourcePos: null, target: null, targetPos: null, leftCamera: rig, rightCamera: null, lookAtOverride: null, sourceLooksAtTarget: false, targetLooksAtSource: false, flat: false, applyBattleCameraTransform: false, fovZoomPercent: 1, cullingMode: 0, cullingOffset: 0, cullingReference: null };
    };
    const first = cams.play(cue())!;
    expect(calls).toEqual([true]);
    const second = cams.play(cue())!;
    expect(calls).toEqual([true, true]);
    first.exit();
    expect(calls).toEqual([true, true]);
    second.exit();
    expect(calls).toEqual([true, true, false]);
    // a rig without a camera plays nothing and hides nothing
    expect(cams.play({ ...cue(), leftCamera: new THREE.Object3D() })).toBeNull();
    expect(calls).toHaveLength(3);
    bc.dispose();
  });
});

describe("battle intro cards", () => {
  it("puts the intro's cards on the units and hides the local side's type 1 units until it ends", async () => {
    const { BattleCinematics } = await import("../../src/three/battle-cinematic");
    const node = (name: string, parent: number) => ({ name, parent, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data = {
      rig: { nodes: [node("intro", -1), node("director", 0), node("Card", 0), node("Card (1)", 0)], cameras: [], groups: [], paths: [], carts: [], brain: null },
      directors: [{ node: 1, wrap: 2, playOnAwake: false, timeline: { name: "intro", duration: 0.5, tracks: [] } }],
      clips: [],
      components: [{ node: 0, script: "BattleIntroCinematic", fields: { _director: { node: 1 }, _playerCards: [{ node: 2 }], _enemyCards: [{ node: 3 }] } }],
    };
    const bc = new BattleCamera(arena(prefabRig()), { fov: 60, physical: null });
    const cine = new BattleCinematics({ cinematic: async () => data }, bc, null, 0, { audio: { play: () => {}, playMusic: () => {} } });
    const cam = new THREE.PerspectiveCamera();
    const pet = { ...unit(-6, 0), unitType: 1 };
    const units = new Map([
      [1, pet],
      [2, unit(-4, 0)],
      [3, unit(4, 1)],
    ]);
    bc.frame(units, [], null, 0.016, cam, 16 / 9);
    const guests = bc.guests;
    const done = cine.play({ bundle: "cin_intro_x", prefab: "intro_x" });
    await Promise.resolve();
    await Promise.resolve();
    const rig = ([...guests][0] as unknown as { rig: CameraRig }).rig;
    expect(pet.model.object3d.visible).toBe(false);
    expect(cine.hides(pet.model.object3d)).toBe(true);
    // engine space: the client's x mirrored
    expect(rig.nodes[2]!.position.x).toBeCloseTo(4);
    expect(rig.nodes[3]!.position.x).toBeCloseTo(-4);
    for (let i = 0; i < 10; i++) bc.frame(units, [], null, 0.1, cam, 16 / 9);
    await done;
    expect(pet.model.object3d.visible).toBe(true);
    expect(cine.hides(pet.model.object3d)).toBe(false);
    bc.dispose();
  });
});
