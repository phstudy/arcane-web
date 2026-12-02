import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import type { Session } from "../../src/app";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import {
  EventMilestoneRewardTableSchema,
  LimitedTimeArenaBattleResultResponseSchema,
  LimitedTimeArenaBattleStartRequestSchema,
  LimitedTimeArenaBattleStartResponseSchema,
  LimitedTimeArenaSchema,
  LimitedTimeArenaStatusSchema,
  MatchMakerResult,
  PlayerSchema,
} from "../../src/gen/serverproto_pb";
import {
  arenaTimer,
  battleButton,
  battleTap,
  canJoin,
  canShow,
  combatPointKey,
  entryOf,
  gemPrice,
  GM_LTA,
  inCelebration,
  isClosed,
  isPreview,
  leaderboardAvailable,
  ltaTarget,
  milestoneBar,
  modeTiles,
  resultTitleKey,
  refreshCost,
  refreshTap,
  statusOf,
  toRefresh,
  unitStamina,
} from "../../src/screens/lta-data";
import { StartCancelled } from "../../src/screens/squad-target";
import { senderOf } from "../support/fake-session";

// The summoner showdown's rules. Times are plain numbers: no clock.

const STAMINA = 500n;
const arena = (over: Record<string, unknown> = {}) =>
  create(LimitedTimeArenaSchema, {
    definitionId: 7n,
    startTime: 1000n,
    endTime: 5000n,
    hiddenStartTime: 5000n,
    celebrationEndTime: 8000n,
    closedTimes: [{ closedStartTime: 2000n, closedEndTime: 2500n }],
    staminaData: { staminaItemId: STAMINA, staminaCountCap: 1n, freeStaminaUsageCount: 0n, staminaCost: [10n, 50n] },
    entryCost: { itemId: 31n, count: 0n },
    unitWhitelist: [1n, 2n, 3n],
    spellWhitelist: [9n],
    battleRestriction: 44n,
    ...over,
  });

const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        constants: { gemToCurrencyConversions: { gemInventoryItem: 31, currencyItems: [{ item: Number(STAMINA), rates: [{ currencyRangeMin: 1, currencyRangeMax: 0, gemToCurrencyScale: 0.5 }] }] } },
        inventoryItem: [],
      }),
    },
    new Loc(new Map()),
    ["constants", "inventoryItem"],
  );

describe("phases", () => {
  test("preview before the start, running in between (closed in its regroup ranges), celebration after the end", () => {
    const a = arena();
    expect(isPreview(a, 999)).toBe(true);
    expect(entryOf(a, 999)).toBe("preview");
    expect(entryOf(a, 1500)).toBe("lobby");
    expect(isClosed(a, 2100)).toBe(true);
    expect(isClosed(a, 2600)).toBe(false);
    expect(inCelebration(a, 6000)).toBe(true);
    expect(entryOf(a, 6000)).toBe("celebrate");
    expect(canShow(a, 9000)).toBe(false);
  });

  test("the leaderboard shows except in preview and between its hidden start and the end", () => {
    const a = arena({ hiddenStartTime: 4000n });
    expect(leaderboardAvailable(a, 500)).toBe(false);
    expect(leaderboardAvailable(a, 3000)).toBe(true);
    expect(leaderboardAvailable(a, 4500)).toBe(false);
    expect(leaderboardAvailable(a, 6000)).toBe(true);
  });

  test("the timer: STARTS IN before the start, ACTIVE IN while closed, CLOSING IN before the next regroup, ENDS IN after the last, EVENT ENDED after the end", () => {
    const a = arena();
    expect(arenaTimer(a, 2100)).toEqual({ prefixKey: "LTA_PVP_MODE_ACTIVE_IN", until: 2500 });
    expect(arenaTimer(a, 1500)).toEqual({ prefixKey: "LTA_PVP_MODE_CLOSING_IN", until: 2000 });
    expect(arenaTimer(a, 3000)).toEqual({ prefixKey: "LTA_PVP_MODE_ENDS_IN", until: 5000 });
    expect(arenaTimer(a, 500)).toEqual({ prefixKey: "LTA_PVP_MODE_STARTS_IN", until: 1000 });
    expect(arenaTimer(a, 6000)).toEqual({ prefixKey: "LTA_PVP_MODE_EVENT_ENDED", until: null });
  });

  test("the mode list: running, then celebration, then preview; an arena already ended after one still running", () => {
    const run = arena({ definitionId: 1n });
    const done = arena({ definitionId: 2n, startTime: 100n, endTime: 900n });
    const next = arena({ definitionId: 3n, startTime: 3000n, endTime: 9000n });
    expect(modeTiles([next, done, run], 1500).map((a) => a.definitionId)).toEqual([1n, 3n, 2n]);
    expect(modeTiles([run], 1500)).toHaveLength(1);
  });
});

