import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { InventoryItemSchema, PlayerActivitySchema, PlayerActivityType as T, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import {
  activeSeason,
  canBuyLevel,
  claimRefusal,
  hasGold,
  hasPlatinum,
  levelOf,
  missedRewards,
  nextLevelReward,
  nextWeekStart,
  PASSPORT_FEATURE,
  passportUnlocked,
  questBar,
  seasonOf,
  seasonQuests,
  tierColumn,
  type LevelTable,
} from "../../src/screens/passport-data";

const DAY = 86400;
const TABLE: LevelTable = { xpRequired: [0, 0, 500, 1000, 1500], costItem: 31, cost: [0, 0, 100, 100, 100] };
const reward = (itemId: number, count: number) => ({ itemId, count });
const ROW = {
  id: 7,
  nameKey: "SEASON_NAME",
  passportItem: 100,
  platinumPassportItem: 200,
  xpItem: 300,
  beginTimestamp: 1_000,
  endTimestamp: 2_000,
  weeks: [{ activities: [1, 2] }, { activities: [3] }],
  levelRewards: [
    { free: [], premium: [], platinum: [] },
    { free: [], premium: [], platinum: [] },
    { free: [reward(13, 200)], premium: [reward(31, 20), reward(40, 6)], platinum: [reward(13, 4000)] },
    { free: [reward(50, 4)], premium: [reward(31, 100)], platinum: [] },
    { free: [], premium: [reward(13, 1000)], platinum: [reward(60, 2)] },
  ],
};
const season = seasonOf(ROW, { id: 7n, begin: 10 * DAY, end: 24 * DAY });

function player(items: [number, number][] = [], features: bigint[] = [BigInt(PASSPORT_FEATURE)]): Player {
  return create(PlayerSchema, { itemInventory: items.map(([id, count]) => create(InventoryItemSchema, { id: BigInt(id), count: BigInt(count) })), unlockedFeatures: features });
}
const quest = (id: number, type: T, cur: number, req: number, sortOrder = 0) =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), type, currentValue: BigInt(cur), requiredValue: BigInt(req), sortOrder: BigInt(sortOrder) });

describe("the season", () => {
  test("the active season is the one whose served window holds now (the gamedata's own windows are not used)", () => {
    const rows = [ROW, { ...ROW, id: 8 }];
    const windows = [
      { id: 7n, begin: 10 * DAY, end: 24 * DAY },
      { id: 8n, begin: 24 * DAY, end: 38 * DAY },
    ];
    expect(activeSeason(rows, windows, 12 * DAY)?.id).toBe(7);
    expect(activeSeason(rows, windows, 24 * DAY)?.id).toBe(8);
    expect(activeSeason(rows, windows, 38 * DAY)).toBeNull();
    expect(activeSeason(rows, [], 1_500)?.id).toBe(7); // no served windows: the content set's own
  });

  test("quest weeks unlock every 7 days from the begin; none after the last week", () => {
    expect(nextWeekStart(season, 11 * DAY)).toBe(17 * DAY);
    expect(nextWeekStart(season, 18 * DAY)).toBeNull(); // two weeks: the second is the last
  });

  test("the passes and the feature", () => {
    expect(hasGold(player([[100, 1]]), season)).toBe(true);
    expect(hasGold(player([[200, 1]]), season)).toBe(false); // Gold is its own item
    expect(hasPlatinum(player([[200, 1]]), season)).toBe(true);
    expect(hasPlatinum(player([[200, 1]]), { ...season, platinumItem: 0 })).toBe(false);
    expect(passportUnlocked(player())).toBe(true);
    expect(passportUnlocked(player([], []))).toBe(false);
  });
});

