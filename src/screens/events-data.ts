// Events as the event screens read them: the summoner challenges (daily events, get_daily_events) and the limited time
// events (scheduled events in their event groups, get_scheduled_events), each event's tiers with the player's place in
// them (Player.event_progress: a tier without an entry is locked; Player.event_status: attempts left, cooldown,
// refreshes, as the server keeps them current: EVENT_UNLOCKED pushes), the reward chest after a tier, and an event
// tier as a squad select's target (event_battle_start, event_battle_end). Times are the server's epoch seconds.
import { create } from "@bufbuild/protobuf";
import type { Gamedata } from "../content/gamedata";
import {
  EventBattleEndRequestSchema,
  EventBattleEndResponseSchema,
  EventBattleStartRequestSchema,
  EventBattleStartResponseSchema,
  type Event,
  type EventBattleEndResponse,
  type EventGroup,
  type EventProgress,
  type EventStatus,
  type EventTier,
  type LeaderboardChallengeDefinition,
  type Player,
  type TowerEvent,
  type TowerEventMap,
} from "../gen/serverproto_pb";
import type { TierId } from "../player-change";
import { restrictionPasses } from "./campaign-data";
import type { BattleMode } from "./nav";
import type { SquadTarget } from "./squad-target";
import { BATTLE_DEFAULTS, PVE_RULES } from "./battle-rules";
import { listSort } from "../dotnet-sort";

/** BattleSquadSaveInfo.game_mode of event squads (the server keeps one per event: slot = the event's content id) */
export const GM_EVENT = 5;

/** which of the two event screens: the summoner challenges (home Challenges) or the limited time events (home Event) */
export type EventKind = "daily" | "scheduled";

/** one entry of the group list: an event group and its events (the summoner challenges are one group without a header) */
/** a tower event map listed among a group's events (its card opens the tower) */
export interface TowerMapEntry {
  event: TowerEvent;
  map: TowerEventMap;
}

export interface GroupModel {
  group: EventGroup | null;
  events: Event[];
  /** the group's tower event maps, after its events (in map order) */
  towers?: TowerMapEntry[];
  /** a leaderboard contest listed among the groups (its card opens the contest screen) */
  contest?: LeaderboardChallengeDefinition;
}

/** The leaderboard contests the scheduled events list after their groups, in sort order (one card each). */
export const contestGroups = (defs: readonly LeaderboardChallengeDefinition[]): GroupModel[] =>
  [...defs].sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0)).map((d) => ({ group: null, events: [], contest: d }));

const bySortOrder = <T extends { sortOrder: bigint; contentId: bigint }>(a: T, b: T) =>
  a.sortOrder !== b.sortOrder ? (a.sortOrder < b.sortOrder ? -1 : 1) : a.contentId < b.contentId ? -1 : a.contentId > b.contentId ? 1 : 0;

/**
 * A list's event order: those begun before those to come; begun ones by their end, the others by their beginning,
 * then by sort order (`now`: epoch seconds).
 */
export const eventOrder =
  (now: number) =>
  (a: Event, b: Event): number => {
    const begunA = hasBegun(a, now);
    const begunB = hasBegun(b, now);
    if (begunA !== begunB) return begunA ? -1 : 1;
    const ta = begunA ? a.endTimestamp : a.beginTimestamp;
    const tb = begunA ? b.endTimestamp : b.beginTimestamp;
    if (ta !== tb) return ta < tb ? -1 : 1;
    return bySortOrder(a, b);
  };

/**
 * The group list: the summoner challenges as one group; the limited time events per event group (groups without an
 * event left out), the groups in sort order, each group's events in list order (eventOrder).
 */
