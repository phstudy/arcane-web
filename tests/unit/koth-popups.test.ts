import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { ClubRole, KothRankRewardPreviewResponseSchema, PlayerLeaderboardResponseSchema } from "../../src/gen/serverproto_pb";
import { applyKothBoardBindings, KOTH_BOARD, kothBoardRows, kothLeaderboardTexts } from "../../src/screens/koth-leaderboard";
import { applyKothRewardBindings, BAND_ROW, bandTitle, KOTH_REWARDS, kothBands, kothRankRewardTexts } from "../../src/screens/koth-rank-rewards";
import { PLAYER_ROW, ROW_COLORS } from "../../src/screens/player-row";
import type { SpriteRef } from "../../src/ui/tree";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";
import { rewardItem } from "../support/reward-item";

const loc = new Loc(
  new Map([
    ["KOTH_RANK_REWARDS_BOTTOM_RANK_FORMAT", "RANK: {0}+"],
    ["KOTH_RANK_REWARDS_RANK_FORMAT", "RANK: {0}"],
    ["KOTH_RANK_REWARDS_RANK_RANGE_FORMAT", "RANKS: {0} - {1}"],
    ["TIME_SUFFIX_HOUR", "h"],
    ["TIME_SUFFIX_MINUTE", "m"],
  ]),
);
const named = (pathId: bigint, name: string): SpriteRef => ({ ...sprite(pathId), name }) as SpriteRef;
const lookup = { "_playerRankSpriteLookup._rankSprites.0": named(1n, "gold"), "_playerRankSpriteLookup._rankSprites.1": named(2n, "silver"), "_playerRankSpriteLookup._rankSprites.2": named(3n, "bronze"), "_playerRankSpriteLookup._emptyRankSprite": named(9n, "none") };

function board() {
  const row = build("PlayerListItem", Object.fromEntries([...Object.entries(PLAYER_ROW).map(([k, p]) => [p, k.endsWith("Label") || ["rank", "level", "name", "clubName"].includes(k) ? [label()] : k === "avatar" || k === "frame" ? [raw()] : [image()]])]));
  row.components.push(other("PlayerListItem", { spriteRefs: lookup }));
  const root = build("KothLeaderboardView", {
    [KOTH_BOARD.scrim]: [image()],
    [KOTH_BOARD.close]: [image()],
    [KOTH_BOARD.list]: [other("WrappedScrollRect")],
    [KOTH_BOARD.content]: [],
    [`-${KOTH_BOARD.loading}`]: [image()],
    [`-${KOTH_BOARD.error}`]: [label()],
    [KOTH_BOARD.payout]: [],
    [KOTH_BOARD.payoutTime]: [label()],
  });
  root.find(KOTH_BOARD.content).children.push(row);
  return view("ui_view_kothleaderboardview", root);
}

describe("tournament leaderboard", () => {
  test("the place is the position; rank icons for the first three; the player's row in its colour; rows alternate", () => {
    const res = create(PlayerLeaderboardResponseSchema, {
      entries: [1, 2, 3, 4].map((n) => ({ player: { id: `p${n}`, username: `P${n}`, level: 90n, clubName: n === 1 ? "Knights" : "", clubRole: n === 1 ? ClubRole.LEADER_ROLE : ClubRole.MEMBER_ROLE }, currentScore: BigInt(n), rank: 99, rankDelta: n === 2 ? -3 : 0 })),
    });
    const v = board();
    applyKothBoardBindings(v, { rows: kothBoardRows(res, "p3") }, 1000 + 4 * 3600 + 13 * 60, 1000, loc, { avatars: new Map(), frames: new Map() });
    const t = kothLeaderboardTexts(v);
    expect(t.payout).toBe("4h 13m");
    expect(t.rows.map((r) => [r.rank, r.name, r.club, r.score, r.delta])).toEqual([
      ["1", "P1", "Knights", "1", null],
      ["2", "P2", null, "2", "3"],
      ["3", "P3", null, "3", null],
      ["4", "P4", null, "4", null],
    ]);
    const rows = v.root.find(KOTH_BOARD.content).children;
    expect(rows.map((r) => (r.find(PLAYER_ROW.rankIcon).component("Image")?.sprite as SpriteRef & { name: string }).name)).toEqual(["gold", "silver", "bronze", "none"]);
    expect(rows.map((r) => r.find(PLAYER_ROW.bg).component("Image")?.color)).toEqual([ROW_COLORS.even, ROW_COLORS.odd, ROW_COLORS.player, ROW_COLORS.odd]);
    expect(rows.map((r) => r.find(PLAYER_ROW.leader).active)).toEqual([true, false, false, false]);
    expect(rows[1]!.find(PLAYER_ROW.up).active).toBe(true);
  });

  test("loading and failed states", () => {
    const v = board();
    applyKothBoardBindings(v, "loading", 0, 0, loc, { avatars: new Map(), frames: new Map() });
    expect(kothLeaderboardTexts(v)).toEqual({ rows: [], payout: null, loading: true, failed: false });
    applyKothBoardBindings(v, "failed", 0, 0, loc, { avatars: new Map(), frames: new Map() });
    expect(kothLeaderboardTexts(v)).toMatchObject({ loading: false, failed: true });
  });
});

describe("tournament rank rewards", () => {
  test("band titles, the player's band, at most three rewards", async () => {
    expect(bandTitle({ top: 1, bottom: 1 }, false, loc)).toBe("RANK: 1");
    expect(bandTitle({ top: 4, bottom: 10 }, false, loc)).toBe("RANKS: 4 - 10");
    expect(bandTitle({ top: 5001, bottom: 10000 }, true, loc)).toBe("RANK: 5001+");
    const gd = await Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 31, icon: "gems" }] }) }, loc, ["inventoryItem"]);
    const preview = create(KothRankRewardPreviewResponseSchema, {
      rankRewardPreviews: [
        { kothMaxRank: 1n, kothMinRank: 1n, dailyPayout: [1n, 2n, 3n, 4n].map((c) => ({ itemId: 31n, count: c })) },
        { kothMaxRank: 2n, kothMinRank: 10n, dailyPayout: [{ itemId: 31n, count: 5n }] },
        { kothMaxRank: 11n, kothMinRank: 100n, dailyPayout: [] },
      ],
    });
    const row = build("KothRankRewardListItem", { [BAND_ROW.title]: [label()], [BAND_ROW.icon]: [image()], [BAND_ROW.current]: [], [BAND_ROW.rewards]: [image()] });
    row.components.push(other("KothRankRewardListItem", { prefabRefs: { _rewardListItem: "shared:item" }, spriteRefs: lookup }));
    const root = build("KothRankRewardsView", { [KOTH_REWARDS.scrim]: [image()], [KOTH_REWARDS.close]: [image()], [KOTH_REWARDS.list]: [other("WrappedScrollRect")], [KOTH_REWARDS.content]: [], [KOTH_REWARDS.payout]: [], [KOTH_REWARDS.payoutTime]: [label()] });
    root.find(KOTH_REWARDS.content).children.push(row);
    const v = view("ui_view_kothrankrewardsview", root, { "shared:item": rewardItem() });
    applyKothRewardBindings(v, kothBands(preview, 7, gd), 3600, 0, loc, new Map());
    expect(kothRankRewardTexts(v)).toEqual({
      payout: "1h 0m",
      rows: [
        { title: "RANK: 1", current: false, rewards: ["1", "2", "3"] },
        { title: "RANKS: 2 - 10", current: true, rewards: ["5"] },
        { title: "RANK: 11+", current: false, rewards: [] },
      ],
    });
  });
});
