import { describe, expect, test } from "vitest";
import {
  abilityLevel,
  abilityLevels,
  abilityPreventReasons,
  canCraft,
  canPromote,
  canTierUpGear,
  equipRefusal,
  gearSlots,
  gearSlotState,
  opensAtEnd,
  ownedBy,
  promotionGoldCost,
  promotionMaterialRequired,
  promotionTable,
  statsAtLevel,
  trainingCost,
  trainingPreview,
  trainingRange,
  trainingStatus,
  trainingTable,
  type Owned,
} from "../../src/screens/unit-upgrades";
import { GEAR, GOLD, HERO_ROW, POTIONS, TOKENS, gamedata, heroUnit, playerWith } from "../support/unit-gamedata";

// The rules the unit screens check before sending an upgrade, as the original decides them.

const owns = (items: Record<number, number>): Owned => (id) => items[id] ?? 0;

describe("level up", () => {
  test("refused at the table's last level and above the player's level; short of potions or gold it still opens", async () => {
    const t = trainingTable(await gamedata());
    const rich = owns({ [POTIONS]: 1000, [GOLD]: 100000 });
    expect(trainingStatus(heroUnit({ level: 6n }), 10, rich, t)).toBe("max-level");
    expect(trainingStatus(heroUnit({ level: 5n }), 5, rich, t)).toBe("capped-at-player-level");
    expect(trainingStatus(heroUnit({ level: 3n }), 5, rich, t)).toBe("can-train");
    expect(trainingStatus(heroUnit({ level: 3n }), 5, owns({ [POTIONS]: 29, [GOLD]: 1000 }), t)).toBe("insufficient-materials");
    expect(trainingStatus(heroUnit({ level: 3n }), 5, owns({ [POTIONS]: 30, [GOLD]: 299 }), t)).toBe("insufficient-currency");
  });

  test("a level up's stat preview: the unit's stats moved by the growth between the two levels", async () => {
    const gd = await gamedata();
    // rarity 2: offense grows 0.2 × 0.5 = 0.1 of its base (10) per level, health 0.2 × 0.7 = 0.14 of 300
    const unit = heroUnit({ rarity: 2n, level: 3n, offense: 1234n, defense: 567n, health: 89012n, gearSlotEquipped: [true, true, false, false, false, false] });
    expect(statsAtLevel(HERO_ROW, unit, 3, gd)).toEqual({
      offense: Math.floor(10 + 10 * Math.fround(Math.fround(Math.fround(0.2) * 0.5) * 2) + 10 + 7), // slot a alone, slot b shares
      defense: Math.floor(20 + 20 * Math.fround(Math.fround(Math.fround(0.2) * 0.25) * 2)),
      health: Math.floor(300 + 300 * Math.fround(Math.fround(Math.fround(0.2) * Math.fround(0.7)) * 2) + 60),
    });
    const p = trainingPreview(HERO_ROW, unit, 5, gd);
    expect(p.offense).toBe(1234 + 2);
    expect(p.defense).toBe(567 + 2);
    expect(p.health).toBe(89012 + 84);
    expect(trainingPreview(HERO_ROW, unit, 3, gd)).toEqual({ offense: 1234, defense: 567, health: 89012 });
  });

  test("a row's star progression adds its own rarity's entry to the base, and the level growth multiplies the sum", async () => {
    const gd = await gamedata();
    const stars = [{ offense: 0, health: 0 }, { offense: 4, health: 36 }, { offense: 4, health: 36 }];
    const row = { ...HERO_ROW, rarityProgression: stars };
    const unit = heroUnit({ rarity: 2n, level: 1n, gearSlotEquipped: [false, false, false, false, false, false] });
    // one entry, not a running sum: 10 + 4 at level 1 (no gear equipped: the tier's slots give nothing)
    expect(statsAtLevel(row, unit, 1, gd).offense).toBe(statsAtLevel(HERO_ROW, unit, 1, gd).offense + 4);
    expect(statsAtLevel(row, heroUnit({ rarity: 3n, level: 1n, gearSlotEquipped: [false, false, false, false, false, false] }), 1, gd).offense).toBe(statsAtLevel(HERO_ROW, unit, 1, gd).offense + 4);
    // level 3 at rarity 2: (10 + 4) grown by 0.1 per level
    const grown = statsAtLevel(row, unit, 3, gd).offense - statsAtLevel(row, unit, 1, gd).offense;
    expect(grown).toBe(Math.floor(14 * Math.fround(Math.fround(Math.fround(0.2) * 0.5) * 2)));
  });

  test("the cost of several levels is the sum of each level reached", async () => {
    const t = trainingTable(await gamedata());
    expect(trainingCost(3, 5, t)).toEqual({ xp: 70, gold: 700 });
    expect(trainingCost(3, 3, t)).toEqual({ xp: 0, gold: 0 });
  });

  test("the slider runs from the unit's level to the player's; it starts at the highest affordable level", async () => {
    const t = trainingTable(await gamedata());
    // 70 potions reach level 5 (30 + 40) but not 6
    expect(trainingRange(heroUnit({ level: 3n }), 6, owns({ [POTIONS]: 70, [GOLD]: 10000 }), t)).toEqual({ min: 3, max: 6, initial: 5, capped: 5 });
    // nothing affordable: still one level up, and the marker sits on the unit's own level
    expect(trainingRange(heroUnit({ level: 3n }), 6, owns({}), t)).toEqual({ min: 3, max: 6, initial: 4, capped: 3 });
    // everything affordable: the player's level caps it, no marker
    expect(trainingRange(heroUnit({ level: 3n }), 5, owns({ [POTIONS]: 1000, [GOLD]: 100000 }), t)).toEqual({ min: 3, max: 5, initial: 5, capped: null });
    // affordable past the player's level: no marker either
    expect(trainingRange(heroUnit({ level: 3n }), 4, owns({ [POTIONS]: 70, [GOLD]: 10000 }), t)).toEqual({ min: 3, max: 4, initial: 4, capped: null });
  });
});

