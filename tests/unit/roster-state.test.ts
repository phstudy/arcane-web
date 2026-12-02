import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { rosterState } from "../../src/screens/roster";

// The collection pages read what the player holds as it is when a page is shown, not as it was when the collection
// loaded: the player is the shared one and changes under the screen.

const TABLES: Record<string, unknown> = {
  unit: [{ id: 100, nameKey: "ALICE", obtainable: true, isHidden: false, mysteryDetails: false, unlockRarity: 3, promotionMaterial: 5100, categories: [1], baseStats: { offense: 50 } }],
  unitCategory: [{ id: 1, nameKey: "CAT", sortOrder: 1 }],
  unitPromotionTable: [{ id: 77, rarityLevelRecipe: [{ promotionMaterialCount: 0, currencyCost: 0 }], unlockIgnoresCurrencyCost: true, promotionCurrencyItem: 13 }],
  constants: { unitPromotionTableRef: 77 },
  inventoryItem: [],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n]])) };
const loc = new Loc(parseLoc("CAT|CAT"));

describe("the collection's view of the player", () => {
  test("each state is made from the player as it is now: items gained and units unlocked show", async () => {
    const gd = await Gamedata.load(source, loc, ["unit", "unitCategory", "unitPromotionTable", "constants", "inventoryItem"]);
    const player = create(PlayerSchema, { id: "7", itemInventory: [create(InventoryItemSchema, { id: 900n, count: 1n })] });
    const before = rosterState(gd, loc, player);
    expect(before.owned(900)).toBe(1);
    expect(before.units.find((u) => u.id === 100)?.owned).toBeUndefined();
    player.itemInventory.push(create(InventoryItemSchema, { id: 900n, count: 2n }));
    player.unitInventory.push(create(UnitSchema, { definitionId: 100n, level: 1n, rarity: 3n, gearTier: 1n }));
    const after = rosterState(gd, loc, player);
    expect(after.owned(900)).toBe(3);
    expect(after.units.find((u) => u.id === 100)?.owned).toBeDefined();
    expect(before.owned(900)).toBe(1); // a state made earlier does not change
  });
});
