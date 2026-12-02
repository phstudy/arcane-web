import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ChatLog } from "../../src/chat-log";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { chatLine } from "../../src/chat-lines";
import {
  ChatChannelType,
  ChatMessageSchema,
  ChatMessageType,
  ClubActivitySchema,
  ClubMemberContributorSchema,
  ClubInvitePolicy,
  ClubRole,
  ClubSchema,
  ClubSupportRequestState,
  ClubSupportRequestType,
  FilterClubsResponseSchema,
  PlayerSchema,
  type Club,
} from "../../src/gen/serverproto_pb";
import { applyChange } from "../../src/player-change";
import { messageLook, messageSender } from "../../src/screens/club-chat-bindings";
import {
  ALL_POLICIES,
  ClubPages,
  friendlyBrawlsUnlocked,
  showAutoJoin,
  canDemote,
  canKick,
  canPromote,
  clubChoices,
  clubConstants,
  clubRequests,
  createProblems,
  defaultClubAvatar,
  donateState,
  filtered,
  filteredRequest,
  LIST_FILTER_POLICIES,
  LIST_FILTER_TYPES,
  hubButtons,
  joinedBy,
  joinedChange,
  joinLockedFor,
  leaveQuestion,
  leftChange,
  listButtons,
  listRequest,
  memberChoices,
  nextLockDuration,
  nextPageRequest,
  ownedClubAvatars,
  policyKey,
  questContributors,
  questRows,
  roleKey,
  rosterEntries,
  ROSTER_SORTS,
  rosterSortKey,
  sortRoster,
  settingsChanged,
  supportMessageKey,
} from "../../src/screens/clubs-data";

const { MEMBER_ROLE: M, CO_LEADER_ROLE: CO, LEADER_ROLE: L } = ClubRole;
const member = (id: string, name: string, role: ClubRole, joined: bigint) => ({ player: { id, username: name, clubRole: role }, joinedTimestamp: joined });
const base: MessageInitShape<typeof ClubSchema> = {
  id: "C1",
  name: "Badgers",
  settings: { avatarId: 7n, description: "d", levelRequirement: 5n, invitePolicy: ClubInvitePolicy.OPEN_INVITE_POLICY },
  roster: [member("p3", "cat", M, 30n), member("p1", "amy", L, 50n), member("p2", "bob", CO, 20n), member("p4", "dan", M, 10n)],
};
const club = (extra: MessageInitShape<typeof ClubSchema> = {}): Club => create(ClubSchema, { ...base, ...extra } as MessageInitShape<typeof ClubSchema>);
const gd = () =>
  Gamedata.load(
    {
      tables: async () => ({
        constants: [
          {
            clubMaxRosterSize: 50,
            clubFindPageSize: 10,
            createClubCooldownTimeHours: 168,
            createClubCost: [{ itemId: 13, count: 500 }],
            clubMinPlayerLevel: 1,
            playerLevelTable: { levels: [{}, {}, {}, {}] },
            joinClubLockTimeS: [100, 200, 300],
            joinClubLockResetTimeS: 1000,
          },
        ],
        inventoryItem: [
          { id: 7, type: "LIMITED_PIN" },
          { id: 8, type: "ACHIEVEMENT_PIN" },
          { id: 13, type: "CURRENCY" },
        ],
      }),
    },
    new Loc(new Map()),
    ["constants", "inventoryItem"],
  );

describe("roles", () => {
  test("officers manage; promote, demote and kick only those below; demote only co-leaders", () => {
    expect([canPromote(L, CO), canPromote(L, M), canPromote(CO, M), canPromote(CO, CO), canPromote(M, M)]).toEqual([true, true, true, false, false]);
    expect([canDemote(L, CO), canDemote(L, M), canDemote(CO, M)]).toEqual([true, false, false]);
    expect([canKick(L, CO), canKick(CO, M), canKick(CO, L), canKick(M, M)]).toEqual([true, true, false, false]);
    expect([roleKey(L), roleKey(CO), roleKey(M)]).toEqual(["CLUB_ROLE_LEADER", "CLUB_ROLE_CO_LEADER", "CLUB_ROLE_MEMBER"]);
    expect(policyKey(ClubInvitePolicy.REQUEST_INVITE_POLICY)).toBe("CLUB_SETTING_INVITE_POLICY_BY_REQUEST");
  });
});

