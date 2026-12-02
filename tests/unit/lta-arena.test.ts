import { create } from "@bufbuild/protobuf";
import { describe, expect, test, vi } from "vitest";
import type { Session } from "../../src/app";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import {
  GetCurrentLeaderboardChallengesResponseSchema,
  GetCurrentLimitedTimeArenasResponseSchema,
  GetLimitedTimeArenaStatusesResponseSchema,
  LimitedTimeArenaClaimRewardResponseSchema,
  LimitedTimeArenaRegistrationResponseSchema,
  LimitedTimeArenaRewardsIncreaseResponseSchema,
  LimitedTimeArenaSchema,
  LimitedTimeArenaStatusSchema,
  PlayerSchema,
  RefreshUnitsStaminaResponseSchema,
  type LimitedTimeArenaStatus,
} from "../../src/gen/serverproto_pb";
import { applyChange, type PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { arenaExtras, claimNext, raiseRewards } from "../../src/screens/lta";
import { CONFIRM, FOOTER, JOIN, LTA_SLOT, LTA_SQUAD_PATHS } from "../../src/screens/lta-bindings";
import type { SquadExtras, SquadTapContext } from "../../src/screens/squad-target";
import { UiNode, textOf, type UiTree } from "../../src/ui/tree";
import { image, label, other, raw, view } from "../support/ui-tree";
import { fakeSession } from "../support/fake-session";

// The arena's own steps on its squad select: the stamina refresh BATTLE pays first,
// the out-of-stamina popup, the button's own confirmation, a slot's REFRESH, joining, and the celebration's claims, on
// a mock session (no clock: times are given; the confirmation's timeout is a hand-run timer).

vi.stubGlobal("location", { search: "" }); // not a test page: nothing exposed

const STAMINA = 500n;
const GEMS = 31n;
const NOW = 1500;

/** a node that grows any child it is asked for (labels, images and raw images on each), for views a test only drives */
class Grow extends UiNode {
  override find(path: string): UiNode {
    let at: UiNode = this;
    for (const name of path.split("/")) {
      let next = at.children.find((c) => c.name === name);
      if (!next) {
        next = new Grow(name);
        at.children.push(next);
      }
      at = next;
    }
    return at;
  }
  constructor(name: string) {
    super({ name, active: true, rect: null, components: [label(), image(), raw()], children: [] });
  }
}
const grown = (bundle: string): UiTree => view(bundle, new Grow(bundle));

const arena = (over: Record<string, unknown> = {}) =>
  create(LimitedTimeArenaSchema, {
    definitionId: 7n,
    startTime: 1000n,
    endTime: 5000n,
    hiddenStartTime: 5000n,
    celebrationEndTime: 8000n,
    staminaData: { staminaItemId: STAMINA, staminaCountCap: 1n, freeStaminaUsageCount: 0n, staminaCost: [10n, 50n] },
    entryCost: { itemId: GEMS, count: 0n },
    unitWhitelist: [1n, 2n],
    spellWhitelist: [9n],
    ...over,
  });

const cooling = (joined = true) =>
  create(LimitedTimeArenaStatusSchema, {
    definitionId: 7n,
    startTime: 1000n,
    entryFeePaid: joined,
    unitStaminaData: [
      { unitId: 1n, timesBattled: 1n, cooldownTime: 5000n },
      { unitId: 2n, timesBattled: 1n, cooldownTime: 5000n },
    ],
  });

interface Rig {
  session: Session;
  calls: { rpc: string; req: unknown }[];
  extras: SquadExtras;
  squadView: UiTree;
  ctx: SquadTapContext;
  battle: ReturnType<typeof vi.fn>;
  push: ReturnType<typeof vi.fn>;
  notices: string[];
  timers: (() => void)[];
  pref: { bought: boolean };
  trees: UiTree[];
  tabTrees: UiTree[];
  /** lets a pending answer through */
  release: () => void;
}

async function rig(opts: { a?: ReturnType<typeof arena>; status?: LimitedTimeArenaStatus; potions?: bigint; gems?: bigint; bought?: boolean; hold?: string } = {}): Promise<Rig> {
  const a = opts.a ?? arena();
  const status = opts.status ?? cooling();
  const player = create(PlayerSchema, {
    itemInventory: [
      { id: STAMINA, count: opts.potions ?? 0n },
      { id: GEMS, count: opts.gems ?? 100n },
    ],
  });
  const gd = await Gamedata.load(
    {
      tables: async () => ({
        constants: { gemToCurrencyConversions: { gemInventoryItem: Number(GEMS), currencyItems: [{ item: Number(STAMINA), rates: [{ currencyRangeMin: 1, currencyRangeMax: 0, gemToCurrencyScale: 0.5 }] }] } },
        inventoryItem: [],
        unit: [],
        spell: [],
      }),
    },
    new Loc(new Map()),
    ["constants", "inventoryItem", "unit", "spell"],
  );
  const calls: { rpc: string; req: unknown }[] = [];
  let release = () => {};
  const answers: Record<string, () => unknown> = {
    get_current_limited_time_arenas: () => create(GetCurrentLimitedTimeArenasResponseSchema, { limitedTimeArenas: [a] }),
    get_limited_time_arena_statuses: () => create(GetLimitedTimeArenaStatusesResponseSchema, { statuses: [status] }),
    get_current_leaderboard_challenges: () => create(GetCurrentLeaderboardChallengesResponseSchema, {}),
    refresh_units_stamina: () => {
      const r = calls[calls.length - 1]!.req as { unitIds: bigint[] };
      return create(RefreshUnitsStaminaResponseSchema, { unitStaminaData: r.unitIds.map((u) => ({ unitId: u, timesRefreshed: 1n, isRefreshed: true })), inventoryDelta: { items: [{ id: STAMINA, count: -10n }] } });
    },
    limited_time_arena_registration: () => {
      status.entryFeePaid = true;
      return create(LimitedTimeArenaRegistrationResponseSchema, {});
    },
  };
  const session = fakeSession({
    loc: new Loc(new Map()),
    requests: new RequestsInFlight(),
    badges: { set: () => {} }, // the arenas fetched feed the badges
    gamedata: async () => gd,
    player: async () => player,
    applyPlayer: async (c: PlayerChange) => applyChange(player, c),
    assets: {
      prefab: async (name: string) => grown(name),
      named: async () => {
        throw new Error("no icons in this test");
      },
    },
    conn: {
      call: async (rpc: string, req: unknown) => {
        calls.push({ rpc, req });
        if (rpc === opts.hold) await new Promise<void>((r) => (release = r));
        return answers[rpc]!();
      },
    },
  }) as unknown as Session;
  const timers: (() => void)[] = [];
  const pref = { bought: opts.bought ?? false };
  const extras = arenaExtras(a, session.loc, {
    now: () => NOW,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
    gemPref: { get: () => pref.bought, set: () => (pref.bought = true) },
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // drawn: the lobby, the units / rewards popup's views (popup, collection, leaderboard, footer), the join, info and
  // confirm popups
  const loaded = await extras.load!(session);
  const trees = EXTRA.map((i) => loaded[i]!);
  const tabTrees = loaded.slice(1, 5);
  const squadView = grown("squad");
  for (let i = 0; i < 2; i++) squadView.root.find(`${LTA_SQUAD_PATHS.units}/Slot ${i}`);
  // the footer's BATTLE asks for its confirming tap as long as its confirmation component says
  squadView.root.find(FOOTER.battle).components.push(other("ButtonConfirmation", { numberRefs: { _confirmTimeoutSeconds: 5 } }));
  const squad = { units: [1n, 2n], spells: [9n], leader: 1n };
  const battle = vi.fn();
  const push = vi.fn();
  const notices: string[] = [];
  const ctx: SquadTapContext = {
    nav: { session, push, log: () => {} } as never,
    notice: (t) => notices.push(t),
    refuse: (t) => notices.push(t),
    confirm: () => {},
    alert: () => {},
    play: () => {},
    useCollection: async () => {},
    redraw: () => {},
    rebind: () => extras.bindSquad!(squadView, squad),
    battle,
    onSquad: [],
    pressedExtra: null,
  };
  extras.bindSquad!(squadView, squad);
  return { session, calls, extras, squadView, ctx, battle, push, notices, timers, pref, trees, tabTrees, release: () => release() };
}

/** where the lobby, join, info and confirm popups are in the extra views */
const EXTRA = [0, 5, 6, 7];

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const squad = { units: [1n, 2n], spells: [9n], leader: 1n };
const sent = (r: Rig, rpc: string) => r.calls.filter((c) => c.rpc === rpc);
/** a tap on node `path` of extra view `i` (0 lobby, 1 join, 2 info, 3 confirm) */
const tapExtra = (r: Rig, i: number, path: string) => {
  const on: UiNode[][] = [[], [], [], [], [], [], [], []];
  on[EXTRA[i]!] = [r.trees[i]!.root.find(path)];
  return r.extras.tap!(on, r.ctx);
};
const tapSquad = (r: Rig, node: UiNode) => r.extras.tap!([[], [], [], []], { ...r.ctx, onSquad: [node] });
const slotRefresh = (r: Rig, i: number) => r.squadView.root.find(LTA_SQUAD_PATHS.units).children[i]!.find(LTA_SLOT.refresh);

describe("BATTLE with units on cooldown", () => {
  test("enough potions: the units are refreshed with potions, then the battle starts", async () => {
    const r = await rig({ potions: 100n });
    expect(textOf(r.squadView.root.find(FOOTER.battleCost))).toBe("20"); // both units at their first refresh: 10 potions each
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(true);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(1);
    expect(sent(r, "refresh_units_stamina")[0]!.req).toMatchObject({ arenaDefinitionId: 7n, startTime: 1000n, unitIds: [1n, 2n] });
    expect(r.pref.bought).toBe(false);
  });

  test("the first gem purchase asks in the popup; its button refreshes with gems, then BATTLE goes on", async () => {
    const r = await rig({ potions: 0n, gems: 100n });
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(0);
    expect(r.trees[3]!.root.active).toBe(true);
    expect(textOf(r.trees[3]!.root.find(CONFIRM.cost))).toBe("10"); // 20 potions missing at 0.5 gems each
    tapExtra(r, 3, CONFIRM.button);
    await flush();
    expect(sent(r, "refresh_units_stamina")).toHaveLength(1);
    expect(r.trees[3]!.root.active).toBe(false);
    expect(r.battle).toHaveBeenCalledTimes(1);
    expect(r.pref.bought).toBe(true);
  });

  test("after a gem purchase, BATTLE asks on its own button first; the second tap pays; unanswered, it stops asking", async () => {
    const r = await rig({ potions: 0n, gems: 100n, bought: true });
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(0);
    expect(r.squadView.root.find(FOOTER.battleConfirm).active).toBe(true);
    expect(r.squadView.root.find(FOOTER.battleText).active).toBe(false);
    r.timers.shift()!(); // the confirmation times out
    expect(r.squadView.root.find(FOOTER.battleConfirm).active).toBe(false);
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false); // asks again
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(true);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(1);
    expect(r.trees[3]!.root.active).toBe(false);
  });

  test("after a gem purchase but too few gems: the second tap opens the popup, which offers more gems", async () => {
    const r = await rig({ potions: 0n, gems: 1n, bought: true });
    await r.extras.beforeStart!(r.session, squad, r.ctx);
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false);
    expect(r.trees[3]!.root.find(CONFIRM.notEnough).active).toBe(true);
    tapExtra(r, 3, CONFIRM.buyGems);
    expect(r.push).toHaveBeenCalledTimes(1);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(0);
  });

  test("a refresh out stays one: BATTLE while it is out sends nothing more", async () => {
    const r = await rig({ potions: 100n, hold: "refresh_units_stamina" });
    const first = r.extras.beforeStart!(r.session, squad, r.ctx);
    await flush();
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false);
    r.release();
    expect(await first).toBe(true);
    expect(sent(r, "refresh_units_stamina")).toHaveLength(1);
  });
});

