import { TARGETS } from "../../src/screens/guide-targets";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import {
  EventGroupSchema,
  EventMilestoneRewardTableSchema,
  PlayerSchema,
  TowerBattleStartRequestSchema,
  TowerEventBattleStartRequestSchema,
  TowerEventSchema,
  TowerMapSchema,
  TowerStatusSchema,
  TowerType,
  type TowerMap,
} from "../../src/gen/serverproto_pb";
import { eventGroups } from "../../src/screens/events-data";
import { firstUnclaimed, milestoneRows } from "../../src/screens/towers-bindings";
import {
  allHeroesDown,
  autoCompleteTap,
  canClaimChest,
  canPlayEventMap,
  isVip,
  simTap,
  towerHudItems,
  vipAutoWinTap,
  currentEnemies,
  firstSelectIndex,
  floorBanners,
  floorTap,
  GM_TOWER,
  heroStates,
  selectCards,
  towerCardIndex,
  towerTarget,
  towerViewState,
} from "../../src/screens/towers-data";

// The tower screens' rules, as the original binds its tower views.

const TID = 77n;
const node = (i: number, extra: object = {}) => ({
  id: BigInt(i),
  battleData: { name: `N${i}`, battleRestriction: 0n, possibleEnemies: [{ contentId: 500n + BigInt(i), icon: "p/e" }], ...extra },
});
const map = (mapId: number, nodes: number, extra: MessageInitShape<typeof TowerMapSchema> = {}): TowerMap =>
  create(TowerMapSchema, {
    id: { towerId: TID, mapId: BigInt(mapId) },
    nodes: Array.from({ length: nodes }, (_, i) => node(i)),
    requiredCompletionCount: 1n,
    nameKey: `TOWER_${mapId}`,
    showcaseItems: [9n, 8n],
    ...(extra as object),
  });
const status = (mapId: number, extra: MessageInitShape<typeof TowerStatusSchema> = {}) => create(TowerStatusSchema, { id: { towerId: TID, mapId: BigInt(mapId) }, ...(extra as object) });

describe("tower select", () => {
  test("a card per map: locked without a status, progress of floors, badge once climbed, completed once its chest is claimed (not the final map)", () => {
    const maps = [map(0, 8), map(1, 10), map(2, 10)];
    const cards = selectCards(maps, [status(0, { currentNode: 8n, claimedProgressionLoot: true }), status(1, { currentNode: 10n }), status(2, { currentNode: 3n, claimedProgressionLoot: true })]);
    expect(cards.map((c) => [c.locked, c.completed, c.badge, c.progress])).toEqual([
      [false, true, false, [8, 8]],
      [false, false, true, [10, 10]],
      [false, false, false, [3, 10]],
    ]);
    expect(cards[0]!.showcase).toEqual([]);
    expect(cards[1]!.showcase).toEqual([9n, 8n]);
    expect(selectCards([map(0, 8)], [])[0]).toMatchObject({ locked: true, progress: null, showcase: [9n, 8n] });
  });

  test("it opens on the first map whose chest is not claimed, else the last", () => {
    const maps = [map(0, 8), map(1, 10), map(2, 10)];
    expect(firstSelectIndex(maps, [status(0, { claimedProgressionLoot: true }), status(1), status(2)])).toBe(1);
    expect(firstSelectIndex(maps, maps.map((_, i) => status(i, { claimedProgressionLoot: true })))).toBe(2);
  });

  test("a guide's tower id names the card of that tower's map", () => {
    const maps = [map(0, 8), map(1, 10), map(2, 10)];
    const card = (id: string) => {
      const t = TARGETS.TowerSelectView(id);
      return t ? towerCardIndex(maps, t) : -1;
    };
    expect(card(`*tower:${TID}:0`)).toBe(0);
    expect(card(`*tower:${TID}:2`)).toBe(2);
    expect(card(`*tower:${TID}:2:extra`)).toBe(2);
    expect(card(`*tower:${TID}:3`)).toBe(-1);
    expect(card(`*tower:1:0`)).toBe(-1);
    expect(card(`*unit:${TID}:0`)).toBe(-1);
    expect(card(`*tower:${TID}`)).toBe(-1);
    expect(card(`*tower:x:0`)).toBe(-1);
  });
});

