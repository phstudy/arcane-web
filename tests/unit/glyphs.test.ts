import { expect, test } from "vitest";
import { materialPadding, type PaddingMaterial } from "../../src/ui/text-glyphs";
import { distanceField } from "../../src/ui/sdf";
import { FontStore, MISSING_GLYPH } from "../../src/ui/font-store";
import { GLYPH_STRIDE } from "../../src/ui/glyph-table";
import { cmapRanges, type FontAssetData } from "../../src/content/font-asset";
import { fontMetrics } from "../../src/ui/font-metrics";

const mat = (over: Partial<PaddingMaterial>): PaddingMaterial => ({ shaderName: "TextMeshPro/Mobile/Distance Field", keywords: [], floats: { _GradientScale: 8, _ScaleRatioA: 1, _ScaleRatioB: 1, _ScaleRatioC: 1 }, ...over });

test("the material's padding: its widest effect (outline, underlay, glow) in gradient pixels, at most the whole gradient, plus 1.25", () => {
  expect(materialPadding(mat({}), 8, false, false)).toBeCloseTo(1.25);
  expect(materialPadding(mat({ floats: { _OutlineWidth: 0.25, _ScaleRatioA: 1 } }), 8, false, false)).toBeCloseTo(3.25);
  expect(materialPadding(mat({ keywords: ["UNDERLAY_ON"], floats: { _ScaleRatioC: 1, _UnderlayOffsetX: 0.5, _UnderlayDilate: 0.1 } }), 8, false, false)).toBeCloseTo(0.6 * 8 + 1.25);
  expect(materialPadding(mat({}), 8, true, false)).toBeCloseTo(9.25);
});

test("a coverage bitmap's distance field: 0.5 on the edge, rising inside, falling outside, rows bottom first", () => {
  const w = 20;
  const cover = new Uint8Array(w * w);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) cover[y * w + x] = 255;
  const sdf = distanceField(cover, w, w, 4);
  const v = (x: number, y: number) => sdf[(w - 1 - y) * w + x]! / 255;
  expect(v(10, 10)).toBe(1); // 5 px inside, spread 4
  expect(v(5, 10)).toBeCloseTo(0.5 + 0.5 / 8, 1);
  expect(v(4, 10)).toBeCloseTo(0.5 - 0.5 / 8, 1);
  expect(v(0, 10)).toBeLessThan(0.1);
  // top row of the bitmap (y 0) is the last stored row
  cover.fill(0);
  cover[0] = 255;
  expect(distanceField(cover, w, w, 4)[(w - 1) * w]).toBeGreaterThan(127);
});

function font(name: string, chars: number[], fallbacks: string[] = []): FontAssetData {
  const glyphs = new Float32Array(chars.length * GLYPH_STRIDE);
  chars.forEach((c, i) => glyphs.set([c, i * 10, 0, 8, 8, 0, 8, 8, 8, 10], i * GLYPH_STRIDE));
  return { name, pointSize: 10, scale: 1, padding: 2, boldStyle: 0.75, boldSpacing: 7, italicStyle: 35, normalStyle: 0, normalSpacingOffset: 0, atlas: { width: 64, height: 16, alpha: new Uint8Array(64 * 16) }, glyphs, fallbacks, material: null, source: null, dynamic: null, lines: { ascent: 8, baseline: 0, descent: -2, underline: -1, underlineThickness: 1, strikethrough: 3, superOffset: 5, superSize: 0.5, subOffset: -2, subSize: 0.5 } };
}

test("a character is found in the label's font asset, else its fallbacks in order (each once), else the missing glyph", async () => {
  const assets: Record<string, FontAssetData> = {
    "f:1": font("primary", [65], ["f:2", "f:3"]),
    "f:2": font("first", [66], ["f:1"]), // a loop back to the primary is searched once
    "f:3": font("second", [66, 67, MISSING_GLYPH]),
  };
  const store = new FontStore(async () => {});
  store.use({ fontAsset: async (k) => structuredClone(assets[k]!), uiMaterial: async () => ({ name: "m", shader: null, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 }), fontFile: async () => Promise.reject(new Error("none")) });
  await store.load({ fonts: ["f:1"], materials: [] });
  const primary = store.font("f:1")!;
  expect(store.glyph(primary, 65)!.font.data.name).toBe("primary");
  expect(store.glyph(primary, 66)!.font.data.name).toBe("first");
  expect(store.glyph(primary, 67)!.font.data.name).toBe("second");
  const missing = store.glyph(primary, 0x4e00)!; // no font has it: the missing glyph
  expect(missing.font.data.name).toBe("second");
  expect(missing.x).toBe(20);
  // atlases are kept rows top first (the asset stores them bottom first)
  expect(missing.atlas).toMatchObject({ width: 64, height: 16, version: 0 });
  expect(store.glyph(store.font("f:2")!, 0x4e00)!.font.data.name).toBe("second");
});

