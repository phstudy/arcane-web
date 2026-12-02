import { describe, expect, test } from "vitest";
import { CanvasBatch, clippedAway, drawTree, type Images } from "../../src/ui/draw";
import { imageMesh, UiMesh, VERTEX_FLOATS, type SpriteData, type Xform } from "../../src/ui/gl/mesh";
import type { LaidOut } from "../../src/ui/layout";
import { DEFAULT_MATERIAL } from "../../src/ui/materials";
import { UiNode, imageKey, type UiComponent, type UiOf } from "../../src/ui/tree";
import { image } from "../support/ui-tree";

const ID: Xform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const TEX = 1000;
const ref = { bundle: "b", pathId: 1n, w: 0, h: 0, border: [0, 0, 0, 0] as [number, number, number, number], ppu: 100 };
const sprite = (s: Partial<SpriteData>): SpriteData => ({ rect: [0, 0, 10, 10], border: [0, 0, 0, 0], pad: [0, 0, 0, 0], ppu: 100, texW: TEX, texH: TEX, ...s });
const img = (c: Partial<UiOf<"Image">> = {}) => ({ ...image(ref), ...c }) as UiOf<"Image">;

/** each quad as [x0, y0, x1, y1, texture x0, texture top row, texture x1, texture bottom row] (rounded) */
function quads(s: SpriteData | null, c: Partial<UiOf<"Image">>, w: number, h: number): number[][] {
  const m = new UiMesh();
  imageMesh(m, ID, img(c), s, { w, h, pivot: { x: 0.5, y: 0.5 }, refPpu: 100 }, [1, 1, 1, 1]);
  const out: number[][] = [];
  const r = (v: number) => Math.round(v * 100) / 100;
  for (let q = 0; q < m.count / 4; q++) {
    const v = (i: number, k: number) => m.f32[(q * 4 + i) * VERTEX_FLOATS + k]!;
    // bottom-left vertex 0, top-right vertex 2
    out.push([v(0, 0), v(0, 1), v(2, 0), v(2, 1), v(0, 4) * TEX, (1 - v(2, 5)) * TEX, v(2, 4) * TEX, (1 - v(0, 5)) * TEX].map(r));
  }
  return out;
}

describe("images are meshed as uGUI meshes them", () => {
  test("a simple tight sprite: its pixels inset in the box by its trimmed margins", () => {
    // a 200 × 200 hand whose packer kept the middle 140 × 200 (29 trimmed on the left, 31 on the right)
    expect(quads(sprite({ rect: [5, 7, 140, 200], pad: [29, 0, 31, 0] }), {}, 100, 100)).toEqual([[14.5, 0, 84.5, 100, 5, 7, 145, 207]]);
  });

  test("preserve aspect fits the whole sprite about the pivot", () => {
    expect(quads(sprite({ rect: [0, 0, 140, 200], pad: [29, 0, 31, 0] }), { preserveAspect: true }, 200, 100)).toEqual([[64.5, 0, 134.5, 100, 0, 0, 140, 200]]);
  });

  test("a sliced one: borders count from the whole sprite's edges, the middle stretched", () => {
    // a 144 × 214 panel trimmed by 4 / 5 / 5 / 5 (l, b, r, t), borders 70 / 104 / 70 / 104
    const q = quads(sprite({ rect: [100, 50, 135, 204], pad: [4, 5, 5, 5], border: [70, 104, 70, 104] }), { imageType: 1 }, 400, 300);
    expect(q).toHaveLength(9);
    // bottom left: from the stored pixels' corner to the border (70 from the whole sprite's left = 66 stored)
    expect(q[0]).toEqual([4, 5, 70, 104, 100, 155, 166, 254]);
    // the centre: the stored pixels between the borders, stretched over the box's middle
    expect(q[4]).toEqual([70, 104, 330, 196, 166, 149, 170, 155]);
    // top right ends inset by the trimmed margins
    expect(q[8]).toEqual([330, 196, 395, 295, 170, 50, 235, 149]);
  });

  test("borders shrink when the rect is smaller than both", () => {
    const q = quads(sprite({ rect: [0, 0, 6, 6], border: [2, 2, 2, 2] }), { imageType: 1, fillCenter: false }, 2, 10);
    expect(q.map((x) => [x[0], x[2]])).toContainEqual([0, 1]);
    expect(q).toHaveLength(6); // the middle column has no width; the centre is not filled
  });

  test("filled horizontally from the right: the right part of the sprite", () => {
    expect(quads(sprite({ rect: [0, 0, 100, 10] }), { imageType: 3, fillMethod: 0, fillOrigin: 1, fillAmount: 0.25 }, 200, 10)).toEqual([[150, 0, 200, 10, 75, 0, 100, 10]]);
  });

  test("filled radially 360 at a half: two quarters whole, the others cut away", () => {
    const q = quads(sprite({ rect: [0, 0, 100, 100] }), { imageType: 3, fillMethod: 4, fillOrigin: 2, fillAmount: 0.5 }, 100, 100);
    const area = q.reduce((a, x) => a + (x[2]! - x[0]!) * (x[3]! - x[1]!), 0);
    expect(area).toBeGreaterThanOrEqual(5000);
    expect(quads(sprite({ rect: [0, 0, 100, 100] }), { imageType: 3, fillMethod: 4, fillAmount: 0 }, 100, 100)).toEqual([]);
  });

  test("tiled: tiles of the sprite's size, the last cut with its uvs", () => {
    const q = quads(sprite({ rect: [0, 0, 10, 10] }), { imageType: 2 }, 25, 10);
    expect(q).toEqual([
      [0, 0, 10, 10, 0, 0, 10, 10],
      [10, 0, 20, 10, 0, 0, 10, 10],
      [20, 0, 25, 10, 0, 0, 5, 10],
    ]);
  });
});