export function eventGroups(kind: EventKind, events: readonly Event[], now: number, groups: readonly EventGroup[] = [], towers: readonly TowerEvent[] = []): GroupModel[] {
  const sorted = [...events].sort(eventOrder(now));
  if (kind === "daily") return sorted.length ? [{ group: null, events: sorted }] : [];
  return [...groups]
    .sort(bySortOrder)
    .map((g) => {
      const maps = towers
        .filter((t) => t.eventGroupId === g.contentId)
        .flatMap((t) => [...t.maps].sort((a, b) => Number((a.id?.mapId ?? 0n) - (b.id?.mapId ?? 0n))).map((map) => ({ event: t, map })));
      return { group: g, events: sorted.filter((e) => e.eventGroupId === g.contentId), ...(maps.length ? { towers: maps } : {}) };
    })
    .filter((m) => m.events.length > 0 || (m.towers?.length ?? 0) > 0);
}

/** the event has begun (a not-yet-begun event shows its tiers locked behind a timer) */
export const hasBegun = (e: Event, now: number) => now >= Number(e.beginTimestamp);
/** begun and not ended (an end of 0: none) */
export const isActive = (e: Event, now: number) => hasBegun(e, now) && (e.endTimestamp === 0n || now < Number(e.endTimestamp));

export const sameTier = (a: TierId | undefined, b: TierId | undefined): boolean => !!a && !!b && a.eventContentId === b.eventContentId && a.tierIndex === b.tierIndex;

export function progressOf(player: Player, tier: TierId): EventProgress | undefined {
  return player.eventProgress.find((p) => sameTier(p.id, tier));
}

export function statusOf(player: Player, eventId: bigint): EventStatus | undefined {
  return player.eventStatus.find((s) => s.eventContentId === eventId);
}

/**
 * Whether the player has earned every persistent reward a tier gives (its status names at least one for the tier and
 * each has reached its goal): instant battles there would win none of them, and the game warns first.
 */
export function earnedAllPersistentRewards(status: Pick<EventStatus, "persistentRewards"> | undefined, tierIndex: bigint): boolean {
  const own = status?.persistentRewards.filter((r) => r.tierIndex === tierIndex) ?? [];
  return own.length > 0 && own.every((r) => r.rewardCount >= r.goal);
}

const tierIdOf = (t: EventTier): TierId => ({ eventContentId: t.id?.eventContentId ?? 0n, tierIndex: t.id?.tierIndex ?? 0n });

/** an event's stars: the sum over its tiers, of three per tier */
export function eventStars(player: Player, e: Event): { earned: number; max: number } {
  const earned = e.tiers.reduce((n, t) => n + Number(progressOf(player, tierIdOf(t))?.starCount ?? 0n), 0);
  return { earned, max: e.tiers.length * 3 };
}

/** a reward chest's state: locked until its tier is won, claimable, claimed */
export enum ChestState {
  Locked = 0,
  Claimable = 1,
  Claimed = 2,
}

export function chestState(progress: EventProgress | undefined): ChestState {
  if (progress?.rewardChestClaimed) return ChestState.Claimed;
  return progress && progress.starCount > 0n ? ChestState.Claimable : ChestState.Locked;
}

/** one item of the tier list: a tier, or the reward chest that follows a tier with one */
export type TierRow = { kind: "tier"; tier: EventTier } | { kind: "chest"; tier: EventTier };

export function tierRows(e: Event): TierRow[] {
  return [...e.tiers]
    .sort((a, b) => Number((a.id?.tierIndex ?? 0n) - (b.id?.tierIndex ?? 0n)))
    .flatMap((tier): TierRow[] => (tier.rewardChest ? [{ kind: "tier", tier }, { kind: "chest", tier }] : [{ kind: "tier", tier }]));
}

/** What a tier item shows, from the event, the tier's progress and status, and whether the player can field its squad. */
export interface TierState {
  stars: number;
  /** "Event Inactive Container": the event has not begun (its tiers count down to the begin) */
  inactive: boolean;
  /** the locked text ("YOU MUST COMPLETE THE PREVIOUS TIER", or the tier's own locked text) */
  locked: { shown: boolean; key: string };
  lock: boolean;
  /** "YOU DO NOT MEET ALL REQUIREMENTS" */
  restrictionsNotMet: boolean;
  buttons: boolean;
  /** a lifetime event's tier, done */
  lifetimeComplete: boolean;
  /** AUTO WIN shown (an event that allows it, not a lifetime one) / usable (three stars, an attempt left, off cooldown, a squad the tier lets in) */
  instant: { shown: boolean; usable: boolean };
  /** why BATTLE does not start: the alert's key ("": nothing happens, the event has no status yet), or null: it starts */
  blocked: string | null;
}

