import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { CampaignProgressSchema, EventSchema, ItemFindResponseSchema, PlayerActivityType, PlayerSchema } from "../../src/gen/serverproto_pb";
import { findBattle, findRows, findTapTarget } from "../../src/screens/item-find";

// FIND's rows: one per source in the original's order, each with its title and where GO / BATTLE leads.

const loc = new Loc(
  parseLoc(
    [
      "C1|GRAND CAMPAIGN",
      "N1|1-D",
      "EX|PREMIUM EXCHANGE",
      "EV|SUMMONER CHALLENGE",
      "ITEM_FIND_SHIPMENTS_ACTIVE|AVAILABLE NOW IN THE {0}",
      "ITEM_FIND_SHIPMENTS|SOMETIMES FOUND IN THE {0}",
      "ITEM_FIND_ARENA|AVAILABLE IN THE ARENA",
      "ITEM_FIND_KOTH|AVAILABLE IN SORCERER'S TOURNAMENT",
      "ITEM_FIND_DAILY_ACTIVITIES|AVAILABLE IN DAILY QUESTS",
      "ITEM_FIND_ACHIEVEMENTS|AVAILABLE IN LIFETIME QUESTS",
      "ITEM_FIND_CAMPAIGN_REWARD|AVAILABLE IN THE {0} CAMPAIGN",
      "RAID_TIER_N|TIER {0}",
      "R|THE RAID",
    ].join("\n"),
  ),
);
const tables = {
  campaign: [{ id: 7, nameKey: "C1", maps: [{ nodes: [{ battles: [{ nameKey: "N1" }] }] }] }],
  shipmentNameMap: [{ id: 1, names: [{ shipmentDef: 90, nameKey: "EX" }, { shipmentDef: 91, nameKey: "EX" }] }],
  inventoryItem: [1, 2, 3, 4, 5, 77].map((id) => ({ id, icon: `icons/i${id}` })),
  unit: [{ id: 1, obtainable: true }],
  battleRestriction: [],
  lockableFeatures: [],
  constants: [{ currencyIds: { premium: 31 }, hardRefreshCosts: [50, 100], hardRefreshCostItem: 31 }],
  vipPerks: [{ eliteBonusAttempts: 1 }],
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in tables).map((n) => [n, structuredClone(tables[n as keyof typeof tables])])) }, loc, Object.keys(tables));

test("rows in the original's order, titled; GO where this client has the place, BATTLE for a campaign battle", async () => {
  const res = create(ItemFindResponseSchema, {
    campaigns: [{ campaignIdentifier: { campaignId: 7n, mapIndex: 0n, nodeIndex: 0n, battleIndex: 0n } }],
    dailyEvents: [{ eventContentId: 5n }, { eventContentId: 6n }],
    shipmentDefIds: [90n, 91n],
    activeShipmentDefIds: [91n],
    activeShipments: [{ id: "x91", shipmentId: 91n, itemCount: 5n, costCount: 300n }],
    arena: true,
    koth: true,
    clubDungeon: true,
    playerActivityLocations: [PlayerActivityType.DAILY_PLAYER_ACTIVITY, PlayerActivityType.LIFETIME_PLAYER_ACTIVITY],
    raids: [{ raidName: "R", raidId: { raidId: 3n, tierIndex: 1 } }],
    campaignsWithMapRewards: [7n],
    // store packs: for gold (last), for gems (after the money / limited-time ones), with an end time (first)
    storeItems: [
      { id: 101n, nameKey: "GOLD PACK", cost: { itemId: 13n, count: 10n } },
      { id: 102n, nameKey: "GEM PACK", cost: { itemId: 31n, count: 10n } },
      { id: 103n, nameKey: "OFFER", expiry: 99999999999n, cost: { itemId: 31n, count: 10n } },
    ],
  });
  const rows = findRows(res, await gd(), loc, { daily: new Map([[5, create(EventSchema, { contentId: 5n, name: "EV" })]]), scheduled: new Map() });
  expect(rows.filter((r) => r.store).map((r) => [rows.indexOf(r), r.store!.name, r.go])).toEqual([
    [0, "OFFER", { kind: "store", item: 103n }],
    [1, "GEM PACK", { kind: "store", item: 102n }],
    [rows.length - 1, "GOLD PACK", { kind: "store", item: 101n }],
  ]);
  rows.splice(0, 2);
  rows.pop();
  expect(rows.map((r) => [r.title, r.battle, r.go?.kind ?? null])).toEqual([
    ["AVAILABLE NOW IN THE PREMIUM EXCHANGE", null, null],
    ["GRAND CAMPAIGN", "1-D", "battle"],
    ["AVAILABLE IN THE ARENA", null, "arena"],
    ["AVAILABLE IN SORCERER'S TOURNAMENT", null, "koth"],
    ["SOMETIMES FOUND IN THE PREMIUM EXCHANGE", null, null],
    // event 6 is not served now: left out
    ["SUMMONER CHALLENGE", null, "events"],
    ["THE RAID TIER 2", null, "raids"],
    ["ITEM_FIND_CLUB_DUNGEON", null, null],
    ["AVAILABLE IN DAILY QUESTS", null, "quests"],
    ["AVAILABLE IN LIFETIME QUESTS", null, "quests"],
    ["AVAILABLE IN THE GRAND CAMPAIGN CAMPAIGN", null, "campaigns"],
  ]);
  expect(rows[1]!.go).toEqual({ kind: "battle", ident: { campaignId: 7, mapIndex: 0, nodeIndex: 0, battleIndex: 0 } });
  // the exchange selling it now can be bought from its row; the one that sometimes sells it only says so
  expect(rows[0]!.shipment).toMatchObject({ active: true, id: "x91", count: "5", price: { count: "300" }, buyable: true });
  expect(rows[4]!.shipment).toMatchObject({ active: false, price: null });
  // the event's row carries the event (its status and timer show from it)
  expect(rows.find((r) => r.title === "SUMMONER CHALLENGE")?.event?.event.contentId).toBe(5n);
});

