import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { canConvert, conversionModel, shortOf } from "../../src/screens/gem-conversion";
import { combineTap, countInRecipe, craftingTree, tapIngredient, trailOf, unitsUsingGear } from "../../src/screens/unit-crafting";
import type { Owned } from "../../src/screens/unit-upgrades";

// The gear view's crafting tree and the insufficient-funds flow, as the original decides them (synthetic gamedata).

const GOLD = 13;
const GEMS = 31;
const GEAR = 500; // gold + 2 of A + 1 of B
const A = 501; // gold + 3 of C
const B = 502; // no recipe
const C = 503; // no recipe
const SHARD = 700; // neither convertible nor priced

const loc = new Loc(parseLoc(["INSUFFICIENT_CURRENCY_CONVERSION_MSG|Buy the missing {0}?", "GOLD_NAME|GOLD"].join("\n")));
const tables = {
  constants: [{ currencyIds: { grind: GOLD }, gemToCurrencyConversions: { gemInventoryItem: GEMS, currencyItems: [{ item: GOLD, rates: [{ currencyRangeMin: 0, currencyRangeMax: 0, gemToCurrencyScale: 0.001 }] }] } }],
  inventoryItem: [
    { id: GOLD, nameKey: "GOLD_NAME", icon: "c/gold" },
    { id: GEMS, icon: "c/gems", insufficientCountKey: "NOT_ENOUGH_GEMS", getMoreDeepLinkLocation: "STORE", getMoreDeepLinkSublocation: "77" },
    { id: GEAR, icon: "g/gear", recipe: { ingredients: [{ itemId: GOLD, count: 1000 }, { itemId: A, count: 2 }, { itemId: B, count: 1 }] } },
    { id: A, icon: "g/a", recipe: { ingredients: [{ itemId: GOLD, count: 100 }, { itemId: C, count: 3 }] } },
    { id: B, icon: "g/b", recipe: {} },
    { id: C, icon: "g/c" },
    { id: SHARD, icon: "s/shard" },
  ],
  unit: [{ id: 1, gearTiers: [{ slot: [{ gearItem: GEAR }, { gearItem: B }] }] }, { id: 2, gearTiers: [{ slot: [{ gearItem: C }] }] }],
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in tables).map((n) => [n, structuredClone(tables[n as keyof typeof tables])])) }, loc, Object.keys(tables));
const owns = (items: Record<number, number>): Owned => (id) => items[id] ?? 0;

describe("the crafting tree", () => {
  test("a slot's gear item shows its recipe's column: owned / needed, combine or find marks, COMBINE with the gold line", async () => {
    const tree = craftingTree(trailOf(GEAR), await gd(), owns({ [GOLD]: 5000, [A]: 1, [C]: 3 }));
    expect(tree.findItem).toBeNull();
    expect(tree.columns).toHaveLength(1);
    const [col] = tree.columns;
    expect(col!.ingredients.map((i) => [i.item, i.label, i.canCraft, i.enough])).toEqual([
      [A, "1 / 2", true, false],
      [B, "0 / 1", false, false],
    ]);
    expect(col!.craft).toEqual({ cost: 1000, currency: GOLD, canCraft: false, shown: true });
    expect(col!.selected).toBe(-1);
  });

  test("tapping an ingredient opens its column after its own; COMBINE moves to the last column; tapping it again closes it", async () => {
    const g = await gd();
    const items = g.byId("inventoryItem");
    const owned = owns({ [GOLD]: 5000, [C]: 3 });
    let trail = tapIngredient(trailOf(GEAR), 0, A, items);
    expect(trail).toEqual([{ item: GEAR, count: 1 }, { item: A, count: 2 }]);
    let tree = craftingTree(trail, g, owned);
    expect(tree.columns.map((c) => [c.item, c.selected, c.craft?.shown, c.craft?.canCraft])).toEqual([
      [GEAR, 0, false, false],
      [A, -1, true, true],
    ]);
    // an item without a recipe ends the trail: where it is found shows, and the column before keeps COMBINE
    trail = tapIngredient(trail, 0, B, items);
    tree = craftingTree(trail, g, owned);
    expect(tree.findItem).toBe(B);
    expect(tree.columns.map((c) => [c.item, c.selected, c.craft?.shown])).toEqual([[GEAR, 1, true]]);
    expect(tapIngredient(trail, 0, B, items)).toEqual(trailOf(GEAR));
  });

  test("the other units that still need an item (in a recipe too), each once", async () => {
    const g = await gd();
    expect(countInRecipe(GEAR, C, g.byId("inventoryItem"))).toBe(6);
    const player = create(PlayerSchema, {
      unitInventory: [
        create(UnitSchema, { definitionId: 1n, gearTier: 1n, gearSlotEquipped: [false, false] }),
        create(UnitSchema, { definitionId: 2n, gearTier: 1n, gearSlotEquipped: [false] }),
        create(UnitSchema, { definitionId: 3n, gearTier: 1n, gearSlotEquipped: [false] }),
      ],
    });
    expect(unitsUsingGear(player, g, C, 0n)).toBe(2);
    expect(unitsUsingGear(player, g, C, 2n)).toBe(1);
    player.unitInventory[0]!.gearSlotEquipped = [true, false];
    expect(unitsUsingGear(player, g, C, 2n)).toBe(0);
  });
});

