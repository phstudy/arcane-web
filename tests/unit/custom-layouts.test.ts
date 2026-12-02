import { describe, expect, test } from "vitest";
import { layoutTree, type LaidOut, type MeasureText } from "../../src/ui/layout";
import { UpwardScroll } from "../../src/ui/scroll";
import { UiNode, type RectData, type UiComponent, type V2 } from "../../src/ui/tree";

// The chat feed's own layout on hand-built trees shaped like the chat view's: a feed of message items, each a bubble,
// an avatar and a content holding sender, time and message labels. Text is measured as 10 units per character, 20 per
// line, wrapping at whole characters.

const v = (x: number, y: number): V2 => ({ x, y });
const rt = (p: Partial<RectData> = {}): RectData => ({ anchorMin: v(0, 0), anchorMax: v(0, 0), pivot: v(0, 0), anchoredPosition: v(0, 0), sizeDelta: v(100, 100), ...p });
const base = { enabled: true };
const canvas: UiComponent = { ...base, type: "Canvas", kind: "Canvas", sortingOrder: 0, overrideSorting: false };
const other = (type: string, extra: Record<string, unknown> = {}): UiComponent => ({ ...base, type, kind: "Other", ...extra }) as UiComponent;
const label = (text: string, margin: [number, number, number, number] = [0, 0, 0, 0], wrap = true): UiComponent => ({
  ...base,
  type: "Label",
  kind: "Text",
  text,
  font: null,
  material: null,
  size: 10,
  autoSize: false,
  sizeMin: 10,
  sizeMax: 10,
  color: [1, 1, 1, 1],
  halign: 1,
  valign: 256,
  style: 0,
  spacing: 0,
  lineSpacing: 0,
  wrap,
  margin,
});
const node = (name: string, rect: RectData | null, components: UiComponent[] = [], children: UiNode[] = [], active = true) => new UiNode({ name, active, rect, components, children });
const measure: MeasureText = (t, maxWidth) => {
  const chars = t.text.length;
  if (!Number.isFinite(maxWidth)) return { w: chars * 10, h: 20 };
  const perLine = Math.max(1, Math.floor(maxWidth / 10));
  const lines = Math.ceil(chars / perLine) || 1;
  return { w: Math.min(chars, perLine) * 10, h: lines * 20 };
};

/** a message item 1000 wide: avatar 100 wide on the right (outgoing), left (incoming) or none (system) */
function item(name: string, text: string, style: "outgoing" | "incoming" | "system", sender = "amy") {
  const side = style === "incoming" ? 0 : 1;
  return node(name, rt({ sizeDelta: v(1000, 50) }), [other("ChatMessageListItem")], [
    node("Bubble", rt({ sizeDelta: v(300, 50) })),
    node("PlayerAvatar", rt({ anchorMin: v(side, 0), anchorMax: v(side, 0), pivot: v(side, 0), sizeDelta: v(100, 100) }), [], [], style !== "system"),
    node("Content", rt({ sizeDelta: v(300, 50) }), [], [
      node("Sender", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), sizeDelta: v(200, 30) }), [label(sender, [5, 4, 5, 2], false)]),
      node("Timestamp", rt({ anchorMin: v(1, 1), anchorMax: v(1, 1), pivot: v(1, 1), sizeDelta: v(100, 30) }), [label("3:05 AM", [5, 0, 5, 0], false)]),
      node("Message", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), anchoredPosition: v(0, -30), sizeDelta: v(100, 40) }), [label(text, [10, 5, 10, 5])]),
    ]),
  ]);
}
/** a 1200 × 600 viewport whose feed is anchored and pivoted at its bottom right */
function feedView(items: UiNode[], spacing = 10) {
  const feed = node("Feed", rt({ anchorMin: v(1, 0), anchorMax: v(1, 0), pivot: v(1, 0), sizeDelta: v(50, 0) }), [other("ChatFeedLayoutGroup", { padding: { left: 0, right: 0, top: 4, bottom: 6 }, numberRefs: { _spacing: spacing } })], items);
  const viewport = node("Viewport", rt({ sizeDelta: v(1200, 600) }), [], [feed]);
  return node("Canvas", rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), sizeDelta: v(0, 0) }), [canvas], [viewport]);
}
function rectOf(out: LaidOut[], name: string, nth = 0) {
  const r = out.filter((o) => o.node.name === name)[nth]?.rect;
  if (!r) throw new Error(`${name} not laid out`);
  const n = (x: number) => +x.toFixed(3) || 0;
  return { x: n(r.x), y: n(r.y), w: n(r.w), h: n(r.h) };
}
const lay = (root: UiNode) => layoutTree({ root }, { w: 1200, h: 600 }, measure);

