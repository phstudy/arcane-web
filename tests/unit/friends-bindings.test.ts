import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { FriendSchema, FriendStatus, PlayerAvailabilityStatus, SocialGrantItemActionStatus, SocialGrantItemStatusSchema, type Friend } from "../../src/gen/serverproto_pb";
import { isInteractable } from "../../src/screens/button-state";
import {
  applyFriendsBindings,
  applySocialTabBindings,
  FRIENDS,
  FRIENDS_HIDDEN,
  friendsTexts,
  ROW,
  ROW_HIDDEN,
  SOCIAL_TAB,
  socialTabs,
  type FriendsModel,
} from "../../src/screens/friends-bindings";
import { applyGiftAnswers, brawlRows, friendRows, giftState, rowsOf } from "../../src/screens/friends-data";
import { build, image, label, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["HOME_PLAYER_LEVEL", "PLAYER LEVEL {0}"],
    ["LAST_LOGIN_DAYS", "LAST LOGIN {0}D"],
    ["TIME_SUFFIX_HOUR", "h"],
    ["TIME_SUFFIX_MINUTE", "m"],
  ]),
);

const friend = (id: string, name: string, status: FriendStatus, extra: { toClaim?: number; canGift?: boolean; club?: string; available?: boolean; sent?: string; received?: string } = {}): Friend =>
  create(FriendSchema, {
    status,
    profile: { id, username: name, level: 7n, daysSinceLastLogin: 2n, clubName: extra.club ?? "", availabilityStatus: extra.available === false ? PlayerAvailabilityStatus.PLAYER_UNAVAILABLE : PlayerAvailabilityStatus.PLAYER_AVAILABLE },
    socialInfo: { countOfItemsToClaim: extra.toClaim ?? 0, canFriendGrantItem: extra.canGift ?? false },
    socialPvpStats: { activeInviteSent: extra.sent ?? "", activeInviteReceived: extra.received ?? "" },
  });

describe("friend rows", () => {
  const rows = friendRows([
    friend("A", "zed", FriendStatus.FRIEND, { toClaim: 1, canGift: true }),
    friend("B", "amy", FriendStatus.FRIEND),
    friend("C", "bob", FriendStatus.PENDING_FRIEND_ACCEPT),
    friend("D", "cat", FriendStatus.PENDING_SELF_ACCEPT),
    friend("E", "abe", FriendStatus.PENDING_SELF_ACCEPT),
  ]);

  test("received invites first, then sent ones, then friends, each by name", () => {
    expect(rows.map((r) => r.name)).toEqual(["abe", "cat", "bob", "amy", "zed"]);
    expect(rowsOf(rows, "friends").map((r) => r.id)).toEqual(["B", "A"]);
    expect(rowsOf(rows, "received").map((r) => r.id)).toEqual(["E", "D"]);
    expect(rowsOf(rows, "sent").map((r) => r.id)).toEqual(["C"]);
    expect(giftState(rows)).toEqual({ anyToClaim: true, anyToGift: true });
  });

  test("gift answers: a sent friend cannot get another, a claimed one has nothing left; what to tell the player", () => {
    const r = friendRows([friend("A", "a", FriendStatus.FRIEND, { toClaim: 1, canGift: true }), friend("B", "b", FriendStatus.FRIEND, { toClaim: 1, canGift: true })]);
    const st = (id: string, s: SocialGrantItemActionStatus) => create(SocialGrantItemStatusSchema, { playerId: id, status: s });
    expect(applyGiftAnswers(r, "send", [st("A", SocialGrantItemActionStatus.SUCCESS_a937), st("B", SocialGrantItemActionStatus.FAILED_a937)])).toBe("sent");
    expect(r.map((x) => x.canGift)).toEqual([false, true]);
    expect(applyGiftAnswers(r, "claim", [st("A", SocialGrantItemActionStatus.SUCCESS_a937)])).toBeNull();
    expect(r.map((x) => x.toClaim)).toEqual([0, 1]);
    expect(applyGiftAnswers(r, "claim", [st("B", SocialGrantItemActionStatus.CAP_LIMIT_REACHED)])).toBe("maxed");
    expect(applyGiftAnswers(r, "claim", [])).toBe("failed");
  });
});

