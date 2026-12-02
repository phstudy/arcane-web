// The summoner showdown's rules (limited-time arenas): an arena's phase from its times, where tapping it leads, the
// arena timer's text, the milestone bar, each squad unit's stamina (ready, on cooldown and refreshable, or out of
// refreshes), what BATTLE costs (stamina potions, gems for missing potions) and what it does (join, refresh, start),
// the order of the arena tiles in the PvP mode list, and the arena's squad select target (the start goes through
// the remote battle route with the searching popup; the end takes the battle server's report).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import {
  LimitedTimeArenaBattleResultRequestSchema,
  LimitedTimeArenaBattleResultResponseSchema,
  LimitedTimeArenaBattleStartRequestSchema,
  LimitedTimeArenaBattleStartResponseSchema,
  type EventMilestoneRewardTable,
  type LimitedTimeArena,
  type LimitedTimeArenaBattleResultResponse,
  type LimitedTimeArenaStatus,
  type LimitedTimeArenaUnitStamina,
  type Player,
} from "../gen/serverproto_pb";
import type { BattleMode, BattleOutcome, BattleResultView } from "./nav";
import { matchOutcome } from "./pvp-data";
import type { SquadExtras, SquadTarget } from "./squad-target";
import { BATTLE_DEFAULTS, PVP_RULES, RETREAT, type OpponentRules } from "./battle-rules";
import { RESTRICTION_TABLES } from "./restriction-labels";

/** squad save game mode of the summoner showdown (BattleSquadSaveInfo.game_mode) */
export const GM_LTA = 13;
/** the arena's tables: its squad's, and the requirement lines its units popup shows (RESTRICTION_TABLES) */
export const LTA_TABLES = [...new Set(["constants", "inventoryItem", "unit", "spell", ...RESTRICTION_TABLES])];

const n = (v: bigint | number | undefined): number => Number(v ?? 0);

// --- phases ----------------------------------------------------------------------------------------------------

export const isActive = (a: LimitedTimeArena, now: number) => n(a.startTime) < now && now < n(a.endTime);
export const isPreview = (a: LimitedTimeArena, now: number) => now < n(a.startTime);
export const inCelebration = (a: LimitedTimeArena, now: number) => n(a.endTime) < now && now < n(a.celebrationEndTime);
export const canShow = (a: LimitedTimeArena, now: number) => isActive(a, now) || isPreview(a, now) || inCelebration(a, now);

/** the closed range (regroup) the arena is in now, if any (only while it runs) */
export function closedRange(a: LimitedTimeArena, now: number): [number, number] | null {
  if (!isActive(a, now)) return null;
  const c = a.closedTimes.find((t) => n(t.closedStartTime) < now && now < n(t.closedEndTime));
  return c ? [n(c.closedStartTime), n(c.closedEndTime)] : null;
}
export const isClosed = (a: LimitedTimeArena, now: number) => closedRange(a, now) !== null;

/** the leaderboard is shown: not in preview, and not between its hidden start and the end */
export const leaderboardAvailable = (a: LimitedTimeArena, now: number) => !isPreview(a, now) && !(n(a.hiddenStartTime) < now && now < n(a.endTime));

/** where tapping an arena leads: its celebration, its preview, or its lobby (the squad select) */
export function entryOf(a: LimitedTimeArena, now: number): "celebrate" | "preview" | "lobby" {
  if (inCelebration(a, now)) return "celebrate";
  if (isPreview(a, now)) return "preview";
  return "lobby";
}

/**
 * The PvP mode list's arena tiles: running ones, then those in their celebration, then those in preview; when more
 * than one, an arena whose end is past sorts after one still running, otherwise by event group sort order (stable).
 */
export function modeTiles(arenas: readonly LimitedTimeArena[], now: number): LimitedTimeArena[] {
  const out = [...arenas.filter((a) => isActive(a, now)), ...arenas.filter((a) => inCelebration(a, now)), ...arenas.filter((a) => isPreview(a, now))];
  if (out.length < 2) return out;
  return out
    .map((a, i) => ({ a, i }))
    .sort((x, y) => {
      const xe = n(x.a.endTime) < now;
      const ye = n(y.a.endTime) < now;
      if (xe !== ye) return xe ? 1 : -1;
      const c = Number(x.a.eventGroupSortOrder - y.a.eventGroupSortOrder);
      return c || x.i - y.i;
    })
    .map((x) => x.a);
}