describe("roster and hub", () => {
  test("roster: leader first, then by role, then who joined first; the player is marked", () => {
    const r = rosterEntries(club(), "p3");
    expect(r.map((e) => e.name)).toEqual(["amy", "bob", "dan", "cat"]);
    expect(r.filter((e) => e.local).map((e) => e.id)).toEqual(["p3"]);
  });

  test("hub buttons: own club by role, another club while in one, without a club by policy and level", () => {
    const c = club();
    const p = (clubId: string, clubRole: ClubRole, level = 10n) => create(PlayerSchema, { clubId, clubRole, level });
    expect(hubButtons(p("C1", M), c, false)).toEqual({ join: false, request: false, cancel: false, settings: false, invites: false, inviteFriends: true, leave: true });
    expect(hubButtons(p("C1", CO), c, false)).toMatchObject({ settings: true, invites: true, leave: true });
    expect(Object.values(hubButtons(p("C2", L), c, false)).some(Boolean)).toBe(false);
    expect(hubButtons(p("", 0), c, false)).toMatchObject({ join: true, request: false });
    expect(hubButtons(p("", 0, 2n), c, false)).toMatchObject({ join: false, request: false });
    expect(hubButtons(p("", 0), club({ settings: { levelRequirement: 1n, invitePolicy: ClubInvitePolicy.REQUEST_INVITE_POLICY } }), false)).toMatchObject({ join: false, request: true });
    expect(hubButtons(p("", 0), c, true)).toMatchObject({ cancel: true, join: false });
  });

  test("a club's choices: lobby, and join / request / cancel without a club", () => {
    const p = (clubId: string, level = 10n) => create(PlayerSchema, { clubId, level });
    expect(clubChoices(p("C9"), club(), false).map((c) => c.act)).toEqual(["lobby"]);
    expect(clubChoices(p(""), club(), false).map((c) => [c.act, c.key])).toEqual([
      ["lobby", "CLUB_HUB_BUTTON"],
      ["join", "CLUB_JOIN_BUTTON"],
    ]);
    expect(clubChoices(p("", 1n), club(), false).map((c) => c.act)).toEqual(["lobby"]);
    expect(clubChoices(p(""), club({ settings: { invitePolicy: ClubInvitePolicy.REQUEST_INVITE_POLICY } }), false).map((c) => c.key)).toEqual(["CLUB_HUB_BUTTON", "CLUB_JOIN_REQUEST_BUTTON"]);
    expect(clubChoices(p(""), club({ settings: { invitePolicy: ClubInvitePolicy.INVITE_ONLY_INVITE_POLICY } }), false).map((c) => c.act)).toEqual(["lobby"]);
    expect(clubChoices(p(""), club(), true).map((c) => c.act)).toEqual(["lobby", "cancel"]);
  });

  test("a member's choices: profile, then what the player's role allows, a gift; leave on the player's own row", () => {
    const r = rosterEntries(club(), "p2"); // the player is bob, co-leader
    const of = (name: string, role: ClubRole, own = true) => memberChoices(role, own, r.find((e) => e.name === name)!).map((c) => c.act);
    expect(of("dan", CO)).toEqual(["profile", "promote", "kick", "gift"]);
    expect(of("amy", CO)).toEqual(["profile", "gift"]);
    expect(of("bob", CO)).toEqual(["profile", "leave"]);
    expect(of("bob", L)).toEqual(["profile", "leave"]);
    expect(memberChoices(L, true, { ...r.find((e) => e.name === "bob")!, local: false }).map((c) => c.act)).toEqual(["profile", "promote", "demote", "kick", "gift"]);
    expect(of("dan", CO, false)).toEqual(["profile"]);
  });
});

