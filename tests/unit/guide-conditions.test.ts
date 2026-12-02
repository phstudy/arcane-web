import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PlayerActivitySchema } from "../../src/gen/serverproto_pb";
import { passesCondition } from "../../src/screens/guide-conditions";
import { Gamedata } from "../../src/content/gamedata";
import { GEAR, gamedata, heroUnit, HERO, LOC, playerWith, TABLES } from "../support/unit-gamedata";

const cond = (condition: string, content = 0n) => ({ condition, conditionContent: content });

describe("a guide group's display condition", () => {
  test("NONE always holds; stamps without the store's reward and crafting with no unit at the tier do not", async () => {
    const gd = await gamedata();
    const p = playerWith([], {});
    expect(passesCondition(cond("NONE"), p, gd)).toBe(true);
    expect(passesCondition(cond("STAMPS_AVAILABLE"), p, gd)).toBe(false);
    expect(passesCondition(cond("ANY_UNIT_CAN_CRAFT_ANY_UNOWNED_GEAR_AT_GEAR_TIER", 3n), p, gd)).toBe(false);
  });

  test("a unit that can equip gear: the named unit has an open slot whose piece the player owns", async () => {
    const gd = await gamedata();
    const u = heroUnit();
    expect(passesCondition(cond("UNIT_CAN_EQUIP_GEAR", BigInt(HERO)), playerWith([u], {}), gd)).toBe(false);
    expect(passesCondition(cond("UNIT_CAN_EQUIP_GEAR", BigInt(HERO)), playerWith([u], { [GEAR.b]: 1 }), gd)).toBe(true);
    expect(passesCondition(cond("UNIT_CAN_EQUIP_GEAR", 99n), playerWith([u], { [GEAR.b]: 1 }), gd)).toBe(false);
  });

  test("an activity that can be claimed, a club, a quest multiplier", async () => {
    const gd = await gamedata();
    const p = playerWith([], {});
    p.activities.push(create(PlayerActivitySchema, { definitionId: 5n, requiredValue: 6n, currentValue: 5n }));
    expect(passesCondition(cond("PLAYER_ACTIVITY_CAN_BE_CLAIMED", 5n), p, gd)).toBe(false);
    p.activities[0]!.currentValue = 6n;
    expect(passesCondition(cond("PLAYER_ACTIVITY_CAN_BE_CLAIMED", 5n), p, gd)).toBe(true);
    expect(passesCondition(cond("PLAYER_IS_IN_CLUB"), p, gd)).toBe(false);
    p.clubId = "c";
    expect(passesCondition(cond("PLAYER_IS_IN_CLUB"), p, gd)).toBe(true);
    expect(passesCondition(cond("QUEST_REWARD_MULTIPLIER_AVAILABLE"), p, gd)).toBe(false);
    p.questRewardMultiplier = 2;
    expect(passesCondition(cond("QUEST_REWARD_MULTIPLIER_AVAILABLE"), p, gd)).toBe(true);
  });

  test("a spell that can be unlocked: not owned, and every ingredient of its first level owned", async () => {
    const spell = { id: 9, levels: [{ recipe: { ingredients: [{ itemId: 77, count: 10 }] } }] };
    const gd = await Gamedata.load({ tables: async (n) => Object.fromEntries(n.map((k) => [k, k === "spell" ? [spell] : structuredClone((TABLES as Record<string, unknown>)[k])])) }, LOC, [...Object.keys(TABLES), "spell"]);
    expect(passesCondition(cond("SPELL_CAN_BE_UNLOCKED", 9n), playerWith([], { 77: 9 }), gd)).toBe(false);
    const p = playerWith([], { 77: 10 });
    expect(passesCondition(cond("SPELL_CAN_BE_UNLOCKED", 9n), p, gd)).toBe(true);
    p.spellInventory.push({ definitionId: 9n } as never);
    expect(passesCondition(cond("SPELL_CAN_BE_UNLOCKED", 9n), p, gd)).toBe(false);
  });

  test("the conditions the player data does not hold read the facts; unknown facts wait", async () => {
    const gd = await gamedata();
    const p = playerWith([], {});
    const now = { now: 0 };
    expect(passesCondition(cond("PASSPORT_SEASON_ACTIVE", 4n), p, gd, now)).toBe(false);
    expect(passesCondition(cond("PASSPORT_SEASON_ACTIVE", 4n), p, gd, { now: 0, activePassportSeason: 4n })).toBe(true);
    expect(passesCondition(cond("PASSPORT_SEASON_ACTIVE", 4n), p, gd, { now: 0, activePassportSeason: 5n })).toBe(false);
    expect(passesCondition(cond("PLAYER_IN_ACTIVE_EXPEDITION"), p, gd, now)).toBe(false);
    expect(passesCondition(cond("PLAYER_NOT_IN_ACTIVE_EXPEDITION"), p, gd, now)).toBe(false);
    expect(passesCondition(cond("PLAYER_NOT_IN_ACTIVE_EXPEDITION"), p, gd, { now: 0, inActiveExpedition: false })).toBe(true);
    expect(passesCondition(cond("PLAYER_IN_ACTIVE_EXPEDITION"), p, gd, { now: 0, inActiveExpedition: true })).toBe(true);
    expect(passesCondition(cond("HYPER_DRIVE_BUNDLE_AVAILABLE"), p, gd, { now: 0, storeTabTypes: new Set([11]) })).toBe(true);
    expect(passesCondition(cond("MAGIC_LEAP_AVAILABLE"), p, gd, { now: 0, storeTabTypes: new Set([11]) })).toBe(false);
    expect(passesCondition(cond("STAMPS_AVAILABLE"), p, gd, { now: 0, stampsShown: true, stampReward: true })).toBe(true);
    expect(passesCondition(cond("MAGIC_LEAP_AVAILABLE"), p, gd, { now: 0, storeTabTypes: new Set([10]) })).toBe(true);
  });

  test("stamps: none while the feature does not show, whatever the store answered", async () => {
    const gd = await gamedata();
    expect(passesCondition(cond("STAMPS_AVAILABLE"), playerWith([], {}), gd, { now: 0, stampsShown: false, stampReward: true })).toBe(false);
    expect(passesCondition(cond("STAMPS_AVAILABLE"), playerWith([], {}), gd, { now: 0, stampReward: true })).toBe(false);
  });

  test("an activity must be named; friendly brawls follow the kill switch; a condition id the game does not know holds", async () => {
    const gd = await gamedata();
    const p = playerWith([], {});
    p.activities.push(create(PlayerActivitySchema, { definitionId: 5n, requiredValue: 6n, currentValue: 6n }));
    expect(passesCondition(cond("PLAYER_ACTIVITY_CAN_BE_CLAIMED"), p, gd)).toBe(false);
    expect(passesCondition(cond("SOCIAL_PVP_AVAILABLE"), p, gd)).toBe(true);
    expect(passesCondition(cond("SOMETHING_ELSE"), p, gd)).toBe(true);
    // a content id the condition needs: 0 never holds
    expect(passesCondition(cond("CAMPAIGN_HAS_INSTANT_BATTLE_AVAILABLE"), p, gd)).toBe(false);
    expect(passesCondition(cond("CAN_EQUIP_AND_DOESNT_OWN_GEAR_ITEM"), p, gd)).toBe(false);
  });
});


describe("the gear the player's units can use", () => {
  test("each owned unit's current tier slots not equipped, with the gear pieces their recipes are made of", async () => {
    const { usableGear } = await import("../../src/screens/unit-upgrades");
    const { UnitSchema } = await import("../../src/gen/serverproto_pb");
    const defs = new Map([[1, { id: 1, gearTiers: [{ slot: [{ gearItem: 10 }, { gearItem: 11 }] }, { slot: [{ gearItem: 20 }] }] }]]);
    const items = new Map([
      [10, { id: 10, type: "UNIT_GEAR", recipe: { ingredients: [{ itemId: 12, count: 1 }, { itemId: 99, count: 5 }] } }],
      [11, { id: 11, type: "UNIT_GEAR" }],
      [12, { id: 12, type: "UNIT_GEAR", recipe: { ingredients: [{ itemId: 13, count: 2 }] } }],
      [13, { id: 13, type: "UNIT_GEAR" }],
      [99, { id: 99, type: "CURRENCY" }],
    ]);
    const unit = create(UnitSchema, { definitionId: 1n, gearTier: 1n, gearSlotEquipped: [false, true] });
    expect([...usableGear([unit], defs, items)].sort((a, b) => a - b)).toEqual([10, 12, 13]);
  });
});
