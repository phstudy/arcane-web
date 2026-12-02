import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { collectionFilters, collectionList, collectionUnits, NONE, SORTS, statLabel, type CollectionUnit } from "../../src/screens/collection-data";

// The collection's list rules over synthetic gamedata shaped like the content set's: which units are listed, shard
// progress, the default order, the sorts and filters, and unlockable units moving to the front.

const COINS = 13;
const RECIPES = [0, 10, 15, 25, 30, 65, 85, 100].map((n, i) => ({ promotionMaterialCount: n, currencyCost: [0, 0, 10000, 20000, 100000, 250000, 500000, 1000000][i] }));
const HEROES = 1;
const VILLAINS = 2;
const PIXAR = 3;
let next = 100;
const row = (nameKey: string, p: Record<string, unknown> = {}) => {
  const id = next++;
  return { id, nameKey, obtainable: true, isHidden: false, mysteryDetails: false, unlockRarity: 3, promotionMaterial: 5000 + id, categories: [HEROES], baseStats: { offense: 50, critChance: 0.05 }, ...p };
};
const ALICE = row("ALICE_UNIT_NAME");
const BEAST = row("BEAST_UNIT_NAME", { categories: [VILLAINS] });
const CHIP = row("CHIP_UNIT_NAME", { unlockRarity: 1 });
const DALE = row("DALE_UNIT_NAME", { unlockRarity: 4, categories: [PIXAR] });
const EVE = row("EVE_UNIT_NAME", { baseStats: { offense: 90, critChance: 0.2 } });
const FROLLO = row("FROLLO_UNIT_NAME", { isHidden: true });
const GHOST = row("GHOST_UNIT_NAME", { mysteryDetails: true, baseStats: { offense: 10 } });
const MINION = row("MINION_UNIT_NAME", { obtainable: false });
const ROWS = [ALICE, BEAST, CHIP, DALE, EVE, FROLLO, GHOST, MINION];

const TABLES: Record<string, unknown> = {
  unit: ROWS,
  unitCategory: [
    { id: HEROES, nameKey: "CAT_HEROES", sortOrder: 10 },
    { id: VILLAINS, nameKey: "CAT_VILLAINS", sortOrder: 5 },
    { id: PIXAR, nameKey: "CAT_PIXAR", sortOrder: 10 },
  ],
  unitPromotionTable: [{ id: 77, rarityLevelRecipe: RECIPES, unlockIgnoresCurrencyCost: true, promotionCurrencyItem: COINS }],
  constants: { unitPromotionTableRef: 77 },
  inventoryItem: [],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n]])) };
const LOC = new Loc(parseLoc("CAT_HEROES|HEROES\nCAT_VILLAINS|VILLAINS\nCAT_PIXAR|PIXAR"));
const gamedata = () => Gamedata.load(source, LOC, ["unit", "unitCategory", "unitPromotionTable", "constants", "inventoryItem"]);

const unit = (r: { id: number }, p: MessageInitShape<typeof UnitSchema> = {}) => create(UnitSchema, { definitionId: BigInt(r.id), level: 1n, rarity: 3n, gearTier: 1n, ...p });
const items = (...pairs: [number, number][]) => pairs.map(([id, count]) => create(InventoryItemSchema, { id: BigInt(id), count: BigInt(count) }));
const shards = (r: { promotionMaterial: number }, n: number): [number, number] => [r.promotionMaterial, n];
const names = (list: CollectionUnit[]) => list.map((u) => u.nameKey.replace("_UNIT_NAME", ""));

