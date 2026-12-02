import { describe, expect, test } from "vitest";
import { layoutTree, type LaidOut } from "../../src/ui/layout";
import { setActive, setText, textOf, UiNode, type RectData, type UiComponent, type V2 } from "../../src/ui/tree";

// Hand-built trees: a root canvas (with a CanvasScaler) and RectTransforms as uGUI stores them.

const v = (x: number, y: number): V2 => ({ x, y });
function rt(p: Partial<RectData> = {}): RectData {
  return { anchorMin: v(0.5, 0.5), anchorMax: v(0.5, 0.5), pivot: v(0.5, 0.5), anchoredPosition: v(0, 0), sizeDelta: v(100, 100), ...p };
}
/** anchored and pivoted at the parent's top-left, `size` big, `at` (x right, y down) from the corner */
const topLeft = (w: number, h: number, at: V2 = v(0, 0)) => rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), anchoredPosition: v(at.x, -at.y), sizeDelta: v(w, h) });

const base = { type: "", enabled: true };
const scaler = (ref: V2, match: number, screenMatchMode = 0): UiComponent => ({ ...base, kind: "Scaler", mode: 1, ref, match, screenMatchMode, scaleFactor: 1, refPpu: 100 });
const canvas: UiComponent = { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false };
const pad = (left = 0, right = 0, top = 0, bottom = 0) => ({ left, right, top, bottom });
function linear(vertical: boolean, p: Partial<Extract<UiComponent, { kind: "LinearLayout" }>> = {}): UiComponent {
  return {
    ...base,
    kind: "LinearLayout",
    vertical,
    padding: pad(),
    spacing: 0,
    childAlignment: 0,
    controlW: false,
    controlH: false,
    expandW: false,
    expandH: false,
    reverse: false,
    ...p,
  };
}
function grid(p: Partial<Extract<UiComponent, { kind: "GridLayout" }>> = {}): UiComponent {
  return { ...base, kind: "GridLayout", padding: pad(), cellSize: v(100, 50), spacing: v(0, 0), startCorner: 0, startAxis: 0, constraint: 0, constraintCount: 2, childAlignment: 0, ...p };
}
function element(p: Partial<Extract<UiComponent, { kind: "LayoutElement" }>> = {}): UiComponent {
  return { ...base, kind: "LayoutElement", ignore: false, minW: -1, minH: -1, prefW: -1, prefH: -1, flexW: -1, flexH: -1, ...p };
}
const fitter = (h: number, vv: number): UiComponent => ({ ...base, kind: "Fitter", h, v: vv });

function node(name: string, rect: RectData | null, components: UiComponent[] = [], children: UiNode[] = [], active = true): UiNode {
  return new UiNode({ name, active, rect, components, children });
}
/** a root canvas of `ref` reference resolution, matching width (0) or height (1) */
function screen(children: UiNode[], ref = v(1920, 1080), match = 0): UiNode {
  return node("Canvas", rt({ sizeDelta: v(0, 0) }), [canvas, scaler(ref, match)], children);
}
function rectOf(out: LaidOut[], name: string) {
  const r = out.find((o) => o.node.name === name)?.rect;
  if (!r) throw new Error(`${name} not laid out`);
  const n = (x: number) => +x.toFixed(3) || 0;
  return { x: n(r.x), y: n(r.y), w: n(r.w), h: n(r.h) };
}
const lay = (root: UiNode, w = 1920, h = 1080) => layoutTree({ root }, { w, h });

