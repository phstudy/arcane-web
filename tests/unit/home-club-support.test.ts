import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { ClubSupportRequestSchema, ClubSupportRequestState, PlayerProfileSimpleSchema } from "../../src/gen/serverproto_pb";
import { applyHomeClubSupport, clubSupportCount, HOME_CLUB_SUPPORT } from "../../src/screens/home-club-support";
import { build, label, other, view } from "../support/ui-tree";

// Home's club requests gift box: the club's support requests the player can fulfil, shown while there is one.

const request = (owner: string, state: ClubSupportRequestState, expiry: number) =>
  create(ClubSupportRequestSchema, { owner: create(PlayerProfileSimpleSchema, { id: owner }), state, expiryTimestamp: BigInt(expiry) });

test("counts other members' unfulfilled requests that have not expired", () => {
  const now = 1000;
  const requests = [
    request("them", ClubSupportRequestState.UNFULFILLED, 2000), // counts
    request("other", ClubSupportRequestState.UNFULFILLED, 1001), // counts: expires after now
    request("me", ClubSupportRequestState.UNFULFILLED, 2000), // the player's own
    request("them", ClubSupportRequestState.FULFILLED, 2000), // fulfilled already
    request("them", ClubSupportRequestState.CLAIMED_a955, 2000),
    request("them", ClubSupportRequestState.UNFULFILLED, 1000), // expired at now
  ];
  expect(clubSupportCount(requests, "me", now)).toBe(2);
  expect(clubSupportCount([], "me", now)).toBe(0);
});

const homeView = () =>
  view("ui_view_homeview", build("HomeView", { [HOME_CLUB_SUPPORT.container]: [other("CanvasGroup")], [HOME_CLUB_SUPPORT.button]: [], [HOME_CLUB_SUPPORT.count]: [label("00")] }));

test("the gift box shows its count while above zero, else hides", () => {
  const v = homeView();
  applyHomeClubSupport(v, 3);
  expect(v.root.find(HOME_CLUB_SUPPORT.container).active).toBe(true);
  expect(v.root.find(HOME_CLUB_SUPPORT.count).component("Text")!.text).toBe("3");
  applyHomeClubSupport(v, 1234);
  expect(v.root.find(HOME_CLUB_SUPPORT.count).component("Text")!.text).toBe("1,234");
  applyHomeClubSupport(v, 0);
  expect(v.root.find(HOME_CLUB_SUPPORT.container).active).toBe(false);
});