describe("a slot's REFRESH", () => {
  test("in potions: that unit is refreshed at once (no battle)", async () => {
    const r = await rig({ potions: 100n });
    expect(tapSquad(r, slotRefresh(r, 1))).toBe(true);
    await flush();
    expect(sent(r, "refresh_units_stamina").map((c) => (c.req as { unitIds: bigint[] }).unitIds)).toEqual([[2n]]);
    expect(r.battle).not.toHaveBeenCalled();
  });

  test("in gems after a gem purchase: its own button asks first, the second tap pays", async () => {
    const r = await rig({ potions: 0n, gems: 100n, bought: true });
    tapSquad(r, slotRefresh(r, 0));
    expect(sent(r, "refresh_units_stamina")).toHaveLength(0);
    expect(r.squadView.root.find(LTA_SQUAD_PATHS.units).children[0]!.find(LTA_SLOT.confirm).active).toBe(true);
    tapSquad(r, slotRefresh(r, 0));
    await flush();
    expect(sent(r, "refresh_units_stamina").map((c) => (c.req as { unitIds: bigint[] }).unitIds)).toEqual([[1n]]);
  });
});

describe("joining", () => {
  test("BATTLE before joining opens the join popup; JOIN is sent once however often it is tapped", async () => {
    const r = await rig({ status: cooling(false), hold: "limited_time_arena_registration" });
    expect(await r.extras.beforeStart!(r.session, squad, r.ctx)).toBe(false);
    expect(r.trees[1]!.root.active).toBe(true);
    expect(r.trees[1]!.root.find(JOIN.window).active).toBe(true);
    tapExtra(r, 1, JOIN.join);
    tapExtra(r, 1, JOIN.join);
    await flush();
    r.release();
    await flush();
    expect(sent(r, "limited_time_arena_registration")).toHaveLength(1);
    expect(r.trees[1]!.root.active).toBe(false);
  });

  test("too little of the entry cost: BUY MORE instead of JOIN, opening the store", async () => {
    const r = await rig({ a: arena({ entryCost: { itemId: GEMS, count: 500n } }), status: cooling(false) });
    await r.extras.beforeStart!(r.session, squad, r.ctx);
    expect(r.trees[1]!.root.find(JOIN.window).active).toBe(false);
    expect(r.trees[1]!.root.find(JOIN.notEnough).active).toBe(true);
    tapExtra(r, 1, JOIN.buyMore);
    expect(r.push).toHaveBeenCalledTimes(1);
  });
});

