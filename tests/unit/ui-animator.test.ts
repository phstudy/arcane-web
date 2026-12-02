import { describe, expect, it } from "vitest";
import { COND, type ControllerData } from "../../src/content/animator";
import type { UiAnimation, UiClip } from "../../src/content/ui-animation";
import { UiAnimator } from "../../src/motion/ui-animator";
import { build, image } from "../support/ui-tree";

const times = Float32Array.from([0, 0.5, 1]);
const clip = (name: string, tracks: UiClip["tracks"], loop = false): UiClip => ({ name, duration: 1, loop, times, tracks });
const f = (...v: number[]) => Float32Array.from(v);

describe("UiAnimator", () => {
  it("a legacy clip plays once onto the nodes: scale, active, anchored position moved by the local position's change, colour", () => {
    const root = build("Popup", { "Parent/Title": [image()], "Parent/Star": [] });
    const title = root.find("Parent/Title");
    title.rect!.anchoredPosition = { x: 100, y: 0 };
    title.localPosition = { x: 40, y: 0 };
    const anim: UiAnimation = {
      kind: "animation",
      main: "intro",
      auto: false,
      wrap: 0,
      clips: [
        clip("intro", [
          { path: "Parent/Title", prop: "scale.x", values: f(0, 1, 2) },
          { path: "Parent/Title", prop: "position.x", values: f(40, 50, 60) },
          { path: "Parent/Title", prop: "color.a", values: f(0, 0.5, 1) },
          { path: "Parent/Star", prop: "active", values: f(0, 0, 1) },
        ]),
      ],
    };
    const a = new UiAnimator(root, anim);
    expect(a.busy).toBe(false);
    a.play();
    a.update(0.25);
    expect(title.scale.x).toBeCloseTo(0.5);
    expect(title.rect!.anchoredPosition.x).toBeCloseTo(105);
    expect((title.component("Image") as { color: number[] }).color[3]).toBeCloseTo(0.25);
    expect(root.find("Parent/Star").active).toBe(false);
    a.update(1);
    expect(title.scale.x).toBe(2);
    expect(root.find("Parent/Star").active).toBe(true);
    expect(a.busy).toBe(false);
  });

  it("an Animator's trigger moves it to the state whose clip then drives the nodes", () => {
    const root = build("Chest", { Lid: [] });
    const state = (name: string, clip: number, transitions: ControllerData["machines"][0]["states"][0]["transitions"] = []) => ({ name, path: `Base Layer.${name}`, speed: 1, motion: { kind: "clip" as const, clip }, transitions, behaviours: [] });
    const controller: ControllerData = {
      name: "chest",
      params: [{ name: "open", type: "trigger", value: 0 }],
      layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
      machines: [{ states: [state("idle", 0), state("open", 1)], any: [{ to: 1, conditions: [{ param: 0, mode: COND.If, threshold: 0 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false }], selectors: [], defaultState: 0 }],
      clips: ["idle", "open"],
    };
    const anim: UiAnimation = { kind: "animator", unscaled: false, controller, clips: [clip("idle", [{ path: "Lid", prop: "rotation", values: f(0, 0, 0) }], true), clip("open", [{ path: "Lid", prop: "rotation", values: f(0, 45, 90) }])] };
    const a = new UiAnimator(root, anim);
    a.update(0.1);
    expect(root.find("Lid").rotZ).toBe(0);
    a.setTrigger("open");
    a.update(0);
    a.update(0.5);
    expect(root.find("Lid").rotZ).toBeCloseTo(45);
  });

  it("each time its node comes on, an automatic Animation plays from the start and an Animator starts over; off, they wait", () => {
    const root = build("View", { "Board/Text": [image()], "Chest/Lid": [] });
    const board = root.find("Board");
    board.active = false;
    const a = new UiAnimator(root.find("Board/Text"), { kind: "animation", main: "fade", auto: true, wrap: 0, clips: [clip("fade", [{ path: "", prop: "scale.x", values: f(0, 1, 2) }])] }, [board, root]);
    const text = root.find("Board/Text");
    text.scale.x = 7;
    // its parent off: it waits and asks for no frames
    expect(a.busy).toBe(false);
    a.update(0.5);
    expect(text.scale.x).toBe(7);
    board.active = true;
    a.update(0.5); // the frame it comes on: at the clip's start
    expect(text.scale.x).toBe(0);
    a.update(0.5);
    expect(text.scale.x).toBeCloseTo(1);
    board.active = false;
    a.update(0.25);
    board.active = true;
    a.update(0.25);
    expect(text.scale.x).toBe(0);

    const state = (name: string, clip: number) => ({ name, path: `Base Layer.${name}`, speed: 1, motion: { kind: "clip" as const, clip }, transitions: [], behaviours: [] });
    const controller = (keepState: boolean): ControllerData => ({
      name: "chest",
      params: [{ name: "open", type: "trigger", value: 0 }],
      layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
      machines: [{ states: [state("idle", 0), state("open", 1)], any: [{ to: 1, conditions: [{ param: 0, mode: COND.If, threshold: 0 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false }], selectors: [], defaultState: 0 }],
      clips: ["idle", "open"],
      ...(keepState ? { keepState: true as const } : {}),
    });
    const clips = [clip("idle", [{ path: "Lid", prop: "rotation", values: f(0, 0, 0) }], true), clip("open", [{ path: "Lid", prop: "rotation", values: f(90, 90, 90) }])];
    const chest = root.find("Chest");
    for (const keep of [false, true]) {
      const c = new UiAnimator(chest, { kind: "animator", unscaled: false, controller: controller(keep), clips }, [root]);
      c.setTrigger("open");
      c.update(0);
      c.update(0.1);
      expect(chest.find("Lid").rotZ).toBe(90);
      chest.active = false;
      c.update(0.1);
      chest.active = true;
      c.update(0.1);
      // off and on again: back to its default state, unless it keeps its state
      expect(chest.find("Lid").rotZ).toBe(keep ? 90 : 0);
    }
  });
});

describe("UiAnimator frames", () => {
  it("an animator resting in a state whose values no longer change asks for no frames until triggered", () => {
    const root = build("Chest", { Lid: [] });
    const controller: ControllerData = {
      name: "rest",
      params: [{ name: "go", type: "trigger", value: 0 }],
      layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
      machines: [{ states: [{ name: "idle", path: "Base Layer.idle", speed: 1, motion: { kind: "clip", clip: 0 }, transitions: [], behaviours: [] }], any: [], selectors: [], defaultState: 0 }],
      clips: ["idle"],
    };
    const a = new UiAnimator(root, { kind: "animator", unscaled: false, controller, clips: [clip("idle", [{ path: "Lid", prop: "rotation", values: f(0, 30, 30) }])] });
    expect(a.busy).toBe(true);
    a.update(0.25);
    expect(a.busy).toBe(true);
    a.update(1); // at the clip's end: 30
    a.update(0.5); // still 30
    expect(a.busy).toBe(false);
    a.setTrigger("go");
    expect(a.busy).toBe(true);
  });
});