export function tierState(e: Event, tier: EventTier, progress: EventProgress | undefined, status: EventStatus | undefined, passes: boolean, now: number): TierState {
  const begun = hasBegun(e, now);
  const stars = Number(progress?.starCount ?? 0n);
  const lockedShown = begun && !progress;
  const restrictionsNotMet = isActive(e, now) && !passes && !lockedShown;
  const buttons = !!progress && (e.lifetimeProgressEvent || begun) && !restrictionsNotMet;
  let blocked: string | null = null;
  if (!passes) blocked = "EVENT_TIER_LOCKED_ALERT";
  else if (!status) blocked = "";
  else if (status.battlesRemaining === 0n) blocked = "EVENT_STATUS_NO_MORE_ATTEMPTS";
  else if (now < Number(status.nextBattleCooldownTimestamp)) blocked = "EVENT_STATUS_ON_COOLDOWN";
  return {
    stars,
    inactive: !begun,
    locked: { shown: lockedShown, key: e.requirePreviousTierCompletion ? "EVENT_TIER_REQUIRES_PREVIOUS_TIER" : (tier.battleNode?.lockedKey ?? "") },
    lock: !passes || (e.requirePreviousTierCompletion && !progress),
    restrictionsNotMet,
    buttons,
    lifetimeComplete: e.lifetimeProgressEvent && begun && stars > 0,
    instant: { shown: !e.lifetimeProgressEvent && e.allowInstantBattle, usable: !!status && passes && status.battlesRemaining !== 0n && now >= Number(status.nextBattleCooldownTimestamp) && stars > 2 },
    blocked,
  };
}

/**
 * What a tap on a tier's AUTO WIN does: auto-win (`null` key) when it can be pressed; greyed, below three stars it says
 * what auto-win needs, else without an attempt left or while cooling down it says so, else nothing ("").
 */
export function instantTierTap(s: TierState, status: EventStatus | undefined, now: number): string | null {
  if (s.instant.usable) return null;
  if (s.stars < 3) return "INSTANT_BATTLE_REQUIREMENTS_UNMET";
  if (!status) return "";
  if (status.battlesRemaining === 0n) return "EVENT_STATUS_NO_MORE_ATTEMPTS";
  return now < Number(status.nextBattleCooldownTimestamp) ? "EVENT_STATUS_ON_COOLDOWN" : "";
}

/** Whether the player can field the squad a tier asks for. */
export const tierPasses = (gd: Gamedata, player: Player, tier: EventTier): boolean => restrictionPasses(gd, player, Number(tier.battleNode?.battleRestriction ?? 0n));

/** What the status gutter shows for the selected event. */
export interface StatusGutter {
  shown: boolean;
  /** the refresh prefix key: the attempts reset when the event ends, or before */
  refreshKey: "EVENT_BATTLE_ENDS_PREFIX" | "EVENT_BATTLE_REFRESH_PREFIX";
  refreshAt: number;
  /** "used / limit", or null when the event counts no attempts */
  completed: string | null;
  cooldownUntil: number | null;
  /** the next refresh's price, interactable once no attempt is left; null: no refresh to buy */
  refresh: { itemId: bigint; count: bigint; usable: boolean } | null;
}

