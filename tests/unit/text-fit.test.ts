// A TextMesh Pro label sized to its own text (a ContentSizeFitter at its preferred width) shows its text on one line,
// whatever the text's width: the label asks for its width rounded up to the next hundredth (its margins included,
// negative margins as none) and its wrapping allows a ten-thousandth over the room it has, as TMP does. Without both a
// fitted cost count ("30,000" on the confirm dialog's cost button) broke onto a second line for some widths.
import { beforeAll, describe, expect, test } from "vitest";
import { layoutTree, type LaidOut } from "../../src/ui/layout";
import { UiNode, type RectData, type UiComponent, type UiText, type V2 } from "../../src/ui/tree";
import type { FontFace } from "../../src/ui/text-layout";
import { label } from "../support/ui-tree";

const v = (x: number, y: number): V2 => ({ x, y });
const rt = (p: Partial<RectData> = {}): RectData => ({ anchorMin: v(0.5, 0.5), anchorMax: v(0.5, 0.5), pivot: v(0.5, 0.5), anchoredPosition: v(0, 0), sizeDelta: v(0, 0), ...p });
const base = { type: "", enabled: true };
const node = (name: string, rect: RectData, components: UiComponent[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect, components, children });
const screen = (children: UiNode[]) =>
  node("Canvas", rt({ anchorMin: v(0, 0), anchorMax: v(0, 0), pivot: v(0, 0) }), [{ ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false }, { ...base, kind: "Scaler", mode: 1, ref: v(2400, 1080), match: 1, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 }], children);
const fitWidth: UiComponent = { ...base, kind: "Fitter", h: 2, v: 0 };

/** digits and a comma with advances that are not round numbers (as a font asset's are: its glyphs' advances over its point size) */
const CHARS = "0123456789,";
const ADVANCES: Record<number, number> = Object.fromEntries([...CHARS].map((c, i) => [c.codePointAt(0)!, 0.53107 + i * 0.010937 - (c === "," ? 0.31 : 0)]));
const FACE: FontFace = { line: 1.329, ascent: 1.039, descent: -0.26, cap: 0.763, advances: ADVANCES };
const FONT = "fit:1";

beforeAll(async () => {
  const { fonts } = await import("../../src/ui/font-store");
  const { GLYPH_STRIDE } = await import("../../src/ui/glyph-table");
  const cps = [...CHARS].map((c) => c.codePointAt(0)!);
  const glyphs = new Float32Array(cps.length * GLYPH_STRIDE);
  cps.forEach((c, i) => glyphs.set([c, i * 10, 0, 8, 8, 0, 8, 8, 8, ADVANCES[c]! * 10], i * GLYPH_STRIDE));
  const data = { name: "fit", pointSize: 10, scale: 1, padding: 2, boldStyle: 0.75, boldSpacing: 7, italicStyle: 35, normalStyle: 0, normalSpacingOffset: 0, atlas: { width: 512, height: 16, alpha: new Uint8Array(512 * 16) }, glyphs, fallbacks: [], material: null, source: null, dynamic: null, lines: { ascent: 10.39, baseline: 0, descent: -2.6, underline: -1, underlineThickness: 1, strikethrough: 3, superOffset: 5, superSize: 0.5, subOffset: -2, subSize: 0.5 } };
  fonts.use({ fontAsset: async () => structuredClone(data), uiMaterial: async () => ({ name: "m", shader: null, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 }), fontFile: async () => Promise.reject(new Error("none")) } as never);
  await fonts.load({ fonts: [FONT], materials: [] });
});

/** the cost button's count as the app package's dialog has it: right-anchored, fitted to its text, a margin left for the icon */
function costCount(text: string, size: number, margin: UiText["margin"]): { tree: UiNode; count: UiNode } {
  const t = { ...label(text), fontRef: FONT, face: FACE, size, sizeMin: 18, sizeMax: 50, halign: 1, valign: 512, wrap: true, margin } as UiComponent;
  const count = node("Cost Text", rt({ anchorMin: v(1, 0), anchorMax: v(1, 1), pivot: v(1, 0.5), anchoredPosition: v(-40, 4.14), sizeDelta: v(0, -56.9) }), [t, fitWidth]);
  const button = node("CostButton", rt({ sizeDelta: v(560, 124) }), [], [count]);
  return { tree: screen([button]), count };
}

describe("a label fitted to its text's width", () => {
  test("draws its text on one line, for every count and size", async () => {
    const { labelGlyphs, textMeasurer, clearTextCache } = await import("../../src/ui/draw");
    clearTextCache();
    const wrapped: string[] = [];
    for (const size of [50, 44.35, 37.5, 26.05])
      for (const margin of [[100, 0, 0, 2.7], [0, -3.63, 0, 2.72], [12.5, 0, 7.25, 0]] as UiText["margin"][])
        for (let n = 1; n <= 120_000; n = Math.ceil(n * 1.37) + 3) {
          const text = n.toLocaleString("en-US");
          const { tree, count } = costCount(text, size, margin);
          const laid = layoutTree({ root: tree }, { w: 2400, h: 1080 }, textMeasurer()).find((o: LaidOut) => o.node === count)!;
          const t = count.components[0] as UiText;
          const quads = labelGlyphs(t, laid.size.w, laid.size.h)!.quads;
          if (new Set(quads.map((q) => q.y0)).size !== 1) wrapped.push(`${text} at ${size}, margin ${margin.join()}`);
        }
    expect(wrapped).toEqual([]);
  });

  test("asks for its text's width with its margins (a negative margin as none), rounded up to the next hundredth as TMP rounds it", () => {
    const t = { ...label("x"), margin: [-3, -4, 5.5, 6] } as UiComponent;
    const k = node("t", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1) }), [t, { ...base, kind: "Fitter", h: 2, v: 2 }]);
    const laid = layoutTree({ root: screen([k]) }, { w: 2400, h: 1080 }, () => ({ w: 10.123456, h: 20.5 })).find((o) => o.node === k)!;
    // (10.123456 + 0 + 5.5) · 100 + 1, truncated, over 100; (20.5 + 0 + 6) · 100 + 1 likewise
    expect(laid.size.w).toBeCloseTo(15.63, 5);
    expect(laid.size.h).toBeCloseTo(26.51, 5);
  });
});