describe("RectTransform", () => {
  test("a root canvas covers the screen", () => {
    expect(rectOf(lay(screen([])), "Canvas")).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });

  test("point anchors: pivot, anchoredPosition and sizeDelta (y up in Unity, down on screen)", () => {
    const out = lay(screen([node("a", rt({ anchoredPosition: v(10, 20), sizeDelta: v(200, 100) })), node("b", topLeft(100, 50, v(5, 5))), node("c", rt({ anchorMin: v(1, 0), anchorMax: v(1, 0), pivot: v(1, 0), anchoredPosition: v(-10, 10), sizeDelta: v(40, 30) }))]));
    expect(rectOf(out, "a")).toEqual({ x: 870, y: 470, w: 200, h: 100 });
    expect(rectOf(out, "b")).toEqual({ x: 5, y: 5, w: 100, h: 50 });
    expect(rectOf(out, "c")).toEqual({ x: 1870, y: 1040, w: 40, h: 30 });
  });

  test("stretched anchors: sizeDelta insets, pivot shifts by anchoredPosition", () => {
    const inset = rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), sizeDelta: v(-20, -40), anchoredPosition: v(5, 0) });
    const half = rt({ anchorMin: v(0, 0), anchorMax: v(0.5, 1), sizeDelta: v(0, 0), pivot: v(0, 0) });
    const out = lay(screen([node("inset", inset, [], [node("child", rt({ anchorMin: v(0, 0), anchorMax: v(1, 0), pivot: v(0.5, 0), sizeDelta: v(0, 10) }))]), node("half", half)]));
    expect(rectOf(out, "inset")).toEqual({ x: 15, y: 20, w: 1900, h: 1040 });
    expect(rectOf(out, "child")).toEqual({ x: 15, y: 1050, w: 1900, h: 10 });
    expect(rectOf(out, "half")).toEqual({ x: 0, y: 0, w: 960, h: 1080 });
  });

  test("an aspect ratio fitter drives one side from the other, about the pivot (a slider handle: height controls width)", () => {
    const aspect = (mode: number, ratio: number): UiComponent => ({ ...base, kind: "Aspect", mode, ratio });
    // a handle at the middle of a 400 × 100 area, stretched vertically less 30, its width driven (stored as 0)
    const handle = rt({ anchorMin: v(0.5, 0), anchorMax: v(0.5, 1), sizeDelta: v(0, -30) });
    const wide = rt({ sizeDelta: v(200, 0) });
    const out = lay(screen([node("area", topLeft(400, 100), [], [node("handle", handle, [aspect(2, 1)])]), node("wide", wide, [aspect(1, 4)])]));
    expect(rectOf(out, "handle")).toEqual({ x: 165, y: 15, w: 70, h: 70 });
    expect(rectOf(out, "wide")).toEqual({ x: 860, y: 515, w: 200, h: 50 });
  });

  test("scale and rotation turn about the pivot", () => {
    const n = new UiNode({ name: "s", active: true, rect: rt({ sizeDelta: v(100, 40) }), components: [], children: [], scale: v(2, 2) });
    const r = new UiNode({ name: "r", active: true, rect: rt({ sizeDelta: v(100, 40) }), components: [], children: [], rotZ: 90 });
    const out = lay(screen([n, r]));
    expect(rectOf(out, "s")).toEqual({ x: 860, y: 500, w: 200, h: 80 });
    expect(rectOf(out, "r")).toEqual({ x: 940, y: 490, w: 40, h: 100 });
  });

  test("a canvas under a plain Transform (a view's root object) is the root canvas, scaled by its own scaler", () => {
    const view = new UiNode({ name: "View", active: true, rect: null, components: [], children: [screen([node("a", topLeft(10, 10, v(5, 5)))])] });
    const out = layoutTree({ root: view }, { w: 3840, h: 2160 });
    expect(out.map((o) => o.node.name)).toEqual(["View", "Canvas", "a"]);
    expect(rectOf(out, "Canvas")).toEqual({ x: 0, y: 0, w: 3840, h: 2160 });
    expect(rectOf(out, "a")).toEqual({ x: 10, y: 10, w: 20, h: 20 });
    expect(out[2]!.scale).toBe(2);
  });

  test("a canvas inside a canvas is laid out as any other node", () => {
    const inner = node("Inner", topLeft(100, 50, v(10, 20)), [canvas], [node("a", topLeft(10, 10))]);
    const out = lay(screen([inner]), 3840, 2160);
    expect(rectOf(out, "Inner")).toEqual({ x: 20, y: 40, w: 200, h: 100 });
    expect(rectOf(out, "a")).toEqual({ x: 20, y: 40, w: 20, h: 20 });
  });

  test("a root canvas's stored scale of 0 counts as 1", () => {
    const root = new UiNode({ name: "Canvas", active: true, rect: rt(), components: [canvas, scaler(v(1920, 1080), 0)], children: [node("a", topLeft(10, 10))], scale: v(0, 0) });
    expect(rectOf(lay(root), "a")).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
});