test("a campaign battle's container: stars, first-time rewards first while never won (four at most), the entry cost; BATTLE once open, AUTO-WIN at three stars", async () => {
  const g = await gd();
  (g.byId("campaign").get(7)!.maps as { nodes: { battles: Record<string, unknown>[] }[] }[])[0]!.nodes[0]!.battles[0]!.entryCostId = 77;
  (g.byId("campaign").get(7)!.maps as { nodes: { battles: Record<string, unknown>[] }[] }[])[0]!.nodes[0]!.battles[0]!.entryCostCount = 6;
  const ident = { campaignId: 7n, mapIndex: 0n, nodeIndex: 0n, battleIndex: 0n };
  const range = (itemId: bigint, countMin: number, countMax: number) => ({ itemId, countMin, countMax });
  const preview = create(ItemFindResponseSchema, {
    campaigns: [{ campaignIdentifier: ident, firstTimeRewardRanges: [range(1n, 5, 5)], possibleRewardRanges: [range(2n, 1, 3), range(3n, 2, 2), range(4n, 1, 1), range(5n, 1, 1)] }],
  }).campaigns[0]!;
  const player = create(PlayerSchema, { unitInventory: [{ definitionId: 1n }] });
  const never = findBattle(preview, g, player);
  expect(never).toMatchObject({ stars: 0, battle: false, instant: false, cost: { count: "6" } });
  expect(never.rewards.map((r) => [r.count, r.firstTime])).toEqual([["5", true], ["1 - 3", false], ["2", false], ["1", false]]);
  player.campaignProgress = [create(CampaignProgressSchema, { campaignIdentifier: ident, starLevel: 2n })];
  const won = findBattle(preview, g, player);
  expect(won).toMatchObject({ stars: 2, battle: true, instant: false });
  expect(won.rewards[0]!.count).toBe("1 - 3"); // won once: no first-time rewards
  player.campaignProgress[0]!.starLevel = 3n;
  expect(findBattle(preview, g, player).instant).toBe(true);
  const rows = findRows(create(ItemFindResponseSchema, { campaigns: [preview] }), g, loc, { daily: new Map(), scheduled: new Map() }, player);
  expect(findTapTarget(rows, { row: 0, button: "instant" })).toEqual({ kind: "battle", ident: { campaignId: 7, mapIndex: 0, nodeIndex: 0, battleIndex: 0 } });
  expect(findTapTarget(rows, { row: 0, button: "go" })).toEqual(rows[0]!.go);
  expect(findTapTarget(rows, null)).toBeNull();
  expect(won.attempts).toBeNull(); // no daily limit
});

test("a battle with daily attempts: how many are left today, the VIP's bonus one; REFRESH leads to the battle", async () => {
  const g = await gd();
  g.byId("campaign").get(7)!.attemptLimitNum = 3;
  const ident = { campaignId: 7n, mapIndex: 0n, nodeIndex: 0n, battleIndex: 0n };
  const preview = create(ItemFindResponseSchema, { campaigns: [{ campaignIdentifier: ident }] }).campaigns[0]!;
  const player = create(PlayerSchema, { unitInventory: [{ definitionId: 1n }], campaignProgress: [{ campaignIdentifier: ident, starLevel: 1n, limitedAttemptCount: 1n, limitedAttemptResetTime: 5000n }] });
  expect(findBattle(preview, g, player, 1000).attempts).toMatchObject({ info: { remaining: 2, normalMax: 3, vipMax: 0 }, vip: false });
  player.vipExpireTimestamp = 9000n;
  expect(findBattle(preview, g, player, 1000).attempts?.info).toMatchObject({ remaining: 3, vipMax: 1 });
  const rows = findRows(create(ItemFindResponseSchema, { campaigns: [preview] }), g, loc, { daily: new Map(), scheduled: new Map() }, player, 1000);
  expect(findTapTarget(rows, { row: 0, button: "refresh" })).toEqual({ kind: "battle", ident: { campaignId: 7, mapIndex: 0, nodeIndex: 0, battleIndex: 0 } });
});
