// The squad select's slots stand on their markers' screen points, their stand-in cards kept but not drawn
// (screens/squad-stage.ts).
import { describe, expect, test } from "vitest";
import { UiNode, type UiComponent } from "../../src/ui/tree";
import { placeSlots, SquadStage } from "../../src/screens/squad-stage";

const rect = () => ({ anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 10, y: 10 } });
const slot = (withGroup: boolean) =>
  new UiNode({
    name: "Unit Slot",
    active: true,
    rect: rect(),
    components: [],
    children: [new UiNode({ name: "Card", active: true, rect: rect(), components: withGroup ? [{ kind: "CanvasGroup", type: "CanvasGroup", enabled: true, alpha: 1, ignoreParentGroups: false } as UiComponent] : [], children: [] })],
  });

describe("squad stage slots", () => {
  test("each slot's pivot goes to its marker's point; a slot without a point stays", () => {
    const slots = [slot(false), slot(false)];
    // the container: 2 canvas pixels per unit, its top left at (100, 50)
    expect(placeSlots(slots, [2, 0, 0, 2, 100, 50], (i) => (i === 0 ? { x: 300, y: 250 } : null))).toBe(true);
    expect(slots[0]!.rect!.anchoredPosition).toEqual({ x: 100, y: -100 });
    expect(slots[0]!.rect!.anchorMin).toEqual({ x: 0, y: 1 });
    expect(slots[1]!.rect!.anchoredPosition).toEqual({ x: 0, y: 0 });
    expect(placeSlots(slots, [2, 0, 0, 2, 100, 50], (i) => (i === 0 ? { x: 300, y: 250 } : null))).toBe(false);
  });

  test("a slot's side info stands level with the slot's pivot (the marker's height), its place across kept", () => {
    const s = slot(false);
    // as the squad view's slot: 325 x 755, pivot at its centre; the side info anchored at its bottom left, 150 up
    s.rect = { ...rect(), sizeDelta: { x: 325, y: 755 } };
    const side = new UiNode({ name: "Side Container", active: true, rect: { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, pivot: { x: 0, y: 0 }, anchoredPosition: { x: -10, y: 150.4 }, sizeDelta: { x: 103.5, y: 375.45 } }, components: [], children: [] });
    s.children.push(side);
    expect(placeSlots([s], [1, 0, 0, 1, 0, 0], () => ({ x: 300, y: 250 }))).toBe(true);
    expect(side.rect!.anchoredPosition).toEqual({ x: -10, y: 377.5 });
    expect(placeSlots([s], [1, 0, 0, 1, 0, 0], () => ({ x: 300, y: 250 }))).toBe(false);
  });

  test("the cards are kept (tappable) but drawn transparent, once", () => {
    const slots = [slot(false), slot(true)];
    expect(SquadStage.hideCards(slots)).toBe(true);
    for (const s of slots) expect(s.find("Card").component("CanvasGroup")?.alpha).toBe(0);
    expect(SquadStage.hideCards(slots)).toBe(false);
  });
});