/**
 * The arena timer: its prefix key and the time it counts to. Before the start: STARTS IN to the start; after the end:
 * EVENT ENDED with no time (until null).
 */
export function arenaTimer(a: LimitedTimeArena, now: number): { prefixKey: string; until: number | null } {
  if (isPreview(a, now)) return { prefixKey: "LTA_PVP_MODE_STARTS_IN", until: n(a.startTime) };
  if (!isActive(a, now)) return { prefixKey: "LTA_PVP_MODE_EVENT_ENDED", until: null };
  const closed = closedRange(a, now);
  if (closed) return { prefixKey: "LTA_PVP_MODE_ACTIVE_IN", until: closed[1] };
  const next = a.closedTimes.map((t) => n(t.closedStartTime)).filter((s) => s > now).sort((x, y) => x - y)[0];
  if (next === undefined) return { prefixKey: "LTA_PVP_MODE_ENDS_IN", until: n(a.endTime) };
  return { prefixKey: "LTA_PVP_MODE_CLOSING_IN", until: next };
}

// --- milestone bar -----------------------------------------------------------------------------------------------

export interface MilestoneBar {
  fill: number;
  /** null: every milestone reached (the label says so) */
  next: { points: bigint; required: bigint } | null;
  /** an item of the next milestone (its reward icon) */
  nextItem: bigint | null;
  claimable: number;
  pointItem: bigint;
}

/** The milestone bar of a table for the points held (the last reached milestone to the next). */
export function milestoneBar(table: EventMilestoneRewardTable, points: bigint): MilestoneBar {
  const ms = table.personalRewards;
  let last = -1;
  ms.forEach((m, i) => {
    if (m.requiredValue <= points) last = i;
  });
  const nextAt = Math.min(last + 1, ms.length - 1);
  const lo = last >= 0 ? Number(ms[last]!.requiredValue) : 0;
  const hi = nextAt >= 0 ? Number(ms[nextAt]!.requiredValue) : 0;
  const fill = ms.length === 0 ? 0 : Math.min(1, hi === lo ? 1 : (Number(points) - lo) / (hi - lo));
  const claimable = ms.filter((m) => !m.claimed && m.requiredValue <= points).length;
  return {
    fill,
    next: Math.abs(fill - 1) < 1e-6 ? null : { points, required: ms[nextAt]!.requiredValue },
    nextItem: nextAt >= 0 ? (ms[nextAt]!.items[0]?.itemId ?? null) : null,
    claimable,
    pointItem: table.milestonePointItemId,
  };
}

// --- stamina -----------------------------------------------------------------------------------------------------

const staminaOf = (status: LimitedTimeArenaStatus | undefined, unit: bigint): LimitedTimeArenaUnitStamina | undefined => status?.unitStaminaData.find((s) => s.unitId === unit);

/** a unit fights without paying: no stamina entry yet, or fewer battles than the free ones */
export function isFree(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, unit: bigint): boolean {
  const s = staminaOf(status, unit);
  return !s || s.timesBattled < (a.staminaData?.freeStaminaUsageCount ?? 0n);
}
export function canRefresh(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, unit: bigint): boolean {
  const s = staminaOf(status, unit);
  return !!s && Number(s.timesRefreshed) < (a.staminaData?.staminaCost.length ?? 0);
}
/** potions the unit's next refresh costs (0: none possible) */
export function refreshCost(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, unit: bigint): number {
  const s = staminaOf(status, unit);
  if (!s) return 0;
  return n(a.staminaData?.staminaCost[Number(s.timesRefreshed)]);
}

export type UnitStamina = "ready" | "cooldown" | "exhausted";

/** a squad unit's state: on cooldown (refreshable) or out of refreshes while its cooldown runs and it was not refreshed */
export function unitStamina(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, unit: bigint, now: number): UnitStamina {
  const s = staminaOf(status, unit);
  const cd = n(s?.cooldownTime);
  if (s && cd !== 0 && !s.isRefreshed && now < cd) return canRefresh(a, status, unit) ? "cooldown" : "exhausted";
  return "ready";
}

/** the squad units whose stamina BATTLE refreshes first (not free, on cooldown, refreshable, not refreshed) */
export function toRefresh(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, units: readonly bigint[], now: number): bigint[] {
  return units.filter((u) => !isFree(a, status, u) && unitStamina(a, status, u, now) === "cooldown");
}