describe("CanvasScaler", () => {
  const box = () => node("box", rt({ sizeDelta: v(100, 100) }));
  const full = () => node("full", rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), sizeDelta: v(0, 0) }));

  test("16:9 at twice the reference: everything twice as big", () => {
    const out = lay(screen([box(), full()]), 3840, 2160);
    expect(rectOf(out, "box")).toEqual({ x: 1820, y: 980, w: 200, h: 200 });
    expect(rectOf(out, "full")).toEqual({ x: 0, y: 0, w: 3840, h: 2160 });
  });

  test("19.5:9 matching width: scale = screen width / reference width", () => {
    const out = lay(screen([box(), full()], v(1920, 1080), 0), 2340, 1080);
    const s = 2340 / 1920;
    expect(rectOf(out, "box").w).toBeCloseTo(100 * s, 3);
    expect(rectOf(out, "full")).toEqual({ x: 0, y: 0, w: 2340, h: 1080 });
    expect(out[0]!.scale).toBeCloseTo(s, 6);
  });

  test("19.5:9 matching height: the canvas gets wider instead", () => {
    const out = lay(screen([box(), full(), node("right", rt({ anchorMin: v(1, 0.5), anchorMax: v(1, 0.5), pivot: v(1, 0.5) }))], v(1920, 1080), 1), 2340, 1080);
    expect(out[0]!.scale).toBe(1);
    expect(rectOf(out, "box")).toEqual({ x: 1120, y: 490, w: 100, h: 100 });
    expect(rectOf(out, "right")).toEqual({ x: 2240, y: 490, w: 100, h: 100 });
  });

  test("a match between width and height interpolates in log space; Expand and Shrink take the min / max", () => {
    const at = (match: number, mode = 0) => {
      const root = node("Canvas", rt(), [canvas, scaler(v(1000, 1000), match, mode)], []);
      return layoutTree({ root }, { w: 4000, h: 1000 })[0]!.scale;
    };
    expect(at(0.5)).toBeCloseTo(2, 6);
    expect(at(0, 1)).toBeCloseTo(1, 6);
    expect(at(0, 2)).toBeCloseTo(4, 6);
  });
});

