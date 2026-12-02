import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { BattleLib_Bootstrap_AbilitySchema } from "../../src/gen/serverproto_pb";
import { applyTooltip, CardPress, LONG_PRESS_S, TIP, tooltipAt, tooltipData, tooltipPadding, TOOLTIP_PADDING_FIELD, tooltipTexts } from "../../src/screens/battle-tooltip";
import type { Card } from "../../src/battle/state";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["SLASH", "Slash"], ["SLASH_DESC", "Deals {0} damage and heals {1:P0}."]]));
const card = (sourceType: number, charge: number, cost: number): Card => ({ sourceType, sourceId: 3, abilityId: 2, abilityType: 0, charge, cost, ready: charge >= cost, cooldownTurns: 0, impairment: 0, passive: false, granted: false });
const ability = create(BattleLib_Bootstrap_AbilitySchema, { nameKey: "SLASH", descKey: "SLASH_DESC", icon: "icons/slash", balanceVars: [120, 0.25] });

describe("the ability tooltip", () => {
  test("its distance from the card is its view's serialized padding", () => {
    const root = build("BattleAbilityTooltipView", { "Overlay Canvas": [] });
    expect(tooltipPadding(view("ui_view_battleabilitytooltipview", root))).toBe(0);
    root.components.push(other("BattleAbilityTooltipViewMonoBehaviour", { numberRefs: { [TOOLTIP_PADDING_FIELD]: 42 } } as never));
    expect(tooltipPadding(view("ui_view_battleabilitytooltipview", root))).toBe(42);
  });

  test("names the ability and fills its description with the battle's balance values", () => {
    expect(tooltipData(card(1, 2, 3), ability, loc)).toEqual({ name: "Slash", description: "Deals 120 damage and heals 25%.", icon: "icons/slash", pips: { charge: 2, cost: 3 } });
    // a spell shows no pips
    expect(tooltipData(card(2, 5, 3), ability, loc).pips).toBeNull();
  });

  test("binds the card face, name, description and pips", () => {
    const pips = Object.fromEntries(["Charge", "Charge (1)", "Charge (2)", "Charge (3)"].map((n) => [`${TIP.card}/${TIP.pips}/${n}`, [image()]]));
    const v = view(
      "ui_view_battleabilitytooltipview",
      build("BattleAbilityTooltipView", {
        [`${TIP.card}/${TIP.image}`]: [raw()],
        [`${TIP.card}/${TIP.pipBg}`]: [image()],
        [`${TIP.card}/${TIP.scrim}`]: [image()],
        [`${TIP.card}/${TIP.special}`]: [raw()],
        ...pips,
        [TIP.name]: [label("*ABILITY NAME")],
        [TIP.description]: [label("*ABILITY DESCRIPTION")],
      }),
    );
    applyTooltip(v, tooltipData(card(1, 2, 3), ability, loc), new Map());
    expect(tooltipTexts(v)).toEqual({ name: "Slash", description: "Deals 120 damage and heals 25%.", pips: [true, true, true, false], charged: 2 });
    expect(v.root.find(`${TIP.card}/${TIP.scrim}`).active).toBe(false);
  });

  test("stands above the card, its right edge at the card's middle, inside the screen", () => {
    // card middle (900, 600), tooltip 400 × 100, padding 30 at scale 1 → centre (700, 520)
    expect(tooltipAt({ x: 900, y: 600 }, { w: 400, h: 100 }, 30, 1, { w: 1000, h: 700 })).toEqual({ x: 700, y: 520 });
    // pushed back inside on the left
    expect(tooltipAt({ x: 100, y: 600 }, { w: 400, h: 100 }, 30, 1, { w: 1000, h: 700 }).x).toBe(200);
  });

  test("a press held on a card shows its tooltip after 0.15 s, hides on release and the release casts nothing", () => {
    const p = new CardPress();
    p.press("card 1");
    // the frame the press landed in counts nothing: its time began before the press
    p.advance(0.1);
    expect(p.showing).toBeNull();
    p.advance(LONG_PRESS_S - 0.01);
    expect(p.showing).toBeNull();
    p.advance(0.02);
    expect(p.showing).toBe("card 1");
    expect(p.release()).toBe("swallow");
    expect(p.showing).toBeNull();
    // a quick tap is a tap
    p.press("card 1");
    p.advance(0.1);
    p.advance(0.05);
    expect(p.release()).toBe("tap");
    // a press outside the cards does nothing
    p.press(null);
    p.advance(1);
    expect(p.showing).toBeNull();
    expect(p.release()).toBe("tap");
  });
});