describe("collection units", () => {
  test("obtainable units, a hidden one only when owned; not obtainable ones never", async () => {
    const gd = await gamedata();
    expect(names(collectionUnits(gd, create(PlayerSchema, {})))).toEqual(["ALICE", "BEAST", "CHIP", "DALE", "EVE", "GHOST"]);
    expect(names(collectionUnits(gd, create(PlayerSchema, { unitInventory: [unit(FROLLO), unit(MINION)] })))).toContain("FROLLO");
    expect(names(collectionUnits(gd, create(PlayerSchema, { unitInventory: [unit(MINION)] })))).not.toContain("MINION");
  });

  test("shards towards unlocking (to the unlock rarity) or the next star; at the last star none are needed", async () => {
    const gd = await gamedata();
    const player = create(PlayerSchema, {
      unitInventory: [unit(ALICE, { rarity: 3n }), unit(BEAST, { rarity: 7n })],
      itemInventory: items(shards(ALICE, 30), shards(CHIP, 10), shards(DALE, 40), [COINS, 5000]),
    });
    const by = new Map(collectionUnits(gd, player).map((u) => [u.nameKey, u]));
    // owned at 3 stars: the 4th star's 30 shards; it costs 20,000 coins, the player has 5,000
    expect(by.get("ALICE_UNIT_NAME")).toMatchObject({ shards: 30, required: 30, canPromote: false });
    expect(by.get("BEAST_UNIT_NAME")).toMatchObject({ required: 0, canPromote: false });
    // not owned: the shards of every star up to its unlock rarity; unlocking costs no coins here
    expect(by.get("CHIP_UNIT_NAME")).toMatchObject({ shards: 10, required: 10, canPromote: true });
    expect(by.get("DALE_UNIT_NAME")).toMatchObject({ shards: 40, required: 10 + 15 + 25 + 30, canPromote: false });
    expect(by.get("EVE_UNIT_NAME")).toMatchObject({ shards: 0, required: 50, canPromote: false });
  });

  test("coins count where unlocking costs them: the unlock rarity's recipe alone", async () => {
    const gd = await Gamedata.load(
      { tables: async (n) => Object.fromEntries(n.map((k) => [k, k === "unitPromotionTable" ? [{ id: 77, rarityLevelRecipe: RECIPES, unlockIgnoresCurrencyCost: false, promotionCurrencyItem: COINS }] : TABLES[k]])) },
      LOC,
      ["unit", "unitCategory", "unitPromotionTable", "constants", "inventoryItem"],
    );
    const at = (coins: number) => collectionUnits(gd, create(PlayerSchema, { itemInventory: items(shards(ALICE, 50), [COINS, coins]) })).find((u) => u.id === ALICE.id)!;
    expect(at(19_999).canPromote).toBe(false);
    expect(at(20_000).canPromote).toBe(true);
  });
});

