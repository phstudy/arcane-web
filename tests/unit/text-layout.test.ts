import { describe, expect, test } from "vitest";
import { readFace } from "../../src/content/prefab";
import { autoSize, blockHeight, DEFAULT_FACE, faceWidth, firstBaseline, lineAdvance, lineBaselines, overflowLines, wrapLines, type FontFace } from "../../src/ui/text-layout";

// Synthetic metrics: every character 10 units wide at the size used; a face with line height 1.3 em, ascender 1.0 em,
// descender −0.3 em, cap line 0.7 em (the shape of the game's font assets: line height = ascender − descender here).
const face: FontFace = { line: 1.3, ascent: 1, descent: -0.3, cap: 0.7 };
const width = (s: string) => s.length * 10;

describe("lines", () => {
  test("text in more than one size: each piece measured where it stands in the text", () => {
    // the first word drawn twice as large: 20 units a character
    const sized = (s: string, at = 0) => [...s].reduce((w, _, i) => w + (at + i < 5 ? 20 : 10), 0);
    expect(wrapLines("BIGW small words", true, 140, sized)).toEqual(["BIGW", "small words"]);
    expect(wrapLines("BIGW small words", true, 140, width)).toEqual(["BIGW small", "words"]);
    expect(wrapLines("BIGW small words", true, 100, sized)).toEqual(["BIGW", "small", "words"]);
    // a line break that ends the text opens no line (a heading "Title\n" is one line high); an empty line before it does
    expect(wrapLines("Title\n", true, 1000, width)).toEqual(["Title"]);
    expect(wrapLines("Title\n\n", true, 1000, width)).toEqual(["Title", ""]);
    expect(wrapLines("\n", false, 1000, width)).toEqual([""]);
    expect(wrapLines("ab\nBIGW", true, 100, (s, at = 0) => [...s].reduce((w, _, i) => w + (at + i >= 3 ? 30 : 10), 0))).toEqual(["ab", "BIG", "W"]);
  });

  test("lines of more than one size: each line as high as its largest characters, the gap between lines the label's", () => {
    // one size: as blockHeight / lineAdvance
    const one = lineBaselines(face, 20, [20, 20, 20], 10);
    expect(one.height).toBeCloseTo(blockHeight(face, 20, 3, 10));
    expect(one.baselines[1]! - one.baselines[0]!).toBeCloseTo(lineAdvance(face, 20, 10));
    // a 20-point line over a 10-point line: 20 · 1.0 ascender, then 20 · 0.3 + 10 · 1.0 down to the next baseline
    const mixed = lineBaselines(face, 20, [20, 10], 0);
    expect(mixed.baselines).toEqual([20, 36]);
    expect(mixed.height).toBeCloseTo(39);
    // placed: the block centred, its first baseline below the first line's ascender
    expect(firstBaseline(face, 20, 2, 100, 512, 0, undefined, { height: mixed.height, first: 20 })).toBeCloseTo((100 - 39) / 2 + 20);
  });

  test("wrapping at spaces and after hyphens within the width; a word longer than the width breaks between characters; line breaks kept", () => {
    expect(wrapLines("SEND BRAWLS INVITE", true, 120, width)).toEqual(["SEND BRAWLS", "INVITE"]);
    expect(wrapLines("SEND BRAWLS INVITE", true, 180, width)).toEqual(["SEND BRAWLS INVITE"]);
    expect(wrapLines("AVERYLONGWORD X", true, 50, width)).toEqual(["AVERY", "LONGW", "ORD X"]);
    expect(wrapLines("99405acf-815a-4e0c", true, 100, width)).toEqual(["99405acf-", "815a-4e0c"]);
    expect(wrapLines("RE-ROLL", true, 100, width)).toEqual(["RE-ROLL"]);
    expect(wrapLines("A B\nC", false, 10, width)).toEqual(["A B", "C"]);
  });

  test("without breaking words (auto size's try: a word too long means a smaller size), a word longer than the width stands alone", () => {
    expect(wrapLines("AVERYLONGWORD X", true, 50, width, false)).toEqual(["AVERYLONGWORD", "X"]);
  });

  test("a block's height: the first line's ascender to the last line's descender, lines a line height (+ spacing) apart", () => {
    // size 20: line 26, ascender 20, descender −6
    expect(lineAdvance(face, 20, 0)).toBe(26);
    expect(lineAdvance(face, 20, 10)).toBe(28); // line spacing in hundredths of an em
    expect(blockHeight(face, 20, 1, 0)).toBe(26); // 20 + 6
    expect(blockHeight(face, 20, 3, 0)).toBe(26 + 2 * 26);
    expect(blockHeight(face, 20, 0, 0)).toBe(0);
  });
});