test("COMBINE works only when the item can be crafted from what is owned, gold counted: short of gold it does nothing", async () => {
  const g = await gd();
  const items = g.byId("inventoryItem");
  const trail = tapIngredient(trailOf(GEAR), 0, A, items);
  expect(combineTap(craftingTree(trail, g, owns({ [GOLD]: 100, [C]: 3 })).columns[1]!)).toBe("craft");
  // every ingredient on hand, the gold 1 short: the button is not interactable (no conversion offered, no message)
  expect(combineTap(craftingTree(trail, g, owns({ [GOLD]: 99, [C]: 3 })).columns[1]!)).toBe("none");
  // not the column showing COMBINE
  expect(combineTap(craftingTree(trail, g, owns({ [GOLD]: 5000, [A]: 2, [B]: 1 })).columns[0]!)).toBe("none");
});

describe("not enough to pay", () => {
  test("gold short: the conversion popup with the missing amount and its gem price; enough: nothing", async () => {
    const g = await gd();
    expect(canConvert(g, GOLD)).toBe(true);
    expect(canConvert(g, SHARD)).toBe(false);
    expect(shortOf(g, owns({ [GOLD]: 10000 }), GOLD, 10000)).toBeNull();
    const s = shortOf(g, owns({ [GOLD]: 2500, [GEMS]: 4 }), GOLD, 10000);
    expect(s).toEqual({ kind: "convert", item: GOLD, cost: 10000, missing: 7500, gems: 7, gemItem: GEMS });
    if (s?.kind !== "convert") throw new Error("no conversion");
    expect(conversionModel(g, loc, owns({ [GEMS]: 4 }), s)).toMatchObject({ message: "Buy the missing GOLD?", missing: "7,500", price: "7", owned: "4", affordable: false });
    expect(conversionModel(g, loc, owns({ [GEMS]: 7 }), s).affordable).toBe(true);
  });

  test("a listed currency no rate prices: nothing to show (the original logs it)", async () => {
    const g = await gd();
    (g.single("constants").gemToCurrencyConversions as { currencyItems: { item: number }[] }).currencyItems.push({ item: C });
    expect(shortOf(g, owns({}), C, 5)).toEqual({ kind: "unpriced", item: C });
  });

  test("an item that cannot be bought with gems: its own text, with the store offered when it has one", async () => {
    const g = await gd();
    // its "get more" link: the location (the game data names it) and its parameter
    expect(shortOf(g, owns({}), GEMS, 50)).toEqual({ kind: "alert", key: "NOT_ENOUGH_GEMS", getMore: { location: 10, param: "77" } });
    expect(shortOf(g, owns({}), SHARD, 1)).toEqual({ kind: "alert", key: "INSUFFICIENT_CURRENCY", getMore: null });
  });
});