describe("the celebration", () => {
  test("each claim takes one pending reward, sent once; EXTRA REWARDS is sent once", async () => {
    let release = () => {};
    const calls: unknown[] = [];
    const player = create(PlayerSchema, {});
    const session = fakeSession({
      requests: new RequestsInFlight(),
      applyPlayer: async (c: PlayerChange) => applyChange(player, c),
      conn: {
        call: async (rpc: string, req: unknown) => {
          calls.push([rpc, req]);
          if (rpc === "limited_time_arena_rewards_increase") {
            await new Promise<void>((r) => (release = r));
            return create(LimitedTimeArenaRewardsIncreaseResponseSchema, {});
          }
          return create(LimitedTimeArenaClaimRewardResponseSchema, { inventoryDelta: { items: [{ id: 13n, count: 5n }] } });
        },
      },
    }) as unknown as Session;
    const status = create(LimitedTimeArenaStatusSchema, { pendingRewards: [{ rewardId: "r1" }, { rewardId: "r2" }] });
    const [a, b] = [claimNext(session, status), claimNext(session, status)];
    expect(await a).toEqual([{ itemId: 13n, count: 5n }]);
    expect(await b).toBe("busy"); // the same chest while its claim was out
    expect((calls[0] as [string, { pendingRewards: { rewardId: string }[] }])[1].pendingRewards.map((p) => p.rewardId)).toEqual(["r1"]);
    await claimNext(session, status);
    expect(status.pendingRewards.map((p) => p.rewardClaimed)).toEqual([true, true]);
    expect(await claimNext(session, status)).toBeNull();

    const first = raiseRewards(session, arena());
    expect(await raiseRewards(session, arena())).toBe("busy");
    release();
    await first;
    expect(calls.filter((c) => (c as [string])[0] === "limited_time_arena_rewards_increase")).toHaveLength(1);
  });
});