describe("tower view", () => {
  test("standard tower: restart once its timer passed, only while not completed or on the final map", () => {
    const m = map(0, 8);
    expect(towerViewState(m, status(0, { refreshTimestamp: 500n }), false, 1000).refresh).toEqual({ available: true, indicator: true, timerAt: null });
    expect(towerViewState(m, status(0, { refreshTimestamp: 2000n }), false, 1000).refresh).toEqual({ available: false, indicator: false, timerAt: 2000 });
    expect(towerViewState(m, status(0, { timesCompleted: 1n }), false, 1000).refresh).toEqual({ available: false, indicator: false, timerAt: null });
    expect(towerViewState(m, status(0, { timesCompleted: 1n }), true, 1000).refresh.available).toBe(true);
  });

  test("event tower: restart always, AUTO COMPLETE with the map's cost (else the floors' entry costs)", () => {
    const m = map(0, 3, { towerType: TowerType.TOWER_EVENT, autoCompleteEnabled: true, autoCompleteCostId: 5n });
    m.nodes.forEach((n) => (n.battleData!.entryCostCount = 10n));
    const s = towerViewState(m, status(0, { autoCompleteEnabled: true }), false, 0);
    expect(s.refresh).toEqual({ available: true, indicator: false, timerAt: null });
    expect(s.autoComplete).toEqual({ shown: true, costId: 5n, cost: 30n, usable: true });
    m.autoCompleteCostCount = 25;
    expect(towerViewState(m, status(0), false, 0).autoComplete).toMatchObject({ cost: 25n, usable: false });
  });

  test("the chest, NEXT TOWER and the victory banner", () => {
    const m = map(0, 2);
    expect(towerViewState(m, status(0, { currentNode: 2n, timesCompleted: 1n }), false, 0)).toMatchObject({ chestClaimable: true, nextTower: false, victory: false });
    expect(towerViewState(m, status(0, { currentNode: 2n, timesCompleted: 1n, claimedProgressionLoot: true }), false, 0)).toMatchObject({ chestClaimable: false, nextTower: true, victory: true });
    expect(towerViewState(m, status(0, { currentNode: 2n, timesCompleted: 1n, claimedProgressionLoot: true }), true, 0).nextTower).toBe(false);
  });

  test("floor banners: won floors checked (standard) or simmable (event), floors above locked, the last a boss, the furthest a checkpoint", () => {
    const b = floorBanners(map(0, 4), status(0, { currentNode: 2n, highestNodeReached: 3n }), 2);
    expect(b.map((x) => [x.label, x.boss, x.completed, x.simmable, x.locked, x.checkpoint, x.selected])).toEqual([
      ["1", false, true, false, false, false, false],
      ["2", false, true, false, false, false, false],
      ["3", false, false, false, false, true, true],
      ["4", true, false, false, true, false, false],
    ]);
    const e = floorBanners(map(0, 2, { towerType: TowerType.TOWER_EVENT }), status(0, { currentNode: 1n, highestNodeReached: 1n }), null);
    expect(e.map((x) => [x.completed, x.simmable, x.checkpoint])).toEqual([
      [false, true, false],
      [false, false, false],
    ]);
  });

  test("a floor tap: a won floor of the standard tower says so; the current floor shows its enemies with their kept health", () => {
    const m = map(0, 3);
    const s = status(0, {
      currentNode: 1n,
      highestNodeReached: 2n,
      unitStates: [
        { definitionId: 0n, isEnemy: true },
        { definitionId: 501n, isEnemy: true, isAlive: true, healthPercent: 0.4 },
        { definitionId: 42n, isAlive: false, healthPercent: 0 },
        { definitionId: 43n, isAlive: true, healthPercent: 0.7 },
      ],
    });
    expect(floorTap(m, s, 0, null)).toEqual({ kind: "alert", key: "TOWER_NODE_COMPLETED_ALERT" });
    const t = floorTap(m, s, 1, null);
    expect(t).toMatchObject({ kind: "details", index: 1, battle: 0, sim: 0, firstTime: false });
    expect(t.kind === "details" && t.enemies?.map((e) => [e.preview.contentId, e.health])).toEqual([[501n, { alive: true, percent: expect.closeTo(0.4) }]]);
    expect(floorTap(m, s, 1, 1)).toEqual({ kind: "close" });
    expect(floorTap(m, s, 2, null)).toMatchObject({ kind: "details", battle: 1, firstTime: true });
    expect(currentEnemies(m, s)).toHaveLength(1);
    expect(heroStates(s).get(42n)).toEqual({ alive: false, health: 0 });
    expect(allHeroesDown(s)).toBe(false);
    // an event tower replays a won floor instantly: BATTLE hidden
    expect(floorTap(map(0, 3, { towerType: TowerType.TOWER_EVENT }), s, 0, null)).toMatchObject({ kind: "details", battle: 2, sim: 3 });
  });

  test("a later tower event map opens once the map before it is climbed", () => {
    const t = create(TowerEventSchema, { contentId: TID, maps: [{ id: { towerId: TID, mapId: 0n }, nodeCount: 5n }, { id: { towerId: TID, mapId: 1n }, nodeCount: 5n }] });
    expect(canPlayEventMap(t, [], 0n)).toBe(true);
    expect(canPlayEventMap(t, [status(0, { currentNode: 4n }), status(1)], 1n)).toBe(false);
    expect(canPlayEventMap(t, [status(0, { currentNode: 5n }), status(1)], 1n)).toBe(true);
    expect(canPlayEventMap(t, [status(0, { currentNode: 5n }), status(1)], 2n)).toBe(false);
  });
});