describe("Horizontal and vertical layout groups", () => {
  const kids = () => [node("k1", topLeft(50, 20)), node("k2", topLeft(30, 40))];

  test("padding and spacing, upper left, sizes kept when not controlled", () => {
    const out = lay(screen([node("row", topLeft(200, 100), [linear(false, { padding: pad(10, 10, 5, 5), spacing: 4 })], kids())]));
    expect(rectOf(out, "k1")).toEqual({ x: 10, y: 5, w: 50, h: 20 });
    expect(rectOf(out, "k2")).toEqual({ x: 64, y: 5, w: 30, h: 40 });
  });

  test("a child fitted to its own content takes its fitted width before the row places the next child", () => {
    const col = (name: string) => node(name, topLeft(50, 20));
    const grown = node("grown", topLeft(10, 20), [linear(false, { controlW: false, controlH: false }), fitter(2, 0)], [col("a"), col("b"), col("c")]);
    const row = node("row", topLeft(1000, 100), [linear(false, { controlW: false, controlH: false })], [node("first", topLeft(100, 20)), grown, node("next", topLeft(30, 20))]);
    const out = lay(screen([row]));
    expect(rectOf(out, "grown")).toMatchObject({ x: 100, w: 150 });
    expect(rectOf(out, "next")).toMatchObject({ x: 250 });
  });

  test("a fitted child with stretched anchors is fitted as the group places it, anchored at a point: its size is its content's", () => {
    const stretched = rt({ anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0, 1), sizeDelta: v(0, 20) });
    const grown = node("grown", stretched, [linear(false, { controlW: false, controlH: false }), fitter(2, 0)], [node("a", topLeft(50, 20)), node("b", topLeft(50, 20)), node("c", topLeft(50, 20))]);
    const row = node("row", topLeft(1000, 100), [linear(false, { controlW: false, controlH: false })], [grown, node("next", topLeft(30, 20))]);
    const out = lay(screen([row]));
    expect(rectOf(out, "grown")).toMatchObject({ x: 0, w: 150 });
    expect(rectOf(out, "next")).toMatchObject({ x: 150 });
  });

  test("a child fitted in height measures its text at the width the group gives it, so the next child is placed below the right height", () => {
    const measure = (_t: unknown, maxWidth: number) => ({ w: Math.min(400, maxWidth), h: Math.ceil(400 / Math.max(1, maxWidth)) * 50 });
    const text = new UiNode({ name: "text", active: true, rect: rt({ sizeDelta: v(0, 0) }), components: [{ type: "Label", enabled: true, kind: "Text", text: "x", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: true, margin: [0, 0, 0, 0] } as UiComponent], children: [] });
    const inner = linear(true, { controlW: true, controlH: true, expandW: true });
    const bubble = node("bubble", topLeft(100, 0), [inner, fitter(0, 2)], [text]);
    const column = node("column", topLeft(300, 500), [linear(true, { controlW: true, controlH: false })], [bubble, node("next", topLeft(30, 20))]);
    const out = layoutTree({ root: screen([column]) }, { w: 1920, h: 1080 }, measure);
    expect(rectOf(out, "bubble")).toMatchObject({ w: 300, h: 100.01 }); // 400 wide text in 300: two lines
    expect(rectOf(out, "next").y).toBeCloseTo(100.01, 6);
  });

  test("middle center alignment centres the run and each child across", () => {
    const out = lay(screen([node("row", topLeft(200, 100), [linear(false, { padding: pad(10, 10, 5, 5), spacing: 4, childAlignment: 4 })], kids())]));
    expect(rectOf(out, "k1")).toEqual({ x: 58, y: 40, w: 50, h: 20 });
    expect(rectOf(out, "k2")).toEqual({ x: 112, y: 30, w: 30, h: 40 });
  });

  test("lower right alignment", () => {
    const out = lay(screen([node("row", topLeft(200, 100), [linear(false, { spacing: 4, childAlignment: 8 })], kids())]));
    expect(rectOf(out, "k1")).toEqual({ x: 116, y: 80, w: 50, h: 20 });
    expect(rectOf(out, "k2")).toEqual({ x: 170, y: 60, w: 30, h: 40 });
  });

  test("controlled sizes with force expand share the free space; across, they fill", () => {
    const out = lay(screen([node("row", topLeft(200, 100), [linear(false, { padding: pad(10, 10, 5, 5), spacing: 4, controlW: true, controlH: true, expandW: true, expandH: true })], kids())]));
    expect(rectOf(out, "k1")).toEqual({ x: 10, y: 5, w: 88, h: 90 });
    expect(rectOf(out, "k2")).toEqual({ x: 102, y: 5, w: 88, h: 90 });
  });

  test("controlled sizes follow LayoutElement preferred and flexible sizes", () => {
    const col = node("col", topLeft(100, 300), [linear(true, { spacing: 10, controlW: true, controlH: true })], [
      node("a", topLeft(1, 1), [element({ prefH: 50 })]),
      node("b", topLeft(1, 1), [element({ prefH: 30, flexH: 1 })]),
      node("c", topLeft(1, 1), [element({ minH: 20, prefH: 10 })]),
    ]);
    const out = lay(screen([col]));
    // preferred total 50 + 30 + 20 + 2 * 10 = 120; 180 left goes to b, the only flexible one
    expect(rectOf(out, "a")).toEqual({ x: 0, y: 0, w: 0, h: 50 });
    expect(rectOf(out, "b")).toEqual({ x: 0, y: 60, w: 0, h: 210 });
    expect(rectOf(out, "c")).toEqual({ x: 0, y: 280, w: 0, h: 20 });
  });

  test("too little room shrinks controlled children from preferred towards minimum", () => {
    const row = node("row", topLeft(80, 10), [linear(false, { controlW: true })], [
      node("a", topLeft(1, 10), [element({ minW: 20, prefW: 60 })]),
      node("b", topLeft(1, 10), [element({ minW: 20, prefW: 60 })]),
    ]);
    const out = lay(screen([row]));
    expect(rectOf(out, "a")).toEqual({ x: 0, y: 0, w: 40, h: 10 });
    expect(rectOf(out, "b")).toEqual({ x: 40, y: 0, w: 40, h: 10 });
  });

  test("vertical group, reversed", () => {
    const out = lay(screen([node("col", topLeft(100, 200), [linear(true, { spacing: 5, reverse: true })], kids())]));
    expect(rectOf(out, "k2")).toEqual({ x: 0, y: 0, w: 30, h: 40 });
    expect(rectOf(out, "k1")).toEqual({ x: 0, y: 45, w: 50, h: 20 });
  });

  test("inactive children and ignoreLayout children take no space", () => {
    const row = node("row", topLeft(300, 50), [linear(false, { spacing: 10 })], [
      node("a", topLeft(50, 20)),
      node("off", topLeft(70, 20), [], [], false),
      node("free", topLeft(60, 20, v(200, 0)), [element({ ignore: true })]),
      node("b", topLeft(50, 20)),
    ]);
    const out = lay(screen([row]));
    expect(rectOf(out, "b")).toEqual({ x: 60, y: 0, w: 50, h: 20 });
    expect(rectOf(out, "free")).toEqual({ x: 200, y: 0, w: 60, h: 20 });
    expect(out.some((o) => o.node.name === "off")).toBe(false);
  });
});

