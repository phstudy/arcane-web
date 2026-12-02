import { describe, expect, test } from "vitest";
import type { UnitStage } from "../../src/content/unit-stage";
import { gearModelStage, lookAtTurn, ModelTurn, PREFAB_MARKER, placeStoreCameras, SIDE_STAGE_LENS, tweenPose, viewCamera, stageIdleClip, stageLights, storeRig, turnFields, type TurnFields } from "../../src/three/unit-details-stage";
import type { CinematicData, RigCamera, TimelineClipData } from "../../src/content/cinematic";
import * as THREE from "three";
import { build, other } from "../support/ui-tree";

// The stage's motion on a fake clock: dragging turns the model, a release turns it back after a short wait; the store
// camera eases from its start pose to the model's target pose.

// the unit details view's world space fields
const F: TurnFields = { lag: 3.1, wait: 0.25, duration: 4 };
const W = "_serializedFields.WorldSpaceFields";

describe("ModelTurn", () => {
  test("the view's world space fields say how its model turns", () => {
    const root = build("UnitDetailsView", {});
    root.components.push(other("UnitDetailsViewMonoBehaviour", { numberRefs: { [`${W}.platformRotationLag`]: 3, [`${W}.waitBeforeReset`]: 0.25, [`${W}.roationResetDuration`]: 3 } }));
    expect(turnFields(root)).toEqual({ lag: 3, wait: 0.25, duration: 3 });
    expect(turnFields(build("Other", {}))).toBeNull();
  });

  test("a drag turns the model 1 / lag degree per pixel, against the pointer", () => {
    const t = new ModelTurn();
    t.drag(31, 0, F);
    expect(t.at(0)).toBeCloseTo(-10);
    t.drag(-62, 0.1, F);
    expect(t.at(0.1)).toBeCloseTo(10);
  });

  test("a release waits, then turns back over the reset duration, eased, reaching exactly 0", () => {
    const t = new ModelTurn();
    t.drag(-310, 0, F); // +100 degrees
    t.release(10, F);
    expect(t.at(10 + F.wait)).toBeCloseTo(100);
    expect(t.at(10 + F.wait + F.duration / 2)).toBeCloseTo(50); // smoothstep(0.5) = 0.5
    expect(t.at(10 + F.wait + F.duration / 4)).toBeCloseTo(100 * (1 - 0.15625)); // smoothstep(0.25)
    expect(t.at(10 + F.wait + F.duration)).toBe(0);
    expect(t.at(99)).toBe(0);
    // the sorcerer stone view's fields: back over 3 s
    const s = new ModelTurn();
    s.drag(-300, 0, { lag: 3, wait: 0.25, duration: 3 });
    s.release(0, { lag: 3, wait: 0.25, duration: 3 });
    expect(s.at(0.25 + 1.5)).toBeCloseTo(50);
  });

  test("a new drag stops the turn back where it is", () => {
    const t = new ModelTurn();
    t.drag(-310, 0, F);
    t.release(0, F);
    const mid = F.wait + F.duration / 2;
    t.drag(0, mid, F);
    expect(t.at(mid + 10)).toBeCloseTo(50);
  });
});

const stage: UnitStage = {
  offset: { position: [0, 0, 0], euler: [0, 11, 0], scale: [1, 1, 1] },
  camera: { startPos: [0, -0.13, -0.2], startFov: 60, targetPos: [0, 0.25, 0.63], targetFov: 50, targetEuler: [0, 10, 0] },
  lights: {
    directional: { position: [0, 0, 0], euler: [90, 0, 0], color: [1, 0.5, 0.25], intensity: 2 },
    point: { position: [0, 0, 0], euler: [0, 0, 0], color: [1, 1, 1], intensity: 1, range: 5 },
    spot: { position: [0, 0, 0], euler: [0, 0, 0], color: [1, 1, 1], intensity: 1, range: 4, innerAngle: 60, angle: 80 },
  },
};