describe("the chat feed's own layout", () => {
  test("a short message: its bubble as wide as sender and time, as high as the sender line and the message", () => {
    const out = lay(feedView([item("a", "hi", "outgoing")]));
    // the message asks for its text and margins rounded up (2 chars: 20 + 20 → 40.01 wide, 20 + 10 → 30.01 high), and
    // the item adds the margins once more: 60.01 × 40.01
    expect(rectOf(out, "Message")).toMatchObject({ w: 60.01, h: 40.01 });
    // sender 3 chars (30) + its right margin (5) + time 7 chars (70) + its left margin (5) = 110 > the message's 60.01;
    // sender line 30 + its top and bottom margins (4 + 2) + the message
    expect(rectOf(out, "Bubble")).toMatchObject({ w: 110, h: 76.01 }) // 30 + 6 + 40.01;
  });

  test("a long message wraps at the item's width less the avatar and the label's margins; the bubble grows with it", () => {
    const out = lay(feedView([item("a", "x".repeat(150), "incoming")]));
    // content 1000 - 100 = 900; message wrapped at 880: 88 chars a line, 2 lines; its width at most 880 (+ margins), its
    // height 2 lines and margins rounded up (50.01) and the margins again
    expect(rectOf(out, "Message")).toMatchObject({ w: 900, h: 60.01 });
    expect(rectOf(out, "Bubble")).toMatchObject({ w: 900, h: 96.01 }) // 30 + 6 + 60.01;
  });

  test("outgoing bubbles end at the avatar on the right, incoming ones start after the avatar on the left, system lines span", () => {
    const out = lay(feedView([item("out", "hi", "outgoing"), item("in", "hi", "incoming"), item("sys", "joined", "system", "")]));
    // the feed is the viewport's width; an outgoing item's right edge at the feed's right edge
    expect(rectOf(out, "out")).toMatchObject({ x: 200, w: 1000 });
    expect(rectOf(out, "Bubble", 0)).toMatchObject({ x: 200 + 1000 - 100 - 110, w: 110 });
    expect(rectOf(out, "in")).toMatchObject({ x: 0, w: 1000 });
    expect(rectOf(out, "Bubble", 1)).toMatchObject({ x: 100 });
    expect(rectOf(out, "sys")).toMatchObject({ x: 100, w: 1000 });
    expect(rectOf(out, "Bubble", 2)).toMatchObject({ x: 100, w: 1000 });
  });

  test("items stack from the feed's bottom up, spacing apart, in their order; the feed is as high as they are", () => {
    const out = lay(feedView([item("first", "hi", "outgoing"), item("second", "x".repeat(150), "incoming")]));
    const first = rectOf(out, "first");
    const second = rectOf(out, "second");
    // the viewport's bottom at y 600: padding 6, then the first item (76.01 high), 10 apart, the second (96.01 high)
    expect(first).toMatchObject({ y: 517.99, h: 76.01 });
    expect(second).toMatchObject({ y: 517.99 - 10 - 96.01, h: 96.01 });
    expect(rectOf(out, "Feed")).toMatchObject({ y: 600 - (6 + 76.01 + 10 + 96.01 + 4), w: 1200, h: 6 + 76.01 + 10 + 96.01 + 4 });
  });
});

describe("the feed read upwards", () => {
  test("at rest the newest item stands at the bottom; scrolling brings older ones down, as far as the top item", () => {
    // 12 items 76.01 high, 10 apart: 6 + 12 × 76.01 + 11 × 10 + 4 = 1032.12 high in a 600 high viewport
    const root = feedView(Array.from({ length: 12 }, (_, i) => item(`m${i}`, "hi", "outgoing")));
    const viewport = root.children[0]!;
    const feed = viewport.children[0]!;
    const scroll = new UpwardScroll(viewport, feed);
    scroll.measure(lay(root));
    expect(scroll.range).toBeCloseTo(432.12, 6);
    expect(scroll.byPixels(100)).toBe(true);
    expect(rectOf(lay(root), "m0").y).toBe(617.99);
    scroll.to(1000);
    expect(scroll.offset).toBeCloseTo(432.12, 6);
    const out = lay(root);
    expect(rectOf(out, "m11").y).toBe(4); // the oldest's top at the viewport's top, less the feed's top padding
  });
});

describe("a cost button's own layout", () => {
  /** a 500 × 100 button: its label (centred across it in the prefab) and its cost on the right (a 100 left margin for the coin) */
  function button(labelText: string, cost: string | null, margin = 40) {
    const lbl = node("Text", rt({ anchorMin: v(0, 0), anchorMax: v(0, 1), pivot: v(0.5, 0.5), anchoredPosition: v(250, 0), sizeDelta: v(500, 0) }), [{ ...label(labelText), halign: 2 } as UiComponent]);
    const costText = node("Cost Text", rt({ anchorMin: v(1, 0), anchorMax: v(1, 1), pivot: v(1, 0.5), anchoredPosition: v(-40, 0), sizeDelta: v(0, 0) }), [label(cost ?? "", [100, 0, 0, 0], false), { ...base, type: "ContentSizeFitter", kind: "Fitter", h: 2, v: 0 } as UiComponent], [], cost !== null);
    const btn = node("Craft Button", rt({ sizeDelta: v(500, 100) }), [other("CostButton", { numberRefs: { _buttonMargin: margin } })], [lbl, costText]);
    return node("Canvas", rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), sizeDelta: v(0, 0) }), [canvas], [btn]);
  }

  test("with a cost: the cost (its margin included) right against the button's margin, the label in what is left, from the left", () => {
    const root = button("COMBINE", "1,500");
    const out = lay(root);
    // cost: 5 chars (50) + its 100 margin = 150 wide (150.01 as a label asks: rounded up a hundredth), ending 40 from the right
    expect(rectOf(out, "Cost Text")).toMatchObject({ x: 309.99, w: 150.01 });
    // label: 500 - 2 × 40 - 150.01 = 269.99 wide from x 40, aligned left
    expect(rectOf(out, "Text")).toMatchObject({ x: 40, w: 269.99 });
    expect(root.find("Craft Button/Text").component("Text")!.halign).toBe(1);
  });

  test("without a cost the label spans the button between its margins, centred", () => {
    const root = button("COMBINE", null);
    const out = lay(root);
    expect(rectOf(out, "Text")).toMatchObject({ x: 40, w: 420 });
    expect(root.find("Craft Button/Text").component("Text")!.halign).toBe(2);
  });
});

