import { describe, expect, test } from "vitest";
import { mapStartOffset, WORLD } from "../../src/screens/campaign-bindings";
import { worldScroll } from "../../src/screens/campaign-scroll";
import { layoutTree, type LaidOut } from "../../src/ui/layout";
import { UiNode, type RectData, type UiComponent, type UiTree, type V2 } from "../../src/ui/tree";
import { view } from "../support/ui-tree";

// A campaign's world scrolls sideways over its whole content, as the client's scroll rect does: at the start the
// content's left edge meets the viewport's left edge (the first map in view), at the end its right edge meets the
// viewport's right edge, whatever place, anchor and pivot the content was saved with in the world prefab. Synthetic
// worlds in the shapes the v29 worlds have: content anchored on the left or on the right edge, saved at the start or
// scrolled far along, 1 to 7 maps, on narrow and wide screens and on one wider than the content.

const v = (x: number, y: number): V2 => ({ x, y });
const rt = (p: Partial<RectData>): RectData => ({ anchorMin: v(0, 0), anchorMax: v(1, 1), pivot: v(0.5, 0.5), anchoredPosition: v(0, 0), sizeDelta: v(0, 0), ...p });
const node = (name: string, rect: RectData, components: UiComponent[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect, components, children });
const base = { type: "", enabled: true };

const MAP_WIDTH = 300;
const NODES = 4;
const START = 40;

interface Shape {
  maps: number;
  /** the content's x anchor (both ends) as saved */
  anchor: 0 | 1;
  /** the content's saved x position: at the start, or scrolled along by this share of its width */
  scrolled: number;
}

/** A world whose content holds `maps` maps of NODES markers each ("<map>-<node>"), MAP_WIDTH canvas units apart. */
function world(shape: Shape): UiTree {
  const marker = (name: string, x: number) => node(name, rt({ anchorMin: v(0, 0.5), anchorMax: v(0, 0.5), anchoredPosition: v(x, 0), sizeDelta: v(20, 20) }), [{ ...base, type: "CampaignBattleTileMarker", kind: "Other" }]);
  const markers = Array.from({ length: shape.maps }, (_, m) => Array.from({ length: NODES }, (_, n) => marker(`${m + 1}-${n + 1}`, START + m * MAP_WIDTH + n * 60))).flat();
  // the path lines and the player marker stand at the content's origin; the unlock effects far off its left, hidden
  const extras = [node("Player Marker", rt({ anchorMin: v(0, 0.5), anchorMax: v(0, 0.5), sizeDelta: v(10, 10) })), new UiNode({ name: "vfx_ui_tile_unlock_01", active: false, rect: rt({ anchorMin: v(0, 0.5), anchorMax: v(0, 0.5), anchoredPosition: v(-8029, 0) }), components: [], children: [] })];
  const width = shape.maps * MAP_WIDTH + START;
  const content = node("Content", rt({ anchorMin: v(shape.anchor, 0), anchorMax: v(shape.anchor, 1), pivot: v(0, 0.5), anchoredPosition: v(-shape.scrolled * width, 0), sizeDelta: v(width, 0) }), [], [...extras, ...markers]);
  const scrollRect: UiComponent = { ...base, type: "ScrollRect", kind: "Other", scroll: { inertia: true, decelerationRate: 0.135, elasticity: 0.1, movementType: 1, horizontal: true } };
  const viewport = node("Scroll Rect", rt({}), [scrollRect], [content]);
  const canvas = node("Canvas", rt({}), [
    { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false },
    // matched on the height: the canvas is 100 units high, as wide as the screen's shape makes it
    { ...base, kind: "Scaler", mode: 1, ref: v(200, 100), match: 1, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
  ], [viewport]);
  return view("cmp_test", node("world", rt({}), [], [canvas]));
}

const SCREENS = [
  { w: 400, h: 200 }, // 200 canvas units wide
  { w: 900, h: 200 }, // 450
  { w: 3000, h: 100 }, // 3000: wider than a short campaign's content
];
const SHAPES: Shape[] = [1, 2, 7].flatMap((maps) => ([0, 1] as const).flatMap((anchor) => [0, 0.6].map((scrolled) => ({ maps, anchor, scrolled }))));
const cases = SHAPES.flatMap((s) => SCREENS.map((screen) => ({ ...s, screen, name: `${s.maps} map(s), anchored ${s.anchor ? "right" : "left"}, saved ${s.scrolled ? "scrolled along" : "at the start"}, ${screen.w}x${screen.h}` })));

describe("campaign world scroll", () => {
  test.each(cases)("$name: reaches both ends of the content and every map", ({ maps, anchor, scrolled, screen }) => {
    const w = world({ maps, anchor, scrolled });
    const vp = w.root.find(WORLD.viewport);
    const content = w.root.find(WORLD.content);
    const scroll = worldScroll(w);
    const layout = () => layoutTree({ root: w.root }, screen);
    const at = (laid: readonly LaidOut[], n: UiNode) => laid.find((l) => l.node === n)!.rect;
    const shown = (laid: readonly LaidOut[], name: string) => {
      const r = at(laid, w.root.find(`${WORLD.content}/${name}`));
      const port = at(laid, vp);
      return r.x >= port.x - 1e-6 && r.x + r.w <= port.x + port.w + 1e-6;
    };
    scroll.measure(layout());
    const width = maps * MAP_WIDTH + START;
    const viewWidth = screen.w / (screen.h / 100);

    // as far back as it goes: the content's left edge on the viewport's, the first map's first battle in view
    scroll.to(-1e9);
    scroll.byPixels(-500);
    let laid = layout();
    expect(at(laid, content).x).toBeCloseTo(at(laid, vp).x, 6);
    expect(shown(laid, "1-1")).toBe(true);

    // the range: the content's width past the viewport's, not where its last marker stands
    expect(scroll.range).toBeCloseTo(Math.max(0, width - viewWidth), 6);
    // as far on as it goes: the content's right edge on the viewport's (a content that fits stays at the start)
    scroll.to(1e9);
    laid = layout();
    if (width > viewWidth) expect(at(laid, content).x + at(laid, content).w).toBeCloseTo(at(laid, vp).x + at(laid, vp).w, 6);
    else expect(at(laid, content).x).toBeCloseTo(at(laid, vp).x, 6);

    // each map's button scrolls its first battle into view
    for (let m = 0; m < maps; m++) {
      scroll.to(mapStartOffset(w, m));
      expect([m, shown(layout(), `${m + 1}-1`)]).toEqual([m, true]);
    }
  });

  test("measured again at any offset or after a resize, the range and the place stay the content's", () => {
    const w = world({ maps: 7, anchor: 1, scrolled: 0.6 });
    const scroll = worldScroll(w);
    scroll.measure(layoutTree({ root: w.root }, SCREENS[0]!));
    scroll.to(1000);
    scroll.measure(layoutTree({ root: w.root }, SCREENS[1]!));
    expect(scroll.range).toBeCloseTo(7 * MAP_WIDTH + START - 450, 6);
    expect(scroll.offset).toBe(1000);
    const laid = layoutTree({ root: w.root }, SCREENS[1]!);
    const content = laid.find((l) => l.node === w.root.find(WORLD.content))!.rect;
    expect(content.x / 2).toBeCloseTo(-1000, 6); // 2 px a unit on a 900x200 screen
  });
});
