import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import {
  EventBattleEndResponseSchema,
  EventGroupSchema,
  EventProgressSchema,
  EventSchema,
  EventStatusSchema,
  PlayerSchema,
  SpellSchema,
  UnitSchema,
  type Event,
} from "../../src/gen/serverproto_pb";
import { applyChange } from "../../src/player-change";
import {
  canInstantBattleAnyTier,
  expiredStatusIds,
  instantWinAllEnabled,
  STATUS_UPDATING_KEY,
  chestState,
  ChestState,
  dailyCount,
  eventGroups,
  eventStars,
  eventTarget,
  GM_EVENT,
  marquee,
  marqueeCount,
  MarqueeTurns,
  statusGutter,
  tierPasses,
  tierRows,
  tierState,
  instantTierTap,
  earnedAllPersistentRewards,
} from "../../src/screens/events-data";

// The event screens' rules, as the original binds its event views.

const ev = (cid: number, extra: MessageInitShape<typeof EventSchema> = {}): Event =>
  create(EventSchema, {
    contentId: BigInt(cid),
    beginTimestamp: 1000n,
    endTimestamp: 9000n,
    battleLimit: 3n,
    tiers: [0, 1, 2].map((i) => ({ id: { eventContentId: BigInt(cid), tierIndex: BigInt(i) }, battleNode: { name: `T${i}`, lockedKey: "LOCKED_OWN" } })),
    ...(extra as object),
  });
const tid = (cid: number, i: number) => ({ eventContentId: BigInt(cid), tierIndex: BigInt(i) });

describe("eventGroups", () => {
  test("summoner challenges are one group; limited time events go to their groups in sort order, empty groups left out", () => {
    const daily = eventGroups("daily", [ev(2, { sortOrder: 5n }), ev(1, { sortOrder: 1n })], 2000);
    expect(daily.map((g) => [g.group, g.events.map((e) => e.contentId)])).toEqual([[null, [1n, 2n]]]);
    expect(eventGroups("daily", [], 2000)).toEqual([]);
    const groups = [create(EventGroupSchema, { contentId: 20n, sortOrder: 2n }), create(EventGroupSchema, { contentId: 10n, sortOrder: 1n }), create(EventGroupSchema, { contentId: 30n })];
    const sched = eventGroups("scheduled", [ev(1, { eventGroupId: 20n }), ev(2, { eventGroupId: 10n }), ev(3, { eventGroupId: 10n, sortOrder: -1n })], 2000, groups);
    expect(sched.map((g) => [g.group!.contentId, g.events.map((e) => e.contentId)])).toEqual([
      [10n, [3n, 2n]],
      [20n, [1n]],
    ]);
  });

  test("a list's events: those begun first, by their end, then those to come, by their beginning; ties by sort order", () => {
    const daily = eventGroups(
      "daily",
      [
        ev(1, { sortOrder: 1n, beginTimestamp: 3000n }), // not begun yet
        ev(2, { sortOrder: 2n, endTimestamp: 8000n }),
        ev(3, { sortOrder: 3n, endTimestamp: 5000n }),
        ev(4, { sortOrder: 0n, endTimestamp: 8000n }),
        ev(5, { sortOrder: 0n, beginTimestamp: 2500n }), // not begun yet, begins first
      ],
      2000,
    );
    expect(daily[0]!.events.map((e) => e.contentId)).toEqual([3n, 4n, 2n, 5n, 1n]);
  });
});

