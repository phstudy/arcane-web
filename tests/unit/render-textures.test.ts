import { describe, expect, test } from "vitest";
import { pickSlot, slotRect } from "../../src/three/render-textures";
import { renderTextureOf, renderTextureUvs, showRenderTexture, type RenderTextureSource } from "../../src/ui/render-texture";
import { CanvasBatch, drawTree, type Images } from "../../src/ui/draw";
import type { LaidOut } from "../../src/ui/layout";
import { UiNode, type UiOf } from "../../src/ui/tree";
import { raw } from "../support/ui-tree";

describe("render texture slots", () => {
  test("slots fill rows from the top left", () => {
    expect(slotRect(0, 512, 512, 4)).toEqual({ x: 0, y: 0, w: 512, h: 512 });
    expect(slotRect(5, 512, 512, 4)).toEqual({ x: 512, y: 512, w: 512, h: 512 });
  });

  test("a texture keeps its slot, takes a free one, else the one filmed longest ago", () => {
    const [a, b, c] = ["a", "b", "c"];
    expect(pickSlot(a, [null, a], [0, 5])).toBe(1);
    expect(pickSlot(c, [a, null], [3, 0])).toBe(1);
    expect(pickSlot(c, [a, b], [3, 1])).toBe(1);
  });

  test("a source's rect as uv from the bottom left, as sprite rects are", () => {
    const image = { canvas: {} as OffscreenCanvas, width: 1024, height: 1024, version: 0 };
    expect(renderTextureUvs({ image, rect: { x: 512, y: 0, w: 512, h: 512 } })).toEqual([0.5, 0.5, 1, 1]);
  });
});

describe("a RawImage showing a render texture", () => {
  const node = new UiNode({ name: "Icon", active: true, rect: null, components: [{ ...raw(), renderTarget: true } as UiOf<"RawImage">], children: [] });
  const laid: LaidOut = { node, size: { w: 10, h: 10 }, matrix: [1, 0, 0, 1, 0, 0], rect: { x: 0, y: 0, w: 10, h: 10 }, alpha: 1, clips: [], scale: 1, refPpu: 100 };
  const images = new Map() as Images;

  test("draws nothing until a screen films into it; then the film, refreshed as it draws, and the canvas keeps moving", () => {
    let batch = new CanvasBatch();
    batch.begin(100, 100);
    drawTree(batch, [laid], images);
    expect(batch.count).toBe(0);
    let refreshed = 0;
    const image = { canvas: {} as OffscreenCanvas, width: 1024, height: 512, version: 0 };
    const film: RenderTextureSource = { image, rect: { x: 0, y: 0, w: 512, h: 512 }, refresh: () => void refreshed++ };
    showRenderTexture(node, film);
    expect(renderTextureOf(node.component("RawImage")!)).toBe(film);
    batch = new CanvasBatch();
    batch.begin(100, 100);
    drawTree(batch, [laid], images);
    expect(refreshed).toBe(1);
    expect(batch.count).toBe(1);
    expect(batch.calls[0]!.texture).toBe(image);
    expect(batch.moving).toBe(true);
    showRenderTexture(node, null);
    expect(renderTextureOf(node.component("RawImage")!)).toBeUndefined();
  });
});
