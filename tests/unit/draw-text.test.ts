import { expect, test } from "vitest";
import { clearTextCache, shownText, textCacheSize, textMeasurer } from "../../src/ui/draw";
import type { UiText } from "../../src/ui/tree";

test("a text's line break tags break the line; other tags are dropped; the case is as written unless the style sets one", () => {
  expect(shownText({ text: "LEAVE<br>CLUB", style: 0 })).toBe("LEAVE\nCLUB");
  expect(shownText({ text: "a<BR/>b <color=#FFC400>c</color>", style: 0 })).toBe("a\nb c");
  // the font assets hold lower case glyphs and draw them (a member's role shows as "Leader")
  expect(shownText({ text: "Leader", style: 0 })).toBe("Leader");
  expect(shownText({ text: "Leave<br>club", style: 16 })).toBe("LEAVE\nCLUB");
  expect(shownText({ text: "Leave", style: 8 })).toBe("leave");
});

test("a label measured again (the next draw) is answered from the text cache; changed text, width or fonts measure again", () => {
  clearTextCache();
  // no font loaded: the default face (each character half an em wide)
  const label = { type: "Label", enabled: true, kind: "Text", text: "hello brave new world", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: true, margin: [0, 0, 0, 0] } as UiText;
  const measure = textMeasurer();
  const first = measure(label, 60);
  const made = textCacheSize();
  expect(made).toBeGreaterThan(0);
  expect(measure(label, 60)).toEqual(first);
  expect(textCacheSize()).toBe(made);
  expect(measure(label, 200).h).toBeLessThan(first.h); // wider: fewer lines, measured
  expect(textCacheSize()).toBeGreaterThan(made);
  expect(measure({ ...label, text: "other" }, 60).w).toBe(25);
  clearTextCache(); // the fonts loaded: everything is measured again
  expect(textCacheSize()).toBe(0);
  expect(measure(label, 60)).toEqual(first);
});

test("an auto-sized label's preferred size is its size at the largest of its range (a layout gives it that room); a legacy best-fit text's is at its own size", () => {
  clearTextCache();
  // no font loaded: the default face draws each character half an em wide
  const label = { type: "Label", enabled: true, kind: "Text", text: "SELECT AN", font: null, material: null, size: 26, autoSize: true, sizeMin: 12, sizeMax: 44, color: [1, 1, 1, 1], halign: 4, valign: 512, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] } as UiText;
  const measure = textMeasurer();
  expect(measure(label, Infinity).w).toBe(9 * 22);
  expect(measure({ ...label, autoSize: false }, Infinity).w).toBe(9 * 13);
  expect(measure({ ...label, legacy: true }, Infinity).w).toBe(9 * 13);
  expect(measure(label, Infinity).h).toBeGreaterThan(measure({ ...label, autoSize: false }, Infinity).h);
});

test("a size tag over the whole text sizes the label (the inbox's No Attachments at 75%); mixed sizes each at their own", () => {
  clearTextCache();
  const label = { type: "Label", enabled: true, kind: "Text", text: "<size=75%><color=#FF6FBB>No Attachments", font: null, material: null, size: 40, autoSize: false, sizeMin: 18, sizeMax: 72, color: [1, 1, 1, 1], halign: 1, valign: 512, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] } as UiText;
  const measure = textMeasurer();
  expect(measure(label, Infinity).w).toBe(14 * 15);
  expect(measure({ ...label, text: "<size=50%>ab</size><br>" }, Infinity).w).toBe(2 * 10);
  // mixed sizes: each run at its size; the line as high as its largest characters
  expect(measure({ ...label, text: "<size=50%>ab</size>cd" }, Infinity).w).toBe(2 * 10 + 2 * 20);
  const two = measure({ ...label, text: "ab<br><size=50%>cd" }, Infinity);
  expect(two.w).toBe(2 * 20);
  // 40 · 0.9 to the first baseline, 40 · 0.3 + 20 · 0.9 to the next, 20 · 0.3 below it
  expect(two.h).toBeCloseTo(36 + 30 + 6);
  // wrapping measures each run at its size: the small run fits after the large word
  const wrapped = { ...label, wrap: true, text: "abcd <size=50%>efgh ijkl" };
  expect(measure(wrapped, 150).w).toBe(4 * 20 + 20 + 4 * 10); // "abcd efgh" / "ijkl" (at the label's size: three lines)
  expect(measure(wrapped, 190)).toMatchObject({ w: 190 });
});

test("TMP's layout tags move the pen and narrow the lines in the wrap measurement: cspace, mspace, space, pos, indent, nobr, margin, width, line-height", () => {
  clearTextCache();
  // no font loaded: the default face, each character half an em (5 units at size 10) wide
  const label = { type: "Label", enabled: true, kind: "Text", text: "", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: true, margin: [0, 0, 0, 0] } as UiText;
  const measure = textMeasurer();
  const two = measure({ ...label, text: "a<br>b" }, 100).h;
  const one = measure({ ...label, text: "a" }, 100).h;
  // the character spacing counts when wrapping: "aaaa bb cc" would fit 60 plain, "cc" wraps with 1 em after each
  expect(measure({ ...label, text: "aaaa bb cc" }, 60)).toEqual({ w: 50, h: one });
  expect(measure({ ...label, text: "aaaa <cspace=1em>bb cc</cspace>" }, 60)).toEqual({ w: 45, h: two });
  expect(measure({ ...label, text: "<mspace=1em>ab</mspace>c" }, 100).w).toBe(25);
  expect(measure({ ...label, text: "a<space=2em>b" }, 100).w).toBe(30);
  expect(measure({ ...label, text: "a<pos=50%>b" }, 100).w).toBe(55);
  // an indent starts the lines after it there too
  expect(measure({ ...label, text: "<indent=10>aaaa aaaa" }, 50)).toEqual({ w: 30, h: two });
  // no break inside <nobr>: "bb cc" moves down whole
  expect(measure({ ...label, text: "aaa bb cc" }, 40)).toEqual({ w: 30, h: two });
  expect(measure({ ...label, text: "aaa <nobr>bb cc</nobr>" }, 40)).toEqual({ w: 25, h: two });
  // margins and a width tag narrow the lines
  expect(measure({ ...label, text: "aaaa aaaa" }, 50).h).toBe(one);
  expect(measure({ ...label, text: "<margin=10>aaaa aaaa" }, 50)).toEqual({ w: 20, h: two });
  expect(measure({ ...label, text: "<width=30>aaaa aaaa" }, 50)).toEqual({ w: 20, h: two });
  // a line height set by a tag: the next baseline that far below (0.9 em above the first, 0.3 em below the last)
  expect(measure({ ...label, text: "a<line-height=50><br>b" }, 100).h).toBeCloseTo(9 + 50 + 3);
});

test("a legacy text reads uGUI's rich text (or none when its rich text is off); a TMP label reads TMP's", () => {
  expect(shownText({ text: "a<br>b<b>c</b>", style: 0, legacy: true })).toBe("a<br>bc");
  expect(shownText({ text: "a<br>b<b>c</b>", style: 0, legacy: true, plainText: true })).toBe("a<br>b<b>c</b>");
  expect(shownText({ text: "a<br>b<b>c</b>", style: 0 })).toBe("a\nbc");
});