describe("tiers", () => {
  test("the tier is the highest step the XP reaches (1 at the start, the last one at most)", () => {
    expect(levelOf(TABLE, 0)).toBe(1);
    expect(levelOf(TABLE, 499)).toBe(1);
    expect(levelOf(TABLE, 500)).toBe(2);
    expect(levelOf(TABLE, 99_999)).toBe(4);
    expect(canBuyLevel(TABLE, 3)).toBe(true);
    expect(canBuyLevel(TABLE, 4)).toBe(false);
  });

  test("a column: the tier in progress shows its XP and BUY; passed tiers are claimed on the tracks whose pass is held", () => {
    const current = tierColumn(season, TABLE, 32, 0, false, false);
    expect(current).toMatchObject({ tier: 2, current: true, xp: 32, span: 500, cost: 100 });
    expect(current.fill).toBeCloseTo(32 / 500);
    expect(current.tracks.free).toEqual({ items: [reward(13, 200)], locked: false, claimed: false });
    expect(current.tracks.premium.locked).toBe(true);

    const passed = tierColumn(season, TABLE, 1200, 0, true, false);
    expect(passed).toMatchObject({ current: false, fill: 1 });
    expect(passed.tracks.free.claimed).toBe(true);
    expect(passed.tracks.premium).toMatchObject({ locked: false, claimed: true });
    expect(passed.tracks.platinum).toMatchObject({ locked: true, claimed: false });

    const ahead = tierColumn(season, TABLE, 32, 2, true, true);
    expect(ahead).toMatchObject({ tier: 4, current: false, fill: 0, last: true });
  });

  test("the quests bar: the next tier and the XP into it; maxed at the last", () => {
    expect(questBar(TABLE, 1, 32)).toMatchObject({ maxed: false, tier: 2, xp: 32, span: 500, cost: 100 });
    expect(questBar(TABLE, 4, 2000)).toMatchObject({ maxed: true });
  });

  test("the next tier's reward: Platinum's first with Platinum, Gold's with Gold, else the free one", () => {
    expect(nextLevelReward(season, 1, false, false)).toEqual(reward(13, 200));
    expect(nextLevelReward(season, 1, true, false)).toEqual(reward(31, 20));
    expect(nextLevelReward(season, 1, true, true)).toEqual(reward(13, 4000));
    expect(nextLevelReward(season, 2, true, true)).toEqual(reward(31, 100)); // tier 3 has no Platinum reward
    expect(nextLevelReward(season, 4, false, false)).toBeNull();
  });

  test("what a pass would have paid by now: summed per item up to the tier; none when nothing", () => {
    expect(missedRewards(season, 3, "premium")).toEqual([reward(31, 120), reward(40, 6)]);
    expect(missedRewards(season, 1, "premium")).toBeNull();
  });
});

describe("quests", () => {
  test("only passholder quests; without Gold the Gold quests last; then the furthest along, then by sort order", () => {
    const p = player();
    p.activities = [
      quest(1, T.SEASONAL_PLAYER_ACTIVITY, 5, 5, 10),
      quest(2, T.SEASONAL_FREE_PLAYER_ACTIVITY, 1, 5, 20),
      quest(3, T.SEASONAL_FREE_PLAYER_ACTIVITY, 1, 5, 10),
      quest(4, T.DAILY_PLAYER_ACTIVITY, 5, 5),
      quest(5, T.SEASONAL_FREE_PLAYER_ACTIVITY, 4, 5, 30),
    ];
    expect(seasonQuests(p, false).map((q) => Number(q.definitionId))).toEqual([5, 3, 2, 1]);
    expect(seasonQuests(p, true).map((q) => Number(q.definitionId))).toEqual([1, 5, 3, 2]);
  });

  test("CLAIM: an unfinished quest says so; a Gold quest needs the Gold pass", () => {
    expect(claimRefusal(quest(1, T.SEASONAL_FREE_PLAYER_ACTIVITY, 1, 5), true)).toBe("PLAYER_ACTIVITY_INCOMPLETE");
    expect(claimRefusal(quest(1, T.SEASONAL_PLAYER_ACTIVITY, 5, 5), false)).toBe("PASSPORT_SEASON_ACTIVITY_PREMIUM_CLAIM_FAIL");
    expect(claimRefusal(quest(1, T.SEASONAL_PLAYER_ACTIVITY, 5, 5), true)).toBeNull();
  });
});

