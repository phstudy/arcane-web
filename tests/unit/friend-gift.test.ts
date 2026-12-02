import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { FriendStatus, PlayerProfileSimpleSchema } from "../../src/gen/serverproto_pb";
import { giftCandidates } from "../../src/screens/friend-gift";

const p = (id: string) => create(PlayerProfileSimpleSchema, { id, username: id });

describe("friend gift candidates", () => {
  test("the club's members first, then the friends list's entries (any status) not already listed", () => {
    const friends = [
      { profile: p("B"), status: FriendStatus.FRIEND },
      { profile: p("C"), status: FriendStatus.FRIEND },
      { profile: p("D"), status: FriendStatus.PENDING_FRIEND_ACCEPT },
      { profile: p("E"), status: FriendStatus.PENDING_SELF_ACCEPT },
    ];
    expect(giftCandidates([p("A"), p("B")], friends).map((x) => x.id)).toEqual(["A", "B", "C", "D", "E"]);
    expect(giftCandidates([], friends).map((x) => x.id)).toEqual(["B", "C", "D", "E"]);
  });
});
