import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubRole, ClubSchema, EventMilestoneRewardClubMemberEntrySchema } from "../../src/gen/serverproto_pb";
import { contributions } from "../../src/screens/contest-contributions";

describe("club contributions", () => {
  test("the members in the server's order with their points, the roster's leader marked", () => {
    const club = create(ClubSchema, {
      roster: [
        { player: { id: "a", clubRole: ClubRole.MEMBER_ROLE } },
        { player: { id: "b", clubRole: ClubRole.LEADER_ROLE } },
      ],
    });
    const entries = [
      create(EventMilestoneRewardClubMemberEntrySchema, { player: { id: "a", username: "Ann", level: 7n, avatarId: 3n }, amountEarned: 40n }),
      create(EventMilestoneRewardClubMemberEntrySchema, { player: { id: "b", username: "Bo", level: 9n }, amountEarned: 15n }),
      create(EventMilestoneRewardClubMemberEntrySchema, { amountEarned: 1n }),
    ];
    expect(contributions(entries, club)).toEqual([
      { id: "a", name: "Ann", level: 7n, avatarId: 3n, points: 40n, leader: false },
      { id: "b", name: "Bo", level: 9n, avatarId: 0n, points: 15n, leader: true },
    ]);
  });
});
