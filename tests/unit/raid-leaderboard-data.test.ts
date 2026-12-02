import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { ClubLeaderboardEntrySchema, PlayerLeaderboardEntrySchema, PlayerProfileSimpleSchema } from "../../src/gen/serverproto_pb";
import { boardRequest, boardTabs, BoardKind, clubRows, memberRows, openingBoard, tabIndex } from "../../src/screens/raid-leaderboard-data";

const loc = new Loc(new Map([
  ["CLUB_LEADERBOARD_RAID_OVERALL_GLOBAL", "ALL RAIDS (GLOBAL)"],
  ["CLUB_LEADERBOARD_RAID_OVERALL_REGIONAL", "ALL RAIDS (REGIONAL)"],
  ["CLUB_LEADERBOARD_RAID_SPECIFIC_GLOBAL", "{0} (GLOBAL)"],
  ["CLUB_LEADERBOARD_RAID_SPECIFIC_REGIONAL", "{0} (REGIONAL)"],
  ["R1", "DEPTHS"],
  ["R2", "SIEGE"],
]));
const raids = [{ id: 11n, nameKey: "R1" }, { id: 22n, nameKey: "R2" }];

describe("raid leaderboard tabs", () => {
  test("every raid, then each raid; regional ones only for a player in a club", () => {
    expect(boardTabs(raids, true, loc).map((t) => t.label)).toEqual(["ALL RAIDS (GLOBAL)", "ALL RAIDS (REGIONAL)", "DEPTHS (GLOBAL)", "DEPTHS (REGIONAL)", "SIEGE (GLOBAL)", "SIEGE (REGIONAL)"]);
    expect(boardTabs(raids, false, loc).map((t) => [t.kind, t.raidId])).toEqual([[BoardKind.OverallGlobal, 0n], [BoardKind.RaidGlobal, 11n], [BoardKind.RaidGlobal, 22n]]);
    expect(boardTabs([], true, loc)).toEqual([]);
  });
  test("the opening board: the one asked for; with a single raid, that raid's", () => {
    const tabs = boardTabs(raids, true, loc);
    expect(tabIndex(tabs, openingBoard({ kind: BoardKind.OverallGlobal, raidId: 0n }, raids))).toBe(0);
    expect(tabIndex(tabs, openingBoard({ kind: BoardKind.RaidGlobal, raidId: 22n }, raids))).toBe(4);
    expect(openingBoard({ kind: BoardKind.OverallRegional, raidId: 0n }, [raids[0]!])).toEqual({ kind: BoardKind.RaidRegional, raidId: 11n });
    expect(openingBoard({ kind: BoardKind.OverallGlobal, raidId: 0n }, [raids[0]!])).toEqual({ kind: BoardKind.RaidGlobal, raidId: 11n });
  });
  test("a board's request and rows", () => {
    expect(boardRequest({ kind: BoardKind.RaidRegional, raidId: 11n })).toEqual({ raidId: 11n, regional: true });
    expect(boardRequest({ kind: BoardKind.OverallGlobal, raidId: 0n })).toEqual({ raidId: 0n, regional: false });
    const rows = clubRows([create(ClubLeaderboardEntrySchema, { id: "a", rank: 7 }), create(ClubLeaderboardEntrySchema, { id: "b" })], "b");
    expect(rows.map((r) => [r.place, r.own])).toEqual([[1, false], [2, true]]);
  });
});

describe("a club's member board", () => {
  test("each member a player row: its place its position, the board's score, no rank change, the player's own marked", () => {
    const entries = ["a", "b"].map((id, i) => create(PlayerLeaderboardEntrySchema, { player: create(PlayerProfileSimpleSchema, { id, avatarId: 7n }), currentScore: BigInt(9 - i), rank: 40 }));
    expect(memberRows(entries, "b").map((r) => [r.profile.id, r.rank, r.rankDelta, r.score, r.own, r.profile.avatarId])).toEqual([["a", 1, 0, 9n, false, 7n], ["b", 2, 0, 8n, true, 7n]]);
  });
});