describe("tiers", () => {
  test("a tier with a reward chest is followed by its chest; the chest is locked until the tier is won, then claimable, then claimed", () => {
    const e = ev(1);
    e.tiers[1]!.rewardChest = { name: "CHEST", possibleRewards: [] } as never;
    expect(tierRows(e).map((r) => `${r.kind}${r.tier.id!.tierIndex}`)).toEqual(["tier0", "tier1", "chest1", "tier2"]);
    expect(chestState(undefined)).toBe(ChestState.Locked);
    expect(chestState(create(EventProgressSchema, { starCount: 0n }))).toBe(ChestState.Locked);
    expect(chestState(create(EventProgressSchema, { starCount: 2n }))).toBe(ChestState.Claimable);
    expect(chestState(create(EventProgressSchema, { starCount: 2n, rewardChestClaimed: true }))).toBe(ChestState.Claimed);
  });

  test("an event's stars: the tiers' best, of three a tier", () => {
    const p = create(PlayerSchema, { eventProgress: [{ id: tid(1, 0), starCount: 3n }, { id: tid(1, 1), starCount: 1n }, { id: tid(2, 0), starCount: 3n }] });
    expect(eventStars(p, ev(1))).toEqual({ earned: 4, max: 9 });
  });

  const status = (extra: MessageInitShape<typeof EventStatusSchema> = {}) => create(EventStatusSchema, { eventContentId: 1n, battlesRemaining: 2n, ...(extra as object) });
  const won = (stars: number) => create(EventProgressSchema, { id: tid(1, 0), starCount: BigInt(stars) });

  test("an open tier: BATTLE shown and starting; AUTO WIN usable only at three stars", () => {
    const e = ev(1, { allowInstantBattle: true });
    const s = tierState(e, e.tiers[0]!, won(2), status(), true, 2000);
    expect(s).toMatchObject({ stars: 2, inactive: false, lock: false, restrictionsNotMet: false, buttons: true, blocked: null, instant: { shown: true, usable: false } });
    expect(s.locked.shown).toBe(false);
    expect(tierState(e, e.tiers[0]!, won(3), status(), true, 2000).instant.usable).toBe(true);
    expect(tierState(e, e.tiers[0]!, won(3), status(), false, 2000).instant.usable).toBe(false);
  });

  test("AUTO WIN: usable with an attempt left and off cooldown; greyed it says why, the three stars first", () => {
    const e = ev(1, { allowInstantBattle: true });
    const at = (p: ReturnType<typeof won>, st: ReturnType<typeof status> | undefined, t = 2000) => {
      const s = tierState(e, e.tiers[0]!, p, st, true, t);
      return [s.instant.usable, instantTierTap(s, st, t)];
    };
    expect(at(won(3), status())).toEqual([true, null]);
    expect(at(won(2), status({ battlesRemaining: 0n }))).toEqual([false, "INSTANT_BATTLE_REQUIREMENTS_UNMET"]);
    expect(at(won(3), status({ battlesRemaining: 0n }))).toEqual([false, "EVENT_STATUS_NO_MORE_ATTEMPTS"]);
    expect(at(won(3), status({ nextBattleCooldownTimestamp: 2500n }))).toEqual([false, "EVENT_STATUS_ON_COOLDOWN"]);
    expect(at(won(3), status({ nextBattleCooldownTimestamp: 2500n }), 2500)).toEqual([true, null]);
    expect(at(won(3), undefined)).toEqual([false, ""]);
  });

  test("a tier without progress is locked: the previous tier's text when the event asks for it, else the tier's own", () => {
    const e = ev(1, { requirePreviousTierCompletion: true });
    const s = tierState(e, e.tiers[1]!, undefined, status(), true, 2000);
    expect(s).toMatchObject({ lock: true, buttons: false, locked: { shown: true, key: "EVENT_TIER_REQUIRES_PREVIOUS_TIER" }, restrictionsNotMet: false });
    expect(tierState(ev(1), ev(1).tiers[1]!, undefined, status(), true, 2000).locked).toEqual({ shown: true, key: "LOCKED_OWN" });
  });

  test("requirements not met: the overlay instead of the buttons, BATTLE says why", () => {
    const e = ev(1);
    const s = tierState(e, e.tiers[0]!, won(0), status(), false, 2000);
    expect(s).toMatchObject({ restrictionsNotMet: true, buttons: false, lock: true, blocked: "EVENT_TIER_LOCKED_ALERT" });
  });

  test("BATTLE refuses without attempts or on cooldown; without a status it does nothing", () => {
    const e = ev(1);
    expect(tierState(e, e.tiers[0]!, won(1), status({ battlesRemaining: 0n }), true, 2000).blocked).toBe("EVENT_STATUS_NO_MORE_ATTEMPTS");
    expect(tierState(e, e.tiers[0]!, won(1), status({ nextBattleCooldownTimestamp: 2500n }), true, 2000).blocked).toBe("EVENT_STATUS_ON_COOLDOWN");
    expect(tierState(e, e.tiers[0]!, won(1), status({ nextBattleCooldownTimestamp: 2500n }), true, 2500).blocked).toBeNull();
    expect(tierState(e, e.tiers[0]!, won(1), undefined, true, 2000).blocked).toBe("");
  });

  test("an event not begun: its tiers count down, nothing to battle", () => {
    const e = ev(1);
    expect(tierState(e, e.tiers[0]!, won(0), status(), true, 500)).toMatchObject({ inactive: true, buttons: false, locked: { shown: false } });
  });

  test("a lifetime event's tier, won, says COMPLETED and has no AUTO WIN", () => {
    const e = ev(1, { lifetimeProgressEvent: true, allowInstantBattle: true });
    expect(tierState(e, e.tiers[0]!, won(1), status(), true, 2000)).toMatchObject({ lifetimeComplete: true, instant: { shown: false } });
  });
});