describe("tower battles", () => {
  test("a floor as a squad select target: the tower squad slot, the kept health, its mode's start request", () => {
    const s = status(0, { unitStates: [{ definitionId: 42n, isAlive: false }] });
    const std = towerTarget(map(0, 3), s, 1);
    expect(std.save).toEqual({ gameMode: GM_TOWER, slot: 0n });
    expect(std.entryCost).toBeNull();
    expect(std.unitStates?.get(42n)?.alive).toBe(false);
    const req = std.request({ units: [1n], spells: [], leader: 1n });
    expect(req.$typeName).toBe(TowerBattleStartRequestSchema.typeName);
    expect(req).toMatchObject({ id: { towerId: TID, mapId: 0n }, squadSave: { gameMode: 6, slot: 0n } });
    const m = map(1, 3, { towerType: TowerType.TOWER_EVENT });
    m.nodes[0]!.battleData!.entryCostId = 5n;
    m.nodes[0]!.battleData!.entryCostCount = 10n;
    const ev = towerTarget(m, status(1), 0);
    expect(ev.entryCost).toEqual({ itemId: 5, count: 10 });
    expect(ev.request({ units: [], spells: [], leader: 0n }).$typeName).toBe(TowerEventBattleStartRequestSchema.typeName);
    expect(ev.back).toBe(2);
  });
});

describe("tower event maps among the limited time events", () => {
  test("a group with only tower maps is listed, its maps in order", () => {
    const g = create(EventGroupSchema, { contentId: 3n });
    const t = create(TowerEventSchema, { contentId: TID, eventGroupId: 3n, maps: [{ id: { towerId: TID, mapId: 1n } }, { id: { towerId: TID, mapId: 0n } }] });
    const groups = eventGroups("scheduled", [], 0, [g], [t]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.towers!.map((x) => x.map.id?.mapId)).toEqual([0n, 1n]);
    expect(eventGroups("scheduled", [], 0, [g], [])).toEqual([]);
  });
});

describe("milestones", () => {
  test("claimable once the points reach it, the bar filled from the milestone before, full once claimed; the list opens on the first unclaimed", () => {
    const table = create(EventMilestoneRewardTableSchema, {
      personalRewards: [
        { id: 1n, requiredValue: 100n, claimed: true },
        { id: 2n, requiredValue: 300n },
        { id: 3n, requiredValue: 500n },
      ],
    });
    const rows = milestoneRows(table, 350n, () => []);
    expect(rows.map((r) => [r.claimed, r.claimable, r.fill])).toEqual([
      [true, false, 1],
      [false, true, 1],
      [false, false, 0.25],
    ]);
    expect(milestoneRows(table, 50n, () => [])[2]!.fill).toBe(0);
    expect(firstUnclaimed(rows)).toBe(1);
  });
});

