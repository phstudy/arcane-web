import { describe, expect, test } from "vitest";
import { lengthOf, linePositions, richRuns, sizeOf, tagColor, tagLength } from "../../src/ui/rich-text";

const RED = [1, 0, 0, 1];
const GREEN = [0, 1, 0, 1];

describe("colour tags (TextMesh Pro's rules)", () => {
  test("#RGB, #RGBA, #RRGGBB, #RRGGBBAA, the names, quoted or not; anything else is no colour", () => {
    expect(tagColor("#F00")).toEqual(RED);
    expect(tagColor("#0F08")).toEqual([0, 1, 0, 0x88 / 255]);
    expect(tagColor("#8beb77")).toEqual([0x8b / 255, 0xeb / 255, 0x77 / 255, 1]);
    expect(tagColor("#FF000080")).toEqual([1, 0, 0, 0x80 / 255]);
    expect(tagColor('"red"')).toEqual(RED);
    expect(tagColor("Yellow")).toEqual([1, 235 / 255, 4 / 255, 1]);
    expect(tagColor("orange")).toEqual([1, 128 / 255, 0, 1]);
    expect(tagColor("#12345")).toBeNull();
    expect(tagColor("teal")).toBeNull();
  });

  test("runs: a tag colours what follows until its </color>; tags nest; the short form <#…>; <br> breaks; other tags drop", () => {
    expect(richRuns("a<color=#FF0000>b<#00FF00>c</color>d</color>e")).toEqual([
      { text: "a", color: null },
      { text: "b", color: RED },
      { text: "c", color: GREEN },
      { text: "d", color: RED },
      { text: "e", color: null },
    ]);
    expect(richRuns("<color=#8BEB77>• LEVEL 5<br>x</color><b>y</b>")).toEqual([
      { text: "• LEVEL 5\nx", color: [0x8b / 255, 0xeb / 255, 0x77 / 255, 1] },
      { text: "y", color: null, style: { bold: true } },
    ]);
    // an unclosed tag colours to the end; a stray </color> and an unreadable colour change nothing
    expect(richRuns("</color>a<color=nope>b<color=red>c")).toEqual([
      { text: "ab", color: null },
      { text: "c", color: RED },
    ]);
    // the case style per run (what is drawn)
    expect(richRuns("a<color=red>b</color>", (s) => s.toUpperCase())).toEqual([
      { text: "A", color: null },
      { text: "B", color: RED },
    ]);
  });

  test("each laid-out line's place in the text", () => {
    const runs = richRuns("No Clubs Found<br><size=70%><color=#FE9B7A>SEARCH for a Club");
    expect(linePositions(runs, ["No Clubs Found", "SEARCH for a", "Club"])).toEqual([0, 15, 28]);
  });
});

describe("noparse", () => {
  test("keeps the tags it holds as text, the colour before it applies", () => {
    expect(richRuns("<color=#00FFCE>[amy] <color=#CFABFF><noparse><color=red>hi</noparse>")).toEqual([
      { text: "[amy] ", color: [0, 1, 206 / 255, 1] },
      { text: "<color=red>hi", color: [207 / 255, 171 / 255, 1, 1] },
    ]);
  });
  test("an unclosed noparse keeps the rest", () => {
    expect(richRuns("a<noparse><b>").map((r) => r.text).join("")).toBe("a<b>");
  });
});

describe("size tags (TextMesh Pro's rules)", () => {
  test("a percentage, em, plus or minus and plain size; </size> goes back to the size before; a run keeps the size it is in", () => {
    expect(richRuns("<size=75%><color=#FF6FBB>No Attachments")).toEqual([{ text: "No Attachments", color: [1, 0x6f / 255, 0xbb / 255, 1], size: { mul: 0.75, add: 0 } }]);
    expect(richRuns("a<size=60>b<size=+5>c</size>d</size>e")).toEqual([
      { text: "a", color: null },
      { text: "b", color: null, size: { mul: 0, add: 60 } },
      { text: "c", color: null, size: { mul: 1, add: 5 } },
      { text: "d", color: null, size: { mul: 0, add: 60 } },
      { text: "e", color: null },
    ]);
    expect(richRuns("<size=1.5em>x<size=-2>y<size=nope>z")).toEqual([
      { text: "x", color: null, size: { mul: 1.5, add: 0 } },
      { text: "yz", color: null, size: { mul: 1, add: -2 } },
    ]);
    // the same size given again keeps one run
    expect(richRuns("<size=150%>60 <size=150%>Seconds").length).toBe(1);
  });

  test("a label's size in a run: of the label's own size (an auto size's fitted one), or as the tag says", () => {
    expect(sizeOf(undefined, 40)).toBe(40);
    expect(sizeOf({ mul: 0.75, add: 0 }, 40)).toBe(30);
    expect(sizeOf({ mul: 0, add: 60 }, 40)).toBe(60);
    expect(sizeOf({ mul: 1, add: -5 }, 40)).toBe(35);
  });
});

