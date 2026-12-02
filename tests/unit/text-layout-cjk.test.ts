// TextMesh Pro's East Asian line breaking: any CJK character may end a line, except a leading character (an opening
// bracket) and one before a following character (a closing bracket, a full stop); Hangul wraps at spaces under the
// modern Hangul rules; Latin text still wraps at spaces.
import { describe, expect, test } from "vitest";
import { breakingCharacters, wrapLines, type LineBreaking } from "../../src/ui/text-layout";

const rules: LineBreaking = { leading: breakingCharacters("(「"), following: breakingCharacters(")」。、"), modernHangul: true };
/** one unit per character */
const width = (s: string) => s.length;

describe("East Asian line breaking", () => {
  test("between CJK characters, not after a leading one nor before a following one", () => {
    expect(wrapLines("漢字漢字漢字", true, 4, width, true, {}, rules)).toEqual(["漢字漢字", "漢字"]);
    // 。 may not start a line: 字。 moves on together
    expect(wrapLines("漢字漢字。漢", true, 4, width, true, {}, rules)).toEqual(["漢字漢", "字。漢"]);
    // 「 may not end a line: it moves on with what it leads
    expect(wrapLines("漢字漢「字」", true, 4, width, true, {}, rules)).toEqual(["漢字漢", "「字」"]);
  });

  test("Hangul by words under the modern rules, by characters under the old; Latin by spaces", () => {
    expect(wrapLines("한국어 문장", true, 4, width, true, {}, rules)).toEqual(["한국어", "문장"]);
    expect(wrapLines("한국어문장", true, 4, width, false, {}, { ...rules, modernHangul: false })).toEqual(["한국어문", "장"]);
    expect(wrapLines("ab cd ef", true, 5, width, true, {}, rules)).toEqual(["ab cd", "ef"]);
  });

  test("measuring (preferred size) also breaks after the first other character after an East Asian one; drawing does not", () => {
    // 漢 then "ab": drawing breaks only after 漢; measuring also after a
    expect(wrapLines("漢abc", true, 3, width, false, {}, rules, "mesh")).toEqual(["漢", "abc"]);
    expect(wrapLines("漢abc", true, 2, width, false, {}, rules, "preferred")).toEqual(["漢a", "bc"]);
    // a leading character: drawing breaks after it only as a line's first character
    expect(wrapLines("「漢", true, 1, width, false, {}, rules, "mesh")).toEqual(["「", "漢"]);
  });
});