describe("VIP, auto complete, chest and instant battles", () => {
  test("VIP: a player whose VIP time has not run out (game clock in seconds)", () => {
    const p = create(PlayerSchema, { vipExpireTimestamp: 2000n });
    expect(isVip(p, 1999)).toBe(true);
    expect(isVip(p, 2000)).toBe(false);
  });

  test("the VIP button: a non-member goes to the VIP store; a member auto wins up to the furthest floor, else says why", () => {
    expect(vipAutoWinTap(status(0, { highestNodeReached: 3n }), false)).toEqual({ kind: "store" });
    expect(vipAutoWinTap(status(0, { highestNodeReached: 0n }), true)).toEqual({ kind: "alert", key: "VIP_TOWER_MIN_COMPLETIONS_ALERT" });
    expect(vipAutoWinTap(status(0, { currentNode: 1n, highestNodeReached: 3n }), true)).toEqual({ kind: "confirm" });
    expect(vipAutoWinTap(status(0, { currentNode: 3n, highestNodeReached: 3n }), true)).toEqual({ kind: "alert", key: "VIP_TOWER_COMPLETED_ALERT" });
  });

  test("AUTO COMPLETE: locked until the tier was completed; short of its cost says the item's insufficient text; else asks", () => {
    const m = map(0, 2, { towerType: TowerType.TOWER_EVENT, autoCompleteEnabled: true, autoCompleteCostId: 5n, autoCompleteCostCount: 20 });
    const locked = towerViewState(m, status(0), false, 0).autoComplete;
    expect(autoCompleteTap(locked, 100n, "INSUFFICIENT_X")).toEqual({ kind: "alert", key: "TOWER_EVENT_COMPLETE_ALERT" });
    const open = towerViewState(m, status(0, { autoCompleteEnabled: true }), false, 0).autoComplete;
    expect(autoCompleteTap(open, 19n, "INSUFFICIENT_X")).toEqual({ kind: "alert", key: "INSUFFICIENT_X" });
    expect(autoCompleteTap(open, 20n, "INSUFFICIENT_X")).toEqual({ kind: "confirm" });
  });

  test("the chest is claimed only from the top of the tower, completed and not claimed", () => {
    const m = map(0, 2);
    expect(canClaimChest(m, status(0, { currentNode: 2n, timesCompleted: 1n }))).toBe(true);
    expect(canClaimChest(m, status(0, { currentNode: 0n, timesCompleted: 1n }))).toBe(false); // restarted after a climb
    expect(canClaimChest(m, status(0, { currentNode: 2n, timesCompleted: 1n, claimedProgressionLoot: true }))).toBe(false);
  });

  test("the instant battle button: usable on a won event floor; otherwise its alerts in the original's order", () => {
    const won = { sim: 3 as const, index: 0, autoWinUsed: false };
    expect(simTap(won, { allDown: false, passes: true })).toEqual({ kind: "instant" });
    const cur = { sim: 1 as const, index: 1, autoWinUsed: false };
    expect(simTap(cur, { allDown: true, passes: true })).toEqual({ kind: "alert", key: "TOWER_ALL_UNITS_DEAD" });
    expect(simTap(cur, { allDown: false, passes: false })).toEqual({ kind: "alert", key: "NODE_DETAILS_FAILS_RESTRICTIONS" });
    expect(simTap({ ...cur, autoWinUsed: true }, { allDown: false, passes: true })).toEqual({ kind: "alert", key: "TOWER_AUTO_WIN_BATTLE_ALERT" });
    expect(simTap(cur, { allDown: false, passes: true })).toEqual({ kind: "alert", key: "TOWER_EVENT_SIM_DISABLED_ALERT" });
    expect(simTap({ sim: 0, index: 0, autoWinUsed: false }, { allDown: false, passes: true })).toEqual({ kind: "none" });
  });

  test("the header: the standard tower shows its tower currency; an event tower gems, its energy and the map's own currency", () => {
    const ids = { towerCurrency: 70, premium: 31, towerEventEnergy: 60 };
    expect(towerHudItems(map(0, 2), ids)).toEqual({ currencies: [70] });
    expect(towerHudItems(map(0, 2, { towerType: TowerType.TOWER_EVENT, hudCurrency: 9n }), ids)).toEqual({ currencies: [31], items: [60, 9] });
    expect(towerHudItems(map(0, 2, { towerType: TowerType.TOWER_EVENT }), ids)).toEqual({ currencies: [31], items: [60] });
  });

  test("a later event map needs both maps' statuses (the original reads both), by the maps' order", () => {
    const t = create(TowerEventSchema, { contentId: TID, maps: [{ id: { towerId: TID, mapId: 0n }, nodeCount: 5n }, { id: { towerId: TID, mapId: 1n }, nodeCount: 5n }] });
    expect(canPlayEventMap(t, [status(0, { currentNode: 5n })], 1n)).toBe(false);
  });
});