// A collapsable section as the raid details view has it: a title bar over a masked content area ("Collapse Offset",
// the widget's _contentArea) holding a text and highlights (an icon, a title and a description that wraps).
describe("a collapsable section's own layout", () => {
  const refs = (ids: Record<string, string>) => ({ nodeRefs: ids });
  const withId = (n: UiNode, id: string) => ((n as unknown as { refIds: string[] }).refIds = [id], n);
  function highlight(name: string, description: string) {
    const desc = withId(node("Description", rt({ anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0.5, 1), sizeDelta: v(-100, 0) }), [label(description)]), `d-${name}`);
    return node(name, rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), anchoredPosition: v(40, -95), sizeDelta: v(500, 10) }), [other("CollapsableRichElement", { numberRefs: { _heightPadding: 30, _minimumHeight: 50 }, ...refs({ _description: `d-${name}` }) })], [desc]);
  }
  function widget(name: string, elements: UiNode[], visible?: number) {
    const area = withId(node("Collapse Offset", rt({ anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0, 1), sizeDelta: v(0, 455) }), [], elements), `area-${name}`);
    const fields = { _itemSpacing: 15, _titleAreaHeight: 100, _topPadding: 30, ...(visible === undefined ? {} : { _contentVisible: visible }) };
    return node(name, rt({ sizeDelta: v(600, 400) }), [other("CollapsableWidget", { numberRefs: fields, ...refs({ _contentArea: `area-${name}` }) })], [
      node("Content", rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), pivot: v(0, 1), anchoredPosition: v(50, -120), sizeDelta: v(-100, -120) }), [{ ...base, type: "RectMask2D", kind: "Mask", rect2d: true, showGraphic: true } as UiComponent], [area]),
    ]);
  }
  const list = (widgets: UiNode[]) =>
    node("Canvas", rt({ anchorMin: v(0, 0), anchorMax: v(1, 1), sizeDelta: v(0, 0) }), [canvas], [
      node("List", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), sizeDelta: v(600, 0) }), [
        { ...base, type: "VerticalLayoutGroup", kind: "LinearLayout", vertical: true, reverse: false, padding: { left: 0, right: 0, top: 0, bottom: 0 }, spacing: 60, childAlignment: 0, controlW: false, controlH: false, expandW: true, expandH: true } as UiComponent,
      ], widgets),
    ]);
  const text = (s: string) => node("Text", rt({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), sizeDelta: v(500, 0) }), [label(s)]);

  test("shown: elements stacked from the content's top, spacing after each; the section as high as them, its title area and top padding", () => {
    // the text: 60 chars at 500 wide = 2 lines (40); a highlight: its description 10 chars at 400 wide (1 line, 20) + 30
    // padding = 50 (its minimum, 50); another 90 chars = 3 lines (60) + 30 = 90
    const out = lay(list([widget("w", [text("x".repeat(60)), highlight("a", "y".repeat(10)), highlight("b", "z".repeat(90))])]));
    const area = rectOf(out, "Collapse Offset");
    expect(rectOf(out, "Text")).toMatchObject({ x: area.x, y: area.y, h: 40 });
    expect(rectOf(out, "a")).toMatchObject({ x: area.x, y: area.y + 40 + 15, h: 50 });
    expect(rectOf(out, "b")).toMatchObject({ y: area.y + 40 + 15 + 50 + 15, h: 90 });
    const height = 40 + 15 + 50 + 15 + 90 + 15;
    expect(area.h).toBe(height);
    expect(rectOf(out, "w").h).toBe(height + 100 + 30);
  });

  test("hidden: the section as high as its title area less its top padding, the content moved up by its height; the next section follows it", () => {
    const out = lay(list([widget("w", [text("x".repeat(60))], 0), widget("next", [text("x")])]));
    const shown = lay(list([widget("w", [text("x".repeat(60))], 1)]));
    expect(rectOf(out, "w").h).toBe(100 - 30);
    expect(rectOf(out, "Collapse Offset").y).toBe(rectOf(shown, "Collapse Offset").y - (40 + 15));
    // the list stacks the sections by their measured heights, 60 apart
    expect(rectOf(out, "next").y).toBe(rectOf(out, "w").y + 70 + 60);
  });
});