describe("rewards popup and missed rewards", () => {
  test("a tier's rewards popup: BUY only on the next tier with a usable track; otherwise why not", async () => {
    const { multiRewardState } = await import("../../src/screens/passport-data");
    // level 1: tier 2 is the next one
    expect(multiRewardState(1, 2, "free", false, false, true)).toEqual({ buy: true, reason: null });
    expect(multiRewardState(1, 2, "premium", false, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PREMIUM" });
    expect(multiRewardState(1, 2, "platinum", true, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PLATINUM" });
    expect(multiRewardState(1, 3, "free", false, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_FUTURE_TIER" });
    expect(multiRewardState(1, 2, "free", false, false, false)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_FUTURE_TIER" }); // no tier left to buy
    // reached tiers
    expect(multiRewardState(3, 2, "premium", true, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_ALREADY_EARNED" });
    expect(multiRewardState(3, 2, "premium", false, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PREMIUM" });
    expect(multiRewardState(3, 2, "platinum", true, false, true)).toEqual({ buy: false, reason: "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PLATINUM" });
  });

  test("missed rewards in the inventory's sort order: an item's own place, else the last place of its type, else last", async () => {
    const { missedRewards, itemSortOrder } = await import("../../src/screens/passport-data");
    const order = [
      { itemId: 0, itemType: "PROFILE_TROPHY" },
      { itemId: 31, itemType: "CURRENCY" },
      { itemId: 0, itemType: "CURRENCY" },
      { itemId: 0, itemType: "CHARACTER_SHARD" },
    ];
    const types = new Map([
      [31, "CURRENCY"],
      [40, "CHARACTER_SHARD"],
      [13, "CURRENCY"],
      [99, "OTHER"],
    ]);
    const sortOf = (id: number) => itemSortOrder(order, id, types.get(id) ?? "");
    expect([31, 13, 40, 99].map(sortOf)).toEqual([1, 2, 3, 4]);
    const s = { ...season, rewards: [{ free: [], premium: [reward(99, 1), reward(40, 6)], platinum: [] }, { free: [], premium: [reward(13, 5), reward(31, 2)], platinum: [] }] };
    expect(missedRewards(s, 1, "premium", sortOf)).toEqual([reward(31, 2), reward(13, 5), reward(40, 6), reward(99, 1)]);
  });

});

describe("served seasons in a session", () => {
  test("a delta that does not fit the content set is asked for once and kept; a failed fetch is tried again", async () => {
    const { seasonWindows } = await import("../../src/screens/passport-season");
    let fetches = 0;
    let reads = 0;
    const bad = { conn: { gamedataDelta: async () => (fetches++, new Uint8Array([1])) }, assets: { seasonWindows: async () => (reads++, Promise.reject(new Error("for another gamedata"))) }, gamedata: async () => ({}) };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await expect(seasonWindows(bad as never)).rejects.toThrow(/do not fit this content set/);
      await expect(seasonWindows(bad as never)).rejects.toThrow(/do not fit/);
    } finally {
      console.warn = warn;
    }
    expect([fetches, reads]).toEqual([1, 1]);
    let tries = 0;
    const offline = { conn: { gamedataDelta: async () => (tries++ ? null : Promise.reject(new Error("offline"))) }, assets: { seasonWindows: async () => [] }, gamedata: async () => ({}) };
    await expect(seasonWindows(offline as never)).rejects.toThrow("offline");
    await Promise.resolve();
    expect(await seasonWindows(offline as never)).toEqual([]);
  });

  test("the preview's dates are the season's first and last day in the player's time zone", async () => {
    const { seasonDates } = await import("../../src/screens/passport-bindings");
    const loc = { t: (_k: string, a: unknown, b: unknown) => `${a} - ${b}` };
    const s = { ...season, begin: Date.UTC(2026, 10, 14, 3), end: Date.UTC(2026, 10, 28, 3) };
    const at = { ...s, begin: s.begin / 1000, end: s.end / 1000 };
    expect(seasonDates(at, loc as never, "UTC")).toBe("November 14 - November 28");
    expect(seasonDates(at, loc as never, "America/Los_Angeles")).toBe("November 13 - November 27");
  });
});