describe("Grid layout group", () => {
  const cells = (n: number) => Array.from({ length: n }, (_, i) => node(`c${i}`, rt()));

  test("fills rows left to right as many columns as fit", () => {
    const g = node("grid", topLeft(330, 200), [grid({ padding: pad(5, 0, 5, 0), spacing: v(10, 5) })], cells(5));
    const out = lay(screen([g]));
    expect(rectOf(out, "c0")).toEqual({ x: 5, y: 5, w: 100, h: 50 });
    expect(rectOf(out, "c2")).toEqual({ x: 225, y: 5, w: 100, h: 50 });
    expect(rectOf(out, "c3")).toEqual({ x: 5, y: 60, w: 100, h: 50 });
    expect(rectOf(out, "c4")).toEqual({ x: 115, y: 60, w: 100, h: 50 });
  });

  test("a list grid whose cells take its item's size lays its items at that size (one wide item per row)", () => {
    const wide = () => rt({ sizeDelta: v(300, 40) });
    const items = [node("i0", wide()), node("i1", wide())];
    const g = node("list", topLeft(250, 200), [grid({ cellIsItemSize: true, spacing: v(0, 10) })], items);
    const out = lay(screen([g]));
    expect(rectOf(out, "i0")).toEqual({ x: 0, y: 0, w: 300, h: 40 });
    expect(rectOf(out, "i1")).toEqual({ x: 0, y: 50, w: 300, h: 40 });
  });

  test("upper center alignment centres the used columns", () => {
    const g = node("grid", topLeft(330, 200), [grid({ padding: pad(5, 0, 5, 0), spacing: v(10, 5), childAlignment: 1 })], cells(4));
    expect(rectOf(lay(screen([g])), "c0")).toEqual({ x: 7.5, y: 5, w: 100, h: 50 });
  });

  test("the game's wrapped list grid starts a short list where a full row would (its pool fills the row)", () => {
    const g = node("grid", topLeft(330, 200), [{ ...grid({ padding: pad(5, 0, 5, 0), spacing: v(10, 5), childAlignment: 1 }), type: "WrappedGridLayoutGroup" }], cells(2));
    expect(rectOf(lay(screen([g])), "c0")).toEqual({ x: 7.5, y: 5, w: 100, h: 50 });
    const plain = node("grid", topLeft(330, 200), [grid({ padding: pad(5, 0, 5, 0), spacing: v(10, 5), childAlignment: 1 })], cells(2));
    expect(rectOf(lay(screen([plain])), "c0")).toEqual({ x: 62.5, y: 5, w: 100, h: 50 });
  });

  test("a wrapped list grid that centres its incomplete row centres a short list on its own items", () => {
    const g = node("grid", topLeft(330, 200), [{ ...grid({ padding: pad(5, 0, 5, 0), spacing: v(10, 5), childAlignment: 1, centerIncomplete: true }), type: "WrappedGridLayoutGroup" }], cells(2));
    expect(rectOf(lay(screen([g])), "c0")).toEqual({ x: 62.5, y: 5, w: 100, h: 50 });
  });

  test("fixed column count, vertical start axis and lower right start corner", () => {
    const fixed = node("fixed", topLeft(1000, 1000), [grid({ constraint: 1, constraintCount: 2 })], cells(3));
    expect(rectOf(lay(screen([fixed])), "c2")).toEqual({ x: 0, y: 50, w: 100, h: 50 });
    const down = node("down", topLeft(250, 120), [grid({ startAxis: 1 })], cells(3));
    expect(rectOf(lay(screen([down])), "c1")).toEqual({ x: 0, y: 50, w: 100, h: 50 });
    expect(rectOf(lay(screen([down])), "c2")).toEqual({ x: 100, y: 0, w: 100, h: 50 });
    const corner = node("corner", topLeft(200, 100), [grid({ startCorner: 3 })], cells(3));
    expect(rectOf(lay(screen([corner])), "c0")).toEqual({ x: 100, y: 50, w: 100, h: 50 });
  });
});

