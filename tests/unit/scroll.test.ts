import { scrollToIndex } from "../../src/motion/recipes";
import { describe, expect, test } from "vitest";
import { layoutTree } from "../../src/ui/layout";
import { HorizontalScroll, VerticalScroll } from "../../src/ui/scroll";
import { UiNode, type RectData, type UiComponent, type V2 } from "../../src/ui/tree";

// A scroll view as the unit list view has it: a masked viewport and a top-anchored content grid filled at run time.

const v = (x: number, y: number): V2 => ({ x, y });
const rt = (p: Partial<RectData>): RectData => ({ anchorMin: v(0, 0), anchorMax: v(1, 1), pivot: v(0, 1), anchoredPosition: v(0, 0), sizeDelta: v(0, 0), ...p });
const base = { type: "", enabled: true };
const node = (name: string, rect: RectData, components: UiComponent[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect, components, children });

function scene(items: number) {
  const grid: UiComponent = { ...base, kind: "GridLayout", padding: { left: 0, right: 0, top: 0, bottom: 10 }, cellSize: v(100, 50), spacing: v(0, 0), startCorner: 0, startAxis: 0, constraint: 0, constraintCount: 2, childAlignment: 0 };
  const content = node("Content", rt({ anchorMin: v(0, 1), anchorMax: v(1, 1), sizeDelta: v(0, 20) }), [grid], Array.from({ length: items }, (_, i) => node(`item ${i}`, rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), sizeDelta: v(100, 50) }))));
  const viewport = node("Viewport", rt({}), [{ ...base, kind: "Mask", rect2d: true, showGraphic: true }], [content]);
  const root = node("Canvas", rt({}), [
    { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false },
    { ...base, kind: "Scaler", mode: 1, ref: v(200, 100), match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
  ], [viewport]);
  const scroll = new VerticalScroll(viewport, content);
  const layout = () => layoutTree({ root }, { w: 400, h: 200 }); // 2 px per canvas unit
  return { scroll, layout, content };
}

describe("VerticalScroll", () => {
  test("the range is the content's overflow below the viewport plus the grid's bottom padding", () => {
    const { scroll, layout, content } = scene(6); // 3 rows of 50 in a 100 high viewport
    scroll.measure(layout());
    expect(scroll.range).toBe(60);
    expect(scroll.by(25)).toBe(true);
    expect(content.rect!.anchoredPosition.y).toBe(25);
    const laid = layout();
    expect(laid.find((l) => l.node === content.children[0])!.rect.y).toBe(-50); // moved up 25 units = 50 px
    scroll.measure(laid); // measured again while scrolled: the same range
    expect(scroll.range).toBe(60);
  });

  test("the offset stays within the range", () => {
    const { scroll, layout } = scene(6);
    scroll.measure(layout());
    scroll.by(500);
    expect(scroll.offset).toBe(60);
    expect(scroll.by(10)).toBe(false);
    scroll.by(-1000);
    expect(scroll.offset).toBe(0);
    scroll.byPixels(30); // 2 px per unit
    expect(scroll.offset).toBe(15);
  });

  test("a child that takes no part in the content's layout (a background) is no item: the range ends at the items", () => {
    const { scroll, layout, content } = scene(6);
    const bg: UiComponent = { ...base, kind: "LayoutElement", ignore: true, minW: -1, minH: -1, prefW: -1, prefH: -1, flexW: -1, flexH: -1 };
    content.children.unshift(node("BG", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), sizeDelta: v(100, 400) }), [bg]));
    scroll.measure(layout());
    expect(scroll.range).toBe(60);
  });

  test("content that fits does not scroll", () => {
    const { scroll, layout } = scene(2);
    scroll.measure(layout());
    expect(scroll.range).toBe(0);
    expect(scroll.by(10)).toBe(false);
  });
});