describe("vertical alignment: where the first baseline lies below the box's top", () => {
  // a 100 high box, two lines at size 20: block 52 high
  const at = (valign: number) => firstBaseline(face, 20, 2, 100, valign, 0);
  test("top: the ascender at the top", () => expect(at(256)).toBe(20));
  test("bottom: the last descender at the bottom", () => expect(at(1024)).toBe(100 - 52 + 20));
  test("middle: the ascender-to-descender block centred", () => expect(at(512)).toBe((100 - 52) / 2 + 20));
  test("baseline: the first baseline at the middle", () => expect(at(2048)).toBe(50));
  test("capline: the cap height centred on the middle", () => expect(at(8192)).toBe(50 + 14 / 2));
  test("baseline and capline centre on the whole rect, the top and bottom margins left out; the others place in the margins' box", () => {
    // a 100 high box inside margins top 30, bottom 10: the rect is 140 high, its middle 70 below the rect's top = 40 below the box's
    const m = { top: 30, bottom: 10 };
    expect(firstBaseline(face, 20, 2, 100, 2048, 0, m)).toBe(40);
    expect(firstBaseline(face, 20, 2, 100, 8192, 0, m)).toBe(40 + 7);
    expect(firstBaseline(face, 20, 2, 100, 256, 0, m)).toBe(20);
  });
});

describe("overflow", () => {
  const lines = ["ONE TWO", "THREE", "FOUR FIVE"];
  // size 20: each line 26 apart, block for n lines 26n; a 60 high box holds 2 lines
  test("overflow (0) and masking (2) keep every line", () => {
    expect(overflowLines(lines, face, 20, 0, { w: 70, h: 60 }, 0, width)).toEqual(lines);
    expect(overflowLines(lines, face, 20, 0, { w: 70, h: 60 }, 2, width)).toEqual(lines);
  });
  test("truncate (3) drops the lines past the box", () => expect(overflowLines(lines, face, 20, 0, { w: 70, h: 60 }, 3, width)).toEqual(["ONE TWO", "THREE"]));
  test("page (5) shows the first page: the lines up to the first that does not fit (one at least)", () => {
    expect(overflowLines(lines, face, 20, 0, { w: 70, h: 60 }, 5, width)).toEqual(["ONE TWO", "THREE"]);
    expect(overflowLines(lines, face, 20, 0, { w: 70, h: 10 }, 5, width)).toEqual(["ONE TWO"]);
  });
  test("ellipsis (1) ends the last line that fits with …, shortened to the width", () => {
    expect(overflowLines(lines, face, 20, 0, { w: 70, h: 60 }, 1, width)).toEqual(["ONE TWO", "THREE…"]);
    expect(overflowLines(["ABCDEFGHIJ"], face, 20, 0, { w: 50, h: 60 }, 1, width)).toEqual(["ABCD…"]);
  });
  test("ellipsis: the text ends at the first line too wide for the box, the lines after it hidden", () => {
    expect(overflowLines(["ABC", "ABCDEFGHIJ", "AB"], face, 20, 0, { w: 50, h: 200 }, 1, width)).toEqual(["ABC", "ABCD…"]);
  });
});