describe("statusGutter", () => {
  test("COMPLETED counts the attempts used of the limit; the refresh is the next price, bought once none is left; the prefix says whether the reset is the event's end", () => {
    const e = ev(1, { battleLimitRefreshCost: [{ itemId: 31n, count: 150n }, { itemId: 31n, count: 300n }] });
    const st = create(EventStatusSchema, { eventContentId: 1n, battlesRemaining: 1n, battleLimitRefreshedCount: 1n, nextBattleLimitResetTimestamp: 5000n });
    expect(statusGutter(e, st, 2000)).toEqual({
      shown: true,
      refreshKey: "EVENT_BATTLE_REFRESH_PREFIX",
      refreshAt: 5000,
      completed: "2 / 3",
      cooldownUntil: null,
      refresh: { itemId: 31n, count: 300n, usable: false },
    });
    const last = create(EventStatusSchema, { eventContentId: 1n, battlesRemaining: 0n, battleLimitRefreshedCount: 2n, nextBattleLimitResetTimestamp: 9000n, nextBattleCooldownTimestamp: 2600n });
    expect(statusGutter(e, last, 2000)).toMatchObject({ refreshKey: "EVENT_BATTLE_ENDS_PREFIX", completed: "3 / 3", cooldownUntil: 2600, refresh: null });
    expect(statusGutter(e, undefined, 2000).shown).toBe(false);
    expect(statusGutter(ev(1, { battleLimit: 0n }), st, 2000).completed).toBeNull();
  });
});

describe("home tiles", () => {
  test("the challenges count is used / total; none without challenges", () => {
    expect(dailyCount(4, 6)).toBe("2 / 6");
    expect(dailyCount(0, 0)).toBeNull();
  });

  test("the marquee: the first group with a marquee image (the home portal shows it); titled only with all four texts; the timer counts to its begin or end", () => {
    const g = (cid: number, extra: MessageInitShape<typeof EventGroupSchema>) => create(EventGroupSchema, { contentId: BigInt(cid), ...(extra as object) });
    const groups = [g(1, { sortOrder: 2n, marqueeImage: "m1", name: "N1", description: "D1", portalName: "P1", portalDesc: "Q1" }), g(2, { sortOrder: 1n })];
    const events = [ev(5, { eventGroupId: 1n, beginTimestamp: 1000n, endTimestamp: 9000n })];
    expect(marquee(groups, events, 500)).toEqual({ titled: true, titleKey: "P1", descKey: "Q1", timer: { prefixKey: "HOME_EVENT_PREFIX_INACTIVE", at: 1000 }, image: "m1" });
    expect(marquee(groups, events, 2000)!.timer).toEqual({ prefixKey: "HOME_EVENT_PREFIX_ACTIVE", at: 9000 });
    expect(marquee(groups, events, 9000)!.timer).toBeNull();
    expect(marquee([g(1, { marqueeImage: "m", name: "N" })], events, 2000)).toMatchObject({ titled: false, titleKey: "N" });
    expect(marquee([g(2, {})], events, 2000)).toBeNull();
  });

  test("the marquee groups take turns: in sort order, sorted as the game sorts (three items: compare-and-swap, so equal ones can change places); the turn given picks one (wrapping past the last)", () => {
    const g = (cid: number, sortOrder: bigint) => create(EventGroupSchema, { contentId: BigInt(cid), sortOrder, marqueeImage: `m${cid}`, name: `N${cid}` });
    const groups = [g(9, 5n), g(3, 5n), g(4, 1n), create(EventGroupSchema, { contentId: 7n, sortOrder: 0n })];
    expect(marqueeCount(groups)).toBe(3);
    expect([0, 1, 2, 3].map((turn) => marquee(groups, [], 0, turn)!.image)).toEqual(["m4", "m3", "m9", "m4"]);
  });

  test("the turn goes on once more than ten seconds passed while two or more groups show, and is kept when home shows again", () => {
    const turns = new MarqueeTurns();
    turns.restart(3, 100);
    expect(turns.current(3, 110)).toBe(0);
    expect(turns.current(3, 111)).toBe(1);
    expect(turns.current(3, 125)).toBe(2);
    expect(turns.current(3, 130)).toBe(2);
    expect(turns.current(3, 136)).toBe(0);
    expect(turns.current(3, 147)).toBe(1);
    // home shown again: the turn it showed, its next change ten seconds on
    turns.restart(3, 150);
    expect(turns.current(3, 155)).toBe(1);
    expect(turns.current(3, 161)).toBe(2);
    // fewer groups than the turn: back to the first; one group: no turns
    turns.restart(2, 200);
    expect(turns.current(2, 200)).toBe(0);
    turns.restart(1, 300);
    expect(turns.current(1, 400)).toBe(0);
  });
});

