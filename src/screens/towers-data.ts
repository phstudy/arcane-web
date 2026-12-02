// Towers as the tower screens read them: the Towers of Endurance (one standard tower of several maps, `tower` /
// `tower_status`) and the tower events (a tower per event, each map a card of the limited time events). A map is a
// climb of floors; its status says the floor the player is on, how often it was completed, the progression chest, the
// restart timer and the health every unit kept on the map (heroes and the current floor's enemies). A floor is a
// squad select's target (tower_battle_start / tower_event_battle_start through the remote battle route) and ends
// through its mode (tower_battle_end / tower_event_battle_end). Times are the server's epoch seconds.
import { create } from "@bufbuild/protobuf";
import {
  TowerBattleEndRequestSchema,
  TowerBattleEndResponseSchema,
  TowerBattleStartRequestSchema,
  TowerBattleStartResponseSchema,
  TowerEventBattleEndRequestSchema,
  TowerEventBattleEndResponseSchema,
  TowerEventBattleStartRequestSchema,
  TowerEventBattleStartResponseSchema,
  TowerType,
  type BattleNode,
  type EnemyUnitPreview,
  type InventoryDelta,
  type Player,
  type TowerEvent,
  type TowerMap,
  type TowerStatus,
} from "../gen/serverproto_pb";
import type { HudExtra } from "./hud-config";
import type { BattleMode } from "./nav";
import type { SquadTarget, UnitStates } from "./squad-target";
import { BATTLE_DEFAULTS, PVE_RULES } from "./battle-rules";

/** BattleSquadSaveInfo.game_mode of tower squads (one slot, 0, for every tower) */
export const GM_TOWER = 6;

export interface TowerId {
  towerId: bigint;
  mapId: bigint;
}

export const sameTower = (a: TowerId | undefined, b: TowerId | undefined): boolean => !!a && !!b && a.towerId === b.towerId && a.mapId === b.mapId;

export const isEventTower = (m: TowerMap): boolean => m.towerType === TowerType.TOWER_EVENT;

export const idOf = (m: TowerMap): TowerId => ({ towerId: m.id?.towerId ?? 0n, mapId: m.id?.mapId ?? 0n });

export function statusOf(statuses: readonly TowerStatus[], id: TowerId): TowerStatus | undefined {
  return statuses.find((s) => sameTower(s.id ? { towerId: s.id.towerId, mapId: s.id.mapId } : undefined, id));
}

const cur = (s: TowerStatus | undefined) => Number(s?.currentNode ?? 0n);

/** a map whose floors are all won */
export const climbed = (m: TowerMap, s: TowerStatus | undefined): boolean => !!s && cur(s) >= m.nodes.length;

// --- tower select -------------------------------------------------------------------------------------------------

/** What a map's card on the tower select shows. */
export interface SelectCard {
  nameKey: string;
  descKey: string;
  image: string;
  /** no status: the map is not open (a tap says so) */
  locked: boolean;
  /** its chest claimed (not on the final map) */
  completed: boolean;
  /** climbed, chest not claimed */
  badge: boolean;
  /** floors won / floors, or null without a status */
  progress: [number, number] | null;
  /** the showcase items the card shows (none once the chest is claimed) */
  showcase: bigint[];
}

export function selectCards(maps: readonly TowerMap[], statuses: readonly TowerStatus[]): SelectCard[] {
  return maps.map((m, i) => {
    const s = statusOf(statuses, idOf(m));
    const final = i === maps.length - 1;
    return {
      nameKey: m.nameKey,
      descKey: m.descriptionKey,
      image: m.image,
      locked: !s,
      completed: !!s?.claimedProgressionLoot && !final,
      badge: climbed(m, s) && !s?.claimedProgressionLoot,
      progress: s ? [cur(s), m.nodes.length] : null,
      showcase: s?.claimedProgressionLoot ? [] : [...m.showcaseItems],
    };
  });
}

/**
 * The card a guide's "*tower:<tower id>:<map id>" names on the tower select (its index among the maps), -1 when it
 * names no listed map.
 */
export function towerCardIndex(maps: readonly TowerMap[], at: { tower: bigint; map: bigint }): number {
  return maps.findIndex((m) => m.id?.towerId === at.tower && m.id?.mapId === at.map);
}

/** The card the tower select scrolls to: the first map whose chest is not claimed (else the last). */
export function firstSelectIndex(maps: readonly TowerMap[], statuses: readonly TowerStatus[]): number {
  const i = maps.findIndex((m) => !statusOf(statuses, idOf(m))?.claimedProgressionLoot);
  return i < 0 ? Math.max(0, maps.length - 1) : i;
}

