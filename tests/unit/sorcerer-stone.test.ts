import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { primaryStat, stoneCrafting, stoneModel, stoneOf, stoneStatText, withStone } from "../../src/screens/sorcerer-stone-bindings";
import { statsBeforeStone, type Owned } from "../../src/screens/unit-upgrades";
import { GOLD, HERO_ROW, LOC, TABLES, heroUnit } from "../support/unit-gamedata";

// The sorcerer stone view's model, as the original's view reads its data: what a stone adds, the unit's stats with the
// selected stone, which buttons show (EQUIP only without a worn stone, SWAP for another owned one, REMOVE otherwise;
// CRAFT for a stone with a recipe, else FIND), unmet requirements, the tabs' owned counts, the crafting popup's recipe.

const OFF0 = 9100;
const OFF1 = 9101;
const CRIT0 = 9200;
const DUST = 9300;
const stone = (id: number, sub: Record<string, unknown>, recipe: { itemId: number; count: number }[] = []) => ({
  id,
  type: "SORCERER_STONE",
  nameKey: `STONE_${id}`,
  icon: `icons_inventory_stone/s${id}`,
  subData_type: "SorcererStoneSubData",
  subData: { offense: 0, critChance: 0, unitPowerValue: 50, unequipCost: { itemId: GOLD, count: 100 }, requiredUnitLevel: 0, requiredUnitRarity: 0, requiredUnitGearTier: 0, ...sub },
  ...(recipe.length ? { recipe: { ingredients: recipe } } : {}),
});

const gd = () => {
  const tables = structuredClone(TABLES) as Record<string, unknown[]>;
  tables.inventoryItem!.push(
    stone(OFF0, { offense: 0.05 }),
    stone(OFF1, { offense: 0.1, unitPowerValue: 100, requiredUnitGearTier: 2, requiredUnitLevel: 9 }, [{ itemId: DUST, count: 10 }, { itemId: OFF0, count: 3 }, { itemId: GOLD, count: 500 }]),
    stone(CRIT0, { critChance: 0.02 }),
    { id: DUST, icon: "icons_mat/dust" },
  );
  tables.sorcererStoneCollection = [
    { id: 1, nameKey: "COL_OFFENSE", icon: "icons_inventory_stone/collection_offense", stones: [OFF0, OFF1] },
    { id: 2, nameKey: "COL_CRIT", icon: "icons_inventory_stone/collection_crit", stones: [CRIT0] },
  ];
  (tables.constants![0] as Record<string, unknown>).sorcererStoneCollections = [1, 2];
  (tables.constants![0] as Record<string, unknown>).currencyIds = { grind: GOLD };
  return Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in tables).map((n) => [n, tables[n]])) }, LOC, Object.keys(tables));
};
/** the hero with the stats the gamedata gives it (as the server sends them), wearing `worn` */
async function consistentHero(g: Gamedata, worn: number, powerRating: bigint) {
  const before = statsBeforeStone(HERO_ROW, heroUnit(), 3, g);
  const s = withStone(before, worn ? stoneOf(g.byId("inventoryItem").get(worn), LOC) : null);
  const whole = (v: number) => BigInt(Math.floor(v));
  const unit = heroUnit({ offense: whole(s.offense), defense: whole(s.defense), health: whole(s.health), recovery: whole(s.recovery), speed: whole(s.speed), critChance: s.critChance, critPower: s.critPower, potency: s.potency, tenacity: s.tenacity, accuracy: s.accuracy, evasion: s.evasion, sorcererStoneId: BigInt(worn), powerRating });
  return { before, unit };
}
const ownedOf = (items: Record<number, number>): Owned => (id) => items[id] ?? 0;

