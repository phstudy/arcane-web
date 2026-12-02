import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { applySpellDetails, MINI_DETAILS, spellDetails, spellDetailsTap, spellDetailsTexts } from "../../src/screens/spell-mini-details";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["FIRE", "FIREBALL"],
    ["FIRE_1", "Deals {0} damage."],
    ["FIRE_2", "Deals {0} damage and burns for {1}."],
    ["UNIT_ABILITY_LEVEL", "LEVEL {0}"],
    ["UNIT_ABILITY_LOCKED", "LOCKED"],
  ]),
);
const gamedata = () =>
  Gamedata.load(
    { tables: async () => ({ spell: [{ id: 7, nameKey: "FIRE", icon: "a/fire", levels: [{ description: "FIRE_1" }, { description: "FIRE_2" }], balanceVars: [{ values: [100, 150] }, { values: [5] }] }] }) },
    loc,
    ["spell"],
  );

describe("a spell's mini details", () => {
  test("its level's description with the level's values; past the levels the last description, past a var's values 0", async () => {
    const gd = await gamedata();
    expect(spellDetails(gd, loc, 7n, 1)).toEqual({ name: "FIREBALL", level: "LEVEL 1", description: "Deals 100 damage.", icon: "a/fire", locked: false });
    expect(spellDetails(gd, loc, 7n, 2)?.description).toBe("Deals 150 damage and burns for 0.");
    expect(spellDetails(gd, loc, 7n, 3)?.description).toBe("Deals 0 damage and burns for 0.");
    expect(spellDetails(gd, loc, 7n, 0)).toMatchObject({ level: "LOCKED", locked: true, description: "Deals 0 damage." });
    expect(spellDetails(gd, loc, 8n, 1)).toBeNull();
  });

  test("the popup: the card, name, level and description; the unit parts hidden; close button and scrim close it", async () => {
    const gd = await gamedata();
    const spec: Record<string, ReturnType<typeof image>[]> = {
      [MINI_DETAILS.scrim]: [image()],
      [MINI_DETAILS.close]: [image()],
      [MINI_DETAILS.customHeader]: [image()],
      [MINI_DETAILS.unitName]: [label()],
      [MINI_DETAILS.unitInfo]: [],
      [MINI_DETAILS.card]: [other("AbilityCardWidget")],
      [MINI_DETAILS.image]: [raw()],
      [MINI_DETAILS.frame]: [image()],
      [MINI_DETAILS.pips]: [],
      [MINI_DETAILS.pipBg]: [image()],
      [MINI_DETAILS.special]: [raw()],
      [MINI_DETAILS.scrimCard]: [image()],
      [MINI_DETAILS.locked]: [image()],
      [MINI_DETAILS.leader]: [raw()],
      [MINI_DETAILS.selected]: [image()],
      [MINI_DETAILS.name]: [label()],
      [MINI_DETAILS.level]: [label()],
      [MINI_DETAILS.type]: [label("TYPE")],
      [MINI_DETAILS.description]: [label()],
      [MINI_DETAILS.exclusion]: [],
    };
    const tree = view("ui_view_miniabilitydetailsview", build("MiniAbilityDetailsView", spec));
    applySpellDetails(tree, spellDetails(gd, loc, 7n, 2)!, new Map());
    expect(spellDetailsTexts(tree)).toEqual({ name: "FIREBALL", level: "LEVEL 2", description: "Deals 150 damage and burns for 0.", locked: false });
    expect([MINI_DETAILS.unitInfo, MINI_DETAILS.customHeader, MINI_DETAILS.exclusion, MINI_DETAILS.pips].map((p) => tree.root.find(p).active)).toEqual([false, false, false, false]);
    expect(spellDetailsTap(tree, [tree.root.find(MINI_DETAILS.close)])).toBe("close");
    expect(spellDetailsTap(tree, [tree.root.find(MINI_DETAILS.scrim)])).toBe("close");
    expect(spellDetailsTap(tree, [tree.root.find(MINI_DETAILS.window), tree.root.find(MINI_DETAILS.name)])).toBeNull();
  });
});