// --- tower view ---------------------------------------------------------------------------------------------------

export interface RefreshState {
  /** RESTART can be tapped */
  available: boolean;
  /** the "available" indicator on the button (standard tower only) */
  indicator: boolean;
  /** the countdown to the next restart (standard tower), null: no timer */
  timerAt: number | null;
}

/** What the tower view shows around the floors. */
export interface TowerViewState {
  titleKey: string;
  /** the milestone rewards table (0: no milestone button) */
  milestoneTable: bigint;
  refresh: RefreshState;
  /** the progression chest can be claimed */
  chestClaimable: boolean;
  /** NEXT TOWER */
  nextTower: boolean;
  /** the scene's victory banner and its open chest */
  victory: boolean;
  /** the event tower's AUTO COMPLETE: shown, its cost and whether it can be tapped */
  autoComplete: { shown: boolean; costId: bigint; cost: bigint; usable: boolean };
}

/** The final map of the tower (the last of its definition): it can always be restarted. */
export const isFinalMap = (mapCount: number, m: TowerMap): boolean => Number(m.id?.mapId ?? 0n) === mapCount - 1;

export function towerViewState(m: TowerMap, s: TowerStatus, final: boolean, now: number): TowerViewState {
  const n = m.nodes.length;
  let refresh: RefreshState;
  if (isEventTower(m) && !m.restartsDisabled) refresh = { available: true, indicator: false, timerAt: null };
  else if ((final || s.timesCompleted < m.requiredCompletionCount) && !m.restartsDisabled) {
    const at = Number(s.refreshTimestamp);
    const available = now >= at;
    refresh = { available, indicator: available, timerAt: available ? null : at };
  } else refresh = { available: false, indicator: false, timerAt: null };
  const claimed = s.claimedProgressionLoot;
  const done = cur(s) >= n;
  const costOfNodes = m.nodes.reduce((t, node) => t + (node.battleData?.entryCostCount ?? 0n), 0n);
  return {
    titleKey: m.nameKey,
    milestoneTable: m.milestoneRewardTableId,
    refresh,
    chestClaimable: s.timesCompleted >= m.requiredCompletionCount && !claimed,
    nextTower: !final && done && claimed,
    victory: done && claimed,
    autoComplete: {
      shown: isEventTower(m) && m.autoCompleteEnabled,
      costId: m.autoCompleteCostId,
      cost: m.autoCompleteCostCount ? BigInt(m.autoCompleteCostCount) : costOfNodes,
      usable: s.autoCompleteEnabled,
    },
  };
}

/** What a floor's banner shows. */
export interface FloorBanner {
  /** "1", "2", … */
  label: string;
  /** the last floor: the boss banner */
  boss: boolean;
  /** won (standard tower: a check; event tower: it can be replayed instantly) */
  completed: boolean;
  simmable: boolean;
  /** above the current floor */
  locked: boolean;
  /** the furthest floor ever reached (standard tower) */
  checkpoint: boolean;
  selected: boolean;
}

export function floorBanners(m: TowerMap, s: TowerStatus, selected: number | null): FloorBanner[] {
  const c = cur(s);
  const event = isEventTower(m);
  const highest = Number(s.highestNodeReached);
  return m.nodes.map((_, i) => ({
    label: String(i + 1),
    boss: i === m.nodes.length - 1,
    completed: !event && i < c,
    simmable: event && i < c,
    locked: c < i,
    checkpoint: !event && i + 1 === highest,
    selected: i === selected,
  }));
}

/** The heroes' kept health on the map (by unit definition id). */
export function heroStates(s: TowerStatus): UnitStates {
  const out = new Map<bigint, { alive: boolean; health: number }>();
  for (const u of s.unitStates) if (!u.isEnemy && u.definitionId) out.set(u.definitionId, { alive: u.isAlive, health: u.healthPercent });
  return out;
}

/** A floor's enemy, with the health it kept (the current floor only). */
export interface EnemyPreview {
  preview: EnemyUnitPreview;
  health: { alive: boolean; percent: number } | null;
}

/** The current floor's enemies as the map keeps them: each enemy state matched to its preview, with its health. */
export function currentEnemies(m: TowerMap, s: TowerStatus): EnemyPreview[] {
  const node = m.nodes[cur(s)]?.battleData;
  if (!node) return [];
  return s.unitStates.flatMap((u) => {
    if (!u.isEnemy) return [];
    const p = node.possibleEnemies.find((e) => e.contentId === u.definitionId);
    return p ? [{ preview: p, health: { alive: u.isAlive, percent: u.healthPercent } }] : [];
  });
}