function rowPrefab() {
  const spec: Record<string, ReturnType<typeof label>[]> = {
    [ROW.bg]: [image()],
    [ROW.name]: [label()],
    [ROW.level]: [label()],
    [ROW.lastLogin]: [label()],
    [`-${ROW.club}`]: [],
    [ROW.clubName]: [label()],
    "Player/Club/Club/Leader icon container": [],
    [ROW.avatar]: [raw()],
    [`-${ROW.frame}`]: [raw()],
    [`-${ROW.available}`]: [image()],
    [ROW.giftPack]: [image()],
    [ROW.cancel]: [image()],
    [ROW.reject]: [image()],
    [ROW.accept]: [image()],
    [ROW.claim]: [image()],
    [ROW.claimCount]: [label()],
    [ROW.gift]: [image()],
    [ROW.giftCount]: [label()],
  };
  for (const b of [ROW.challenge, ROW.challengeCancel, ROW.challengeAccept, ROW.challengeReject, ROW.challengeResume]) {
    spec[b] = [image()];
    spec[`${b}/Text`] = [label()];
  }
  spec[ROW.challengeBadge] = [image()];
  for (const h of ROW_HIDDEN) spec[h.path] ??= [image()];
  return build("PlayerListItem", spec);
}

function withList() {
  const spec: Record<string, ReturnType<typeof label>[]> = {};
  for (const p of [FRIENDS.noFriends, FRIENDS.noInvites, FRIENDS.noChallenges, FRIENDS.count, FRIENDS.giftAllTimer, FRIENDS.giftAllLabel, FRIENDS.notFound]) spec[p] = [label()];
  for (const t of [FRIENDS.friendsTab, FRIENDS.invitesTab, FRIENDS.socialPvpTab, FRIENDS.receivedTab, FRIENDS.sentTab]) {
    spec[`${t}/Toggled On`] = [image()];
    spec[`${t}/Badge`] = [image()];
  }
  for (const p of [FRIENDS.claimAll, FRIENDS.claimAllBadge, FRIENDS.giftAll, FRIENDS.inviteTabs, FRIENDS.giftButtons, FRIENDS.invite, FRIENDS.content]) spec[p] ??= [image()];
  for (const h of FRIENDS_HIDDEN) spec[h.path] ??= [image()];
  const v = view("ui_view_friendsview", build("FriendsView", spec));
  v.root.find(FRIENDS.content).children = [rowPrefab()]; // the list's content holds its list item as its first row
  return v;
}