describe("sorcerer stones", () => {
  test("what a stone adds: multiplied stats show x, crit chance +", async () => {
    const g = await gd();
    const items = g.byId("inventoryItem");
    const off = stoneOf(items.get(OFF1), LOC)!;
    expect(primaryStat(off)).toEqual({ stat: "offense", value: 0.1 });
    expect(stoneStatText(off, LOC)).toBe("SORCERER_STONE_STAT_CHANGE_MULTIPLICATIVE");
    const loc = { t: (k: string, ...a: unknown[]) => `${k === "SORCERER_STONE_STAT_CHANGE_ADDITIVE" ? "+" : "x"}${String(a[0])}%` };
    expect(stoneStatText(off, loc)).toBe("x10%");
    expect(stoneStatText(stoneOf(items.get(CRIT0), loc)!, loc)).toBe("+2%");
    expect(stoneOf(items.get(DUST), LOC)).toBeNull();
    expect(withStone({ offense: 22, critChance: 0.05 } as never, off)).toMatchObject({ offense: 24, critChance: 0.05 });
  });

  test("no stone worn: the selection's NEW values, EQUIP once owned and its requirements met", async () => {
    const g = await gd();
    const { before, unit } = await consistentHero(g, 0, 1000n);
    const none = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({}), tab: 0, selected: 0 });
    expect(none.rows.every((r) => r.next === null)).toBe(true);
    expect(none.buttons).toMatchObject({ equip: false, unequip: false, swap: false });
    expect(none.tabs.map((t) => t.selected)).toEqual([true, false]);
    expect(none.items.map((i) => i.id)).toEqual([OFF0, OFF1]);

    const sel = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [OFF0]: 2 }), tab: 0, selected: OFF0 });
    expect(sel.rows[0]!.next).toEqual({ text: String(Math.floor(before.offense * 1.05)), up: true });
    expect(sel.rows[11]!.next).toEqual({ text: "1,050", up: true }); // power + the stone's
    expect(sel.benefits).toBe(true);
    expect(sel.buttons).toMatchObject({ equip: true, crafting: false, find: true });
    expect(sel.tabs[0]!.count).toBe("2");
    expect(sel.items[0]).toMatchObject({ selected: true, ownedAny: true, canCraft: false });

    // a grade up: its requirements unmet (level 9, gear tier 2), craftable from 3 of the lower grade and dust, no recursion
    const up = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [OFF1]: 1, [OFF0]: 3, [DUST]: 10, [GOLD]: 500 }), tab: 0, selected: OFF1 });
    expect(up.buttons).toMatchObject({ equip: false, crafting: true, find: false });
    expect(up.requires.level).toBe("SORCERER_STONE_REQUIREMENT_LEVEL");
    expect(up.requires.gearTier).toBe("SORCERER_STONE_REQUIREMENT_GEAR_TIER");
    expect(up.requires.rarity).toBeNull();
    expect(up.items[1]!.canCraft).toBe(true);
    expect(stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [OFF0]: 2, [DUST]: 10, [GOLD]: 500 }), tab: 0, selected: 0 }).items[1]!.canCraft).toBe(false);

    // a crit stone raises crit chance: it benefits
    const crit = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [CRIT0]: 1 }), tab: 1, selected: CRIT0 });
    expect(crit.rows[4]!.next?.up).toBe(true);
    expect(crit.tabName).toBe("COL_CRIT");
  });

  test("a worn stone: REMOVE with its cost, SWAP for another owned stone, the worn stat's colour", async () => {
    const g = await gd();
    const { before, unit } = await consistentHero(g, OFF0, 1050n);
    const worn = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({}), tab: 0, selected: 0 });
    expect(worn.worn).toEqual({ icon: `icons_inventory_stone/s${OFF0}`, cost: { icon: "icons_currency/gold", count: 100 } });
    expect(worn.buttons).toMatchObject({ unequip: true, swap: false, equip: false });
    expect(worn.rows[0]!.worn).toBe(true);
    expect(worn.rows[1]!.worn).toBe(false);

    const swap = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [CRIT0]: 1 }), tab: 1, selected: CRIT0 });
    expect(swap.buttons).toMatchObject({ unequip: false, swap: true, equip: false });
    expect(swap.rows[0]!.next).toEqual({ text: String(before.offense), up: false }); // the worn offense goes
    expect(swap.rows[11]!.next).toBeNull(); // the same power

    // the worn one selected: nothing changes, it still counts as a benefit (no alert)
    const same = stoneModel(HERO_ROW, unit, { gd: g, loc: LOC, owned: ownedOf({ [OFF0]: 1 }), tab: 0, selected: OFF0 });
    expect(same.rows.every((r) => r.next === null)).toBe(true);
    expect(same.benefits).toBe(true);
    expect(same.buttons).toMatchObject({ unequip: true, swap: false });
  });

  test("the crafting popup: gold as the cost, the other ingredients with owned / needed", async () => {
    const g = await gd();
    const c = stoneCrafting(OFF1, g, LOC, ownedOf({ [OFF0]: 1, [DUST]: 10, [GOLD]: 9999 }))!;
    expect(c.cost).toEqual({ icon: "icons_currency/gold", count: 500 });
    expect(c.ingredients.map((i) => [i.item, i.count, i.short])).toEqual([
      [DUST, "10 / 10", false],
      [OFF0, "<#FF4274>1</color> / 3", true],
    ]);
    expect(c).toMatchObject({ craftable: true, canCraft: false });
    expect(stoneCrafting(OFF0, g, LOC, ownedOf({}))).toMatchObject({ craftable: false, cost: null, ingredients: [] });
  });
});