describe("promotion and unlock", () => {
  test("the next star's shards and gold; unlocking sums the shards up to the unlock rarity and costs no gold here", async () => {
    const t = promotionTable(await gamedata());
    expect(promotionMaterialRequired(HERO_ROW, heroUnit({ rarity: 2n }), t)).toBe(25);
    expect(promotionGoldCost(HERO_ROW, heroUnit({ rarity: 2n }), t)).toBe(2000);
    expect(promotionMaterialRequired(HERO_ROW, heroUnit({ rarity: 3n }), t)).toBe(0);
    expect(promotionMaterialRequired(HERO_ROW, undefined, t)).toBe(25);
    expect(promotionGoldCost(HERO_ROW, undefined, t)).toBe(0);
  });

  test("offered only with the shards and the gold on hand, never at the last star", async () => {
    const t = promotionTable(await gamedata());
    expect(canPromote(HERO_ROW, heroUnit({ rarity: 2n }), owns({ [TOKENS]: 25, [GOLD]: 2000 }), t)).toBe(true);
    expect(canPromote(HERO_ROW, heroUnit({ rarity: 2n }), owns({ [TOKENS]: 24, [GOLD]: 2000 }), t)).toBe(false);
    expect(canPromote(HERO_ROW, heroUnit({ rarity: 2n }), owns({ [TOKENS]: 25, [GOLD]: 1999 }), t)).toBe(false);
    expect(canPromote(HERO_ROW, heroUnit({ rarity: 3n }), owns({ [TOKENS]: 999, [GOLD]: 99999 }), t)).toBe(false);
    expect(canPromote(HERO_ROW, undefined, owns({ [TOKENS]: 25 }), t)).toBe(true);
  });
});

describe("gear", () => {
  const items = async () => (await gamedata()).byId("inventoryItem");

  test("a slot's state: equipped, owned (meeting the level or not), craftable, or to be found", async () => {
    const unit = heroUnit({ level: 3n });
    const slots = gearSlots(HERO_ROW, unit);
    const have = owns({ [GEAR.b]: 1, [GEAR.c]: 2, [GEAR.thread]: 3 });
    const it = await items();
    expect(slots.map((_, i) => gearSlotState(unit, slots, i, have, it))).toEqual(["equipped", "can-equip", "can-equip-fails-requirements", "unequipped", "can-craft", "unequipped"]);
    expect(gearSlotState(unit, slots, 6, have, it)).toBe("undefined");
  });

  test("the view opens scrolled to its end only for a slot to be found whose item has a recipe", async () => {
    const it = await items();
    // unequipped with a recipe (its ingredients missing): the end
    expect(opensAtEnd("unequipped", GEAR.craftable, it)).toBe(true);
    // no recipe (a basic item), or a slot equipped, owned or craftable: the start
    expect(opensAtEnd("unequipped", GEAR.a, it)).toBe(false);
    expect(opensAtEnd("can-craft", GEAR.craftable, it)).toBe(false);
    expect(opensAtEnd("equipped", GEAR.craftable, it)).toBe(false);
    expect(opensAtEnd("can-equip", GEAR.craftable, it)).toBe(false);
  });

  test("crafting needs every ingredient, counting what the recipe's other ingredients already use", async () => {
    const it = await items();
    expect(canCraft(GEAR.craftable, owns({ [GEAR.thread]: 3 }), it)).toBe(true);
    expect(canCraft(GEAR.craftable, owns({ [GEAR.thread]: 5 }), it, 2)).toBe(false);
    expect(canCraft(GEAR.a, owns({}), it)).toBe(false); // no recipe
  });

  test("tier up: every slot equipped and a tier above", () => {
    expect(canTierUpGear(heroUnit({ gearSlotEquipped: [true, true, true, true, true, true] }), HERO_ROW)).toBe(true);
    expect(canTierUpGear(heroUnit(), HERO_ROW)).toBe(false);
    expect(canTierUpGear(heroUnit({ gearTier: 2n, gearSlotEquipped: [true, true, true, true, true, true] }), HERO_ROW)).toBe(false);
  });

  test("an equip tap on anything but an owned item shows why", () => {
    expect(equipRefusal("can-equip")).toBeNull();
    expect(equipRefusal("equipped")).toEqual({ key: "UNIT_GEAR_ALREADY_EQUIPPED", negative: false });
    expect(equipRefusal("can-equip-fails-requirements")).toEqual({ key: "UNIT_GEAR_FAILS_REQUIREMENTS", negative: true });
    expect(equipRefusal("can-craft")).toEqual({ key: "UNIT_GEAR_CANT_EQUIP", negative: true });
  });
});

