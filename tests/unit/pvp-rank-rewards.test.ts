import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PvpRankRewardPreviewResponseSchema } from "../../src/gen/serverproto_pb";
import { applyRankRewardBindings, RANK_REWARDS, RANK_ROW, rankRewardsData, rankRewardTexts, setPayoutTimer } from "../../src/screens/pvp-rank-rewards";
import { build, image, label, other, raw, view } from "../support/ui-tree";
import { rewardItem } from "../support/reward-item";

const loc = new Loc(
  new Map([
    ["PVP_RANK_REWARDS_TITLE", "WEEKLY ARENA RANK REWARDS"],
    ["PVP_RANK_REWARDS_SEASON_TITLE", "SEASON ARENA RANK REWARDS"],
    ["B3", "BRONZE III"],
    ["B2", "BRONZE II"],
    ["TIME_SUFFIX_DAY", "d"],
    ["TIME_SUFFIX_HOUR", "h"],
    ["TIME_SUFFIX_MINUTE", "m"],
  ]),
);
const CUR: [number, number, number, number] = [1, 0, 0, 1];
const NOT: [number, number, number, number] = [0, 0, 1, 1];

function popup() {
  const row = build("PvpRankRewardListItem", {
    [RANK_ROW.glow]: [image()],
    [RANK_ROW.background]: [image()],
    [RANK_ROW.title]: [label("*RANK")],
    [RANK_ROW.icon]: [raw()],
    [RANK_ROW.points]: [label("5")],
    [RANK_ROW.current]: [],
    [RANK_ROW.rewards]: [image()],
  });
  row.components.push(other("PvpRankRewardListItem", { prefabRefs: { _rewardListItem: "shared:item" }, colorRefs: { _currentRankColor: CUR, _notCurrentRankColor: NOT } }));
  const root = build("PvpRankRewardsView", {
    [RANK_REWARDS.scrim]: [image()],
    [RANK_REWARDS.title]: [label()],
    [RANK_REWARDS.close]: [image()],
    [RANK_REWARDS.list]: [other("WrappedScrollRect")],
    [RANK_REWARDS.content]: [],
    [RANK_REWARDS.payout]: [image()],
    [RANK_REWARDS.payoutTime]: [label()],
  });
  root.find(RANK_REWARDS.content).children.push(row); // the prefab holds its list item inline
  return view("ui_view_pvprankrewardsview", root, { "shared:item": rewardItem() });
}

const gd = () =>
  Gamedata.load(
    { tables: async () => ({ inventoryItem: [{ id: 13, icon: "icons/gold" }, { id: 7, icon: "icons/token" }], pvpRank: [{ id: 1, rankNameKey: "B3", icon: "r1", minScore: 0 }, { id: 2, rankNameKey: "B2", icon: "r2", minScore: 75 }] }) },
    loc,
    ["inventoryItem", "pvpRank"],
  );
const preview = create(PvpRankRewardPreviewResponseSchema, {
  nextPayoutTime: 1000n + 2n * 86400n + 15n * 3600n,
  seasonEndTime: 1000n + 61n * 86400n,
  rankRewardPreviews: [
    { pvpRankId: 1n, weeklyPayout: [{ itemId: 7n, count: 1n }, { itemId: 13n, count: 6000n }], seasonPayout: [{ itemId: 13n, count: 50000n }] },
    { pvpRankId: 2n, weeklyPayout: [{ itemId: 7n, count: 1n }, { itemId: 13n, count: 6500n }, { itemId: 13n, count: 1n }, { itemId: 13n, count: 2n }] },
    { pvpRankId: 99n, weeklyPayout: [{ itemId: 13n, count: 1n }] },
  ],
});

describe("arena rank rewards", () => {
  test("weekly: every league in order with its trophies and at most three rewards, the player's marked, the payout countdown", async () => {
    const v = popup();
    applyRankRewardBindings(v, rankRewardsData(preview, "weekly", 80n, await gd()), 1000, loc, new Map());
    expect(rankRewardTexts(v)).toEqual({
      title: "WEEKLY ARENA RANK REWARDS",
      payout: "2d 15h",
      rows: [
        { title: "BRONZE III", points: "0", current: false, rewards: ["1", "6,000"] },
        { title: "BRONZE II", points: "75", current: true, rewards: ["1", "6,500", "1"] },
      ],
    });
    const rows = v.root.find(RANK_REWARDS.content).children;
    expect(rows.map((r) => r.find(RANK_ROW.background).component("Image")?.color)).toEqual([NOT, CUR]);
    expect(rows.map((r) => r.find(RANK_ROW.glow).active)).toEqual([false, true]);
  });

  test("season: the season payout and the time to the season's end; no season: no countdown", async () => {
    const v = popup();
    applyRankRewardBindings(v, rankRewardsData(preview, "season", 0n, await gd()), 1000, loc, new Map());
    expect(rankRewardTexts(v)).toMatchObject({ title: "SEASON ARENA RANK REWARDS", payout: "61d 0h", rows: [{ current: true, rewards: ["50,000"] }, { current: false, rewards: [] }] });
    const none = rankRewardsData(create(PvpRankRewardPreviewResponseSchema, { nextPayoutTime: 5n }), "weekly", 0n, await gd());
    expect(none.payoutAt).toBeNull();
    setPayoutTimer(v, null, 0, loc);
    expect(rankRewardTexts(v).payout).toBeNull();
  });
});
