import { describe, expect, test, vi } from "vitest";
import { create } from "@bufbuild/protobuf";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { featureId } from "../../src/content/lockable-features";
import { CampaignIdentifierSchema, CampaignProgressSchema, ResponseCode } from "../../src/gen/serverproto_pb";
import { campaignLinkTarget, DeepLink, deepLinkHasScreen, followDeepLink } from "../../src/screens/deep-link";
import type { Nav } from "../../src/screens/nav";
import { inviteLinkFailureKey } from "../../src/screens/friends";

// campaign 102 is behind the PvP feature (any lockable feature name works)
const gamedata = () =>
  Gamedata.load(
    { tables: async (n) => Object.fromEntries(n.map((k) => [k, k === "campaignGroup" ? [{ id: 7 }] : k === "campaign" ? [{ id: 100 }, { id: 101 }, { id: 102, lockableFeature: "PVP" }] : []])) },
    new Loc(new Map()),
    ["campaignGroup", "campaign"],
  );
const progress = (campaignId: bigint, mapIndex = 0n, nodeIndex = 0n, battleIndex = 0n) =>
  create(CampaignProgressSchema, { campaignIdentifier: create(CampaignIdentifierSchema, { campaignId, mapIndex, nodeIndex, battleIndex }) });
const at = (mapIndex: number, nodeIndex: number, battleIndex: number) => ({ campaignId: 100, mapIndex, nodeIndex, battleIndex });

describe("the campaign deep link's parameter", () => {
  const player = { campaignProgress: [progress(100n), progress(100n, 1n, 0n), progress(100n, 1n, 3n), progress(100n, 1n, 3n, 2n), progress(100n, 2n, 1n), progress(102n)], unlockedFeatures: [] as bigint[], disabledFeatures: [] as bigint[] };

  test("none: the selector; a group: the selector on it; neither a group nor a campaign: nothing", async () => {
    const gd = await gamedata();
    expect(campaignLinkTarget(gd, player, "")).toEqual({});
    expect(campaignLinkTarget(gd, player, "7")).toEqual({ group: 7 });
    expect(campaignLinkTarget(gd, player, "999")).toBeNull();
    expect(campaignLinkTarget(gd, player, "abc")).toBeNull();
  });

  test("a campaign the player has: its map at the address (0 for parts left out), the node's details at once when a node is named", async () => {
    const gd = await gamedata();
    expect(campaignLinkTarget(gd, player, "100")).toEqual({ campaign: 100, address: at(0, 0, 0), details: false });
    expect(campaignLinkTarget(gd, player, "100:1")).toEqual({ campaign: 100, address: at(1, 0, 0), details: false });
    expect(campaignLinkTarget(gd, player, "100:1:3")).toEqual({ campaign: 100, address: at(1, 3, 0), details: true });
    expect(campaignLinkTarget(gd, player, "100:1:3:4")).toEqual({ campaign: 100, address: at(1, 3, 4), details: true });
    expect(campaignLinkTarget(gd, player, "100:x:y")).toEqual({ campaign: 100, address: at(0, 0, 0), details: true });
  });

  test('"next": the highest map, the highest node of that map, the highest battle of that node the player reached', async () => {
    const gd = await gamedata();
    expect(campaignLinkTarget(gd, player, "100:next")).toEqual({ campaign: 100, address: at(2, 0, 0), details: false });
    expect(campaignLinkTarget(gd, player, "100:next:next")).toEqual({ campaign: 100, address: at(2, 1, 0), details: true });
    expect(campaignLinkTarget(gd, player, "100:1:next:next")).toEqual({ campaign: 100, address: at(1, 3, 2), details: true });
  });

  test("a campaign not active yet (no progress): its entry requirements (or nothing when the link says no locked message); one whose feature is locked: nothing", async () => {
    const gd = await gamedata();
    expect(campaignLinkTarget(gd, player, "101")).toEqual({ requirements: 101 });
    expect(campaignLinkTarget(gd, player, "101", false)).toBeNull();
    expect(campaignLinkTarget(gd, player, "102")).toBeNull();
    expect(campaignLinkTarget(gd, { ...player, unlockedFeatures: [BigInt(featureId("PVP"))] }, "102")).toMatchObject({ campaign: 102 });
  });
});