describe("abilities", () => {
  test("a unit's level of an ability is kept under the ability's id", () => {
    const unit = heroUnit({ abilityLevel: [1n, 2n, 0n] });
    expect(abilityLevel(unit, HERO_ROW, 0)).toBe(1); // id 0
    expect(abilityLevel(unit, HERO_ROW, 1)).toBe(0); // id 2
    expect(abilityLevel(unit, HERO_ROW, 2)).toBe(2); // id 1
    expect(abilityLevel(undefined, HERO_ROW, 0)).toBe(0);
  });

  test("what keeps the selected level from being bought, in the order a tap reports it", () => {
    const [, next] = abilityLevels(HERO_ROW.abilities[0]!);
    const unit = heroUnit({ gearTier: 1n });
    const have = owns({ 133: 50, [GOLD]: 5000 });
    expect(abilityPreventReasons(unit, next!, 1, 1, have)).toEqual(["unmet-gear-tier"]);
    expect(abilityPreventReasons(heroUnit({ gearTier: 3n }), next!, 1, 1, have)).toEqual([]);
    expect(abilityPreventReasons(heroUnit({ gearTier: 3n }), next!, 1, 1, owns({}))).toEqual(["missing-ingredients"]);
    expect(abilityPreventReasons(heroUnit({ gearTier: 3n }), next!, 2, 1, have)).toEqual(["need-previous-level"]);
    expect(abilityPreventReasons(undefined, next!, 1, 0, have, false)).toEqual(["upgrades-blocked", "unit-locked"]);
  });
});

test("the items a player owns, by id", () => {
  const owned = ownedBy(playerWith([], { [GOLD]: 5, [POTIONS]: 7 }));
  expect([owned(GOLD), owned(POTIONS), owned(999)]).toEqual([5, 7, 0]);
});

describe("F22: buy-and-equip", () => {
  test("buy and equip is offered to VIP players for an item with such a cost that is not on hand, once the level is met", async () => {
    const { buyAndEquipCost, buyAndEquipEligible, isVip } = await import("../../src/screens/unit-upgrades");
    const items = new Map([[1, { buyAndEquipCost: { itemId: 31, count: 40 } }], [2, { buyAndEquipCost: { itemId: 0, count: 0 } }]]);
    const cost = buyAndEquipCost(items, 1);
    expect(cost).toEqual({ item: 31, count: 40 });
    expect(buyAndEquipCost(items, 2)).toBeNull();
    expect(isVip(playerWith([], {}), 100)).toBe(false);
    expect(buyAndEquipEligible(true, "unequipped", cost, true)).toBe(true);
    expect(buyAndEquipEligible(true, "can-craft", cost, true)).toBe(true);
    expect(buyAndEquipEligible(false, "unequipped", cost, true)).toBe(false);
    expect(buyAndEquipEligible(true, "can-equip", cost, true)).toBe(false);
    expect(buyAndEquipEligible(true, "equipped", cost, true)).toBe(false);
    expect(buyAndEquipEligible(true, "unequipped", null, true)).toBe(false);
    expect(buyAndEquipEligible(true, "unequipped", cost, false)).toBe(false);
  });

});
