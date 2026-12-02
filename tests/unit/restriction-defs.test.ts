import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema, SpellSchema } from "../../src/gen/serverproto_pb";
import { allowedSpellDefs } from "../../src/screens/restriction-defs";

const loc = new Loc(new Map([["S_A", "Alpha"], ["S_B", "Bravo"], ["S_C", "Charlie"], ["S_D", "Delta"], ["S_E", "Echo"]]));
const level = (item: number) => ({ recipe: { ingredients: [{ itemId: item, count: 10 }] } });
const tables = {
  spell: [
    { id: 1, nameKey: "S_D", obtainable: true, categories: [7], levels: [level(101), level(101)] },
    { id: 2, nameKey: "S_A", obtainable: true, categories: [7], levels: [level(102), level(102)] },
    { id: 3, nameKey: "S_C", obtainable: true, categories: [8], levels: [level(103), level(103)] },
    { id: 4, nameKey: "S_B", obtainable: true, categories: [7], levels: [level(104), level(104)] },
    { id: 5, nameKey: "S_E", obtainable: false, categories: [7], levels: [level(105)] },
  ],
  battleRestriction: [{ id: 60, spellFilter: { categories: [7] }, squadRequirement: { spells: [3] } }],
  inventoryItem: [101, 102, 103, 104, 105].map((id) => ({ id, type: "SPELL_MATERIAL" })),
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.map((n) => [n, tables[n as keyof typeof tables]])) }, loc, Object.keys(tables));

describe("the spells a restriction lets in", () => {
  test("the obtainable spells of its categories and the ones it names; the most shards first, then by name; the named first", async () => {
    const g = await gd();
    const player = create(PlayerSchema, { spellInventory: [create(SpellSchema, { definitionId: 1n, level: 1n })] });
    const shards = new Map([[104, 3], [101, 1]]);
    const list = allowedSpellDefs(g, player, g.byId("battleRestriction").get(60)!, (id) => shards.get(id) ?? 0, loc);
    // 3 is named (another category) and goes first; 4 holds the most shards, 1 one; 2 none
    expect(list.map((e) => e.id)).toEqual([3, 4, 1, 2]);
  });
});