describe("the milestone bar", () => {
  const table = create(EventMilestoneRewardTableSchema, {
    milestonePointItemId: 77n,
    personalRewards: [
      { id: 1n, requiredValue: 100n, items: [{ itemId: 13n }] },
      { id: 2n, requiredValue: 300n, items: [{ itemId: 31n }] },
    ],
  });
  test("from the last reached milestone to the next; maxed at the last; claimable unclaimed ones", () => {
    expect(milestoneBar(table, 0n)).toMatchObject({ fill: 0, next: { required: 100n }, nextItem: 13n, claimable: 0 });
    expect(milestoneBar(table, 200n)).toMatchObject({ fill: 0.5, next: { required: 300n }, nextItem: 31n, claimable: 1 });
    expect(milestoneBar(table, 300n)).toMatchObject({ fill: 1, next: null, claimable: 2 });
  });
});

describe("stamina and BATTLE", () => {
  const status = (units: Record<string, unknown>[], joined = true) => create(LimitedTimeArenaStatusSchema, { definitionId: 7n, entryFeePaid: joined, unitStaminaData: units });

  test("a unit is on cooldown while its cooldown runs unrefreshed, out of refreshes past the cost list, else ready", () => {
    const a = arena();
    const st = status([
      { unitId: 1n, timesBattled: 1n, cooldownTime: 5000n, timesRefreshed: 0n },
      { unitId: 2n, timesBattled: 1n, cooldownTime: 5000n, timesRefreshed: 2n },
      { unitId: 3n, timesBattled: 0n, cooldownTime: 0n, timesRefreshed: 1n, isRefreshed: true },
    ]);
    expect(unitStamina(a, st, 1n, 1500)).toBe("cooldown");
    expect(unitStamina(a, st, 2n, 1500)).toBe("exhausted");
    expect(unitStamina(a, st, 3n, 1500)).toBe("ready");
    expect(unitStamina(a, st, 4n, 1500)).toBe("ready");
    expect(refreshCost(a, st, 1n)).toBe(10);
    expect(toRefresh(a, st, [1n, 3n, 4n], 1500)).toEqual([1n]);
  });

  test("gems for missing potions: float32 scale × amount, cut, at least 1", async () => {
    const gd = await gamedata();
    expect(gemPrice(gd, STAMINA, 3)).toBe(1);
    expect(gemPrice(gd, STAMINA, 1)).toBe(1);
    expect(gemPrice(gd, STAMINA, 10)).toBe(5);
    expect(gemPrice(gd, STAMINA, 0)).toBe(0);
  });

  test("not joined: JOIN EVENT with the entry cost; joined: the refresh's potions, or gems for the missing ones", async () => {
    const gd = await gamedata();
    const a = arena();
    const p = create(PlayerSchema, { itemInventory: [{ id: STAMINA, count: 4n }, { id: 31n, count: 100n }] });
    expect(battleButton(a, status([], false), p, gd, [1n], true, 1500)).toEqual({ kind: "join", cost: { item: 31n, count: 0 } });
    const st = status([{ unitId: 1n, timesBattled: 1n, cooldownTime: 5000n }]);
    const b = battleButton(a, st, p, gd, [1n, 3n], true, 1500);
    expect(b).toMatchObject({ kind: "battle", interactable: true, refresh: [1n], stamina: 10, gems: 3 });
    // the first gem purchase asks in the popup; later ones on the button's own second tap
    expect(battleTap(b, 100n, true)).toEqual({ refresh: [1n], withGems: 3, buttonConfirm: false, popup: true });
    expect(battleTap(b, 100n, false)).toEqual({ refresh: [1n], withGems: 3, buttonConfirm: true, popup: false });
    expect(battleTap(b, 2n, false)).toMatchObject({ buttonConfirm: true, popup: true }); // too few gems: the popup offers more
    const rich = create(PlayerSchema, { itemInventory: [{ id: STAMINA, count: 40n }] });
    expect(battleTap(battleButton(a, st, rich, gd, [1n], true, 1500), 0n, true)).toEqual({ refresh: [1n], withGems: 0, buttonConfirm: false, popup: false });
    expect(battleTap(battleButton(a, status([]), rich, gd, [1n], true, 1500), 0n, true)).toEqual({ start: true });
  });

  test("a unit out of refreshes or a closed arena keeps BATTLE from starting, with the original's alert", async () => {
    const gd = await gamedata();
    const a = arena();
    const p = create(PlayerSchema, {});
    const out = status([{ unitId: 2n, timesBattled: 1n, cooldownTime: 5000n, timesRefreshed: 2n }]);
    expect(battleTap(battleButton(a, out, p, gd, [2n], true, 1500), 0n, false)).toEqual({ alert: "LTA_CANT_BATTLE_UNIT_CANT_BE_REFRESHED" });
    expect(battleTap(battleButton(a, status([]), p, gd, [1n], true, 2100), 0n, false)).toEqual({ alert: "LTA_CLOSED" });
  });
});

