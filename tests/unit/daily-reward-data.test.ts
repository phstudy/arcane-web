import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import { Loc } from "../../src/content/loc";
import { DailyRewardSchema, PlayerSchema, type DailyReward } from "../../src/gen/serverproto_pb";
import { claimableDailyReward, claimedToday, gridButtons, gridState, GridState, rewardTabs, rewardTier } from "../../src/screens/daily-reward-data";

const NOW = 1_700_000_000;
const tier = (n: number, extra: Record<string, unknown> = {}) => ({ rewards: Array.from({ length: n }, (_, i) => ({ itemId: 13, count: (i + 1) * 100 })), ...extra });
const defs = [
  { id: 1, type: "PURCHASABLE", sortOrder: 300, tiers: [tier(3), tier(5, { nameKey: "T2", subtitleNameKey: "S2", image: "icons/pic" })] },
  { id: 2, type: "OCCASIONAL", sortOrder: 0, tiers: [tier(7)] },
  { id: 3, type: "PURCHASABLE", sortOrder: 100, tiers: [tier(4)] },
];
const gd = () => Gamedata.load({ tables: async () => ({ dailyReward: defs }) }, new Loc(new Map()), ["dailyReward"]);
const entry = (o: Omit<Partial<DailyReward>, "$typeName">) => create(DailyRewardSchema, o);
const player = (rewards: DailyReward[], open = true) =>
  create(PlayerSchema, { dailyRewards: rewards, unlockedFeatures: open ? [BigInt(featureId("DAILY_REWARD"))] : [] });

describe("purchased calendar tabs", () => {
  test("taken calendars and live offers, in sort order; completed, unknown and ended offers get none", async () => {
    const p = player([
      entry({ rewardId: 1n }),
      entry({ rewardId: 2n }),
      entry({ rewardId: 3n, isPreview: true, storeItemAvailableTime: BigInt(NOW + 60) }),
      entry({ rewardId: 3n, isPreview: true, storeItemAvailableTime: BigInt(NOW) }),
      entry({ rewardId: 1n, completed: true }),
      entry({ rewardId: 9n }),
    ]);
    const tabs = rewardTabs(p, await gd(), NOW);
    expect(tabs.map((t) => [Number(t.entry.rewardId), t.layout, t.entry.isPreview])).toEqual([
      [2, "path", false],
      [3, "grid", true],
      [1, "grid", false],
    ]);
  });
  test("none while the feature is locked", async () => {
    expect(rewardTabs(player([entry({ rewardId: 1n })], false), await gd(), NOW)).toEqual([]);
  });
});

describe("the calendar home opens on", () => {
  test("the first taken calendar whose next reward is due", () => {
    const p = player([
      entry({ rewardId: 1n, isPreview: true }),
      entry({ rewardId: 2n, resetTime: BigInt(NOW + 10) }),
      entry({ rewardId: 4n, completed: true }),
      entry({ rewardId: 3n, resetTime: BigInt(NOW - 1) }),
    ]);
    expect(claimableDailyReward(p, NOW)).toBe(3n);
    expect(claimableDailyReward(player([entry({ rewardId: 2n, resetTime: BigInt(NOW + 10) })]), NOW)).toBeNull();
  });
});

describe("a calendar's grid", () => {
  test("the tier the entry is on, with the rewards of the tiers before it", async () => {
    const t = rewardTier((await gd()).byId("dailyReward").get(1)!, { tierIndex: 1n });
    expect([t.rewards.length, t.nameKey, t.subtitleKey, t.image, t.before]).toEqual([5, "T2", "S2", "icons/pic", 3]);
  });
  test("each reward: claimed before the next, the next to claim unless taken today, the rest ahead", () => {
    const e = entry({ rewardIndex: 2n });
    expect([0, 1, 2, 3].map((i) => gridState(i, e, false))).toEqual([GridState.Claimed, GridState.Claimed, GridState.CanClaim, GridState.Unclaimed]);
    expect(gridState(2, e, true)).toBe(GridState.Unclaimed);
    expect(gridState(3, entry({ rewardIndex: 2n, completed: true }), false)).toBe(GridState.Claimed);
  });
  test("CLAIM for a taken calendar (pressable once the reset passed), BUY for an offer, the countdown", () => {
    const taken = entry({ resetTime: BigInt(NOW + 100) });
    expect(claimedToday(taken, NOW)).toBe(true);
    expect(gridButtons(taken, NOW)).toEqual({ claim: { shown: true, enabled: false }, buy: { shown: false, costItem: 0, cost: 0n }, timerUntil: NOW + 100 });
    expect(gridButtons(entry({ resetTime: BigInt(NOW - 1) }), NOW).claim).toEqual({ shown: true, enabled: true });
    expect(gridButtons(entry({ resetTime: BigInt(NOW - 1) }), NOW).timerUntil).toBeNull();
    const offer = entry({ isPreview: true, storeItemAvailableTime: BigInt(NOW + 50), storeItemCostItemId: 31n, storeItemCostCount: 400n });
    expect(gridButtons(offer, NOW)).toEqual({ claim: { shown: false, enabled: false }, buy: { shown: true, costItem: 31, cost: 400n }, timerUntil: NOW + 50 });
  });
});
