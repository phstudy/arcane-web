import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { LeaderboardChallengeDefinitionSchema, LeaderboardChallengeStatusSchema } from "../../src/gen/serverproto_pb";
import { ContestBoards, moveUp, rankedUp } from "../../src/screens/contest-rank";
import type { Entry } from "../../src/screens/leaderboard-data";

const entry = (id: string, score: bigint, rank: number): Entry => ({ id, name: id, rank, score, avatarId: 0n, level: 0n, mine: false });
const def = create(LeaderboardChallengeDefinitionSchema, { definitionId: 4n, startTime: 100n, endTime: 900n });
const who = { id: "ME", clubId: "C1" };

describe("contest rank up", () => {
  test("passing a lower score moves up and keeps the ranks in order", () => {
    const board = [entry("A", 50n, 1), entry("ME", 10n, 2), entry("B", 5n, 3)];
    expect(moveUp(board, "ME", 60n, 10n, false)).toBe(true);
    expect(board.map((e) => [e.id, e.rank, e.score])).toEqual([["ME", 1, 60n], ["A", 2, 50n], ["B", 3, 5n]]);
  });

  test("a tie passes no one; a first score alone on the board counts", () => {
    expect(moveUp([entry("A", 50n, 1), entry("ME", 10n, 2)], "ME", 50n, 10n, false)).toBe(false);
    expect(moveUp([], "ME", 5n, 0n, false)).toBe(true);
    expect(moveUp([], "ME", 9n, 5n, false)).toBe(false);
    const board = [entry("A", 50n, 1)];
    expect(moveUp(board, "ME", 7n, 0n, false)).toBe(false);
    expect(board.at(-1)).toMatchObject({ id: "ME", rank: 2, score: 7n });
  });

  test("only boards loaded tell; club board by club id; hidden contests never rank up", () => {
    const boards = new ContestBoards();
    const status = create(LeaderboardChallengeStatusSchema, { challengeId: 4n, personalScoreInfo: { points: 30 }, clubScoreInfo: { points: 300 } });
    expect(rankedUp(boards, def, status, 10n, who, 500)).toBe(false);
    boards.remember(def, "club", [entry("X", 250n, 1), entry("C1", 200n, 2)]);
    expect(rankedUp(boards, def, status, 10n, who, 500)).toBe(true);
    expect(rankedUp(boards, def, status, 10n, who, 500)).toBe(false); // the cached board kept the move
    boards.remember(def, "personal", [entry("A", 20n, 1), entry("ME", 20n, 2)]);
    const hidden = create(LeaderboardChallengeDefinitionSchema, { ...def, hiddenStartTime: 400n });
    expect(rankedUp(boards, hidden, status, 10n, who, 500)).toBe(false);
    expect(rankedUp(boards, def, undefined, 10n, who, 500)).toBe(false);
  });
});
