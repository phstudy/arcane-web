import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { recommendedUnits } from "../../src/screens/expedition-boss-panel";

const loc = new Loc(new Map());
const tables = {
  unit: [
    { id: 1, nameKey: "ONE", obtainable: true, categories: [7], icon: "i/one", unlockRarity: 2 },
    { id: 2, nameKey: "TWO", obtainable: true, categories: [8], icon: "i/two", unlockRarity: 1 },
    { id: 3, nameKey: "THREE", obtainable: true, categories: [7, 9], icon: "i/three", unlockRarity: 3 },
    { id: 4, nameKey: "FOUR", obtainable: true, categories: [5], icon: "i/four", unlockRarity: 1 },
    { id: 5, nameKey: "FIVE", obtainable: false, categories: [7], icon: "i/five", unlockRarity: 1 },
    { id: 6, nameKey: "SIX", obtainable: true, categories: [7], icon: "i/six", unlockRarity: 4 },
  ],
  unitCategory: [],
  unitPromotionTable: [],
  unitRecommendation: [
    { id: 50, unitRestriction: 60, nameKey: "REC" },
    { id: 52, unitRestriction: 61, nameKey: "ONLY" },
  ],
  battleRestriction: [
    { id: 60, unitFilter: { categories: [7] }, squadRequirement: { units: [2], requiredUnitFilters: [{ unitFilter: { categories: [8] }, minUnitCount: 1 }] } },
    { id: 61, unitFilter: { categories: [7] }, onlyRequiredUnitsAllowed: true, squadRequirement: { units: [4, 1] } },
  ],
  inventoryItem: [],
  constants: [],
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.map((n) => [n, tables[n as keyof typeof tables]])) }, loc, Object.keys(tables));

describe("an expedition boss room's recommended units", () => {
  test("the obtainable units the restriction lets in, in the collection's default order, the named units first", async () => {
    const player = create(PlayerSchema, { unitInventory: [create(UnitSchema, { definitionId: 3n, level: 9n, rarity: 4n, gearTier: 2n, powerRating: 100n })] });
    const r = recommendedUnits(await gd(), player, 50n)!;
    expect(r.titleKey).toBe("REC");
    // owned first; the others by unlock rarity, highest first; FIVE is not obtainable
    expect(r.units.map((u) => [Number(u.card.definitionId), u.owned, u.card.level, u.card.rarity])).toEqual([
      [2, false, 1, 1],
      [3, true, 9, 4],
      [6, false, 1, 4],
      [1, false, 1, 2],
    ]);
    expect(recommendedUnits(await gd(), player, 51n)).toBeNull();
  });

  test("only the required units allowed: the named units alone, in the requirement's order", async () => {
    const r = recommendedUnits(await gd(), create(PlayerSchema, {}), 52n)!;
    expect(r.units.map((u) => Number(u.card.definitionId))).toEqual([4, 1]);
  });
});