/** Gems for `amount` missing of a currency: the conversion rate whose range holds the amount, float32, truncated, min 1. */
export function gemPrice(gd: Gamedata, item: bigint | number, amount: number): number {
  if (amount <= 0) return 0;
  const conv = gd.single("constants").gemToCurrencyConversions as { currencyItems?: Row[] } | undefined;
  const entry = (conv?.currencyItems ?? []).find((e) => Number(e.item) === Number(item));
  const rates = ((entry?.rates as Row[] | undefined) ?? []).find((r) => amount >= Number(r.currencyRangeMin ?? 0) && (Number(r.currencyRangeMax ?? 0) === 0 || amount <= Number(r.currencyRangeMax)));
  const scale = Number(rates?.gemToCurrencyScale ?? gd.byId("inventoryItem").get(Number(item))?.gemConvertCost ?? 0);
  if (!(scale > 0)) return 0;
  return Math.max(1, Math.trunc(Math.fround(Math.fround(scale) * Math.fround(amount))));
}

export const gemItem = (gd: Gamedata): bigint => BigInt(Number((gd.single("constants").gemToCurrencyConversions as Row | undefined)?.gemInventoryItem ?? 31));

const owned = (p: Player, item: bigint) => p.itemInventory.find((i) => i.id === item)?.count ?? 0n;

/** What BATTLE is now (the footer's battle button) and what it costs. */
export type BattleButton =
  | { kind: "join"; cost: { item: bigint; count: number } }
  | { kind: "battle"; interactable: boolean; refresh: bigint[]; stamina: number; gems: number; exhausted: boolean; closed: boolean };

export function battleButton(a: LimitedTimeArena, status: LimitedTimeArenaStatus | undefined, player: Player, gd: Gamedata, units: readonly bigint[], squadOk: boolean, now: number): BattleButton {
  if (!status?.entryFeePaid) return { kind: "join", cost: { item: a.entryCost?.itemId ?? 0n, count: n(a.entryCost?.count) } };
  const exhausted = units.some((u) => unitStamina(a, status, u, now) === "exhausted");
  const closed = isClosed(a, now);
  const refresh = toRefresh(a, status, units, now);
  const stamina = refresh.reduce((s, u) => s + refreshCost(a, status, u), 0);
  const item = a.staminaData?.staminaItemId ?? 0n;
  const have = Number(owned(player, item));
  const gems = stamina <= have ? 0 : gemPrice(gd, item, stamina - have);
  return { kind: "battle", interactable: squadOk && !exhausted && !closed, refresh, stamina, gems, exhausted, closed };
}

/**
 * What a tap on BATTLE does. A refresh paid in gems: `buttonConfirm`, the button asks for a second tap first (its own
 * confirmation, on once a gem purchase was made); `popup`, the out-of-stamina popup asks (the first gem purchase, or too
 * few gems: it then offers more).
 */
export type BattleTap = { join: true } | { alert: string } | { start: true } | { refresh: bigint[]; withGems: number; buttonConfirm: boolean; popup: boolean };

/** `firstGemPurchase`: no gem purchase of stamina was made before. */
export function battleTap(b: BattleButton, gemsOwned: bigint, firstGemPurchase: boolean): BattleTap {
  if (b.kind === "join") return { join: true };
  if (!b.interactable || (b.gems === 0 && b.stamina === 0)) {
    if (b.exhausted) return { alert: "LTA_CANT_BATTLE_UNIT_CANT_BE_REFRESHED" };
    if (b.closed) return { alert: "LTA_CLOSED" };
    return { start: true };
  }
  if (b.gems === 0) return { refresh: b.refresh, withGems: 0, buttonConfirm: false, popup: false };
  return { refresh: b.refresh, withGems: b.gems, buttonConfirm: !firstGemPurchase, popup: firstGemPurchase || gemsOwned < BigInt(b.gems) };
}

/** a slot's REFRESH paid in gems asks as BATTLE does; in potions it refreshes at once */
export function refreshTap(gems: number, gemsOwned: bigint, firstGemPurchase: boolean): { buttonConfirm: boolean; popup: boolean } {
  if (gems === 0) return { buttonConfirm: false, popup: false };
  return { buttonConfirm: !firstGemPurchase, popup: firstGemPurchase || gemsOwned < BigInt(gems) };
}