describe("ContentSizeFitter", () => {
  test("preferred size of a horizontal group: its children plus padding and spacing", () => {
    const row = node("row", topLeft(10, 10), [linear(false, { padding: pad(10, 10, 2, 3), spacing: 4 }), fitter(2, 2)], [node("k1", topLeft(50, 20)), node("k2", topLeft(30, 40))]);
    expect(rectOf(lay(screen([row])), "row")).toEqual({ x: 0, y: 0, w: 104, h: 45 });
  });

  test("preferred height of a grid follows its rows at its width", () => {
    const g = node("grid", topLeft(220, 10), [grid({ spacing: v(20, 10), padding: pad(0, 0, 30, 100) }), fitter(0, 2)], Array.from({ length: 5 }, (_, i) => node(`c${i}`, rt())));
    // two columns fit in 220: three rows
    expect(rectOf(lay(screen([g])), "grid")).toEqual({ x: 0, y: 0, w: 220, h: 30 + 3 * 50 + 2 * 10 + 100 });
  });

  test("a LayoutElement's preferred size, the min size and pivot-anchored growth", () => {
    const grow = rt({ anchorMin: v(0.5, 0.5), anchorMax: v(0.5, 0.5), pivot: v(0.5, 0.5), sizeDelta: v(10, 10) });
    const out = lay(screen([node("a", grow, [element({ minW: 30, prefW: 300, prefH: 20 }), fitter(1, 2)])]));
    expect(rectOf(out, "a")).toEqual({ x: 945, y: 530, w: 30, h: 20 });
  });

  test("text measures through the injected measurer", () => {
    const label: UiComponent = { ...base, kind: "Text", text: "hello", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [1, 2, 3, 4] };
    const out = layoutTree({ root: screen([node("t", topLeft(5, 5), [label, fitter(2, 2)])]) }, { w: 1920, h: 1080 }, (t) => ({ w: t.text.length * 7, h: 12 }));
    // its text and margins, rounded up a hundredth as a TextMesh Pro label asks
    expect(rectOf(out, "t")).toEqual({ x: 0, y: 0, w: 39.01, h: 18.01 });
  });
});

describe("Laid-out output", () => {
  test("draw order is the tree order; alpha multiplies through canvas groups; masks clip descendants", () => {
    const group: UiComponent = { ...base, kind: "CanvasGroup", alpha: 0.5, ignoreParentGroups: false };
    const mask: UiComponent = { ...base, kind: "Mask", rect2d: true, showGraphic: true };
    const out = lay(screen([node("a", topLeft(100, 100), [group, mask], [node("b", topLeft(10, 10), [{ ...group, alpha: 0.5 }])]), node("c", topLeft(1, 1))]));
    expect(out.map((o) => o.node.name)).toEqual(["Canvas", "a", "b", "c"]);
    const [, a, b, c] = out;
    expect([a!.alpha, b!.alpha, c!.alpha]).toEqual([0.5, 0.25, 1]);
    expect(a!.clips).toHaveLength(0);
    expect(b!.clips).toHaveLength(1);
    expect(b!.clips[0]!.size).toEqual({ w: 100, h: 100 });
    expect(c!.clips).toHaveLength(0);
  });

  test("a disabled layout group or fitter does nothing", () => {
    const off = { ...linear(false, { spacing: 50 }), enabled: false };
    const out = lay(screen([node("row", topLeft(200, 100), [off, { ...fitter(2, 2), enabled: false }], [node("k", topLeft(10, 10, v(3, 4)))])]));
    expect(rectOf(out, "row")).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(rectOf(out, "k")).toEqual({ x: 3, y: 4, w: 10, h: 10 });
  });

  test("layout leaves the tree as it was", () => {
    const k = node("k", rt({ sizeDelta: v(10, 10) }));
    lay(screen([node("row", topLeft(200, 100), [linear(false, { controlW: true, expandW: true })], [k])]));
    expect(k.rect).toEqual(rt({ sizeDelta: v(10, 10) }));
  });
});

describe("UiNode", () => {
  test("find by path, setText, setActive, clone", () => {
    const label: UiComponent = { ...base, kind: "Text", text: "x", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] };
    const root = node("root", rt(), [], [node("Header", rt(), [], [node("Title", rt(), [label])])]);
    const title = root.find("Header/Title");
    setText(title, "COLLECTION");
    expect(textOf(root.find("Header/Title"))).toBe("COLLECTION");
    expect(() => root.find("Header/Nope")).toThrow(/root: no child "Nope" under Header/);
    setActive(root.find("Header"), false);
    expect(root.find("Header").active).toBe(false);
    const copy = root.clone();
    setText(copy.find("Header/Title"), "other");
    expect(textOf(title)).toBe("COLLECTION");
    expect(() => setText(root, "y")).toThrow(/root has no text/);
  });
});