test("a TrueType file's character map: the Unicode format 4 subtable's mapped ranges", () => {
  // one table (cmap) holding one subtable (3, 1) of format 4: segments 0x41-0x43 (delta) and the end marker
  const segs = [
    [0x41, 0x43, 1, 0],
    [0xffff, 0xffff, 1, 0],
  ];
  const sub = [4, 0, 0, segs.length * 2, 0, 0, 0, ...segs.map((s) => s[1]!), 0, ...segs.map((s) => s[0]!), ...segs.map((s) => s[2]!), ...segs.map((s) => s[3]!)];
  const cmap = [0, 1, 3, 1, 0, 12, ...sub]; // version, 1 subtable, platform 3 encoding 1 at offset 12 (two u16 halves)
  const bytes = new Uint8Array(12 + 16 + cmap.length * 2);
  const v = new DataView(bytes.buffer);
  v.setUint16(4, 1);
  bytes.set([0x63, 0x6d, 0x61, 0x70], 12); // "cmap"
  v.setUint32(12 + 8, 28);
  // the subtable offset is a u32: write the cmap header and subtable as u16s, then fix the offset
  cmap.forEach((n, i) => v.setUint16(28 + i * 2, n));
  v.setUint32(28 + 8, 12);
  expect([...cmapRanges(bytes)]).toEqual([0x41, 0x43]);
});

test("a font file's layout metrics: its header's ascent, descent and gap, each character's glyph advance (unmapped: the missing glyph's)", () => {
  // tables: cmap (format 4: 0x41-0x43 → glyphs 1-3), head (1000 units per em), hhea (800 / -200 / 100, 3 metrics), hmtx
  const segs = [
    [0x41, 0x43, (1 - 0x41) & 0xffff, 0],
    [0xffff, 0xffff, 1, 0],
  ];
  const sub = [4, 0, 0, segs.length * 2, 0, 0, 0, ...segs.map((s) => s[1]!), 0, ...segs.map((s) => s[0]!), ...segs.map((s) => s[2]!), ...segs.map((s) => s[3]!)];
  const cmap = [0, 1, 3, 1, 0, 12, ...sub];
  const tables: [string, number[]][] = [
    ["cmap", cmap],
    ["head", [...Array(9).fill(0), 1000, ...Array(17).fill(0)]], // unitsPerEm at byte 18
    ["hhea", [0, 0, 800, -200 & 0xffff, 100, ...Array(12).fill(0), 3]], // ascender 4, descender 6, lineGap 8, numberOfHMetrics 34
    ["hmtx", [500, 0, 600, 0, 700, 0]], // glyphs 0..2 (glyph 3 takes the last advance)
    ["maxp", [0, 0x5000, 4]], // 4 glyphs
    // short offsets (halved): glyph 0 empty, glyph 1 a 10-byte header (contours, xMin, yMin, xMax, yMax), 2 and 3 empty
    ["loca", [0, 0, 5, 5, 5]],
    ["glyf", [1, 50, -10 & 0xffff, 550, 700]],
  ];
  let size = 12 + tables.length * 16;
  const offsets = tables.map(([, words]) => ((size += words.length * 2), size - words.length * 2));
  const bytes = new Uint8Array(size);
  const v = new DataView(bytes.buffer);
  v.setUint16(4, tables.length);
  tables.forEach(([tag, words], i) => {
    bytes.set([...tag].map((c) => c.charCodeAt(0)), 12 + i * 16);
    v.setUint32(12 + i * 16 + 8, offsets[i]!);
    words.forEach((n, j) => v.setUint16(offsets[i]! + j * 2, n));
  });
  v.setUint32(offsets[0]! + 8, 12);
  const m = fontMetrics(bytes)!;
  expect([m.ascent, m.descent, m.lineGap]).toEqual([0.8, -0.2, 0.1]);
  expect(m.cap).toBeCloseTo(0.56); // no OS/2 table: 0.7 of the ascent
  expect([0x41, 0x42, 0x43, 0x5a].map((c) => m.advance(c))).toEqual([0.6, 0.7, 0.7, 0.5]);
  // the glyph table's boxes: "A" (glyph 1) has one, "B" (glyph 2) is empty
  expect(m.outlines).toBe(true);
  expect(m.bounds(0x41)).toEqual({ xMin: 0.05, yMin: -0.01, xMax: 0.55, yMax: 0.7 });
  expect(m.bounds(0x42)).toBeNull();
});