describe("event battles", () => {
  test("a tier's start: event_battle_start with the squad saved under the event; the end keeps the best stars and the server's status", () => {
    const e = ev(7);
    e.tiers[1]!.battleNode!.battleRestriction = 44n;
    e.tiers[1]!.battleNode!.entryCostId = 99n;
    e.tiers[1]!.battleNode!.entryCostCount = 2n;
    const t = eventTarget(e, e.tiers[1]!);
    expect(t).toMatchObject({ restriction: 44, entryCost: { itemId: 99, count: 2 }, save: { gameMode: GM_EVENT, slot: 7n }, back: 2 });
    const req = t.request({ units: [1n, 2n], spells: [3n], leader: 2n });
    expect(req).toMatchObject({ eventId: { eventContentId: 7n, tierIndex: 1n }, units: [1n, 2n], spells: [3n], leaderUnit: 2n, squadSave: { gameMode: GM_EVENT, slot: 7n } });
    const res = create(EventBattleEndResponseSchema, { inventoryDelta: { items: [{ id: 13n, count: 500n }] }, updatedStatus: { eventContentId: 7n, battlesRemaining: 1n } });
    const p = create(PlayerSchema, { itemInventory: [{ id: 13n, count: 10n }] });
    applyChange(p, t.mode!.change(res, true, 0));
    expect(p.itemInventory[0]!.count).toBe(510n);
    expect(p.eventStatus.map((s) => s.battlesRemaining)).toEqual([1n]);
    expect(p.eventProgress.map((x) => [x.id!.tierIndex, x.starCount])).toEqual([[1n, 1n]]);
    expect(t.mode!.shownStars(0, res)).toBe(1);
    expect(t.mode!.delta(res)?.items[0]!.count).toBe(500n);
    const lost = create(PlayerSchema, {});
    applyChange(lost, t.mode!.change(create(EventBattleEndResponseSchema, {}), false, 0));
    expect(lost.eventProgress).toEqual([]);
  });

  test("a tier passes when the collection can field its squad: named units owned, a full squad when asked", async () => {
    const gd = await Gamedata.load(
      {
        tables: async () => ({
          unit: [1, 2, 3, 4, 5, 6].map((id) => ({ id, categories: [] })),
          spell: [1, 2, 3].map((id) => ({ id, categories: id === 3 ? [7] : [] })),
          battleRestriction: [
            { id: 1, squadRequirement: { units: [6] }, unitFilter: {}, spellFilter: {}, requiresFullSquad: false },
            { id: 2, squadRequirement: { units: [] }, unitFilter: {}, spellFilter: {}, requiresFullSquad: true },
            { id: 3, squadRequirement: { units: [], spells: [2] }, unitFilter: {}, spellFilter: { level: 2 }, requiresFullSquad: false },
            { id: 4, squadRequirement: { units: [] }, unitFilter: {}, spellFilter: { categories: [7] }, requiresFullSquad: false },
          ],
        }),
      },
      new Loc(new Map()),
      ["unit", "spell", "battleRestriction"],
    );
    const spells = (...levels: number[]) => levels.map((level, i) => create(SpellSchema, { definitionId: BigInt(i + 1), level: BigInt(level) }));
    const player = (n: number, sp = spells(1, 1)) =>
      create(PlayerSchema, { unitInventory: Array.from({ length: n }, (_, i) => create(UnitSchema, { definitionId: BigInt(i + 1) })), spellInventory: sp });
    const tier = (r: number) => ev(1, { tiers: [{ battleNode: { battleRestriction: BigInt(r) } }] }).tiers[0]!;
    expect(tierPasses(gd, player(5), tier(1))).toBe(false);
    expect(tierPasses(gd, player(6), tier(1))).toBe(true);
    expect(tierPasses(gd, player(4), tier(2))).toBe(false);
    expect(tierPasses(gd, player(5), tier(2))).toBe(true);
    expect(tierPasses(gd, player(1), tier(0))).toBe(true);
    expect(tierPasses(gd, player(0), tier(0))).toBe(false);
    // spells as the units: at least one passing the spell filter (two for a full squad), the named ones owned and passing
    expect(tierPasses(gd, player(6, []), tier(1))).toBe(false);
    expect(tierPasses(gd, player(5, spells(1)), tier(2))).toBe(false);
    expect(tierPasses(gd, player(1, spells(1, 1)), tier(3))).toBe(false);
    expect(tierPasses(gd, player(1, spells(1, 2)), tier(3))).toBe(true);
    expect(tierPasses(gd, player(1, spells(5, 5)), tier(4))).toBe(false);
    expect(tierPasses(gd, player(1, spells(1, 1, 1)), tier(4))).toBe(true);
  });
});