describe("auto size", () => {
  test("the largest size in [min, max] that fits, on a 0.05 point grid, else the minimum", () => {
    expect(autoSize((s) => s <= 30, 15, 45)).toBe(30);
    expect(autoSize((s) => s <= 30.07, 15, 45)).toBe(30.05);
    expect(autoSize(() => true, 15, 45)).toBe(45);
    expect(autoSize(() => false, 15, 45)).toBe(15);
  });

  test("SEND BRAWLS INVITE in a 77 high, 270 wide label (15–45): one line, not two", () => {
    const text = "SEND BRAWLS INVITE";
    const widthAt = (s: number) => (str: string) => (str.length * s) / 2; // half an em per character
    const fits = (f: FontFace) => (s: number) => {
      const l = wrapLines(text, true, 270, widthAt(s));
      return Math.max(...l.map(widthAt(s))) <= 270 && blockHeight(f, s, l.length, 0) <= 77;
    };
    const game: FontFace = { line: 1.329, ascent: 1.039, descent: -0.26, cap: 0.763 }; // the game's label font
    const s = autoSize(fits(game), 15, 45);
    expect(wrapLines(text, true, 270, widthAt(s))).toHaveLength(1);
    // with the old fixed 1.2 em blocks two lines fitted at a larger size
    const old = autoSize(fits({ ...DEFAULT_FACE }), 15, 45);
    expect(wrapLines(text, true, 270, widthAt(old))).toHaveLength(2);
  });
});

describe("widths from the font asset's glyph advances", () => {
  // advances in ems: A 0.8, B 0.6, space 0.3; other characters come from the fallback (the drawing font)
  const withAdv: FontFace = { ...face, advances: { 65: 0.8, 66: 0.6, 32: 0.3 } };
  const fallback = (s: string) => s.length * 7;
  test("a line's width is the sum of its characters' advances at the size, plus the character spacing between them", () => {
    expect(faceWidth(withAdv, 10, 0, fallback)("AB A")).toBeCloseTo(8 + 6 + 3 + 8);
    // spacing 10: a tenth of an em after each character but the last
    expect(faceWidth(withAdv, 10, 10, fallback)("AB")).toBeCloseTo(8 + 6 + 1);
  });
  test("word spacing (hundredths of an em) is added to each space", () => {
    expect(faceWidth(withAdv, 10, 0, fallback, -20)("A B A")).toBeCloseTo(8 + 1 + 6 + 1 + 8); // A, space 3 − 2, B, space 3 − 2, A
    expect(faceWidth(face, 10, 0, fallback, -20)("A B")).toBe(21 - 2); // the drawing font measures, the space still narrowed
  });
  test("characters the asset lacks are measured by the fallback; without advances the fallback measures all", () => {
    expect(faceWidth(withAdv, 10, 0, fallback)("AZ")).toBeCloseTo(8 + 7);
    expect(faceWidth(face, 10, 0, fallback)("AZ")).toBe(14);
  });
  test("wrapping follows the asset's widths (a narrower drawing font would keep more words on a line)", () => {
    const w = faceWidth(withAdv, 10, 0, fallback);
    // "AB AB AB": 14 + 3 + 14 + 3 + 14 = 48
    expect(wrapLines("AB AB AB", true, 40, w)).toEqual(["AB AB", "AB"]);
  });
});

describe("a font asset's face", () => {
  test("its metrics over its point size, its characters' advances from their glyphs", () => {
    const asset = {
      m_FaceInfo: { m_PointSize: 100, m_Scale: 1, m_LineHeight: 130, m_AscentLine: 100, m_DescentLine: -30, m_CapLine: 70 },
      m_GlyphTable: [{ m_Index: 5, m_Scale: 1, m_Metrics: { m_HorizontalAdvance: 80 } }],
      m_CharacterTable: [{ m_Unicode: 65, m_GlyphIndex: 5, m_Scale: 1 }],
    };
    expect(readFace(asset)).toEqual({ line: 1.3, ascent: 1, descent: -0.3, cap: 0.7, advances: { 65: 0.8 } });
    expect(readFace({ m_FaceInfo: { m_PointSize: 0 } })).toBeNull();
  });
});
