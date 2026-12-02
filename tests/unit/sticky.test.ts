import { describe, expect, test } from "vitest";
import type { LaidOut } from "../../src/ui/layout";
import { StickyRow } from "../../src/ui/sticky";
import type { UiNode } from "../../src/ui/tree";
import { build } from "../support/ui-tree";

// A list of 6 rows 10 pixels high in a viewport 30 pixels high (screen pixels = canvas units): the third row pinned.
function setup() {
  const root = build("V", { "List/Viewport/Content/R0": [], "List/Viewport/Content/R1": [], "List/Viewport/Content/R2": [], "List/Viewport/Content/R3": [], "List/Viewport/Content/R4": [], "List/Viewport/Content/R5": [] });
  const list = root.find("List");
  const viewport = root.find("List/Viewport");
  const content = root.find("List/Viewport/Content");
  const pin = new StickyRow(list, viewport, content, 2, () => content.children[2]!.clone());
  const laid = (offset: number): LaidOut[] => {
    const at = (node: UiNode, y: number, h: number) => ({ node, rect: { x: 0, y, w: 100, h }, scale: 1 }) as unknown as LaidOut;
    return [at(list, 0, 30), at(viewport, 0, 30), ...content.children.map((r, i) => at(r, i * 10 - offset, 10))];
  };
  const hidden = () => content.children.filter((r) => r.components.some((c) => c.kind === "CanvasGroup")).map((r) => r.name);
  return { list, content, pin, laid, hidden };
}

describe("pinned list row", () => {
  test("in sight: no copy; scrolled past: a copy at the edge it left by, covering the rows under it", () => {
    const { list, pin, laid, hidden } = setup();
    expect(pin.update(laid(0))).toBe(false);
    expect(pin.copy).toBeNull();
    // the row half above the view: the copy at the top, over the first row in view and the row itself
    expect(pin.update(laid(25))).toBe(true);
    expect([pin.copy !== null, pin.bottom]).toEqual([true, false]);
    expect(list.children).toContain(pin.copy);
    expect(pin.copy!.rect!.anchorMin.y).toBe(1);
    expect(hidden()).toEqual(["R2", "R3"]);
    // back in sight: the copy goes, the rows show again
    expect(pin.update(laid(10))).toBe(true);
    expect(pin.copy).toBeNull();
    expect(hidden()).toEqual([]);
  });

  test("below the view: the copy at the bottom; a tap on it is a tap on its row; rebinding takes it away", () => {
    const { list, content, pin, laid, hidden } = setup();
    const content5 = content.children[5]!;
    expect(content5).toBeDefined();
    const below = (): LaidOut[] => laid(-5);
    expect(pin.update(below())).toBe(true);
    expect(pin.bottom).toBe(true);
    expect(pin.copy!.rect!.anchorMin.y).toBe(0);
    expect(hidden()).toEqual(["R1", "R2"]);
    expect(pin.rowOf([pin.copy!])).toBe(2);
    expect(pin.rowOf([content.children[1]!])).toBeNull();
    pin.dispose();
    expect(list.children.includes(pin.copy as UiNode)).toBe(false);
    expect(hidden()).toEqual([]);
  });
});
