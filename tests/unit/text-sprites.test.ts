// <sprite> tags in TMP labels: a tag names a sprite of the label's sprite asset (an index in its own sprite characters,
// or a name in it and its fallbacks); a sprite TMP cannot find leaves the tag as text. A found sprite is one character
// (U+E000 + its index) sized by the label's font (its ascent line, the sprite asset having no point size), advancing by
// its glyph's advance, drawn from its own image: white unless its tag colours or tints it.
import { describe, expect, test } from "vitest";
import type { SpriteAssetData } from "../../src/content/sprite-asset";
import { richRuns } from "../../src/ui/rich-text";
import { FontStore } from "../../src/ui/font-store";
import { label } from "../support/ui-tree";

const misc: SpriteAssetData = {
  name: "misc",
  face: { pointSize: 0, scale: 0, ascent: 0, descent: 0, baseline: 0 },
  characters: [
    { name: "star", scale: 1, glyph: { w: 61, h: 61, bearingX: -30.5, bearingY: 30.5, advance: 61, scale: 1, sprite: { bundle: "shared", pathId: 1n } } },
    { name: "gift", scale: 1, glyph: { w: 100, h: 100, bearingX: -50, bearingY: 50, advance: 100, scale: 1, sprite: { bundle: "shared", pathId: 2n } } },
  ],
  fallbacks: ["s:2"],
  material: null,
};
const more: SpriteAssetData = { ...misc, name: "more", characters: [{ name: "coin", scale: 1, glyph: { ...misc.characters[0]!.glyph!, sprite: { bundle: "shared", pathId: 3n } } }], fallbacks: [] };

async function store() {
  const s = new FontStore(async () => {});
  const image = async (bundle: string, pathId: bigint | string) => ({ bitmap: { width: 128, height: 128 }, rect: [0, 0, 64, 64], pad: [0, 0, 0, 0], border: [0, 0, 0, 0], ppu: 100, texture: `${bundle}/${pathId}`, close() {} }) as never;
  s.use({ fontAsset: async () => Promise.reject(new Error("none")), uiMaterial: async () => Promise.reject(new Error("none")), fontFile: async () => Promise.reject(new Error("none")), spriteAsset: async (k: string) => (k === "s:1" ? misc : more), image } as never);
  await s.load({ fonts: [], materials: [], sprites: ["s:1"] });
  return s;
}

describe("sprite tags", () => {
  test("found by index in the label's asset, or by name in it and its fallbacks; else the tag is text", async () => {
    const s = await store();
    const assets = { sprite: (tag: { index?: number; name?: string; asset?: string }) => (tag.asset ? null : s.findSprite("s:1", tag)) };
    const runs = richRuns('a<sprite=1>b<sprite name="coin" tint=1 color=#FF000080><sprite=5><sprite="Other" index=0>', undefined, assets);
    expect(runs.map((r) => r.text)).toEqual(["a", "", "b", "", '<sprite=5><sprite="Other" index=0>']);
    expect(runs[1]!.style!.sprite).toEqual({ asset: "s:1", index: 1, color: [1, 1, 1, 1], tint: false });
    expect(runs[3]!.style!.sprite).toMatchObject({ asset: "s:2", index: 0, tint: true });
    expect(runs[3]!.style!.sprite!.color[3]).toBeCloseTo(128 / 255);
    expect(s.findSprite("s:1", { index: 0 })).toEqual({ asset: "s:1", index: 0 });
    expect(s.findSprite("s:1", { name: "nothing" })).toBeNull();
    expect(s.spriteAsset("s:1")!.images.length).toBe(2);
  });

  test("laid out as TMP sizes a sprite: its height the font's ascent line, its quad from its bearings, its own image", async () => {
    const { fonts } = await import("../../src/ui/font-store");
    const { labelGlyphs } = await import("../../src/ui/draw");
    const { GLYPH_STRIDE } = await import("../../src/ui/glyph-table");
    const chars = [..." AB"].map((c) => c.codePointAt(0)!);
    const glyphs = new Float32Array(chars.length * GLYPH_STRIDE);
    chars.forEach((c, i) => glyphs.set([c, i * 10, 0, 8, 8, 0, 8, 8, 8, 10], i * GLYPH_STRIDE));
    const data = { name: "t", pointSize: 10, scale: 1, padding: 2, boldStyle: 0.75, boldSpacing: 7, italicStyle: 35, normalStyle: 0, normalSpacingOffset: 0, atlas: { width: 64, height: 16, alpha: new Uint8Array(64 * 16) }, glyphs, fallbacks: [], material: null, source: null, dynamic: null, lines: { ascent: 8, baseline: 0, descent: -2, underline: -1, underlineThickness: 1, strikethrough: 3, superOffset: 5, superSize: 0.5, subOffset: -2, subSize: 0.5 } };
    const image = async () => ({ bitmap: { width: 128, height: 128 }, rect: [0, 0, 64, 64], pad: [0, 0, 0, 0], border: [0, 0, 0, 0], ppu: 100, texture: "x", close() {} }) as never;
    fonts.use({ fontAsset: async () => structuredClone(data), uiMaterial: async (k: string) => ({ name: k === "spr:9" ? "sprites" : "m", shader: null, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 }), fontFile: async () => Promise.reject(new Error("none")), spriteAsset: async () => ({ ...misc, material: "spr:9" }), image } as never);
    await fonts.load({ fonts: ["spr:1"], materials: [], sprites: ["spr:2"] });
    const t = { ...label("A<sprite=1>B"), fontRef: "spr:1", spriteRef: "spr:2", size: 10, sizeMin: 10, sizeMax: 10, halign: 1, wrap: false } as never;
    const laid = labelGlyphs(t, 400, 40)!;
    const sprite = laid.quads.find((q) => q.sprite)!;
    // size 10, point size 10: the sprite's 100 px are 8 units high (the ascent line); its bearing puts it half left of the pen
    expect(sprite.x1 - sprite.x0).toBeCloseTo(8);
    expect(sprite.y1 - sprite.y0).toBeCloseTo(8);
    const a = laid.quads.find((q) => !q.sprite && q.u0 < 9)!;
    const b = laid.quads.filter((q) => !q.sprite).at(-1)!;
    expect(sprite.x0 - a.x0).toBeCloseTo(10 - 4 + 1.25); // A advances 10, the sprite starts 4 left of the pen (A's quad: its padding, 1.25, left of its pen)
    expect(b.x0 - a.x0).toBeCloseTo(10 + 8); // B after the sprite's advance (8)
    expect(sprite.colors[0]).toEqual([1, 1, 1, 1]);
    // drawn with its sprite asset's own material
    expect(sprite.material?.name).toBe("sprites");
  });
});
