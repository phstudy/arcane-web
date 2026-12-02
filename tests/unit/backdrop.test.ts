// The global backdrop and the loading scrims (the app package's views): patterns switched by index, star groups made
// from their archetypes and falling along their slope after a delay, only while the second pattern shows; the scrims'
// fades by their serialized timings.
import { describe, expect, test, vi } from "vitest";
import { BackdropView, FallingStar } from "../../src/screens/backdrop";
import { backdropAlpha, loadingAlpha, Scrims } from "../../src/screens/scrims";
import type { UiComponent, UiTree } from "../../src/ui/tree";
import { build, other } from "../support/ui-tree";

const star = (n: Record<string, number>) => other("BackdropStar", { numberRefs: n });
const starFields = { _sizeMin: 10, _sizeMax: 10, _speedMin: 100, _speedMax: 100, _delayTimeMin: 1, _delayTimeMax: 1, _angle: 45 };

function backdropTree(): UiTree {
  const behaviour = other("BackdropViewMonoBehaviour", {
    nodeRefs: {
      "_serializedFields.CustomPatterns.0": "#stars",
      "_serializedFields.CustomPatterns.1": "#glow",
      "_serializedFields.BackdropStarGroups.0.AnimatedStarArchetype": "#star",
    },
    numberRefs: { "_serializedFields.BackdropStarGroups.0.StarsToCreate": 3 },
  } as Partial<UiComponent>);
  const scaler: UiComponent = { type: "CanvasScaler", enabled: true, kind: "Scaler", mode: 1, ref: { x: 2000, y: 1000 }, match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 };
  const root = build("BackdropView", { "": [behaviour], "Overlay Canvas": [scaler], "Overlay Canvas/Animated Stars/Star": [star(starFields)], "Overlay Canvas/UPGRADES BG": [] });
  root.components = [behaviour];
  root.find("Overlay Canvas/Animated Stars").refIds = ["#stars"];
  root.find("Overlay Canvas/UPGRADES BG").refIds = ["#glow"];
  root.find("Overlay Canvas/Animated Stars/Star").refIds = ["#star"];
  return { bundle: "player:x", path: "ui_view_backdropview/backdropview", root, prefabs: {} };
}

describe("backdrop view", () => {
  test("patterns by index, a star group's archetype and its clones, ticking while the second pattern shows", () => {
    const view = new BackdropView(backdropTree(), new Map(), () => 0.5);
    expect(view.patterns.map((p) => p.name)).toEqual(["Animated Stars", "UPGRADES BG"]);
    expect(view.stars.length).toBe(3);
    expect(view.tree.root.find("Overlay Canvas/Animated Stars").children.length).toBe(3);
    expect(view.ticking).toBe(true);
    view.setPattern(1, false);
    expect(view.ticking).toBe(false);
    view.setPattern(2, true); // past the patterns: nothing
    expect(view.patterns.length).toBe(2);
  });

  test("the canvas's units follow its scaler (matching width)", () => {
    const view = new BackdropView(backdropTree(), new Map(), () => 0.5);
    expect(view.canvasUnits(1000, 600)).toEqual({ w: 2000, h: 1200, refH: 1000 });
  });

  test("a star waits its delay, starts below the canvas at a random x and slides up along its slope", () => {
    const node = build("Star", {});
    const s = new FallingStar(node, { sizeMin: 10, sizeMax: 10, speedMin: 100, speedMax: 100, delayMin: 1, delayMax: 1, angle: 45 }, () => 0.5);
    const c = { w: 2000, h: 1000, refH: 1000 };
    s.initialize(c); // slope 1, x from -1000 to 2000, delay 1
    s.tick(0.5, c);
    expect(node.rect!.anchoredPosition).toEqual({ x: 0, y: 0 }); // still waiting
    s.tick(0.5, c); // placed: x0 = 500, size 10, at (500, -10)
    expect(node.rect!.sizeDelta).toEqual({ x: 10, y: 10 });
    expect(node.rect!.anchoredPosition.x).toBeCloseTo(500);
    expect(node.rect!.anchoredPosition.y).toBeCloseTo(-10);
    s.tick(1, c); // 100 units a second along y = x - 510
    expect(node.rect!.anchoredPosition.x).toBeCloseTo(600);
    expect(node.rect!.anchoredPosition.y).toBeCloseTo(90);
  });
});

describe("scrims", () => {
  const timing = { revealDelay: 0.25, revealDuration: 0.2, hideDuration: 0.3 };
  test("the loading scrim shows after its delay, easing in; at once when immediate", () => {
    expect(loadingAlpha(0.2, timing, false)).toBe(0);
    expect(loadingAlpha(0.35, timing, false)).toBeCloseTo(0.25); // in quad at half way
    expect(loadingAlpha(1, timing, false)).toBe(1);
    expect(loadingAlpha(0, timing, true)).toBe(1);
  });
  test("the backdrop scrim fades out from where it was over its hide duration", () => {
    expect(backdropAlpha(5, timing, true, null)).toBe(1);
    expect(backdropAlpha(5, timing, true, { at: 5, from: 1 })).toBe(1);
    expect(backdropAlpha(5.15, timing, true, { at: 5, from: 1 })).toBeCloseTo(0.25); // out quad half way: 0.75 gone
    expect(backdropAlpha(5.3, timing, true, { at: 5, from: 1 })).toBeCloseTo(0);
    expect(backdropAlpha(5.4, timing, true, { at: 5, from: 1 })).toBe(0);
  });
  test("a request shows the loading scrim with its options; the first one done hides every scrim", () => {
    const s = new Scrims();
    const show = vi.spyOn(s, "show").mockImplementation(() => {});
    const hide = vi.spyOn(s, "hide").mockImplementation(() => {});
    const a = s.request({ immediate: true });
    const b = s.request({});
    expect(show.mock.calls).toEqual([[{ immediate: true }], [{}]]);
    a();
    a(); // ending twice hides once
    expect(hide).toHaveBeenCalledTimes(1);
    b();
    expect(hide).toHaveBeenCalledTimes(2);
  });
});
