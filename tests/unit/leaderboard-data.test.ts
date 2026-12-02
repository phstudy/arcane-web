import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { LeaderboardChallengeDefinitionSchema, LeaderboardChallengeStatusSchema } from "../../src/gen/serverproto_pb";
import { bandFor, bandRanks, clubEntries, contestBoards, phase, playerEntries, rewardBands, standing } from "../../src/screens/leaderboard-data";

const band = (minRank: number, n = 1) => ({ minRank, rewards: Array.from({ length: n }, (_, i) => ({ itemId: BigInt(i + 1), count: 1n })) });
const def = create(LeaderboardChallengeDefinitionSchema, {
  startTime: 100n,
  endTime: 1000n,
  hiddenStartTime: 900n,
  personalRewards: [{ rewards: [band(1), band(2), band(6), band(51)] }],
  globalRewards: { rewards: [band(1)] },
});

describe("leaderboard contests", () => {
  test("boards: the contest group, and the others it pays", () => {
    expect(contestBoards(def)).toEqual(["personal", "global"]);
    expect(rewardBands(def, "personal", 7)).toHaveLength(4); // an unknown tier: the first
  });

  test("the band a rank falls in, and its ranks as shown", () => {
    const bands = rewardBands(def, "personal");
    expect(bandFor(bands, 0)).toBeUndefined();
    expect(bandFor(bands, 1)?.minRank).toBe(1);
    expect(bandFor(bands, 5)?.minRank).toBe(2);
    expect(bandFor(bands, 999)?.minRank).toBe(51);
    expect(bands.map((b) => bandRanks(bands, b))).toEqual(["1", "2 - 5", "6 - 50", "51+"]);
  });

  test("phases and standing", () => {
    expect(phase(def, 500)).toBe("running");
    expect(phase(def, 950)).toBe("hidden");
    expect(phase(def, 1000)).toBe("over");
    const st = create(LeaderboardChallengeStatusSchema, { personalScoreInfo: { rank: 3, points: 120 } });
    expect(standing(st, "personal")).toEqual({ rank: 3, points: 120 });
    expect(standing(st, "club")).toEqual({ rank: 0, points: 0 });
  });

  test("entries mark the player's own and their club's", () => {
    expect(playerEntries([{ player: { id: "P1", username: "a" }, rank: 1, currentScore: 5n } as never], "P1")[0]).toMatchObject({ mine: true, name: "a", rank: 1 });
    expect(clubEntries([{ id: "C", name: "c", rank: 2, currentScore: 9n } as never], "")[0]!.mine).toBe(false);
  });
});

import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { groupCards } from "../../src/screens/events-bindings";
import { contestGroups } from "../../src/screens/events-data";

describe("contests in the limited time events", () => {
  test("each running contest is a card after the event groups: its name, description, image and time left", async () => {
    const loc = new Loc(new Map([["LCA_X_NAME", "Gold Rush"], ["LCA_X_DESC", "Earn gold"], ["EVENT_GROUP_ENDS_IN", "ENDS:"], ["TIME_SUFFIX_MINUTE", "m"], ["TIME_SUFFIX_SECOND", "s"], ["EVENT_GROUP_ENTER", "ENTER"]]));
    const gd = await Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 13, icon: "icons/gold" }] }) }, loc, ["inventoryItem"]);
    const d = create(LeaderboardChallengeDefinitionSchema, { nameKey: "LCA_X_NAME", portalDescription: "LCA_X_DESC", portalImage: "b/portal", startTime: 0n, endTime: 200n, showcasePrizes: [{ id: 13n, count: 5n }] });
    const models = contestGroups([d]);
    expect(models[0]!.contest).toBe(d);
    expect(groupCards(models, gd, loc, 100)).toEqual([{ name: "Gold Rush", description: "Earn gold", image: "b/portal", timer: { prefix: "ENDS:", text: "1m 40s", phase: "active", minutes: 100 / 60 }, enter: "ENTER", showcase: ["icons/gold"], fresh: false, badge: { id: 0n } }]);
  });
});

describe("contestGroups", () => {
  test("one card per contest, in the contests' sort order, after no event group (no events of their own)", () => {
    const a = create(LeaderboardChallengeDefinitionSchema, { definitionId: 1n, sortOrder: 20n });
    const b = create(LeaderboardChallengeDefinitionSchema, { definitionId: 2n, sortOrder: 5n });
    const models = contestGroups([a, b]);
    expect(models.map((m) => m.contest?.definitionId)).toEqual([2n, 1n]);
    expect(models.every((m) => m.group === null && m.events.length === 0)).toBe(true);
    expect(contestGroups([])).toEqual([]);
  });
});