/** BATTLE on the details: 0 battle, 1 shown but not usable (a floor above), 2 hidden (a floor won, replayed instantly) */
export type BattleStyle = 0 | 1 | 2;
/** the instant battle button: 0 hidden, 1 shown not usable, 3 usable */
export type SimStyle = 0 | 1 | 3;

/** What a tap on a floor does: an alert, close the details, or show the floor's details. */
export type FloorTap =
  | { kind: "alert"; key: string }
  | { kind: "close" }
  | { kind: "details"; index: number; node: BattleNode; enemies: EnemyPreview[] | null; firstTime: boolean; battle: BattleStyle; sim: SimStyle; autoWinUsed: boolean };

export function floorTap(m: TowerMap, s: TowerStatus, i: number, selected: number | null): FloorTap {
  const c = cur(s);
  const event = isEventTower(m);
  const node = m.nodes[i]?.battleData;
  if (!node) return { kind: "close" };
  if (!event && i < c) return { kind: "alert", key: "TOWER_NODE_COMPLETED_ALERT" };
  if (i === selected) return { kind: "close" };
  const firstTime = Number(s.highestNodeReached) <= i;
  const sim: SimStyle = event ? 1 : 0;
  if (i === c) {
    const enemies = currentEnemies(m, s);
    return { kind: "details", index: i, node, enemies: enemies.length ? enemies : null, firstTime, battle: 0, sim, autoWinUsed: s.autoWinUsed };
  }
  if (i < c) return { kind: "details", index: i, node, enemies: null, firstTime, battle: 2, sim: 3, autoWinUsed: false };
  return { kind: "details", index: i, node, enemies: null, firstTime, battle: 1, sim, autoWinUsed: false };
}

/** Whether every hero who fought on the map is down (and none other could join: the squad select says that). */
export const allHeroesDown = (s: TowerStatus): boolean => {
  const heroes = s.unitStates.filter((u) => !u.isEnemy && u.definitionId);
  return heroes.length > 0 && heroes.every((u) => !u.isAlive);
};

/**
 * A tower event map can be played: the first always; a later one once the map before it is climbed (its status on the
 * last floor or past it).
 */
export function canPlayEventMap(t: TowerEvent, statuses: readonly TowerStatus[], mapId: bigint): boolean {
  if (!t.maps.length) return false;
  if (mapId === 0n) return true;
  const i = Number(mapId);
  if (i >= t.maps.length) return false;
  // both maps (by their order in the event) need a status: the one before climbed to its last floor
  const prev = t.maps[i - 1]!;
  const prevStatus = statusOf(statuses, { towerId: t.contentId, mapId: prev.id?.mapId ?? BigInt(i - 1) });
  const own = statusOf(statuses, { towerId: t.contentId, mapId: t.maps[i]!.id?.mapId ?? mapId });
  return !!prevStatus && !!own && prevStatus.currentNode >= prev.nodeCount;
}

/** A VIP: the player's VIP time has not run out (`now` in the server's epoch seconds). */
export const isVip = (p: Player, now: number): boolean => Number(p.vipExpireTimestamp) > now;

/** What a tap on a tower button does: nothing, an alert, the store, a confirmation before sending. */
export type ButtonTap = { kind: "alert"; key: string } | { kind: "store" } | { kind: "confirm" };

/**
 * The standard tower's VIP button: a non-member goes to the VIP store; a member auto wins up to the furthest floor
 * ever reached once there is one and the climb is below it.
 */
export function vipAutoWinTap(s: TowerStatus, member: boolean): ButtonTap {
  if (!member) return { kind: "store" };
  if (s.highestNodeReached === 0n) return { kind: "alert", key: "VIP_TOWER_MIN_COMPLETIONS_ALERT" };
  if (s.currentNode < s.highestNodeReached) return { kind: "confirm" };
  return { kind: "alert", key: "VIP_TOWER_COMPLETED_ALERT" };
}

/**
 * An event tower's AUTO COMPLETE: locked until the tier was completed in this run; short of its cost, the cost item's
 * own insufficient text; else a confirmation.
 */
