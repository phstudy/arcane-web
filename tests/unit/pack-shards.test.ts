// What a pack's shard card is for (screens/pack-shards.ts): the unit, spell or skin model and the player's progress
// toward its next step and its end.
import { describe, expect, test } from "vitest";
import { create } from "@bufbuild/protobuf";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema, SpellSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { shardTarget } from "../../src/screens/pack-shards";

const tables: Record<string, unknown> = {
  constants: { unitPromotionTableRef: 1 },
  unitPromotionTable: [{ id: 1, rarityLevelRecipe: [{}, { promotionMaterialCount: 10 }, { promotionMaterialCount: 20 }, { promotionMaterialCount: 40 }] }],
  inventoryItem: [
    { id: 5, type: "UNIT_PROMOTION_MATERIAL" },
    { id: 6, type: "SPELL_MATERIAL" },
    { id: 7, type: "UNIT_SKIN" },
    { id: 13, type: "CURRENCY" },
  ],
  unit: [{ id: 100, prefab: "unit_a/u_hr_a", promotionMaterial: 5, unlockRarity: 1, skins: [{ skinItemId: 7, skinItemRequiredCount: 100, prefab: "unit_a_skin/u_hr_a_skin" }] }],
  spell: [{ id: 200, prefab: "spell_b/b_squad_select", levels: [{ recipe: { ingredients: [{ itemId: 6, count: 30 }] } }, { recipe: { ingredients: [{ itemId: 6, count: 60 }, { itemId: 13, count: 9 }] } }] }],
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.map((n) => [n, tables[n]])) }, new Loc(new Map()), Object.keys(tables));

describe("pack shard targets", () => {
  test("a unit's shards: its model, its next star's need and all to its last star", async () => {
    const g = await gd();
    expect(shardTarget(g, create(PlayerSchema, {}), 5, "UNIT_PROMOTION_MATERIAL")).toEqual({ model: "unit_a/u_hr_a", goal: 10, max: 70 });
    const owned = create(PlayerSchema, { unitInventory: [create(UnitSchema, { definitionId: 100n, rarity: 2n })] });
    expect(shardTarget(g, owned, 5, "UNIT_PROMOTION_MATERIAL")).toEqual({ model: "unit_a/u_hr_a", goal: 40, max: 40 });
  });

  test("a spell's shards: its next level's need; a skin: its own count; other items none", async () => {
    const g = await gd();
    const player = create(PlayerSchema, { spellInventory: [create(SpellSchema, { definitionId: 200n, level: 1n })] });
    expect(shardTarget(g, player, 6, "SPELL_MATERIAL")).toEqual({ model: "spell_b/b_squad_select", goal: 60, max: 60 });
    expect(shardTarget(g, player, 7, "UNIT_SKIN")).toEqual({ model: "unit_a_skin/u_hr_a_skin", goal: 100, max: 100 });
    expect(shardTarget(g, player, 13, "CURRENCY")).toBeNull();
  });
});
