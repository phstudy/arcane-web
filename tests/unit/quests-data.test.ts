import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { PlayerActivitySchema, PlayerActivityType as T, PlayerSchema, type PlayerActivity } from "../../src/gen/serverproto_pb";
import { completeAllClaimable, dailyQuests, homeQuest, homeQuestCount, isClaimable, remainingQuests, sortQuests } from "../../src/screens/quests-data";

const q = (id: number, current: number, required: number, sortOrder: number, type = T.DAILY_PLAYER_ACTIVITY): PlayerActivity =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), currentValue: BigInt(current), requiredValue: BigInt(required), sortOrder: BigInt(sortOrder), type, name: `Q${id}` });
const player = (...activities: PlayerActivity[]) => create(PlayerSchema, { activities });
const loc = new Loc(
  new Map([
    ["DAILY_COMPLETE_ALL_HOME_REMAINING_COUNT", "{0} QUESTS REMAINING"],
    ["DAILY_COMPLETE_ALL_HOME_REMAINING_COUNT_SINGULAR", "1 QUEST REMAINING"],
    ["DAILY_COMPLETE_ALL_HOME_READY_TO_CLAIM", "READY TO CLAIM!"],
    ["DAILY_COMPLETE_ALL_HOME_CLAIMED_TODAY", "ALL QUESTS COMPLETED"],
  ]),
);

describe("the daily quest list", () => {
  test("furthest along first, ties by sort order, the watch-a-video quest last; the complete-all quest apart; other kinds left out", () => {
    const d = dailyQuests(
      player(
        q(1, 0, 3, 30),
        q(2, 3, 3, 90),
        q(3, 1, 5, 10),
        q(4, 0, 3, 1, T.DAILY_WATCH_AD_PLAYER_ACTIVITY),
        q(5, 0, 1, 20),
        q(6, 0, 1, 1000, T.DAILY_COMPLETE_ALL),
        q(7, 0, 3, 200, T.DAILY_OPTIONAL_ACTIVITY),
        q(8, 0, 1, 1, T.SEASONAL_PLAYER_ACTIVITY),
        q(9, 0, 1, 1, T.DAILY_PVP_ACTIVITY),
      ),
    );
    expect(d.list.map((a) => Number(a.definitionId))).toEqual([2, 3, 5, 1, 7, 4]);
    expect(d.completeAll?.definitionId).toBe(6n);
    expect(d.remaining).toBe(4);
    expect([1, 2, 3].map((i) => sortQuests(q(i, 0, 0, i), q(i + 1, 0, 0, i + 1)))).toEqual([-1, -1, -1]); // required 0 counts as done
  });

  test("CLAIM applies to a done quest, and to the watch-a-video quest while videos are left", () => {
    expect(isClaimable(q(1, 3, 3, 0))).toBe(true);
    expect(isClaimable(q(1, 2, 3, 0))).toBe(false);
    expect(isClaimable(q(1, 0, 3, 0, T.DAILY_WATCH_AD_PLAYER_ACTIVITY))).toBe(true);
    expect(isClaimable(q(1, 3, 3, 0, T.DAILY_WATCH_AD_PLAYER_ACTIVITY))).toBe(false);
  });

  test("the complete-all reward is claimable once no daily quest is left", () => {
    expect(completeAllClaimable(dailyQuests(player(q(1, 3, 3, 0), q(6, 1, 1, 1000, T.DAILY_COMPLETE_ALL))))).toBe(false);
    expect(completeAllClaimable(dailyQuests(player(q(7, 0, 3, 200, T.DAILY_OPTIONAL_ACTIVITY), q(6, 1, 1, 1000, T.DAILY_COMPLETE_ALL))))).toBe(true);
    expect(dailyQuests(player()).completeAll).toBeNull();
  });
});

describe("the home screen's quest row and count", () => {
  test("the row shows the quest first by sort order (furthest along among equals); none without quests", () => {
    expect(homeQuest(player(q(1, 0, 3, 40), q(2, 0, 3, 30), q(3, 2, 3, 30), q(4, 0, 1, 1, T.DAILY_OPTIONAL_ACTIVITY)))?.definitionId).toBe(3n);
    expect(homeQuest(player(q(6, 0, 1, 1000, T.DAILY_COMPLETE_ALL)))?.definitionId).toBe(6n);
    expect(homeQuest(player(q(6, 0, 1, 1, T.DAILY_COMPLETE_ALL), q(5, 0, 1, 50, T.TUTORIAL_PLAYER_ACTIVITY)))?.definitionId).toBe(5n);
    expect(homeQuest(player())).toBeNull();
  });

  test("the count line: n remaining, 1 remaining, ready to claim, all completed; none during the tutorial quests", () => {
    expect(homeQuestCount(player(q(1, 0, 3, 1), q(2, 0, 3, 2), q(6, 0, 1, 1000, T.DAILY_COMPLETE_ALL)), loc)).toBe("2 QUESTS REMAINING");
    expect(homeQuestCount(player(q(1, 0, 3, 1)), loc)).toBe("1 QUEST REMAINING");
    expect(homeQuestCount(player(q(6, 1, 1, 1000, T.DAILY_COMPLETE_ALL)), loc)).toBe("READY TO CLAIM!");
    expect(homeQuestCount(player(), loc)).toBe("ALL QUESTS COMPLETED");
    expect(homeQuestCount(player(q(5, 0, 1, 50, T.TUTORIAL_PLAYER_ACTIVITY)), loc)).toBeNull();
    expect(remainingQuests(player(q(1, 0, 3, 1), q(5, 0, 1, 50, T.TUTORIAL_PLAYER_ACTIVITY), q(7, 0, 3, 200, T.DAILY_OPTIONAL_ACTIVITY)))).toBe(2);
  });
});