describe("list, lock, forms", () => {
  test("the list asks for every policy and full clubs; the next page follows the last club", async () => {
    const k = clubConstants(await gd());
    const req = listRequest("bad");
    expect([req.name, req.policy, req.showFullClubs]).toEqual(["bad", ALL_POLICIES, true]);
    expect(ALL_POLICIES).toBe(7);
    const res = create(FilterClubsResponseSchema, { clubs: [club({ createdTimestamp: 5n }), club({ createdTimestamp: 9n })], hasNextPage: true, offset: 20n });
    const next = nextPageRequest(req, res, k)!;
    expect([next.name, next.createdAfterTimestamp, next.offset]).toEqual(["bad", 9n, 30n]);
    expect(nextPageRequest(req, create(FilterClubsResponseSchema, { clubs: [] }), k)).toBeNull();
  });

  test("list buttons: create after its cooldown, auto join and the player's club", async () => {
    const k = clubConstants(await gd());
    expect(listButtons(create(PlayerSchema, { createClubTimestamp: 1000n }), k, 1000 + 168 * 3600)).toEqual({ create: { shown: true, interactable: false }, autoJoin: true, playerClub: null });
    expect(listButtons(create(PlayerSchema, { createClubTimestamp: 1000n }), k, 1001 + 168 * 3600).create.interactable).toBe(true);
    expect(listButtons(create(PlayerSchema, { clubId: "C1", clubName: "Badgers" }), k, 1_000_000)).toEqual({ create: { shown: false, interactable: true }, autoJoin: false, playerClub: "Badgers" });
  });

  test("join lock: the lock level's time after leaving; leaving again soon raises the level", async () => {
    const k = clubConstants(await gd());
    expect(joinLockedFor(create(PlayerSchema, {}), k, 50)).toBe(0);
    expect(joinLockedFor(create(PlayerSchema, { leftClubTimestamp: 1000n, joinClubLockLevel: 1n }), k, 1050)).toBe(150);
    expect(joinLockedFor(create(PlayerSchema, { leftClubTimestamp: 1000n, joinClubLockLevel: 9n }), k, 1050)).toBe(250); // the last level repeats
    expect(nextLockDuration(create(PlayerSchema, {}), k, 50)).toBe(100);
    expect(nextLockDuration(create(PlayerSchema, { leftClubTimestamp: 1000n, joinClubLockLevel: 0n }), k, 1500)).toBe(200);
    expect(nextLockDuration(create(PlayerSchema, { leftClubTimestamp: 1000n, joinClubLockLevel: 1n }), k, 2500)).toBe(100);
    const t = (key: string, ...a: (string | number)[]) => `${key}${a.length ? `(${a.join()})` : ""}`;
    expect(leaveQuestion(t, 1, 100, String)).toBe("CLUB_LEAVE_CONFIRM_TEXTCLUB_LEAVE_DISBAND_CONFIRM_TEXT");
    expect(leaveQuestion(t, 3, 100, (s) => `${s}s`)).toBe("CLUB_LEAVE_CONFIRM_TEXT_WITH_LOCK(100s)");
    expect(leaveQuestion(t, 3, 0, String)).toBe("CLUB_LEAVE_CONFIRM_TEXT");
  });

  test("forms: a name of four or more and a description; settings OK only when something changed", async () => {
    const k = clubConstants(await gd());
    expect([k.createCost, k.minLevel, k.maxLevel]).toEqual([{ itemId: 13n, count: 500n }, 1, 3]);
    expect(createProblems("abc", { description: "" })).toEqual({ name: true, description: true });
    expect(createProblems("abcd", { description: "x" })).toEqual({ name: false, description: false });
    const s = club().settings!;
    expect(settingsChanged(s, { ...s })).toBe(false);
    expect(settingsChanged(s, { ...s, levelRequirement: 6n })).toBe(true);
  });

  test("club avatars: the pins the player owns; a new club takes the player's club's, else the first", async () => {
    const g = await gd();
    const p = create(PlayerSchema, { itemInventory: [{ id: 13n, count: 5n }, { id: 8n, count: 1n }, { id: 7n, count: 0n }] });
    expect(ownedClubAvatars(p, g)).toEqual([8n]);
    expect(defaultClubAvatar(p, g)).toBe(8n);
    expect(defaultClubAvatar(create(PlayerSchema, { clubAvatarId: 7n }), g)).toBe(7n);
    expect(defaultClubAvatar(create(PlayerSchema, {}), g)).toBe(0n);
  });
});

