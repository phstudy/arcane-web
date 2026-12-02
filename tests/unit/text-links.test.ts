import { describe, expect, it } from "vitest";
import { linkAt } from "../../src/ui/text-links";
import type { LaidOut } from "../../src/ui/layout";
import { build, label } from "../support/ui-tree";

describe("links in labels", () => {
  const root = build("V", { Desc: [label('Stun if <link=BATTLE_EFFECT_STUN>[STUN]</link> or <link="BATTLE_EFFECT_SLOW">[SLOW]</link>')], Plain: [label("no links")] });
  const at = (node: string, x: number, y: number): LaidOut => ({ node: root.find(node), size: { w: 200, h: 40 }, matrix: [1, 0, 0, 1, x, y], rect: { x, y, w: 200, h: 40 }, alpha: 1, clips: [], scale: 1, refPpu: 100 }) as unknown as LaidOut;
  // the label's link boxes as the layout would give them (label units)
  const boxes = () => [
    { id: "BATTLE_EFFECT_STUN", index: 0, x0: 50, y0: 0, x1: 100, y1: 20 },
    { id: "BATTLE_EFFECT_SLOW", index: 1, x0: 120, y0: 0, x1: 170, y1: 20 },
  ];

  it("is the link whose characters lie under the point (in the label's space), topmost label first", () => {
    const laid = [at("Plain", 0, 0), at("Desc", 10, 10)];
    expect(linkAt(laid, 70, 15, boxes)).toMatchObject({ id: "BATTLE_EFFECT_STUN", index: 0, node: root.find("Desc") });
    expect(linkAt(laid, 140, 25, boxes)).toMatchObject({ id: "BATTLE_EFFECT_SLOW", index: 1 });
  });

  it("is none between links, outside the label, or in a label without links", () => {
    const laid = [at("Plain", 0, 0), at("Desc", 10, 10)];
    expect(linkAt(laid, 120, 15, boxes)).toBeNull();
    expect(linkAt(laid, 70, 45, boxes)).toBeNull();
    expect(linkAt([at("Plain", 0, 0)], 70, 15, boxes)).toBeNull();
  });
});

describe("link boxes in the label layout", () => {
  it("cover each link's characters on its line, from its first character's quad to its last one's, numbered in the text's order", async () => {
    const { fonts } = await import("../../src/ui/font-store");
    const { labelLinks } = await import("../../src/ui/draw");
    const { GLYPH_STRIDE } = await import("../../src/ui/glyph-table");
    const chars = [..." ABCDEFGHIJKLMNOPQRSTUVWXYZ[]"].map((c) => c.codePointAt(0)!);
    const glyphs = new Float32Array(chars.length * GLYPH_STRIDE);
    // every character 8 points wide, advancing 10
    chars.forEach((c, i) => glyphs.set([c, i * 10, 0, 8, 8, 0, 8, 8, 8, 10], i * GLYPH_STRIDE));
    const data = { name: "t", pointSize: 10, scale: 1, padding: 2, boldStyle: 0.75, boldSpacing: 7, italicStyle: 35, normalStyle: 0, normalSpacingOffset: 0, atlas: { width: 512, height: 16, alpha: new Uint8Array(512 * 16) }, glyphs, fallbacks: [], material: null, source: null, dynamic: null, lines: { ascent: 8, baseline: 0, descent: -2, underline: -1, underlineThickness: 1, strikethrough: 3, superOffset: 5, superSize: 0.5, subOffset: -2, subSize: 0.5 } };
    fonts.use({ fontAsset: async () => structuredClone(data), uiMaterial: async () => ({ name: "m", shader: null, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 }), fontFile: async () => Promise.reject(new Error("none")) } as never);
    await fonts.load({ fonts: ["links:1"], materials: [] });
    const t = { ...label("A <link=X>BC</link> D <link=Y>E</link>"), fontRef: "links:1", size: 10, sizeMin: 10, sizeMax: 10, halign: 1 } as never;
    const boxes = labelLinks(t, 400, 40)!;
    expect(boxes.map((b) => [b.id, b.index])).toEqual([["X", 0], ["Y", 1]]);
    // the second character's quad ends 10 + 8 after the first one's starts, each quad padded by the material (1.25)
    expect(boxes[0]!.x1 - boxes[0]!.x0).toBeCloseTo(10 + 8 + 2 * 1.25);
    expect(boxes[1]!.x0).toBeGreaterThan(boxes[0]!.x1);
    expect(boxes[0]!.y1).toBeGreaterThan(boxes[0]!.y0);
  });
});