describe("the friends deep link's invite link", () => {
  test("a refusal says why in the OK dialog: the friend's list full, the player's own link, a pending invite, already friends, the player's list full, else the link failed", () => {
    expect(
      [ResponseCode.REQUESTED_FRIEND_HAS_FULL_FRIEND_LIST, ResponseCode.REQUESTED_FRIEND_SELF, ResponseCode.REQUESTED_FRIEND_HAS_PENDING_INVITE, ResponseCode.REQUESTED_FRIENDSHIP_EXIST, ResponseCode.PLAYER_HAS_FULL_FRIEND_LIST, ResponseCode.REQUESTED_FRIEND_INVITE_EXPIRED].map(inviteLinkFailureKey),
    ).toEqual(["FRIENDS_LIST_FULL_ALERT", "FRIEND_ACCEPT_SELF_FAILURE", "FRIEND_ACCEPT_TOKEN_WITH_INVITE_FAILURE", "FRIEND_EXISTS_FAILURE", "FRIEND_LIST_FULL_ALERT", "FRIEND_INVITE_ACCEPT_FAILURE"]);
  });
});

describe("the other deep link locations", () => {
  /** a navigation that records what it was asked to do */
  const OPEN = ["STORE", "SHIPMENTS", "TOWER"].map((f) => BigInt(featureId(f)));
  const fakeNav = (gd: Gamedata, features: { unlockedFeatures: bigint[]; disabledFeatures: bigint[] } = { unlockedFeatures: OPEN, disabledFeatures: [] }) => {
    const did: string[] = [];
    const nav = {
      home: () => did.push("home"),
      push: (f: { popup?: boolean }) => did.push(f.popup ? "popup" : "push"),
      log: (e: unknown) => did.push(`log ${String(e)}`),
      session: { gamedata: async () => gd, player: async () => features, loc: new Loc(new Map()) },
    } as unknown as Nav;
    return { nav, did };
  };
  const units = () =>
    Gamedata.load({ tables: async (n) => Object.fromEntries(n.map((k) => [k, k === "unit" ? [{ id: 5, abilities: [{}, {}] }] : k === "spell" ? [{ id: 9 }] : []])) }, new Loc(new Map()), ["unit", "spell", "lockableFeatures"]);
  // the screens' modules load as the link is followed (no wait on the clock: until every dynamic import settled)
  const settle = async () => {
    for (let i = 0; i < 5; i++) await vi.dynamicImportSettled();
  };

  test("every location the game has a handler for has a screen here", () => {
    for (const v of Object.values(DeepLink)) expect(deepLinkHasScreen(v), `location ${v}`).toBe(true);
    // the club dungeon location of the game data has no handler of its own: it opens the club expeditions too
    expect(deepLinkHasScreen(30)).toBe(false);
  });

  test("a parameter the game refuses leads nowhere; a good one opens its screen from home", async () => {
    const gd = await units();
    for (const [location, param, opens] of [
      [DeepLink.UnitDetails, "abc", false],
      [DeepLink.UnitDetails, "5", true],
      [DeepLink.UnitAbilityUpgrade, "", false],
      [DeepLink.UnitAbilityUpgrade, "6", false],
      [DeepLink.UnitAbilityUpgrade, "5:7", true],
      [DeepLink.SpellUpgrade, "8", false],
      [DeepLink.SpellUpgrade, "9", true],
      [DeepLink.SorcererStone, "x", false],
      [DeepLink.Store, "1:2", true],
      [DeepLink.StoreTab, "3", true],
      [DeepLink.Shipments, "", true],
      [DeepLink.Tower, "1:2", true],
    ] as const) {
      const { nav, did } = fakeNav(gd);
      expect(followDeepLink(nav, location, param)).toBe(true);
      await settle();
      expect(did, `${location} "${param}"`).toEqual(opens ? ["home", "push"] : []);
    }
  }, 30_000);

  test("a location's feature first, as the game checks it: locked says so in an alert over the screen; disabled leads nowhere", async () => {
    const gd = await units();
    const store = BigInt(featureId("STORE"));
    const locked = fakeNav(gd, { unlockedFeatures: [], disabledFeatures: [] });
    expect(followDeepLink(locked.nav, DeepLink.Store, "")).toBe(true);
    await settle();
    expect(locked.did).toEqual(["popup"]);
    const disabled = fakeNav(gd, { unlockedFeatures: [store], disabledFeatures: [store] });
    followDeepLink(disabled.nav, DeepLink.Store, "");
    await settle();
    expect(disabled.did).toEqual([]);
    // a location the game's table gives no feature opens whatever is locked
    const none = fakeNav(gd, { unlockedFeatures: [], disabledFeatures: [] });
    followDeepLink(none.nav, DeepLink.UnitDetails, "5");
    await settle();
    expect(none.did).toEqual(["home", "push"]);
  }, 30_000);
});