describe("club list pages", () => {
  const page = (n: number, created: bigint, next: boolean, offset = 0n) =>
    create(FilterClubsResponseSchema, { clubs: Array.from({ length: n }, () => club({ createdTimestamp: created })), hasNextPage: next, offset });

  test("the stack changes only on an answer; NEXT / PREV wait while a request is out; ranks continue", () => {
    const p = new ClubPages({ pageSize: 10 });
    expect(p.search(listRequest())).not.toBeNull();
    expect(p.loading).toBe(true);
    expect(p.answered(page(10, 5n, true))).toBeNull();
    expect([p.canNext, p.canPrev, p.first]).toEqual([true, false, 0]);
    const next = p.goNext()!;
    expect(next.offset).toBe(10n);
    expect(p.goNext()).toBeNull(); // a second NEXT while the first is out: nothing sent, nothing stacked
    expect(p.canPrev).toBe(false);
    p.answered(page(10, 9n, true, 10n));
    expect([p.prev.length, p.first]).toEqual([1, 10]);
    expect(p.goNext()).not.toBeNull();
    p.failed(); // a failed page leaves the stack as it was
    expect([p.prev.length, p.first, p.canNext]).toEqual([1, 10, true]);
    expect(p.goPrev()).not.toBeNull();
    p.answered(page(10, 5n, true));
    expect([p.prev.length, p.first, p.canPrev]).toEqual([0, 0, false]);
  });

  test("a search typed while a page is out is kept and asked for after; a search starts the pages over", () => {
    const p = new ClubPages({ pageSize: 10 });
    p.search(listRequest());
    p.answered(page(10, 5n, true));
    p.goNext();
    expect(p.search(listRequest("fox"))).toBeNull();
    const then = p.answered(page(3, 9n, false));
    expect(then?.name).toBe("fox");
    expect(p.loading).toBe(true);
    p.answered(page(2, 1n, false));
    expect([p.request.name, p.prev.length, p.clubs?.length, p.canNext]).toEqual(["fox", 0, 2, false]);
  });

  test("AUTO JOIN unless the age gate setting is on for players its rules cover; Friendly Brawls by unlocked feature", () => {
    expect([showAutoJoin(false, true), showAutoJoin(true, false), showAutoJoin(true, true)]).toEqual([true, true, false]);
    expect(friendlyBrawlsUnlocked(create(PlayerSchema, { unlockedFeatures: [8n, 66n] }))).toBe(true);
    expect(friendlyBrawlsUnlocked(create(PlayerSchema, { unlockedFeatures: [8n] }))).toBe(false);
    expect(friendlyBrawlsUnlocked(create(PlayerSchema, { unlockedFeatures: [66n], disabledFeatures: [66n] }))).toBe(false);
  });

  test("a message's look: a system message (a club line, a Friendly Brawls post) spans the feed in the system colour; others by sender", () => {
    const post = create(ChatMessageSchema, { messageType: ChatMessageType.SYSTEM_CHAT_MESSAGE, playerId: "p1", playerUsername: "bob", socialChallengePostId: "P" });
    expect(messageLook(post, "p1")).toBe("system");
    expect(messageLook(create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, playerId: "p1", playerUsername: "bob" }), "p1")).toBe("outgoing");
    expect(messageLook(create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, playerId: "p2", playerUsername: "amy" }), "p1")).toBe("incoming");
    const loc = new Loc(new Map([["CHAT_MESSAGE_SENDER_ADMIN", "ADMIN"]]));
    expect(messageSender(create(ChatMessageSchema, { messageType: ChatMessageType.SYSTEM_CHAT_MESSAGE }), loc)).toBe("ADMIN");
    expect(messageSender(post, loc)).toBe("bob");
  });

});