export function statusGutter(e: Event, status: EventStatus | undefined, now: number): StatusGutter {
  const shown = !!status && hasBegun(e, now);
  const remaining = status?.battlesRemaining ?? 0n;
  const limit = e.battleLimit > remaining ? e.battleLimit : remaining;
  const counts = !e.lifetimeProgressEvent && e.battleLimit !== 0n;
  const cost = status ? e.battleLimitRefreshCost[Number(status.battleLimitRefreshedCount)] : undefined;
  return {
    shown,
    refreshKey: e.endTimestamp === status?.nextBattleLimitResetTimestamp ? "EVENT_BATTLE_ENDS_PREFIX" : "EVENT_BATTLE_REFRESH_PREFIX",
    refreshAt: Number(status?.nextBattleLimitResetTimestamp ?? 0n),
    completed: counts ? `${limit - remaining} / ${limit}` : null,
    cooldownUntil: status && now < Number(status.nextBattleCooldownTimestamp) ? Number(status.nextBattleCooldownTimestamp) : null,
    refresh: e.battleLimit !== 0n && cost ? { itemId: cost.itemId, count: cost.count, usable: remaining === 0n } : null,
  };
}

/** The home Challenges count: "used / total" today, or null when there are no challenges today. */
export function dailyCount(available: number, total: number): string | null {
  return total ? `${total - available} / ${total}` : null;
}

/** What the home Event tile shows: the group in the marquee (the groups with a marquee image take turns), its texts and timer. */
export interface Marquee {
  /** both title and description present: they show; else "LIMITED TIME EVENTS" */
  titled: boolean;
  titleKey: string;
  descKey: string;
  /** the timer's prefix and target; null: no timer (ended) */
  timer: { prefixKey: "HOME_EVENT_PREFIX_ACTIVE" | "HOME_EVENT_PREFIX_INACTIVE"; at: number } | null;
  /** the group's marquee image ("<bundle>/<asset>"): the home world's event portal shows it */
  image: string;
}

/** The group's window: from its events' earliest begin to their latest end. */
function groupWindow(g: EventGroup, events: readonly Event[]): { begin: number; end: number } {
  const own = events.filter((e) => e.eventGroupId === g.contentId);
  if (!own.length) return { begin: 0, end: 0 };
  return { begin: Math.min(...own.map((e) => Number(e.beginTimestamp))), end: Math.max(...own.map((e) => Number(e.endTimestamp))) };
}