const laid = (node: UiNode, clips: LaidOut["clips"] = [], x = 0): LaidOut => ({ node, size: { w: 10, h: 10 }, matrix: [1, 0, 0, 1, x, 0], rect: { x, y: 0, w: 10, h: 10 }, alpha: 1, clips, scale: 1, refPpu: 100 });
const node = (name: string, components: UiComponent[]) => new UiNode({ name, active: true, rect: null, components, children: [] });
const bitmap = { width: 10, height: 10 } as ImageBitmap;
const images = new Map([[imageKey(ref), { texture: "t", rect: [0, 0, 10, 10], border: [0, 0, 0, 0], pad: [0, 0, 0, 0], ppu: 100, bitmap, close() {} }]]) as unknown as Images;

describe("a canvas's draws", () => {
  test("graphics with the same material, texture and mask join one draw", () => {
    const b = new CanvasBatch();
    b.begin(100, 100);
    drawTree(b, [laid(node("a", [image(ref)])), laid(node("b", [image(ref)]))], images);
    expect(b.count).toBe(1);
    expect(b.calls[0]).toMatchObject({ material: DEFAULT_MATERIAL, texture: bitmap, first: 0, count: 2, stencil: null, clip: null });
  });

  test("a Mask writes its stencil bit with its graphic, its children test it, and its graphic undoes it after them", () => {
    const mask = node("mask", [image(ref), { type: "Mask", enabled: true, kind: "Mask", rect2d: false, showGraphic: false }]);
    const clip = { matrix: [1, 0, 0, 1, 0, 0] as LaidOut["matrix"], size: { w: 10, h: 10 }, node: mask };
    const b = new CanvasBatch();
    b.begin(100, 100);
    drawTree(b, [laid(mask), laid(node("child", [image(ref)]), [clip])], images);
    const calls = b.calls.slice(0, b.count);
    expect(calls.map((c) => [c.stencil?._StencilOp, c.stencil?._StencilComp, c.stencil?._ColorMask, c.first])).toEqual([
      [2, 8, 0, 0], // replace, always, not drawn (show graphic off)
      [0, 3, 15, 1], // keep, equal
      [1, 8, 0, 0], // zero: the mask's quad again
    ]);
    expect(calls[0]!.alphaClip).toBe(true);
  });

  test("a RectMask2D clips its children by a clip rect in canvas space (y up from the screen's centre)", () => {
    const rect = node("rect", [{ type: "RectMask2D", enabled: true, kind: "Mask", rect2d: true, showGraphic: true }]);
    const clip = { matrix: [1, 0, 0, 1, 50, 0] as LaidOut["matrix"], size: { w: 20, h: 10 }, node: rect };
    const b = new CanvasBatch();
    b.begin(100, 100);
    drawTree(b, [laid(rect), laid(node("child", [image(ref)]), [clip], 50)], images);
    expect(b.calls[0]!.clip).toEqual([0, 40, 20, 50]);
    expect(b.calls[0]!.stencil).toBeNull();
  });
});

describe("nodes outside their mask", () => {
  test("a label counts its text's reach: a zero-width one whose text overflows into the mask is drawn", () => {
    const label = (text: string, x: number): LaidOut => ({
      node: new UiNode({ name: "l", active: true, rect: null, components: [{ kind: "Text", enabled: true, text, size: 20, autoSize: false, sizeMin: 0, sizeMax: 0 } as unknown as UiComponent], children: [] }),
      size: { w: 0, h: 0 },
      matrix: [1, 0, 0, 1, x, 0],
      rect: { x, y: 0, w: 0, h: 0 },
      alpha: 1,
      clips: [{ matrix: [1, 0, 0, 1, 100, -50], size: { w: 100, h: 100 }, node: new UiNode({ name: "m", active: true, rect: null, components: [], children: [] }) }],
      scale: 1,
      refPpu: 100,
    });
    expect(clippedAway(label("OVERFLOWING", 0))).toBe(false);
    expect(clippedAway(label("OVERFLOWING", -5000))).toBe(true);
  });
});

test("a graphic's run-time material values draw over its material's own (one material per values object)", () => {
  const im = { ...image(ref), materialProps: { _Color: [1, 0, 0, 1], _Amount: 0.5 } } as UiComponent;
  const b = new CanvasBatch();
  b.begin(100, 100);
  drawTree(b, [laid(node("a", [im])), laid(node("b", [im]))], images);
  expect(b.count).toBe(1);
  expect(b.calls[0]!.material.colors._Color).toEqual([1, 0, 0, 1]);
  expect(b.calls[0]!.material.floats._Amount).toBe(0.5);
  expect(DEFAULT_MATERIAL.colors._Color).toBeUndefined();
});
