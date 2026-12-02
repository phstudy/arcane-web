import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { nodePanel } from "../../src/screens/node-details-bindings";
import { applyRestrictionLines, RESTRICTION_LINE, restrictionLines, restrictionText } from "../../src/screens/restriction-labels";
import { build, label } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["LIST_SEPARATOR", "; "],
    ["BATTLE_RESTRICTION_DETAILS_FAIL_COLOR_FORMAT", "!{0}!"],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_UNITS", "CHARACTERS: "],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_EXCLUDED_UNITS", "EXCLUDED: "],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER", "MUST HAVE {0}: "],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER_FAIL", "MUST HAVE !{0}!: "],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_UNIT_CATEGORIES", "CATEGORIES: "],
    ["BATTLE_RESTRICTION_DETAILS_RARITY", "STAR LEVEL: {0}+"],
    ["BATTLE_RESTRICTION_DETAILS_RARITY_NO_FORMAT", "STARS {0}+"],
    ["BATTLE_RESTRICTION_DETAILS_GEAR_TIER", "GEAR TIER: {0}"],
    ["BATTLE_RESTRICTION_DETAILS_GEAR_TIER_NO_FORMAT", "GEAR {0}"],
    ["BATTLE_RESTRICTION_DETAILS_SPELL_LEVEL", "SPELL LEVEL: {0}"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_VALID", "FULL SQUAD: {0} / {1}"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_INVALID", "FULL SQUAD: !{0}! / {1}"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_SPELL_VALID", "({0} / {1} SPELLS)"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_SPELL_INVALID", "(!{0}! / {1} SPELLS)"],
    ["U1", "HOOK"],
    ["U2", "SMEE"],
    ["U3", "JAFAR"],
    ["CAT_A", "VILLAINS"],
    ["DESC", "Beat them."],
  ]),
);
const R = 9;
const gd = () =>
  Gamedata.load(
    {
      tables: async () => ({
        battleRestriction: [
          {
            id: R,
            requiresFullSquad: true,
            excludedUnits: [3],
            unitFilter: { level: 0, gearTier: 2, rarity: 3, categories: [] },
            spellFilter: { level: 4 },
            squadRequirement: { units: [1, 2], spells: [], requiredUnitFilterCount: 0, requiredUnitFilters: [{ unitFilter: { categories: [50], rarity: 4, gearTier: 0, level: 0 }, minUnitCount: 2 }] },
          },
        ],
        unit: [
          { id: 1, nameKey: "U1", categories: [50] },
          { id: 2, nameKey: "U2", categories: [] },
          { id: 3, nameKey: "U3", categories: [50] },
        ],
        unitCategory: [{ id: 50, nameKey: "CAT_A" }],
        spell: [],
        spellCategory: [],
      }),
    },
    loc,
    ["battleRestriction", "unit", "unitCategory", "spell", "spellCategory"],
  );
// HOOK qualifies (stars 4, gear 2); SMEE is not owned
const player = create(PlayerSchema, { unitInventory: [{ definitionId: 1n, level: 10n, rarity: 4n, gearTier: 2n }], spellInventory: [{ definitionId: 70n, level: 5n }] });

describe("a restriction's lines", () => {
  test("required characters (missing ones failing), excluded, a 'must have' filter, full squad, stars, gear, spell level", async () => {
    const lines = restrictionLines(await gd(), loc, player, R);
    expect(lines).toEqual({
      requiredUnits: "CHARACTERS: HOOK; !SMEE!",
      excludedUnits: "EXCLUDED: JAFAR",
      requiredUnitFilter: "MUST HAVE !2!: VILLAINS; STARS 4+",
      fullSquad: "FULL SQUAD: !1! / 5 (!1! / 2 SPELLS)",
      rarity: "STAR LEVEL: 3+",
      gearTier: "GEAR TIER: 2",
      spellLevel: "SPELL LEVEL: 4",
    });
  });

  test("as one text (a beacon chamber's): the required, the excluded, then the panel's order, each line ended", async () => {
    expect(restrictionText({ spellLevel: "S", excludedUnits: "E", requiredUnits: "R", fullSquad: "F" })).toBe("R\nE\nF\nS\n");
    expect(restrictionText({})).toBe("");
  });

  test("the labels: the asked lines shown, the others hidden", async () => {
    const area = build("Description Area", Object.fromEntries(Object.values(RESTRICTION_LINE).map((n) => [n, [label("x")]])));
    applyRestrictionLines(area, { rarity: "R" });
    expect(area.children.filter((c) => c.active).map((c) => c.name)).toEqual(["Rarity"]);
  });

  test("the node details' panel: a restriction's lines and the battle's description; none without a restriction", async () => {
    const g = await gd();
    const panel = nodePanel(g, loc, player, { description: "DESC" }, R)!;
    expect(panel.description).toBe("Beat them.");
    expect(Object.keys(panel.lines)).toHaveLength(7);
    expect(nodePanel(g, loc, player, { description: "DESC" }, 0)).toBeNull();
  });
});

test("the screens that show requirement lines load the tables the lines read", async () => {
  const { RESTRICTION_TABLES } = await import("../../src/screens/restriction-labels");
  const { LTA_TABLES } = await import("../../src/screens/lta-data");
  const { ATTEMPT_TABLES } = await import("../../src/screens/attempt-refresh-popup");
  for (const tables of [LTA_TABLES, ATTEMPT_TABLES]) expect(tables).toEqual(expect.arrayContaining(RESTRICTION_TABLES));
});