describe("a vertical group fitted to its content", () => {
  test("measures a wrapping text at the width the group gives it, not at the text's own (unset) width", () => {
    const widths: number[] = [];
    const measure = (_t: unknown, maxWidth: number) => {
      widths.push(maxWidth);
      const lines = Math.max(1, Math.ceil(400 / Math.max(1, maxWidth)));
      return { w: Math.min(400, maxWidth), h: lines * 50 };
    };
    const text = new UiNode({ name: "text", active: true, rect: rt({ sizeDelta: v(0, 0) }), components: [{ type: "Label", enabled: true, kind: "Text", text: "x", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: true, margin: [0, 0, 0, 0] } as UiComponent], children: [] });
    const group = { type: "VerticalLayoutGroup", enabled: true, kind: "LinearLayout", vertical: true, reverse: false, padding: { left: 50, right: 50, top: 20, bottom: 20 }, spacing: 0, childAlignment: 0, controlW: true, controlH: true, expandW: true, expandH: false } as never;
    const fitter = { type: "ContentSizeFitter", enabled: true, kind: "Fitter", h: 0, v: 2 } as never;
    const bubble = new UiNode({ name: "bubble", active: true, rect: rt({ sizeDelta: v(300, 0) }), components: [group, fitter], children: [text] });
    const out = layoutTree({ root: screen([bubble]) }, { w: 1920, h: 1080 }, measure);
    expect(widths.every((w) => w === 200 || w === Infinity)).toBe(true);
    expect(rectOf(out, "bubble").h).toBeCloseTo(2 * 50 + 0.01 + 40, 6);
  });
});

describe("a row of a column", () => {
  test("a wrapping label in a row is as high as its lines at the width the row gives it (the row's horizontal pass runs first)", () => {
    // 10 units a character, 20 a line, wrapping at whole characters
    const measure = (t: { text: string }, maxWidth: number) => {
      const chars = t.text.length;
      const perLine = Number.isFinite(maxWidth) ? Math.max(1, Math.floor(maxWidth / 10)) : chars;
      return { w: Math.min(chars, perLine) * 10, h: Math.ceil(chars / perLine) * 20 };
    };
    const label = (text: string, wrap: boolean) =>
      ({ type: "Label", enabled: true, kind: "Text", text, font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap, margin: [0, 0, 0, 0] }) as UiComponent;
    // a column (the rows share its height) of two rows, each a label of unset width the row sizes to its text: the
    // first does not wrap, the second does
    const row = (name: string, text: string, wrap: boolean) => node(name, rt({ sizeDelta: v(0, 0) }), [linear(false, { controlW: true, controlH: true, expandH: true })], [node(`${name} label`, rt({ sizeDelta: v(0, 0) }), [label(text, wrap)])]);
    const column = node("column", topLeft(500, 100), [linear(true, { controlW: true, controlH: true, expandH: true })], [row("first", "abcdefgh", false), row("second", "ijklmnop", true)]);
    const out = layoutTree({ root: screen([column]) }, { w: 1920, h: 1080 }, measure);
    // each label one line (80 wide, 80.01 as a label asks): the rows share the column's 100 evenly (the wrapping one
    // was measured at no width before, 8 lines, 160 high, and the column squeezed the other row to 11)
    expect(rectOf(out, "first label")).toMatchObject({ w: 80.01, h: 50 });
    expect(rectOf(out, "second label")).toMatchObject({ y: 50, w: 80.01, h: 50 });
  });
});

