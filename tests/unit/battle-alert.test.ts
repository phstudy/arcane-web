import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { ALERT, alertText, BattleAlert, failureKeys } from "../../src/screens/battle-alert";
import { flyingAlert } from "../../src/motion/recipes";
import { Motion } from "../../src/motion/tween";
import type { Card } from "../../src/battle/state";
import { build, label, other, view as tree } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["BATTLE_CAST_FAIL_GENERIC", "ABILITY NOT READY"],
    ["BATTLE_CAST_FAIL_NOT_ENOUGH_MANA", "Not Enough Magic"],
    ["BATTLE_CAST_FAIL_CASTER_SILENCED", "Caster is Silenced"],
    ["BATTLE_CAST_FAIL_ABILITY_ON_COOLDOWN", "AVAILABLE IN {0} TURNS"],
    ["BATTLE_CAST_FAIL_ABILITY_ON_COOLDOWN_NEXT_TURN", "AVAILABLE NEXT TURN"],
    ["BATTLE_CAST_FAIL_NO_TARGET", "No Valid Target"],
  ]),
);
const card = (charge: number, cost: number): Card => ({ sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 0, charge, cost, ready: charge >= cost, cooldownTurns: cost - charge, impairment: 0, passive: false, granted: false });
const codes = failureKeys([{ id: 7, failureCodes: [{ code: 1, locKey: "BATTLE_CAST_FAIL_GENERIC" }, { code: 3, locKey: "BATTLE_CAST_FAIL_NO_TARGET" }] }], 7);

describe("the flying alert's text", () => {
  test("a card the player cannot cast says why", () => {
    expect(alertText({ tap: "notEnoughMana", card: card(1, 3) }, loc, codes)).toBe("Not Enough Magic");
    expect(alertText({ tap: "silenced", card: card(3, 3) }, loc, codes)).toBe("Caster is Silenced");
    expect(alertText({ tap: "busy", card: card(3, 3) }, loc, codes)).toBe("ABILITY NOT READY");
    expect(alertText({ tap: "noTarget", card: card(3, 3) }, loc, codes)).toBe("ABILITY NOT READY");
  });

  test("an ability still charging says how many turns are left, or that it is ready next turn", () => {
    expect(alertText({ tap: "onCooldown", card: card(1, 4) }, loc, codes)).toBe("AVAILABLE IN 3 TURNS");
    expect(alertText({ tap: "onCooldown", card: card(2, 3) }, loc, codes)).toBe("AVAILABLE NEXT TURN");
  });

  test("a cast the battle refused says its failure code's text, the generic one for an unknown code", () => {
    expect(alertText({ refused: 3 }, loc, codes)).toBe("No Valid Target");
    expect(alertText({ refused: 9 }, loc, codes)).toBe("ABILITY NOT READY");
  });

  test("taps that did something show nothing", () => {
    for (const tap of ["cast", "aim", "spawn", "cancel", "ignored", "hidden", "notSent"] as const) expect(alertText({ tap, card: card(3, 3) }, loc, codes)).toBeNull();
  });
});

describe("the flying alert's animation", () => {
  test("it shows at once, rises 70 units easing out (cubic) over 1.4 s, and fades from 0.8 s for 0.6 s (out quad)", () => {
    const g = build("G", { Group: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 0, ignoreParentGroups: false } as never)] }).find("Group");
    g.rect!.anchoredPosition.x = 5;
    const m = new Motion();
    const seq = m.add(flyingAlert(g), "unscaled").restart();
    const alpha = () => g.component("CanvasGroup")!.alpha;
    expect(alpha()).toBe(1);
    m.update(0.7);
    expect(g.rect!.anchoredPosition).toEqual({ x: 5, y: expect.closeTo(70 * (1 - 0.5 ** 3), 6) });
    m.update(0.4);
    expect(alpha()).toBeCloseTo(1 - (1 - 0.5 ** 2), 6);
    m.update(0.3);
    expect(alpha()).toBe(0);
    expect(g.rect!.anchoredPosition.y).toBe(70);
    expect(seq.isPlaying).toBe(false);
  });
});

describe("the flying alert view", () => {
  test("the view shows the text at the tap, restarts on a new alert and hides once faded", () => {
    const view = tree("ui_view_battleflyingalerttextview", build("BattleFlyingAlertTextView", {
      [ALERT.root]: [],
      [ALERT.group]: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never)],
      [ALERT.bg]: [],
      [ALERT.label]: [label("CAST FAILED")],
    }));
    const m = new Motion();
    const a = new BattleAlert(view, m);
    const place = () => ({ x: 10, y: -20 });
    a.apply(place);
    expect(a.shown).toBe(false);
    a.show("Not Enough Magic", { x: 100, y: 200 });
    m.update(0.7);
    a.apply(place);
    expect(a.shown).toBe(true);
    const root = view.root.find(ALERT.root);
    expect(root.rect!.anchoredPosition).toEqual({ x: 10, y: -20 });
    expect(view.root.find(ALERT.group).rect!.anchoredPosition.y).toBeCloseTo(70 * (1 - 0.5 ** 3));
    expect(view.root.find(ALERT.label).component("Text")!.text).toBe("Not Enough Magic");
    a.show("AVAILABLE NEXT TURN", { x: 100, y: 200 });
    a.apply(place);
    expect(view.root.find(ALERT.group).rect!.anchoredPosition.y).toBe(0);
    m.update(1.5);
    a.apply(place);
    expect(a.shown).toBe(false);
  });
});