describe("collection order", () => {
  test("default: owned by power (then name key), then not owned: mystery last, unlockable first, closest to unlocking, higher unlock rarity, name; unlockable ones then lead the list", async () => {
    const gd = await gamedata();
    const player = create(PlayerSchema, {
      unitInventory: [unit(ALICE, { powerRating: 500n }), unit(BEAST, { powerRating: 900n }), unit(EVE, { powerRating: 500n })],
      itemInventory: items(shards(CHIP, 10), shards(DALE, 40)),
    });
    const units = collectionUnits(gd, player);
    expect(names(collectionList(units, [], NONE, NONE))).toEqual(["CHIP", "BEAST", "ALICE", "EVE", "DALE", "GHOST"]);
  });

  test("the move to the front passes over the unit that slides into a moved one's place", async () => {
    const gd = await gamedata();
    // three unlockable units next to each other at the end of the default order
    const player = create(PlayerSchema, { unitInventory: [unit(ALICE)], itemInventory: items(shards(BEAST, 50), shards(CHIP, 50), shards(EVE, 50)) });
    const list = collectionList(collectionUnits(gd, player), [], NONE, NONE);
    // sorted: ALICE, CHIP (5 times its shards), BEAST, EVE (exactly enough; by name), DALE, GHOST. From the end EVE
    // moves to the front, BEAST slides into its place and is passed over, CHIP moves next.
    expect(names(list)).toEqual(["CHIP", "EVE", "ALICE", "BEAST", "DALE", "GHOST"]);
  });

  test("the fourteen sorts in the popup's order; rarity, level and gear tier put owned units first", async () => {
    expect(SORTS.map((s) => s.nameKey)).toEqual([
      "UNIT_INVENTORY_SORT_RARITY",
      "UNIT_INVENTORY_SORT_LEVEL",
      "UNIT_INVENTORY_SORT_GEAR_TIER",
      "UNIT_STAT_OFFENSE",
      "UNIT_STAT_DEFENSE",
      "UNIT_STAT_HEALTH",
      "UNIT_STAT_RECOVERY",
      "UNIT_STAT_CRIT_CHANCE",
      "UNIT_STAT_CRIT_POWER",
      "UNIT_STAT_SPEED",
      "UNIT_STAT_POTENCY",
      "UNIT_STAT_TENACITY",
      "UNIT_STAT_ACCURACY",
      "UNIT_STAT_EVASION",
    ]);
    const gd = await gamedata();
    const player = create(PlayerSchema, { unitInventory: [unit(ALICE, { rarity: 5n, level: 10n, gearTier: 2n }), unit(EVE, { rarity: 4n, level: 20n, gearTier: 2n })] });
    const units = collectionUnits(gd, player);
    // rarity: owned by stars, the rest by unlock rarity (then name)
    expect(names(collectionList(units, [], NONE, 0))).toEqual(["ALICE", "EVE", "DALE", "BEAST", "GHOST", "CHIP"]);
    expect(names(collectionList(units, [], NONE, 1)).slice(0, 3)).toEqual(["EVE", "ALICE", "BEAST"]);
    expect(names(collectionList(units, [], NONE, 2)).slice(0, 3)).toEqual(["ALICE", "EVE", "BEAST"]);
  });

  test("a stat sort mixes owned units (their stat) with the rest (base stats); not-owned mystery units go last of those", async () => {
    const gd = await gamedata();
    const player = create(PlayerSchema, { unitInventory: [unit(ALICE, { offense: 60n })] });
    const list = collectionList(collectionUnits(gd, player), [], NONE, 3);
    expect(names(list)).toEqual(["EVE", "ALICE", "BEAST", "CHIP", "DALE", "GHOST"]);
  });

  test("a stat sort's card text: grouped digits, or a percentage with two decimals; blank for a not-owned mystery unit", async () => {
    const gd = await gamedata();
    const player = create(PlayerSchema, { unitInventory: [unit(ALICE, { health: 123456n, critChance: 0.125 })] });
    const by = new Map(collectionUnits(gd, player).map((u) => [u.nameKey, u]));
    expect(statLabel(by.get("ALICE_UNIT_NAME")!, "health")).toBe("123,456");
    expect(statLabel(by.get("ALICE_UNIT_NAME")!, "critChance")).toBe("12.50 %");
    expect(statLabel(by.get("EVE_UNIT_NAME")!, "offense")).toBe("90");
    expect(statLabel(by.get("EVE_UNIT_NAME")!, "critChance")).toBe("20.00 %");
    expect(statLabel(by.get("GHOST_UNIT_NAME")!, "offense")).toBe(" ");
  });
});

describe("collection filters", () => {
  test("favourites, unlocked, locked, then the listed units' categories by sort order and name", async () => {
    const gd = await gamedata();
    const player = create(PlayerSchema, { unitInventory: [unit(ALICE), unit(BEAST)] });
    const units = collectionUnits(gd, player);
    const filters = collectionFilters(gd, LOC, units, new Set([EVE.id]));
    expect(filters.map((f) => f.nameKey)).toEqual(["UNIT_INVENTORY_FILTER_FAVORITE", "UNIT_INVENTORY_FILTER_UNLOCKED", "UNIT_INVENTORY_FILTER_LOCKED", "CAT_VILLAINS", "CAT_HEROES", "CAT_PIXAR"]);
    const shown = (f: number) => names(collectionList(units, filters, f, NONE));
    expect(shown(0)).toEqual(["EVE"]);
    expect(shown(1).sort()).toEqual(["ALICE", "BEAST"]);
    expect(shown(2)).toEqual(["DALE", "EVE", "CHIP", "GHOST"]);
    expect(shown(3)).toEqual(["BEAST"]);
    expect(shown(5)).toEqual(["DALE"]);
  });
});