describe("the game's pooled list (a wrapped scroll rect): its content is sized to its items", () => {
  // a 400 × 300 scroll rect at the top-left, its viewport filling it, its content stretched across the top (as the
  // lists' prefabs have it: no height of its own), the list's group on the content
  const motion = (horizontal: boolean) => ({ inertia: true, decelerationRate: 0.135, elasticity: 0.1, movementType: 1, horizontal });
  const scrollRect = (horizontal: boolean, type = "WrappedScrollRect"): UiComponent => ({ ...base, type, kind: "Other", scroll: motion(horizontal) });
  const stretch = (p: Partial<RectData> = {}) => rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), pivot: v(0, 1), sizeDelta: v(0, 0), ...p });
  function list(horizontal: boolean, group: UiComponent, items: UiNode[], content: Partial<RectData> = {}, type?: string): UiNode {
    const across = horizontal ? { anchorMin: v(0, 0), anchorMax: v(0, 1), pivot: v(0, 0.5) } : { anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0, 1) };
    const c = node("Content", rt({ ...across, sizeDelta: v(0, 0), ...content }), [group], items);
    return node("Scroll View", topLeft(400, 300), [scrollRect(horizontal, type)], [node("Viewport", stretch(), [], [c])]);
  }
  const items = (n: number, w = 380, h = 60) => Array.from({ length: n }, (_, i) => node(`i${i}`, topLeft(w, h)));
  const wrapped = (type: string, c: UiComponent): UiComponent => ({ ...c, type });
  const vertical = (p: Parameters<typeof linear>[1] = {}) => wrapped("WrappedVerticalLayoutGroup", linear(true, p));
  const horizontal = (p: Parameters<typeof linear>[1] = {}) => wrapped("WrappedHorizontalLayoutGroup", linear(false, p));
  const wgrid = (p: Parameters<typeof grid>[0] = {}) => wrapped("WrappedGridLayoutGroup", grid(p));
  const content = (root: UiNode) => rectOf(lay(screen([root])), "Content");

  test("vertical list: padding (top + bottom) + rows × (item + spacing) − spacing, from the content's top", () => {
    const g = vertical({ padding: pad(10, 10, 8, 12), spacing: 5 });
    for (const [n, h] of [[0, 15], [1, 80], [3, 210], [7, 470]] as const) expect(content(list(false, g, items(n)))).toEqual({ x: 0, y: 0, w: 400, h });
  });

  test("horizontal list: padding (left + right) + items × (item + spacing) − spacing, from the content's left", () => {
    const g = horizontal({ padding: pad(6, 4, 0, 0), spacing: 10 });
    for (const [n, w] of [[0, 0], [1, 110], [5, 550]] as const) expect(content(list(true, g, items(n, 100, 280)))).toEqual({ x: 0, y: 0, w, h: 300 });
  });

  test("grid scrolled down: rows of as many cells as fit across the viewport (or its fixed count), a partial row counted whole", () => {
    // 400 wide: (400 + 10) / (120 + 10) → 3 per row
    const flexible = wgrid({ cellSize: v(120, 50), spacing: v(10, 4), padding: pad(0, 0, 2, 2) });
    for (const [n, h] of [[0, 0], [1, 54], [3, 54], [4, 108], [7, 162]] as const) expect(content(list(false, flexible, items(n, 120, 50)))).toEqual({ x: 0, y: 0, w: 400, h });
    const fixed = wgrid({ cellSize: v(120, 50), spacing: v(10, 4), constraint: 1, constraintCount: 2 });
    expect(content(list(false, fixed, items(5, 120, 50)))).toEqual({ x: 0, y: 0, w: 400, h: 158 });
  });

  test("grid scrolled sideways: columns of as many cells as fit down the viewport", () => {
    // 300 high: (300 + 0) / (100 + 0) → 3 per column
    const g = wgrid({ cellSize: v(80, 100), spacing: v(20, 0), startAxis: 1 });
    for (const [n, w] of [[2, 80], [3, 80], [4, 180], [9, 280]] as const) expect(content(list(true, g, items(n, 80, 100)))).toEqual({ x: 0, y: 0, w, h: 300 });
  });

  test("a grid whose cells take its item's size counts rows of the item's size", () => {
    const g = wgrid({ cellIsItemSize: true, cellSize: v(1, 1), spacing: v(0, 6) });
    expect(content(list(false, g, items(3, 380, 40)))).toEqual({ x: 0, y: 0, w: 400, h: 132 });
  });

  test("hidden items are not counted (an item the list does not show is no data)", () => {
    const kids = items(4);
    setActive(kids[3]!, false);
    expect(content(list(false, vertical({ spacing: 5 }), kids))).toEqual({ x: 0, y: 0, w: 400, h: 190 });
  });

  test("only the pooled list's own scroll rect sizes its content: a game group under a plain scroll rect keeps its rect", () => {
    expect(content(list(false, vertical({ spacing: 5 }), items(3), {}, "ScrollRect"))).toEqual({ x: 0, y: 0, w: 400, h: 0 });
  });
});