describe("applyFriendsBindings", () => {
  const model = (rows = friendRows([friend("A", "zed", FriendStatus.FRIEND, { toClaim: 1, canGift: true, club: "Owls" }), friend("B", "amy", FriendStatus.FRIEND), friend("D", "cat", FriendStatus.PENDING_SELF_ACCEPT)])): FriendsModel => ({
    rows,
    tab: "friends",
    capacity: 50,
    giftDayEnds: 1000 + 7 * 3600 + 42 * 60,
    giftCount: 1,
  });

  test("the friends tab: one row per friend with its buttons, the count, CLAIM ALL / GIFT ALL, the invites badge", () => {
    const v = withList();
    applyFriendsBindings(v, model(), 1000, loc, new Map());
    const t = friendsTexts(v);
    expect(t.count).toBe("2 / 50");
    expect(t.rows).toEqual([
      { name: "amy", level: "PLAYER LEVEL 7", buttons: [], claim: "0", gift: "1", brawl: [], brawlBadge: false },
      { name: "zed", level: "PLAYER LEVEL 7", buttons: ["claim", "gift"], claim: "1", gift: "1", brawl: [], brawlBadge: false },
    ]);
    expect(t.claimAll).toBe(true);
    expect(t.giftAll).toBe(true);
    expect(t.invitesBadge).toBe(true);
    expect(v.root.find(FRIENDS.content).children[1]!.find(ROW.club).active).toBe(true);
    expect(v.root.find(FRIENDS.inviteTabs).active).toBe(false);
  });

  test("the friendly brawl list: CHALLENGE (pressable while the friend takes challenges) instead of the gifts; BRAWLS INVITES lists the open challenges", () => {
    const v = withList();
    const rows = brawlRows([
      friend("A", "zed", FriendStatus.FRIEND, { available: true }),
      friend("B", "amy", FriendStatus.FRIEND, { received: "c1" }),
      friend("C", "bob", FriendStatus.FRIEND, { sent: "c2" }),
    ]);
    const m: FriendsModel = { ...model(rows), brawls: true };
    applyFriendsBindings(v, m, 1000, loc, new Map());
    const t = friendsTexts(v);
    expect(t.rows.map((r) => [r.name, r.buttons, r.brawl])).toEqual([
      ["zed", [], ["challenge"]],
      ["amy", [], ["accept", "reject"]],
      ["bob", [], ["cancel", "resume"]],
    ]);
    expect([v.root.find(FRIENDS.giftButtons).active, v.root.find(FRIENDS.invite).active, v.root.find(FRIENDS.invitesTab).active, v.root.find(FRIENDS.socialPvpTab).active]).toEqual([false, false, false, true]);
    m.tab = "challenges";
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect(friendsTexts(v).rows.map((r) => r.name)).toEqual(["amy", "bob"]);
    m.rows = brawlRows([friend("A", "zed", FriendStatus.FRIEND, { available: false })]);
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect([friendsTexts(v).rows.length, v.root.find(FRIENDS.noChallenges).active]).toEqual([0, true]);
    m.tab = "friends";
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect(friendsTexts(v).rows[0]!.brawl).toEqual(["challenge-off"]);
  });

  test("the invites tab lists received invites with ACCEPT / REJECT; GIFT ALL shows the time to the next gift day when nobody can get one", () => {
    const v = withList();
    const m = model(friendRows([friend("B", "amy", FriendStatus.FRIEND), friend("D", "cat", FriendStatus.PENDING_SELF_ACCEPT)]));
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect(friendsTexts(v).giftAll).toBe("7h 42m"); // as formatted (the original shows "7h 19m")
    expect(isInteractable(v.root.find(FRIENDS.claimAll))).toBe(false);
    m.tab = "received";
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect(friendsTexts(v).rows).toEqual([{ name: "cat", level: "PLAYER LEVEL 7", buttons: ["reject", "accept"], claim: "0", gift: "1", brawl: [], brawlBadge: false }]);
    expect(v.root.find(FRIENDS.giftButtons).active).toBe(false);
    m.tab = "sent";
    applyFriendsBindings(v, m, 1000, loc, new Map());
    expect(friendsTexts(v).empty).toBe(true);
  });
});

describe("the social column and the header", () => {
  test("club requests in a club, club invites without one; the friends tab selected with its title and badge", () => {
    expect(socialTabs({ clubId: "c" })).toEqual(["club", "requests", "friends", "chat", "socialPvp"]);
    expect(socialTabs({ clubId: "" })).toEqual(["club", "invites", "friends", "chat", "socialPvp"]);
    const spec: Record<string, ReturnType<typeof label>[]> = {};
    for (const t of Object.values(SOCIAL_TAB)) {
      spec[t.title] = [label()];
      spec[`${t.tab}/glow`] = [raw()];
      spec[`${t.tab}/Icon/Badge`] = [image()];
      spec[`${t.tab}/Icon/Lock`] = [image()];
    }
    const v = view("ui_view_socialtabview", build("SocialTabView", spec));
    applySocialTabBindings(v, { clubId: "" }, "friends");
    expect(v.root.find(SOCIAL_TAB.requests.tab).active).toBe(false);
    expect(v.root.find(SOCIAL_TAB.invites.tab).active).toBe(true);
    expect(v.root.find(SOCIAL_TAB.friends.title).active).toBe(true);
    expect(v.root.find(SOCIAL_TAB.club.title).active).toBe(false);
    expect(v.root.find(`${SOCIAL_TAB.friends.tab}/Icon/Lock`).active).toBe(false);
  });
});