describe("the player's club", () => {
  test("joining takes the club and the roster's role; a request leaves the player out; leaving clears it and sets the lock", () => {
    const p = create(PlayerSchema, { id: "p3" });
    expect(joinedBy(club(), "p3")).toBe(true);
    expect(joinedBy(club({ roster: [] }), "p3")).toBe(false);
    applyChange(p, { club: joinedChange(club(), "p3") });
    expect([p.clubId, p.clubName, p.clubAvatarId, p.clubRole]).toEqual(["C1", "Badgers", 7n, M]);
    applyChange(p, { club: joinedChange(club({ roster: [] }), "p3", L) });
    expect(p.clubRole).toBe(L);
    applyChange(p, { club: leftChange({ leftClubTimestamp: 500n, joinClubLockLevel: 2n }) });
    expect([p.clubId, p.clubName, p.clubRole, p.leftClubTimestamp, p.joinClubLockLevel]).toEqual(["", "", ClubRole.INVALID_ROLE, 500n, 2n]);
  });
});

describe("requests", () => {
  const c = club({
    itemRequests: [
      { id: new Uint8Array([1]), itemId: 13n, donationCount: 1n, donationCapacity: 3n, owner: { id: "p1" }, expiry: 300n },
      { id: new Uint8Array([2]), itemId: 13n, owner: { id: "p3" }, expiry: 100n },
      { id: new Uint8Array([3]), itemId: 13n, owner: { id: "p2" }, expiry: 40n },
    ],
    supportRequests: [
      { id: new Uint8Array([4]), requestType: ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY, owner: { id: "p2" }, expiryTimestamp: 200n, state: ClubSupportRequestState.UNFULFILLED },
      { id: new Uint8Array([5]), owner: { id: "p2" }, expiryTimestamp: 250n, state: ClubSupportRequestState.FULFILLED },
    ],
  });

  test("open requests, soonest to expire first; own ones marked; filters", () => {
    const rows = clubRequests(c, "p3", 50);
    expect(rows.map((r) => [r.kind, r.expiry, r.own])).toEqual([
      ["item", 100, true],
      ["support", 200, false],
      ["item", 300, false],
    ]);
    expect(filtered(rows, "items")).toHaveLength(2);
    expect(filtered(rows, "support")).toHaveLength(1);
    expect(supportMessageKey(ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY)).toBe("CLUB_SUPPORT_REQUEST_MSG_PVE_ENERGY");
  });

  test("donate: not when full, without the item, or with no donations left", () => {
    const r = c.itemRequests[0]!;
    expect(donateState(r, 2n, 5n)).toBe("donate");
    expect(donateState(r, 0n, 5n)).toBe("no-item");
    expect(donateState(r, 2n, 0n)).toBe("none-left");
    expect(donateState({ ...r, donationCount: 3n }, 2n, 5n)).toBe("full");
  });
});