/** the join popup offers JOIN when the player holds the entry cost, else BUY MORE */
export const canJoin = (a: LimitedTimeArena, owned: bigint): boolean => owned >= (a.entryCost?.count ?? 0n);

/** the player's status of this round (the same arena and start; another week's round of the arena is not it) */
export const statusOf = (statuses: readonly LimitedTimeArenaStatus[], a: LimitedTimeArena): LimitedTimeArenaStatus | undefined =>
  statuses.find((s) => s.definitionId === a.definitionId && s.startTime === a.startTime);

// --- results -------------------------------------------------------------------------------------------------------

const COMBAT_POINT_NAMES = ["INVALID", "BATTLECOMPLETE", "SURVIVINGUNITS", "BONUSPROGRESSIONPOINTS", "BONUSSPECIALUNITS", "DEFEATEDUNITS"];
/** a score line's label key */
export const combatPointKey = (type: number): string => `COMBAT_POINT_TYPE_${COMBAT_POINT_NAMES[type] ?? "INVALID"}`;
/** a score line of this type shows the progression mark */
export const isProgression = (type: number): boolean => type === 3;

export function resultTitleKey(won: boolean, draw = false): string {
  return draw ? "BATTLE_RESULTS_DRAW" : won ? "BATTLE_RESULTS_VICTORY" : "BATTLE_RESULTS_DEFEAT";
}

// --- the squad select target ---------------------------------------------------------------------------------------

/** the arena's battle end: limited_time_arena_battle_result (the server takes the battle server's report) */
export function ltaMode(battleId: () => string, result?: (session: Session, end: BattleOutcome<LimitedTimeArenaBattleResultResponse>) => Promise<BattleResultView>): BattleMode<LimitedTimeArenaBattleResultResponse> {
  return {
    end: (_session, _won, _stars, _report, send) => send.call("limited_time_arena_battle_result", create(LimitedTimeArenaBattleResultRequestSchema, { battleId: battleId() }), LimitedTimeArenaBattleResultResponseSchema),
    change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    ...(result ? { result } : {}),
    reversedPositions: true,
    // the arena's battles have no speed button; FORFEIT says why from the start while its retreat feature is locked
    rules: { ...PVP_RULES, speedToggle: false, quitFeature: RETREAT.lta, quitReason: "LTA_BATTLE_QUIT_DISABLED", defaults: BATTLE_DEFAULTS.lta } satisfies OpponentRules,
  };
}

/**
 * The arena's squad select: its whitelisted units and spells under its battle restriction, the squad saved in the
 * arena's slot, BATTLE through the remote route behind the searching popup (CANCEL calls the search off), the
 * battle ending through the arena's result.
 */
export function ltaTarget(
  a: LimitedTimeArena,
  loc: Pick<Loc, "t">,
  extras: SquadExtras,
  result: (session: Session, end: BattleOutcome<LimitedTimeArenaBattleResultResponse>) => Promise<BattleResultView>,
  view?: SquadTarget["view"],
): SquadTarget {
  const save = { gameMode: GM_LTA, slot: 0n };
  let battleId = "";
  return {
    restriction: n(a.battleRestriction),
    entryCost: null,
    whitelist: { units: new Set(a.unitWhitelist), spells: new Set(a.spellWhitelist) },
    save,
    ...(view ? { view } : {}),
    request: (squad) =>
      create(LimitedTimeArenaBattleStartRequestSchema, {
        limitedTimeArena: { definitionId: a.definitionId, startTime: a.startTime },
        units: squad.units,
        spells: squad.spells,
        leaderUnit: squad.leader,
        squadSave: save,
      }),
    send: async (_session, req, send) => {
      const got = await send.remoteBattleStart(req, "limited_time_arena_battle_start", LimitedTimeArenaBattleStartResponseSchema);
      const outcome = matchOutcome(got.response.result, loc);
      if (outcome !== "found") throw outcome;
      battleId = got.response.battleId;
      return { response: { bootstrapBytes: got.response.bootstrapBytes, playerId: got.response.playerBattleId, ...(got.response.opponent ? { opponent: got.response.opponent } : {}), versus: { match: "lta", lta: a } }, ticket: got.ticket };
    },
    back: 1,
    mode: ltaMode(() => battleId, result),
    extras,
  };
}