/** the view's store rig as the content has it: three cameras, the store director's three overlapping shots */
function viewRig(): CinematicData {
  const node = (name: string, parent: number) => ({ name, parent, position: [0, 0.1, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
  const cam = (n: number, name: string, priority: number): RigCamera => ({ kind: "vcam", node: n, name, priority, lookAt: -1, follow: -1, shake: false, enabled: true, lens: { fov: 70, near: 0.1, far: 5000, dutch: 0 }, body: null, aim: null, noise: null });
  const ease = { mixInCurve: [0, 0, 0, 0, 1, 1, 0, 0], mixOutCurve: [0, 1, 0, 0, 1, 0, 0, 0] };
  const shot = (camera: number, start: number, duration: number, mixIn: number, mixOut: number): TimelineClipData => ({ name: "", start, duration, clipIn: 0, timeScale: 1, mixIn, mixOut, pre: 0, preTime: 0, post: 0, postTime: 0, camera, ...ease });
  return {
    rig: {
      nodes: [{ ...node("UnitDetailsView", -1), position: [-0.3, -1.4, 4.5] }, node("VCamStore", 0), node("VCamTargetRot", 0), node("VCamTargetNoRot", 0), node("DirectorStore", 0)],
      cameras: [cam(1, "VCamStore", 25), cam(2, "VCamTargetRot", 24), cam(3, "VCamTargetNoRot", 24)],
      groups: [],
      paths: [],
      carts: [],
      brain: { node: 0, defaultBlend: { style: 1, time: 2, curve: null } },
    },
    directors: [
      {
        node: 4,
        wrap: 0,
        playOnAwake: false,
        timeline: { name: "DirectorStoreTimeline", duration: 4.866, tracks: [{ kind: "cinemachine", script: "CinemachineTrack", name: "", muted: false, node: -1, markers: [], clips: [shot(0, 0, 1.783, 0, 1.183), shot(1, 1.783, 3.083, 1.95, 0), shot(2, 0.6, 3.133, 1.183, 1.95)] }] },
      },
    ],
    clips: [],
    components: [],
  };
}

describe("a view's own camera", () => {
  test("the pose of World Space/Camera below the view's root (the root itself left out), with the lens's field of view", () => {
    const n = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data: CinematicData = { rig: { nodes: [n("SorcererStoneView", -1, [5, 5, 5]), n("World Space", 0, [0, 0, 0]), n("Camera", 2, [9, 9, 9]), n("Camera", 1, [-0.17, -0.15, -1.44])], cameras: [], groups: [], paths: [], carts: [], brain: null }, directors: [], clips: [], components: [] };
    const pose = viewCamera(data, SIDE_STAGE_LENS)!;
    expect(pose.position.map((v) => +v.toFixed(3))).toEqual([-0.17, -0.15, -1.44]);
    expect(pose.fov).toBe(70);
    expect(viewCamera(data, SIDE_STAGE_LENS, "World Space/Nothing")).toBeNull();
  });

  test("the gear view's camera set from the model: its own place, turn and field of view under its parent", () => {
    const n = (name: string, parent: number, position: [number, number, number]) => ({ name, parent, position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
    const data: CinematicData = { rig: { nodes: [n("UnitGearView", -1, [5, 5, 5]), n("World", 0, [0, 1, 0]), n("Camera", 1, [0.2, 0, 0])], cameras: [], groups: [], paths: [], carts: [], brain: null }, directors: [], clips: [], components: [] };
    expect(viewCamera(data, SIDE_STAGE_LENS, "World/Camera")!.position.map((v) => +v.toFixed(3))).toEqual([0.2, 1, 0]);
    const pose = viewCamera(data, SIDE_STAGE_LENS, "World/Camera", { position: [0.29, 0, -0.69], euler: [0, 10, 0], fov: 60 })!;
    expect(pose.position.map((v) => +v.toFixed(3))).toEqual([0.29, 1, -0.69]);
    expect(pose.euler.map((v) => +v.toFixed(3))).toEqual([0, 10, 0]);
    expect(pose.fov).toBe(60);
  });
});

describe("the gear view's stage", () => {
  test("the model's place is reset under the marker and turned by its gear offset only", () => {
    expect(gearModelStage({ ...stage, gearOffset: { position: [0.19, -0.2, 0.38], euler: [0, 347.4, 0], scale: [2, 2, 2] } }).offset).toEqual({ position: [0, 0, 0], euler: [0, 347.4, 0], scale: [1, 1, 1] });
    // without the component the model is not turned (the details offset is the unit details view's)
    expect(gearModelStage(stage).offset).toEqual({ position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] });
  });

  test("Transform.LookAt: the forward points at the target, the up stays upright (the gear view passes its own height: a turn about up)", () => {
    const q = new THREE.Quaternion(...lookAtTurn(PREFAB_MARKER.position, [0.2, 0, 0]));
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const want = new THREE.Vector3(0.2 - 0, 0 + 1.08, 0 - 3).normalize();
    expect(forward.distanceTo(want)).toBeLessThan(1e-6);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    expect(Math.abs(right.y)).toBeLessThan(1e-6); // no roll
    const level = new THREE.Quaternion(...lookAtTurn(PREFAB_MARKER.position, [0.2, PREFAB_MARKER.position[1], 0]));
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(level).distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
    // straight behind: the prefab's own turn (0, 180, 0)
    const back = new THREE.Quaternion(...lookAtTurn([0, 0, 3], [0, 0, 0]));
    expect(Math.abs(back.dot(new THREE.Quaternion(...PREFAB_MARKER.quaternion)))).toBeCloseTo(1);
  });

  test("the sorcerer stone view's camera move: eased (out quad), angles the short way, there at its end", () => {
    const from = { position: [0, 0, 0] as [number, number, number], euler: [0, 350, 0] as [number, number, number], fov: 70 };
    const to = { position: [0.35, 0, -0.69] as [number, number, number], euler: [0, 10, 0] as [number, number, number], fov: 60 };
    const half = tweenPose(from, to, 0.25, 0.5);
    expect(half.position[0]).toBeCloseTo(0.35 * 0.75); // out quad at half time: 3/4 of the way
    expect(half.euler[1]).toBeCloseTo(350 + 20 * 0.75);
    expect(half.fov).toBeCloseTo(70 - 10 * 0.75);
    expect(tweenPose(from, to, 9, 0.5)).toMatchObject({ position: [0.35, 0, -0.69], fov: 60 });
    expect(tweenPose(from, to, 9, 0.5).euler[1]).toBeCloseTo(370);
  });
});

describe("store camera", () => {
  test("the view's timeline: wide at the start pose, eased into the target pose, then turned to the target's angle", () => {
    const r = storeRig(viewRig());
    placeStoreCameras(r, stage);
    const at = (t: number) => {
      if (t === 0) r.store!.play();
      else r.store!.update(t - r.store!.time);
      return r.rig.update(t === 0 ? -1 : 0.01, t, 2);
    };
    let s = at(0);
    expect(s.rawPosition.toArray().map((x) => +x.toFixed(3))).toEqual([0, -0.13, -0.2]);
    expect(s.lens.fov).toBeCloseTo(60);
    s = at(1.1915); // halfway through the first overlap
    expect(s.lens.fov).toBeCloseTo(55, 1);
    expect(s.rawPosition.z).toBeCloseTo((-0.2 + 0.63) / 2, 2);
    s = at(1.783);
    expect(s.rawPosition.z).toBeCloseTo(0.63);
    expect(s.lens.fov).toBeCloseTo(50);
    s = at(4.9);
    expect(s.rawPosition.toArray().map((x) => +x.toFixed(3))).toEqual([0, 0.25, 0.63]);
    expect(new THREE.Euler().setFromQuaternion(s.rawOrientation, "YXZ").y).toBeCloseTo((10 * Math.PI) / 180);
  });
});

test("the model's main light: its prefab's directional light, colour times intensity, pointing down when tilted 90°", () => {
  const [main, point, spot] = stageLights(stage);
  expect(main!.type).toBe(1);
  expect(main!.color).toEqual([2, 1, 0.5]);
  // tilted 90° about x, a light shines straight down
  expect(main!.forward[1]).toBeCloseTo(-1);
  expect([point!.type, spot!.type]).toEqual([2, 0]);
});

test("the idle the stage plays: the store idle first", () => {
  expect(stageIdleClip(["run", "idle", "store_idle"])).toBe("store_idle");
  expect(stageIdleClip(["run", "battle_idle"])).toBe("battle_idle");
  expect(stageIdleClip(["run"])).toBe("run");
  expect(stageIdleClip([])).toBeUndefined();
});