describe("HorizontalScroll", () => {
  // a campaign map: a left-anchored content with markers placed along x (no layout group), wider than the viewport
  function map() {
    const marker = (x: number, active = true) => new UiNode({ name: `m${x}`, active, rect: rt({ anchorMin: v(0, 0.5), anchorMax: v(0, 0.5), pivot: v(0.5, 0.5), anchoredPosition: v(x, 0), sizeDelta: v(20, 20) }), components: [], children: [] });
    const content = node("Content", rt({ anchorMin: v(0, 0), anchorMax: v(0, 1), pivot: v(0, 0.5), sizeDelta: v(1000, 0) }), [], [marker(50), marker(390), marker(900, false)]);
    const viewport = node("Scroll Rect", rt({ pivot: v(0.5, 0.5) }), [], [content]);
    const root = node("Canvas", rt({}), [
      { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false },
      { ...base, kind: "Scaler", mode: 1, ref: v(200, 100), match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
    ], [viewport]);
    return { scroll: new HorizontalScroll(viewport, content), layout: () => layoutTree({ root }, { w: 400, h: 200 }), content };
  }

  test("the range runs to the farthest shown marker's right edge; positive offsets move the content left", () => {
    const { scroll, layout, content } = map();
    scroll.measure(layout());
    expect(scroll.range).toBe(200); // 390 + 10 - 200 (the hidden marker at 900 does not count)
    expect(scroll.by(50)).toBe(true);
    expect(content.rect!.anchoredPosition.x).toBe(-50);
    expect(layout().find((l) => l.node === content.children[0])!.rect.x).toBe(-20); // (50 - 10 - 50) units × 2 px
    scroll.to(1000);
    expect(scroll.offset).toBe(200);
    scroll.byPixels(-100);
    expect(scroll.offset).toBe(150);
  });

  test("an index's offset: its distance from the first item, within the range (a scroll to an index)", () => {
    const { scroll, layout } = map();
    scroll.measure(layout());
    expect(scroll.indexOffset(layout(), 0)).toBe(0);
    // the second marker is 340 units on: the range (200) stops it
    expect(scroll.indexOffset(layout(), 1)).toBe(200);
    // the hidden third does not count
    expect(scroll.indexOffset(layout(), 2)).toBeNull();
  });
});

test("the scroll to an index: half a second by the smooth step, on the tween's own clock", () => {
  let offset = 0;
  const s = { get offset() { return offset; }, to: (o: number) => ((offset = o), true) };
  const t = scrollToIndex(s, 100);
  t.goto(0.25);
  expect(offset).toBeCloseTo(50);
  t.goto(0.125);
  expect(offset).toBeCloseTo(100 * (0.25 * 0.25 * (3 - 0.5)));
  t.goto(0.5);
  expect(offset).toBeCloseTo(100);
});

describe("the game's pooled list", () => {
  // the list's own scroll rect on the scroll view, the list's own group on the content, the content's prefab place 13
  // units off the viewport's top
  function pooled(scrollRectType: string) {
    const group: UiComponent = { ...base, type: "WrappedVerticalLayoutGroup", kind: "LinearLayout", vertical: true, padding: { left: 0, right: 0, top: 0, bottom: 0 }, spacing: 0, childAlignment: 0, controlW: false, controlH: false, expandW: false, expandH: false, reverse: false };
    const content = node("Content", rt({ anchorMin: v(0, 1), anchorMax: v(1, 1), anchoredPosition: v(4, 13) }), [group], Array.from({ length: 4 }, (_, i) => node(`item ${i}`, rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), sizeDelta: v(100, 50) }))));
    const viewport = node("Viewport", rt({}), [], [content]);
    const scrollRect: UiComponent = { ...base, type: scrollRectType, kind: "Other", scroll: { inertia: true, decelerationRate: 0.135, elasticity: 0.1, movementType: 1, horizontal: false } };
    node("Scroll View", rt({}), [scrollRect], [viewport]);
    return { scroll: new VerticalScroll(viewport, content), content };
  }

  test("given its data, its content starts at 0 along the scroll axis (the other axis keeps its place), and scrolls from there", () => {
    const { scroll, content } = pooled("WrappedScrollRect");
    expect(content.rect!.anchoredPosition).toEqual(v(4, 0));
    scroll.axis.setRange(200);
    scroll.to(30);
    expect(content.rect!.anchoredPosition).toEqual(v(4, 30));
  });

  test("a plain scroll rect's content keeps its prefab place", () => {
    const { content } = pooled("ScrollRect");
    expect(content.rect!.anchoredPosition).toEqual(v(4, 13));
  });
});
