import { describe, expect, test } from "vitest";
import type { BattleUnit, UnitEffect } from "../../src/battle/state";
import { CardPress } from "../../src/screens/battle-tooltip";
import { popupEffects, UNIT_HOLD_S, UNIT_POPUP, UNIT_POPUP_ITEM, UnitPopup, unitPopupTexts } from "../../src/screens/battle-unit-popup";
import type { BuffKind } from "../../src/screens/battle-buffs";
import { textOf } from "../../src/ui/tree";
import { build, image, label, sprite, view } from "../support/ui-tree";

// The unit detail popup: which unit a hold picks, which rows it lists, where it stands.

const fx = (iconType: number, turns = 2, stacks = 1, permanent = false): UnitEffect => ({ iconType, stackId: 0, permanent, turns, stacks });
const unit = (id: number, extra: Partial<BattleUnit> = {}): BattleUnit =>
  ({ id, team: 0, player: 1, alive: true, visible: true, effects: [], ...extra }) as BattleUnit;
const kind = (iconType: number): BuffKind => ({ iconType, beneficial: true, color: [0.5, 1, 0, 1], sprite: sprite(BigInt(iconType)), nameKey: `N${iconType}`, descKey: `D${iconType}`, sortOrder: 0 });
const table = new Map([3, 6].map((t) => [t, kind(t)]));
const loc = { t: (k: string, ...a: unknown[]) => (k === "BATTLE_UNIT_DETAILS_EFFECT_NAME_DESC_FORMAT" ? `${String(a[0])}: ${String(a[1])}` : k === "BATTLE_EFFECT_STACK_COUNT" ? `x${String(a[0])}` : k.toLowerCase()) };

function popupView() {
  const root = build("BattleUnitDetailPopupView", {
    [UNIT_POPUP.right]: [],
    [UNIT_POPUP.left]: [],
    [UNIT_POPUP.name]: [label("*UNIT NAME")],
    [`${UNIT_POPUP.list}/${UNIT_POPUP.item}/${UNIT_POPUP_ITEM.icon}`]: [image()],
    [`${UNIT_POPUP.list}/${UNIT_POPUP.item}/${UNIT_POPUP_ITEM.label}`]: [label()],
    [`${UNIT_POPUP.list}/${UNIT_POPUP.item}/${UNIT_POPUP_ITEM.stack}`]: [label()],
    [`${UNIT_POPUP.list}/${UNIT_POPUP.item}/${UNIT_POPUP_ITEM.duration}`]: [label()],
  });
  root.find(UNIT_POPUP.right).rect!.anchoredPosition = { x: -859, y: 0 };
  root.find(UNIT_POPUP.right).rect!.anchorMin = { x: 1, y: 0.5 };
  root.find(UNIT_POPUP.left).rect!.anchoredPosition = { x: 859, y: 0 };
  root.find(UNIT_POPUP.left).rect!.anchorMin = { x: 0, y: 0.5 };
  return view("ui_view_battleunitdetailpopupview", root);
}

describe("battle unit detail popup", () => {
  test("the hold takes the full-screen handler's 0.2 s", () => {
    const p = new CardPress<string>(UNIT_HOLD_S);
    p.press("x");
    p.advance(0.5); // the press's own frame
    p.advance(0.15);
    expect(p.showing).toBeNull();
    p.advance(0.06);
    expect(p.showing).toBe("x");
    expect(p.release()).toBe("swallow");
  });

  test("rows: the effects the table knows, in the unit's order, with name: description, turns and stacks", () => {
    expect(popupEffects([fx(6), fx(42), fx(3)], table).map((e) => e.iconType)).toEqual([6, 3]);
    const v = popupView();
    const p = new UnitPopup(v, table, loc);
    // no effect, or only effects the table does not know (a raid's aura marks): nothing opens
    expect(p.open(unit(7, { effects: [] }), "Aladdin", true)).toBe(false);
    expect(p.open(unit(7, { effects: [fx(42), fx(81)] }), "Aladdin", true)).toBe(false);
    expect(p.unit).toBeNull();
    expect(p.open(unit(7, { effects: [fx(6, 3, 2), fx(42), fx(3, 1, 1, true)] }), "Aladdin", true)).toBe(true);
    expect(unitPopupTexts(p)).toEqual({ unit: 7, name: "Aladdin", rows: ["n6: d6", "n3: d3"] });
    const rows = v.root.find(UNIT_POPUP.list).children;
    expect(rows[0]!.find(UNIT_POPUP_ITEM.icon).component("Image")!.sprite!.pathId).toBe(6n);
    expect(rows[0]!.find(UNIT_POPUP_ITEM.icon).component("Image")!.color).toEqual([0.5, 1, 0, 1]);
    expect(textOf(rows[0]!.find(UNIT_POPUP_ITEM.duration))).toBe("3");
    expect(textOf(rows[0]!.find(UNIT_POPUP_ITEM.stack))).toBe("x2");
    expect(textOf(rows[1]!.find(UNIT_POPUP_ITEM.duration))).toBe("");
    // the player's own unit: on the right; another: on the left
    expect(v.root.find(UNIT_POPUP.window).rect!.anchoredPosition).toEqual({ x: -859, y: 0 });
    p.open(unit(8, { effects: [fx(3)] }), "Hyena", false);
    expect(v.root.find(UNIT_POPUP.window).rect!.anchoredPosition).toEqual({ x: 859, y: 0 });
    expect(v.root.find(UNIT_POPUP.window).rect!.anchorMin).toEqual({ x: 0, y: 0.5 });
    p.close();
    expect(p.unit).toBeNull();
  });
});
