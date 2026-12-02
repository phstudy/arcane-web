import { create } from "@bufbuild/protobuf";
import { describe, expect, test, vi } from "vitest";
import { FriendSchema, FriendStatus, FriendsListResponseSchema, PlayerSchema, SocialPvpStatsSchema } from "../../src/gen/serverproto_pb";
import { applyBrawlModeBindings, BRAWL_MODE, BRAWL_MODE_PACK, readModeFriends } from "../../src/screens/brawl-mode";
import { featureId } from "../../src/content/lockable-features";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, type Sender } from "../../src/server-requests";
import { textOf } from "../../src/ui/tree";
import { build, label, view } from "../support/ui-tree";

describe("friendly brawl mode", () => {
  test("the daily arena pack shows its state (trophies being earned)", () => {
    const tree = view(
      "ui_view_socialpvpmodeview",
      build("V", {
        [BRAWL_MODE.enter]: [],
        [BRAWL_MODE.badge]: [],
        [BRAWL_MODE_PACK.lock]: [],
        [BRAWL_MODE_PACK.heading]: [label()],
        [BRAWL_MODE_PACK.countdown]: [label()],
        [BRAWL_MODE_PACK.starsLabel]: [label()],
        [BRAWL_MODE_PACK.claim]: [label()],
        [BRAWL_MODE_PACK.particles]: [],
      }),
    );
    applyBrawlModeBindings(tree, create(PlayerSchema, {}), { locked: false, countdown: null, stars: "3 / 10", claim: false }, { t: (k: string) => k });
    const root = tree.root;
    expect([root.find(BRAWL_MODE_PACK.lock).active, root.find(BRAWL_MODE_PACK.stars).active, root.find(BRAWL_MODE_PACK.claim).active]).toEqual([false, true, false]);
    expect(textOf(root.find(BRAWL_MODE_PACK.starsLabel))).toBe("3 / 10");
  });

  test("once friendly brawls are unlocked the mode reads the friend list for the badges (the tile counts the missed challenges)", async () => {
    const set = vi.fn();
    const call = vi.fn(async () => create(FriendsListResponseSchema, { friends: [create(FriendSchema, { profile: { id: "F" }, status: FriendStatus.FRIEND, socialPvpStats: create(SocialPvpStatsSchema, { invitesMissed: 2 }) })] }));
    const session = (unlocked: boolean) => {
      const s = { requests: new RequestsInFlight(), badges: { set }, player: async () => create(PlayerSchema, { unlockedFeatures: unlocked ? [BigInt(featureId("SOCIAL_PVP"))] : [] }) };
      bindConnection(s, { call } as unknown as Sender);
      return s as never;
    };
    await readModeFriends(session(false));
    expect(call).not.toHaveBeenCalled();
    await readModeFriends(session(true));
    expect(call).toHaveBeenCalledWith("friends_list", expect.anything(), FriendsListResponseSchema);
    expect(set).toHaveBeenCalledWith("friends", [expect.objectContaining({ invitesMissed: 2 })]);
  });
});