test("style tags: <b> <i> <u> <s> over what they enclose (counted, so nested ones close in order), <align> over its lines, <link> marks its characters (id, number)", () => {
  expect(richRuns("a<b>b<i>c</b>d</i><link=\"x\">e</link><u><s>f</s></u><align=center>g</align>")).toEqual([
    { text: "a", color: null },
    { text: "b", color: null, style: { bold: true } },
    { text: "c", color: null, style: { bold: true, italic: true } },
    { text: "d", color: null, style: { italic: true } },
    { text: "e", color: null, style: { link: { id: "x", index: 0 } } },
    { text: "f", color: null, style: { underline: true, strike: true } },
    { text: "g", color: null, style: { align: "center" } },
  ]);
});

test("value tags hold until their closing tag (the one before comes back): alpha, mark, sup / sub, spacing, monospace, raise; case tags change the text", () => {
  expect(richRuns("<alpha=#80>a<mark=#FFFF0080>b</mark></alpha><sup>c</sup><sub>d</sub><cspace=0.5em>e</cspace><mspace=20>f</mspace><voffset=10%>g</voffset>")).toEqual([
    { text: "a", color: null, style: { alpha: 128 / 255 } },
    { text: "b", color: null, style: { alpha: 128 / 255, mark: [1, 1, 0, 128 / 255] } },
    { text: "c", color: null, style: { script: "sup" } },
    { text: "d", color: null, style: { script: "sub" } },
    { text: "e", color: null, style: { cspace: { v: 0.5, unit: "em" } } },
    { text: "f", color: null, style: { mspace: { v: 20, unit: "px" } } },
    { text: "g", color: null, style: { voffset: { v: 10, unit: "%" } } },
  ]);
  expect(richRuns("<uppercase>ab</uppercase><lowercase>CD</lowercase><smallcaps>Ef</smallcaps>")).toEqual([
    { text: "ABcdE", color: null },
    { text: "F", color: null, size: { mul: 0.8, add: 0 } },
  ]);
  expect(lengthOf({ v: 0.5, unit: "em" }, 40)).toBe(20);
  expect(lengthOf(tagLength("50%")!, 40)).toBe(20);
  expect(lengthOf(tagLength("12")!, 40)).toBe(12);
});

test("layout tags: pen moves as marks, the lines' room and breaks on the runs; named assets resolved or kept as text", async () => {
  const { MARK, richRuns } = await import("../../src/ui/rich-text");
  const runs = richRuns("a<space=1em>b<pos=50%><indent=10%>c</indent><margin left=5 right=2em>d</margin><width=40>e</width><line-height=120%>f</line-height><nobr>g h</nobr><rotate=45>i</rotate>");
  const marks = runs.filter((r) => r.text === MARK).map((r) => r.style!.move);
  expect(marks).toEqual([
    { kind: "space", by: { v: 1, unit: "em" } },
    { kind: "pos", by: { v: 50, unit: "%" } },
    { kind: "indent", by: { v: 10, unit: "%" } },
  ]);
  const of = (ch: string) => runs.find((r) => r.text.includes(ch))!.style ?? {};
  expect(of("c").indent).toEqual({ v: 10, unit: "%" });
  expect(of("d")).toMatchObject({ marginLeft: { v: 5, unit: "px" }, marginRight: { v: 2, unit: "em" } });
  expect(of("e").marginLeft).toBeUndefined();
  expect(of("e").width).toEqual({ v: 40, unit: "px" });
  expect(of("f").lineHeight).toEqual({ v: 120, unit: "%" });
  expect(of("g").nobr).toBe(true);
  expect(of("i").rotate).toBe(45);
  expect(of("i").nobr).toBeUndefined();
  // a font, material or gradient TMP cannot find, and a style it does not know, are drawn as text
  const text = (s: string, assets = {}) => richRuns(s, undefined, assets).map((r) => r.text).join("");
  expect(text('<font="Nope SDF">x</font> <material=M>y <gradient=G>z <style=S>w</style>')).toBe('<font="Nope SDF">x <material=M>y <gradient=G>z <style=S>w');
  const red: [number, number, number, number] = [1, 0, 0, 1];
  const assets = { font: (n: string) => n === "Other SDF", material: (n: string) => n === "Glow", gradient: (n: string) => (n === "Fire" ? ([red, red, red, red] as const) : null), style: (n: string) => (n === "H1" ? { open: "<b><size=150%>", close: "</size></b>" } : null) };
  const styled = richRuns('<font="Other SDF"><material=Glow>x</material></font><gradient=Fire tint=1>y</gradient><style=H1>z</style>w', undefined, assets);
  expect(styled.map((r) => r.text).join("")).toBe("xyzw");
  expect(styled[0]!.style).toMatchObject({ font: "Other SDF", material: "Glow" });
  expect(styled[1]!.style!.gradient).toEqual({ colors: [red, red, red, red], tint: true });
  expect(styled[2]).toMatchObject({ text: "z", size: { mul: 1.5, add: 0 }, style: { bold: true } });
  expect(styled[3]!.size).toBeUndefined();
});

