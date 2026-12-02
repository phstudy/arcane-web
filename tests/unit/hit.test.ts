import { describe, expect, test } from "vitest";
import { hits, pressReceiver, raycast, takesPointer, tappedOutside, within } from "../../src/ui/hit";
import { pressSquish } from "../../src/content/prefab";
import { layoutTree } from "../../src/ui/layout";
import { UiNode, type RectData, type UiComponent, type V2 } from "../../src/ui/tree";

// Which nodes a click lands on: by each node's rect on screen (rotation and scale included), cut by its masks.

const v = (x: number, y: number): V2 => ({ x, y });
const topLeft = (w: number, h: number, at: V2): RectData => ({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), anchoredPosition: v(at.x, -at.y), sizeDelta: v(w, h) });
const base = { type: "", enabled: true };
const canvas: UiComponent = { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false };
const scaler: UiComponent = { ...base, kind: "Scaler", mode: 1, ref: v(200, 100), match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 };
const mask: UiComponent = { ...base, kind: "Mask", rect2d: true, showGraphic: true };
const node = (name: string, rect: RectData, components: UiComponent[] = [], children: UiNode[] = [], extra: Partial<UiNode> = {}) =>
  Object.assign(new UiNode({ name, active: true, rect, components, children }), extra);

function scene() {
  const button = node("button", topLeft(40, 20, v(10, 10)));
  const turned = node("turned", topLeft(40, 20, v(100, 10)), [], [], { rotZ: -90 }); // turned clockwise about its top-left corner
  const inside = node("inside", topLeft(80, 20, v(0, 0)));
  const viewport = node("viewport", topLeft(40, 20, v(10, 60)), [mask], [inside]);
  const off = node("off", topLeft(200, 100, v(0, 0)), [], [], { active: false });
  const root = node("canvas", { ...topLeft(0, 0, v(0, 0)), anchorMax: v(1, 1) }, [canvas, scaler], [button, turned, viewport, off]);
  // the screen is twice the reference size: canvas units are 2 px
  return { laid: layoutTree({ root }, { w: 400, h: 200 }), button, turned, viewport, inside, root };
}

describe("hits", () => {
  test("a point inside a node's rect hits it and its ancestors, topmost first", () => {
    const { laid, button, root } = scene();
    expect(hits(laid, 40, 30)).toEqual([button, root]);
    expect(hits(laid, 19, 19)).toEqual([root]);
  });

  test("a plain transform (no rect: a 3D part, a particle system under the canvas) takes no hit; a rect below it does", () => {
    const below = node("below", topLeft(40, 20, v(10, 10)));
    const part = new UiNode({ name: "part", active: true, rect: null, components: [], children: [below] });
    const root = node("canvas", { ...topLeft(0, 0, v(0, 0)), anchorMax: v(1, 1) }, [canvas, scaler], [part]);
    const laid = layoutTree({ root }, { w: 400, h: 200 });
    expect(hits(laid, 300, 150)).toEqual([root]);
    expect(hits(laid, 40, 30)).toEqual([below, root]);
  });

  test("rotated rects are hit where they are drawn", () => {
    const { laid, turned } = scene();
    // turned 90° clockwise about (100, 10): it covers x 80..100, y 10..50 in canvas units
    expect(hits(laid, 2 * 90, 2 * 40)).toContain(turned);
    expect(hits(laid, 2 * 120, 2 * 15)).not.toContain(turned);
  });

  test("a node is not hit outside its masks, nor an inactive one", () => {
    const { laid, inside, viewport } = scene();
    expect(hits(laid, 2 * 30, 2 * 65)).toEqual(expect.arrayContaining([inside, viewport]));
    expect(hits(laid, 2 * 70, 2 * 65)).not.toContain(inside); // inside its rect, outside the viewport's mask
    expect(hits(laid, 2 * 150, 2 * 90).map((n) => n.name)).toEqual(["canvas"]);
  });
});

// A popup: the root, the scrim over the whole screen, the window with a button in it, as the hit test returns them.
describe("tappedOutside", () => {
  function popup() {
    const full = { ...topLeft(0, 0, v(0, 0)), anchorMin: v(0, 0), anchorMax: v(1, 1) };
    const scrim = node("Scrim", full);
    const button = node("Button", topLeft(20, 10, v(10, 5))); // at (70, 35) in canvas units
    const window = node("Window", topLeft(80, 40, v(60, 30)), [], [node("Frame", full, [], [button])]);
    const root = node("canvas", full, [canvas, scaler], [scrim, window]);
    return { laid: layoutTree({ root }, { w: 400, h: 200 }), root, scrim, window, button };
  }

  test("a tap on the scrim alone is outside; one in the window (or a part of it) is not, though the scrim is under it too", () => {
    const { laid, root, scrim, window, button } = popup();
    const outside = hits(laid, 10, 10);
    expect(outside).toEqual([scrim, root]);
    expect(tappedOutside(outside, scrim, window)).toBe(true);
    const onButton = hits(laid, 2 * 75, 2 * 40);
    expect(onButton).toContain(scrim); // why a hit on the scrim says nothing by itself
    expect(onButton).toContain(button);
    expect(tappedOutside(onButton, scrim, window)).toBe(false);
    expect(within(window, onButton)).toBe(true);
  });

  test("no scrim under the tap (the popup is not showing there): not outside", () => {
    const { root, scrim, window } = popup();
    expect(tappedOutside([root], scrim, window)).toBe(false);
  });
});