describe("persistent rewards", () => {
  test("all earned: the tier names some and each reached its goal", () => {
    const r = (tierIndex: bigint, goal: bigint, rewardCount: bigint) => ({ itemId: 1n, tierIndex, goal, rewardCount }) as never;
    expect(earnedAllPersistentRewards({ persistentRewards: [r(1n, 3n, 3n), r(2n, 5n, 0n)] }, 1n)).toBe(true);
    expect(earnedAllPersistentRewards({ persistentRewards: [r(1n, 3n, 2n)] }, 1n)).toBe(false);
    expect(earnedAllPersistentRewards({ persistentRewards: [r(2n, 3n, 3n)] }, 1n)).toBe(false);
    expect(earnedAllPersistentRewards(undefined, 1n)).toBe(false);
  });
});

describe("AUTO WIN ALL and status refresh", () => {
  const ev = (id: bigint) => create(EventSchema, { contentId: id });
  const groups = [{ group: null, events: [ev(1n), ev(2n)] }];
  const player = (stars: bigint, battles: bigint, reset = 0n) =>
    create(PlayerSchema, {
      eventProgress: [{ id: { eventContentId: 1n, tierIndex: 0n }, starCount: stars }],
      eventStatus: [{ eventContentId: 1n, battlesRemaining: battles, nextBattleLimitResetTimestamp: reset }],
    });

  test("an event can be won at once with a three-star tier and battles left", () => {
    expect(canInstantBattleAnyTier(player(3n, 1n), 1n)).toBe(true);
    expect(canInstantBattleAnyTier(player(2n, 1n), 1n)).toBe(false);
    expect(canInstantBattleAnyTier(player(3n, 1n), 2n)).toBe(false);
    expect(instantWinAllEnabled(groups, player(3n, 1n), true)).toBe(true);
    expect(instantWinAllEnabled(groups, player(3n, 0n), true)).toBe(false);
    // not VIP: pressable (it offers VIP)
    expect(instantWinAllEnabled(groups, player(0n, 0n), false)).toBe(true);
  });

  test("a status whose battle limit reset time passed is asked for again", () => {
    expect(expiredStatusIds(groups, player(0n, 0n, 100n), 99)).toEqual([]);
    expect(expiredStatusIds(groups, player(0n, 0n, 100n), 100)).toEqual([1n]);
    expect(expiredStatusIds(groups, player(0n, 0n, 0n), 1e12)).toEqual([]);
    expect(STATUS_UPDATING_KEY).toEqual({ daily: "EVENT_STATUS_DAILY_UPDATING", scheduled: "EVENT_STATUS_UPDATING" });
  });
});