describe("joining, REFRESH, the round's status", () => {
  test("JOIN when the player holds the entry cost, else BUY MORE; REFRESH in gems asks as BATTLE does; a status is the round's own", () => {
    const a = arena({ entryCost: { itemId: 31n, count: 50n } });
    expect(canJoin(a, 49n)).toBe(false);
    expect(canJoin(a, 50n)).toBe(true);
    expect(refreshTap(0, 0n, true)).toEqual({ buttonConfirm: false, popup: false });
    expect(refreshTap(5, 10n, true)).toEqual({ buttonConfirm: false, popup: true });
    expect(refreshTap(5, 10n, false)).toEqual({ buttonConfirm: true, popup: false });
    const other = create(LimitedTimeArenaStatusSchema, { definitionId: 7n, startTime: 900n, entryFeePaid: true });
    const own = create(LimitedTimeArenaStatusSchema, { definitionId: 7n, startTime: 1000n });
    expect(statusOf([other], a)).toBeUndefined();
    expect(statusOf([other, own], a)).toBe(own);
  });
});

describe("the battle", () => {
  test("a score line's label key", () => {
    expect(combatPointKey(1)).toBe("COMBAT_POINT_TYPE_BATTLECOMPLETE");
    expect(combatPointKey(3)).toBe("COMBAT_POINT_TYPE_BONUSPROGRESSIONPOINTS");
    expect(combatPointKey(5)).toBe("COMBAT_POINT_TYPE_DEFEATEDUNITS");
    expect([resultTitleKey(true), resultTitleKey(false), resultTitleKey(false, true)]).toEqual(["BATTLE_RESULTS_VICTORY", "BATTLE_RESULTS_DEFEAT", "BATTLE_RESULTS_DRAW"]);
  });

  test("BATTLE sends the arena, the squad (saved in the arena's slot); the seat answered plays; the end asks for that battle", async () => {
    const calls: { rpc: string; req: unknown }[] = [];
    let result = MatchMakerResult.SUCCESS_ae72;
    const s = {
      conn: {
        remoteBattleStart: async (req: unknown, rpc: string) => {
          calls.push({ rpc, req });
          return { response: create(LimitedTimeArenaBattleStartResponseSchema, { result, battleId: "l-1", bootstrapBytes: new Uint8Array([1]), playerBattleId: 1n }), ticket: { battleServer: "bs", battleId: "l-1", playerToken: "t" } };
        },
        call: async (rpc: string, req: unknown) => {
          calls.push({ rpc, req });
          return create(LimitedTimeArenaBattleResultResponseSchema, { combatPoints: [{ type: 1, points: 7000n }] });
        },
      },
    } as unknown as Session;
    const t = ltaTarget(arena(), new Loc(new Map()), {}, async () => {
      throw new Error("unused");
    });
    expect(t.restriction).toBe(44);
    expect([...t.whitelist!.units]).toEqual([1n, 2n, 3n]);
    const req = t.request({ units: [1n], spells: [9n], leader: 1n });
    expect(create(LimitedTimeArenaBattleStartRequestSchema, req as never)).toMatchObject({ limitedTimeArena: { definitionId: 7n, startTime: 1000n }, units: [1n], spells: [9n], leaderUnit: 1n, squadSave: { gameMode: GM_LTA, slot: 0n } });
    const got = await t.send(s, req, senderOf(s));
    expect(calls[0]?.rpc).toBe("limited_time_arena_battle_start");
    expect(got.response.playerId).toBe(1n);
    await t.mode!.end(s, true, 3, undefined, senderOf(s));
    expect(calls[1]).toMatchObject({ rpc: "limited_time_arena_battle_result", req: { battleId: "l-1" } });
    expect(t.mode!.reversedPositions).toBe(true);
    result = MatchMakerResult.CANCELED;
    await expect(t.send(s, req, senderOf(s))).rejects.toBeInstanceOf(StartCancelled);
  });
});
