import { describe, expect, it } from "vitest";
import type { CinematicData, RigCamera, TimelineClipData, TimelineTrackData } from "../../src/content/cinematic";
import { CameraRig } from "../../src/cine/rig";
import { clipLocalTime, clipWeight, TimelinePlayer, WrapMode } from "../../src/cine/timeline";
import { CART_POSITION, LENS_FOV } from "../../src/cine/bindings";
import { pathHash } from "../../src/unity/skeleton";

const EASE_IN = [0, 0, 0, 0, 1, 1, 0, 0];
const EASE_OUT = [0, 1, 0, 0, 1, 0, 0, 0];
const clip = (o: Partial<TimelineClipData>): TimelineClipData => ({
  name: "",
  start: 0,
  duration: 1,
  clipIn: 0,
  timeScale: 1,
  mixIn: 0,
  mixInCurve: EASE_IN,
  mixOut: 0,
  mixOutCurve: EASE_OUT,
  pre: 0,
  preTime: 0,
  post: 0,
  postTime: 0,
  ...o,
});
const vcam = (node: number, name: string, fov: number): RigCamera => ({
  kind: "vcam",
  node,
  name,
  priority: 10,
  lookAt: -1,
  follow: -1,
  shake: false,
  enabled: true,
  lens: { fov, near: 0.1, far: 5000, dutch: 0 },
  body: null,
  aim: null,
  noise: null,
});

/** a store-camera-like rig: a wide start camera, a near target camera, the shots overlapping */
function storeRig(): CinematicData {
  const node = (name: string, parent: number, z: number) => ({ name, parent, position: [0, 0, z] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active: true });
  const shots: TimelineTrackData = {
    kind: "cinemachine",
    script: "CinemachineTrack",
    name: "shots",
    muted: false,
    node: -1,
    markers: [],
    clips: [clip({ name: "start", start: 0, duration: 1.783, mixOut: 1.183, camera: 0 }), clip({ name: "target", start: 0.6, duration: 3.133, mixIn: 1.183, camera: 1 })],
  };
  const act: TimelineTrackData = { kind: "activation", script: "ActivationTrack", name: "act", muted: false, node: 3, markers: [{ time: 1, script: "SignalEmitter", signal: "hit" }], clips: [clip({ start: 1, duration: 1 })], postPlaybackState: 1 };
  return {
    rig: {
      nodes: [node("root", -1, 0), node("start", 0, -0.2), node("target", 0, 0.63), node("prop", 0, 5)],
      cameras: [vcam(1, "start", 60), vcam(2, "target", 50)],
      groups: [],
      paths: [],
      carts: [],
      brain: { node: 0, defaultBlend: { style: 1, time: 2, curve: null } },
    },
    directors: [{ node: 0, wrap: WrapMode.Hold, playOnAwake: false, timeline: { name: "store", duration: 3.733, tracks: [shots, act] } }],
    clips: [],
    components: [],
  };
}

describe("timeline clips", () => {
  it("knows the animated fields by their hashes", () => {
    expect(CART_POSITION).toBe(pathHash("m_Position"));
    expect(LENS_FOV).toBe(pathHash("m_Lens.FieldOfView"));
  });

  it("weights a clip by its mix in and out, and maps local time", () => {
    const c = clip({ start: 1, duration: 2, mixIn: 1, mixOut: 0.5, clipIn: 0.25, timeScale: 2 });
    expect(clipWeight(c, 1)).toBe(0);
    expect(clipWeight(c, 1.5)).toBeCloseTo(0.5);
    expect(clipWeight(c, 2)).toBe(1);
    expect(clipWeight(c, 2.75)).toBeCloseTo(0.5);
    expect(clipLocalTime(c, 1.5)).toBeCloseTo(1.25);
  });
});

describe("timeline on a rig", () => {
  it("blends the store shots: wide, then eased into the target, holding at the end", () => {
    const data = storeRig();
    const rig = new CameraRig(data.rig);
    const ended: string[] = [];
    const markers: string[] = [];
    const p = new TimelinePlayer(data.directors[0]!, rig, data.clips, { ended: () => ended.push("end"), marker: (_t, m) => markers.push(m.signal!) });
    rig.update(-1, 0, 2);
    p.play();
    let s = rig.update(0, 0, 2);
    expect(s.rawPosition.z).toBeCloseTo(-0.2);
    expect(s.lens.fov).toBeCloseTo(60);
    // halfway through the overlap (0.6 .. 1.783): the eased shot weight is 0.5
    p.update(1.1915);
    s = rig.update(1.1915, 1.1915, 2);
    expect(s.rawPosition.z).toBeCloseTo((-0.2 + 0.63) / 2, 2);
    expect(s.lens.fov).toBeCloseTo(55, 1);
    expect(rig.nodes[3]!.active).toBe(true);
    expect(markers).toEqual(["hit"]);
    p.update(10);
    s = rig.update(10, 11.2, 2);
    expect(s.rawPosition.z).toBeCloseTo(0.63);
    expect(s.lens.fov).toBeCloseTo(50);
    expect(p.playing).toBe(true);
    expect(ended).toEqual([]);
  });

  it("a director without wrap stops at its end: frames released, post-playback states applied, told it ended", () => {
    const data = storeRig();
    data.directors[0]!.wrap = WrapMode.None;
    const rig = new CameraRig(data.rig);
    const ended: string[] = [];
    const p = new TimelinePlayer(data.directors[0]!, rig, data.clips, { ended: () => ended.push("end") });
    p.play();
    p.update(1.5);
    expect(rig.nodes[3]!.active).toBe(true);
    p.update(5);
    expect(p.playing).toBe(false);
    expect(ended).toEqual(["end"]);
    expect(rig.nodes[3]!.active).toBe(false);
  });
});

describe("clear shot", () => {
  it("shows its highest priority active child, blending by its default blend when that changes", () => {
    const node = (name: string, parent: number, x: number, active = true) => ({ name, parent, position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number], active });
    const data: CinematicData = {
      rig: {
        nodes: [node("root", -1, 0), node("clear", 0, 0), node("low", 1, 2), node("high", 1, 4, false)],
        cameras: [{ kind: "clearShot", node: 1, name: "clear", priority: 10, lookAt: -1, follow: -1, shake: false, enabled: true, defaultBlend: { style: 6, time: 2, curve: null } }, { ...vcam(2, "low", 50), priority: 5 }, { ...vcam(3, "high", 50), priority: 9 }],
        groups: [],
        paths: [],
        carts: [],
        brain: null,
      },
      directors: [],
      clips: [],
      components: [],
    };
    const rig = new CameraRig(data.rig);
    expect(rig.update(-1, 0, 2).rawPosition.x).toBe(2);
    rig.nodes[3]!.active = true;
    expect(rig.update(1, 1, 2).rawPosition.x).toBeCloseTo(3);
    expect(rig.update(1, 2, 2).rawPosition.x).toBeCloseTo(4);
  });
});