describe("raycast (what the event system gives a press to)", () => {
  const graphic = (type = "Image", on = true): UiComponent => ({ ...base, type, kind: "Other", ...(on ? { raycast: true as const } : {}) });
  const group = (blocks: boolean, ignoreParents = false): UiComponent => ({ ...base, kind: "CanvasGroup", alpha: 1, ignoreParentGroups: ignoreParents, ...(blocks ? {} : { blocksRaycasts: false as const }) });
  const button: UiComponent = { ...base, type: "Button", kind: "Other" };
  const squish: UiComponent = { ...base, type: "Squish", kind: "Squish", ...pressSquish({ _scaleDown: 0 }) };

  function setup(groupOn: UiComponent[] = []) {
    const icon = node("icon", topLeft(20, 10, v(0, 0)), [graphic()]);
    const frame = node("frame", topLeft(40, 20, v(10, 10)), [graphic(), button, squish], [icon]);
    const bare = node("bare", topLeft(200, 100, v(0, 0))); // drawn over everything, no graphic: takes nothing
    const off = node("off", topLeft(200, 100, v(0, 0)), [graphic("Image", false)]); // raycast target off
    const hud = node("hud", topLeft(200, 100, v(0, 0)), groupOn, [frame]);
    const root = node("canvas", { ...topLeft(0, 0, v(0, 0)), anchorMax: v(1, 1) }, [canvas, scaler], [hud, bare, off]);
    return { laid: layoutTree({ root }, { w: 400, h: 200 }), icon, frame, hud, root };
  }

  test("the topmost graphic with its raycast target on, then its ancestors; bare rects and targets off take nothing", () => {
    const { laid, icon, frame, hud, root } = setup();
    expect(raycast(laid, 30, 30)).toEqual([icon, frame, hud, root]);
    expect(raycast(laid, 80, 50)).toEqual([frame, hud, root]);
    expect(raycast(laid, 300, 150)).toEqual([]);
  });

  test("a canvas group with blocks raycasts off keeps its graphics from the pointer, unless one below ignores it", () => {
    expect(raycast(setup([group(false)]).laid, 30, 30)).toEqual([]);
    const { laid, frame } = setup([group(false)]);
    frame.components.push(group(true, true));
    expect(raycast(laid, 30, 30)[1]).toBe(frame);
  });

  test("the press goes to the first node from the graphic up that takes presses", () => {
    const { laid, frame } = setup();
    expect(pressReceiver(raycast(laid, 30, 30))).toBe(frame);
    const { laid: l2, icon } = setup();
    icon.components.push({ ...button }); // a control on the icon takes the press before the frame's squish
    expect(pressReceiver(raycast(l2, 30, 30))).toBe(icon);
  });
});

describe("takesPointer", () => {
  const image = (raycast: boolean): UiComponent => ({ ...base, kind: "Other", type: "Image", ...(raycast ? { raycast: true as const } : {}) }) as UiComponent;
  const raycaster: UiComponent = { ...base, kind: "Other", type: "GraphicRaycaster" } as UiComponent;
  const group = (blocksRaycasts: boolean): UiComponent => ({ ...base, kind: "CanvasGroup", type: "CanvasGroup", alpha: 1, ignoreParentGroups: false, blocksRaycasts }) as UiComponent;
  const r = topLeft(10, 10, v(0, 0));
  test("a raycast target on a canvas with a raycaster takes it; without the raycaster, or under a group that blocks no raycasts, nothing does", () => {
    expect(takesPointer(node("c", r, [canvas, raycaster], [node("blocker", r, [image(true)])]))).toBe(true);
    expect(takesPointer(node("c", r, [canvas], [node("bg", r, [image(true)])]))).toBe(false);
    expect(takesPointer(node("c", r, [canvas, raycaster], [node("fade", r, [group(false)], [node("bg", r, [image(true)])])]))).toBe(false);
    expect(takesPointer(node("c", r, [canvas, raycaster], [node("bg", r, [image(false)])]))).toBe(false);
  });
});