export function autoCompleteTap(a: TowerViewState["autoComplete"], held: bigint, insufficientKey: string): ButtonTap {
  if (!a.usable) return { kind: "alert", key: "TOWER_EVENT_COMPLETE_ALERT" };
  if (held < a.cost) return { kind: "alert", key: insufficientKey };
  return { kind: "confirm" };
}

/** The progression chest can be claimed: not yet, completed often enough, and the climb at the top. */
export const canClaimChest = (m: TowerMap, s: TowerStatus): boolean =>
  !s.claimedProgressionLoot && s.timesCompleted >= m.requiredCompletionCount && cur(s) >= m.nodes.length;

/**
 * The floor details' instant battle button: usable (style 3: a won event floor) opens the instant battle; shown but
 * not usable says why, in order: every hero down, the squad cannot be fielded, the auto win was used, else the floor
 * must be won first. Hidden (style 0): nothing.
 */
export function simTap(d: { sim: SimStyle; index: number; autoWinUsed: boolean }, squad: { allDown: boolean; passes: boolean }): { kind: "none" } | { kind: "instant" } | { kind: "alert"; key: string } {
  if (d.sim === 0) return { kind: "none" };
  if (d.sim === 3) return { kind: "instant" };
  if (squad.allDown) return { kind: "alert", key: "TOWER_ALL_UNITS_DEAD" };
  if (!squad.passes) return { kind: "alert", key: "NODE_DETAILS_FAILS_RESTRICTIONS" };
  if (d.autoWinUsed) return { kind: "alert", key: "TOWER_AUTO_WIN_BATTLE_ALERT" };
  return { kind: "alert", key: "TOWER_EVENT_SIM_DISABLED_ALERT" };
}

/** the gamedata's currency and energy ids the tower header shows */
export interface HudIds {
  towerCurrency: number;
  premium: number;
  towerEventEnergy: number;
}

/**
 * The header's items (hud-config.ts "towers"): the standard tower shows the tower currency; an event tower gems, then
 * its own items: the tower event energy and the map's own currency when it names one.
 */
export function towerHudItems(m: TowerMap, ids: HudIds): HudExtra {
  if (!isEventTower(m)) return { currencies: [ids.towerCurrency] };
  return { currencies: [ids.premium], items: [ids.towerEventEnergy, ...(m.hudCurrency ? [Number(m.hudCurrency)] : [])] };
}

// --- battles ------------------------------------------------------------------------------------------------------

type TowerEndResponse = { inventoryDelta?: InventoryDelta };

/** The end of a tower floor's battle: the server takes the result (and every unit's health) from the battle server. */
export function towerMode(event: boolean): BattleMode<TowerEndResponse> {
  return {
    end: (_session, won, _stars, _report, send) =>
      event
        ? send.call("tower_event_battle_end", create(TowerEventBattleEndRequestSchema, { win: won }), TowerEventBattleEndResponseSchema)
        : send.call("tower_battle_end", create(TowerBattleEndRequestSchema, { win: won }), TowerBattleEndResponseSchema),
    change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => Math.min(Math.max(engineStars, 1), 3),
    rules: { ...PVE_RULES, defaults: event ? BATTLE_DEFAULTS.towerEvent : BATTLE_DEFAULTS.tower },
  };
}

/**
 * A tower floor as the squad select's target: the floor's restriction and (event towers) entry cost, the tower squad
 * slot, the heroes' kept health (the fallen cannot join), the mode's start RPC; leaving the battle goes back past the
 * squad select to the tower.
 */
export function towerTarget(m: TowerMap, s: TowerStatus, nodeIndex: number): SquadTarget {
  const node = m.nodes[nodeIndex]?.battleData;
  const event = isEventTower(m);
  const id = idOf(m);
  const costId = Number(node?.entryCostId ?? 0n);
  const count = Number(node?.entryCostCount ?? 0n);
  const save = { gameMode: GM_TOWER, slot: 0n };
  return {
    restriction: Number(node?.battleRestriction ?? 0n),
    entryCost: event && costId && count ? { itemId: costId, count } : null,
    save,
    unitStates: heroStates(s),
    request: (squad) =>
      event
        ? create(TowerEventBattleStartRequestSchema, { id, units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save })
        : create(TowerBattleStartRequestSchema, { id, units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save }),
    send: (_session, req, send) =>
      event
        ? send.remoteBattleStart(req, "tower_event_battle_start", TowerEventBattleStartResponseSchema)
        : send.remoteBattleStart(req, "tower_battle_start", TowerBattleStartResponseSchema),
    back: 2,
    mode: towerMode(event),
  };
}