test("a name TMP does not know is no tag: it is drawn as text; known tags it does not draw are dropped", async () => {
  const { richRuns } = await import("../../src/ui/rich-text");
  const text = (s: string) => richRuns(s).map((r) => r.text).join("");
  expect(text("EXPIRES <MM DD> <00:00> PT")).toBe("EXPIRES <MM DD> <00:00> PT");
  expect(text("<Raid Type> Raid has started!")).toBe("<Raid Type> Raid has started!");
  expect(text("OUTFIT<link=a>x</link><scale=2>y</scale>")).toBe("OUTFITxy");
  // a sprite tag with no sprite asset to find it in is no valid tag: TMP draws it as text
  expect(text("<sprite=1>OUTFIT")).toBe("<sprite=1>OUTFIT");
});

test("a legacy text reads uGUI's rich text: b, i, size, color paired with their closing tags; anything else is text", async () => {
  const { legacyRuns } = await import("../../src/ui/rich-text");
  expect(legacyRuns("a<b>b</b><i>c</i><size=20>d</size><color=orange>e</color><color=#00ff0080>f</color>")).toEqual([
    { text: "a", color: null },
    { text: "b", color: null, style: { bold: true } },
    { text: "c", color: null, style: { italic: true } },
    { text: "d", color: null, size: { mul: 0, add: 20 } },
    { text: "e", color: [1, 165 / 255, 0, 1] },
    { text: "f", color: [0, 1, 0, 128 / 255] },
  ]);
  const text = (s: string) => legacyRuns(s).map((r) => r.text).join("");
  // TMP's tags and unknown names are text; an unclosed or unopened tag is text; a quad draws nothing
  expect(text("one<br>two <u>x</u>")).toBe("one<br>two <u>x</u>");
  expect(text("<b>open and </i>close")).toBe("<b>open and </i>close");
  expect(text("a<quad material=1 size=20 x=0 y=0 width=1 height=1>b")).toBe("ab");
  expect(text("<color=nope>x</color>")).toBe("<color=nope>x</color>");
});

test("<scale> stretches sideways until its closing tag, sharing one effect with <rotate>; <font-weight> picks a weight; <page> ends a paged label's first page", async () => {
  const { richRuns } = await import("../../src/ui/rich-text");
  const runs = richRuns("a<scale=1.5>b<rotate=10>c</rotate>d</scale>e<font-weight=700>f<font-weight=250>g</font-weight>h</font-weight>i");
  const of = (ch: string) => runs.find((r) => r.text.includes(ch))!.style ?? {};
  expect(of("b").scaleX).toBe(1.5);
  // the later of the two replaces the other; either closing tag ends both
  expect([of("c").scaleX, of("c").rotate]).toEqual([undefined, 10]);
  expect([of("d").scaleX, of("d").rotate]).toEqual([undefined, undefined]);
  expect(of("f").weight).toBe(700);
  // a weight that is not a named one keeps the one before
  expect(of("g").weight).toBe(700);
  expect(of("h").weight).toBe(700);
  expect(of("i").weight).toBeUndefined();
  const text = (s: string, paged: boolean) => richRuns(s, undefined, { paged }).map((r) => r.text).join("");
  expect(text("one<page>two", true)).toBe("one");
  expect(text("one<page>two", false)).toBe("onetwo");
});