describe("quests and chat", () => {
  test("a row per tier, quests by sort order; contributors highest first", () => {
    const a = (order: bigint, req: bigint[], vals: [string, bigint][]) =>
      create(ClubActivitySchema, { sortOrder: order, tiers: req.map((r, i) => ({ name: `T${order}_${i}`, description: "D", requiredValue: r })), players: vals.map(([publicId, currentValue]) => ({ publicId, currentValue })) });
    const rows = questRows([
      a(2n, [5n], [["p1", 9n]]),
      a(1n, [10n, 25n], [
        ["p1", 6n],
        ["p2", 6n],
      ]),
    ]);
    expect(rows.map((r) => [r.nameKey, r.value, r.done])).toEqual([
      ["T1_0", 12n, true],
      ["T1_1", 12n, false],
      ["T2_0", 9n, true],
    ]);
    expect(questContributors(club(), rows[0]!.activity).map((c) => [c.name, c.value])).toEqual([
      ["amy", 6n],
      ["bob", 6n],
      ["cat", 0n],
      ["dan", 0n],
    ]);
  });

  test("the chat log: history, pushes once by id, per channel, oldest first", () => {
    const log = new ChatLog();
    const m = (id: string, t: bigint, type = ChatChannelType.CLUB_CHANNEL) => chatLine(create(ChatMessageSchema, { messageId: id, timestamp: t, channelType: type, channelName: "C1", message: id }), new Loc(new Map()))!;
    const heard: string[] = [];
    log.onMessage((x) => heard.push(x.messageId));
    log.add(m("b", 20n));
    log.reset([m("a", 10n), m("s", 15n, ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL)]);
    log.add(m("b", 20n));
    expect(log.channel(ChatChannelType.CLUB_CHANNEL, "C1").map((x) => x.messageId)).toEqual(["a", "b"]);
    expect(log.channel(ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL).map((x) => x.messageId)).toEqual(["s"]);
    expect(heard).toEqual(["b", "b"]);
  });
});

describe("roster sorts", () => {
  const roster = create(ClubSchema, {
    id: "c",
    roster: [
      { player: { id: "a", username: "A", clubRole: M, collectionPower: 50n }, joinedTimestamp: 3n, donationCount: 5n, lastLoginTimestamp: 10n },
      { player: { id: "b", username: "B", clubRole: L, collectionPower: 90n }, joinedTimestamp: 1n, donationCount: 5n, lastLoginTimestamp: 30n },
      { player: { id: "c", username: "C", clubRole: CO, collectionPower: 70n }, joinedTimestamp: 2n, donationCount: 9n, lastLoginTimestamp: 20n },
    ],
  });
  const names = (mode: number, contributors: { publicId: string; dailyContribution?: bigint }[] = []) =>
    sortRoster(rosterEntries(roster, "a", contributors.map((c) => create(ClubMemberContributorSchema, c))), mode).map((e) => e.name);

  test("default by role; donations, collection score: most first, ties by role; last login: latest first; join date: earliest first", () => {
    expect(names(-1)).toEqual(["B", "C", "A"]);
    expect(names(ROSTER_SORTS.indexOf("CLUB_SORT_DONATION_COUNT"))).toEqual(["C", "B", "A"]);
    expect(names(ROSTER_SORTS.indexOf("CLUB_SORT_LAST_LOGIN"))).toEqual(["B", "C", "A"]);
    expect(names(ROSTER_SORTS.indexOf("CLUB_SORT_COLLECTION_SCORE"))).toEqual(["B", "C", "A"]);
    expect(names(ROSTER_SORTS.indexOf("CLUB_SORT_JOIN_DATE"))).toEqual(["B", "C", "A"]);
  });

  test("contributions come from the club's contributors; the sort's name", () => {
    expect(names(ROSTER_SORTS.indexOf("CLUB_SORT_CONTRIBUTION_DAILY"), [{ publicId: "a", dailyContribution: 9n }, { publicId: "c", dailyContribution: 4n }])).toEqual(["A", "C", "B"]);
    expect([rosterSortKey(-1), rosterSortKey(0)]).toEqual(["CLUB_SORT_ROLE", "CLUB_SORT_DONATION_COUNT"]);
  });
});

describe("club list filter", () => {
  test("a policy is its filter bit, ALL every policy; a type index is the sort type, DEFAULT the shown page's", () => {
    expect(filteredRequest(1, -1, { sortType: 3 })).toMatchObject({ policy: 2, sortType: 3 });
    expect(filteredRequest(-1, 0, null)).toMatchObject({ policy: ALL_POLICIES, sortType: 0 });
    expect(filteredRequest(2, -1, null)).toMatchObject({ policy: 4, sortType: 1 });
    expect([LIST_FILTER_POLICIES.length, LIST_FILTER_TYPES.length]).toEqual([3, 2]);
  });
});