/** the groups the home portal shows in turn: those with a marquee image, in sort order, sorted as the game sorts its lists (not stable) */
function marqueeGroups(groups: readonly EventGroup[]): EventGroup[] {
  return listSort(groups.filter((x) => x.marqueeImage !== ""), (a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
}

/** how many groups the home portal shows in turn */
export const marqueeCount = (groups: readonly EventGroup[]): number => marqueeGroups(groups).length;

/** how long the home portal shows one group before the next, in seconds */
const MARQUEE_TURN_S = 10;

/**
 * Which marquee group the home portal shows: the groups take turns, the next once more than ten seconds passed. The
 * turn outlives the home screen (the portal goes on with the group it showed when home shows again); one or no group:
 * no turns.
 */
export class MarqueeTurns {
  private turn = 0;
  private nextAt = 0;

  /** home shows the groups (again): the turn it showed, back to the first when there are fewer groups now */
  restart(count: number, now: number): void {
    if (this.turn >= count) this.turn = 0;
    this.nextAt = now + MARQUEE_TURN_S;
  }

  /** the turn now */
  current(count: number, now: number): number {
    if (count >= 2 && now > this.nextAt) {
      this.turn = this.turn + 1 >= count ? 0 : this.turn + 1;
      this.nextAt = now + MARQUEE_TURN_S;
    }
    return this.turn < count ? this.turn : 0;
  }
}

/** The marquee group of turn `turn` (wrapping past the last), its texts and timer; null: no group has a marquee image. */
export function marquee(groups: readonly EventGroup[], events: readonly Event[], now: number, turn = 0): Marquee | null {
  const shown = marqueeGroups(groups);
  const g = shown[turn % Math.max(shown.length, 1)];
  if (!g) return null;
  const titled = g.portalName !== "" && g.portalDesc !== "" && g.name !== "" && g.description !== "";
  const w = groupWindow(g, events);
  const timer =
    now < w.begin ? ({ prefixKey: "HOME_EVENT_PREFIX_INACTIVE", at: w.begin } as const) : now < w.end ? ({ prefixKey: "HOME_EVENT_PREFIX_ACTIVE", at: w.end } as const) : null;
  return { titled, titleKey: g.portalName || g.name, descKey: g.portalDesc || g.description, timer, image: g.marqueeImage };
}

/** The end of an event battle: event_battle_end; a win keeps the tier's best stars, the status the server sent replaces the held one. */
export function eventMode(tier: TierId): BattleMode<EventBattleEndResponse> {
  return {
    end: (_session, won, stars, _report, send) => send.call("event_battle_end", create(EventBattleEndRequestSchema, { win: won, starLevel: BigInt(stars) }), EventBattleEndResponseSchema),
    change: (r, won, stars) => ({
      ...(r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
      ...(r.updatedStatus ? { eventStatuses: [r.updatedStatus] } : {}),
      ...(won ? { eventWon: { id: tier, stars } } : {}),
    }),
    delta: (r) => r?.inventoryDelta,
    // the server records a win as one to three stars
    shownStars: (engineStars) => Math.min(Math.max(engineStars, 1), 3),
    rules: { ...PVE_RULES, defaults: BATTLE_DEFAULTS.event },
  };
}

/**
 * An event tier as the squad select's target: its restriction and entry cost from the tier's battle node, the event's
 * squad slot, event_battle_start; leaving the battle goes back past the squad select to the tier list.
 */
export function eventTarget(e: Event, tier: EventTier): SquadTarget {
  const id = tierIdOf(tier);
  const node = tier.battleNode;
  const costId = Number(node?.entryCostId ?? 0n);
  const count = Number(node?.entryCostCount ?? 0n);
  const save = { gameMode: GM_EVENT, slot: e.contentId };
  return {
    restriction: Number(node?.battleRestriction ?? 0n),
    entryCost: costId && count ? { itemId: costId, count } : null,
    save,
    request: (squad) =>
      create(EventBattleStartRequestSchema, { eventId: id, units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save }),
    send: (_session, req, send) => send.remoteBattleStart(req, "event_battle_start", EventBattleStartResponseSchema),
    back: 2,
    mode: eventMode(id),
  };
}

// ---- AUTO WIN ALL and status refresh ----------------------------------------------------------------------------------

/** an event the player has won some tier of with all three stars (its battles can be won at once) */
export const canInstantBattleAnyTier = (player: Player, eventId: bigint): boolean => player.eventProgress.some((p) => p.id?.eventContentId === eventId && p.starCount >= 3n);

/** a group with an event that has battles left and a tier won with three stars */
export const groupCanInstantWin = (m: GroupModel, player: Player): boolean =>
  m.events.some((e) => (statusOf(player, e.contentId)?.battlesRemaining ?? 0n) > 0n && canInstantBattleAnyTier(player, e.contentId));

/** AUTO WIN ALL can be pressed: some group can be won at once, or the player is not VIP (the button offers VIP then) */
export const instantWinAllEnabled = (groups: readonly GroupModel[], player: Player, vip: boolean): boolean => groups.some((m) => groupCanInstantWin(m, player)) || !vip;

/** a status whose battle limit reset time has passed (its attempts are new: the server's status is asked for) */
export const statusExpired = (s: EventStatus, now: number): boolean => s.nextBattleLimitResetTimestamp !== 0n && now >= Number(s.nextBattleLimitResetTimestamp);

/** the listed events whose statuses expired */
export const expiredStatusIds = (groups: readonly GroupModel[], player: Player, now: number): bigint[] =>
  groups.flatMap((m) => m.events).flatMap((e) => {
    const s = statusOf(player, e.contentId);
    return s && statusExpired(s, now) ? [e.contentId] : [];
  });

/** the alert while the statuses are asked for again */
export const STATUS_UPDATING_KEY: Record<EventKind, string> = { daily: "EVENT_STATUS_DAILY_UPDATING", scheduled: "EVENT_STATUS_UPDATING" };
