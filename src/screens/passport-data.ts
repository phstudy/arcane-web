// The passholder season as its screens show it, from gamedata (passportSeason, constants.passportSeasonLevelTable), the
// seasons' served windows (content/served-seasons.ts) and the player: the active season, the player's tier (the
// highest tier whose required XP the season's XP item reaches; XP is cumulative), the Gold and Platinum passes (owning
// the season's pass item), the tier columns of the rewards tab (each tier's three reward tracks: locked without their
// pass, claimed once the tier is passed), the quests tab's bar and quests, the next tier's reward, buying a tier, and
// the rewards a pass would have paid by now. The server pays tier rewards by itself (a response's delta carries them);
// there is nothing to claim per tier.
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Gamedata, Row } from "../content/gamedata";
import type { SeasonWindow } from "../content/served-seasons";
import { PlayerActivityType as T, type Player, type PlayerActivity } from "../gen/serverproto_pb";

export const PASSPORT_TABLES = ["passportSeason", "constants", "inventoryItem"];
/** the passholder feature's value in Player.unlocked_features (the client's LockableFeature enum: arcane-server game.py) */
export const PASSPORT_FEATURE = featureId("PASSPORT_SEASON");
/** the first tier a column shows: tiers 0 and 1 are the start (the levels list's first column is tier 2) */
export const FIRST_TIER = 2;

export interface ItemCount {
  itemId: number;
  count: number;
}
export interface TierRewards {
  free: ItemCount[];
  premium: ItemCount[];
  platinum: ItemCount[];
}
export interface CallToAction {
  offers: { imageAssets: string[]; locKey: string }[];
  bgImageAsset: string;
  descriptionOverrideKey: string;
}

export interface Season {
  id: number;
  nameKey: string;
  descriptionKey: string;
  passportItem: number;
  platinumItem: number;
  xpItem: number;
  platinumLevel: number;
  /** epoch seconds, as served */
  begin: number;
  end: number;
  weeks: number[][];
  rewards: TierRewards[];
  previewImage: string;
  activityBannerImage: string;
  homeShowcaseImage: string;
  /** the passholder screen's picture, heading and text before the season begins (text keys; "" none) */
  inactiveBg: string;
  inactiveHeading: string;
  inactiveDesc: string;
  callToAction: CallToAction | null;
  platinumCallToAction: CallToAction | null;
}

export interface LevelTable {
  xpRequired: number[];
  costItem: number;
  cost: number[];
}

const num = (v: unknown) => Number(v ?? 0);
const items = (v: unknown): ItemCount[] => ((v as Row[] | undefined) ?? []).map((i) => ({ itemId: num(i.itemId), count: num(i.count) }));
function cta(v: unknown): CallToAction | null {
  const r = v as Row | undefined;
  if (!r) return null;
  return {
    offers: ((r.offers as Row[] | undefined) ?? []).map((o) => ({ imageAssets: ((o.imageAssets as string[] | undefined) ?? []).map(String), locKey: String(o.locKey ?? "") })),
    bgImageAsset: String(r.bgImageAsset ?? ""),
    descriptionOverrideKey: String(r.descriptionOverrideKey ?? ""),
  };
}

export function seasonOf(row: Row, window?: SeasonWindow): Season {
  return {
    id: num(row.id),
    nameKey: String(row.nameKey ?? ""),
    descriptionKey: String(row.descriptionKey ?? ""),
    passportItem: num(row.passportItem),
    platinumItem: num(row.platinumPassportItem),
    xpItem: num(row.xpItem),
    platinumLevel: num(row.platinumLevelRequirement),
    begin: window ? window.begin : num(row.beginTimestamp),
    end: window ? window.end : num(row.endTimestamp),
    weeks: ((row.weeks as Row[] | undefined) ?? []).map((w) => ((w.activities as unknown[] | undefined) ?? []).map(num)),
    rewards: ((row.levelRewards as Row[] | undefined) ?? []).map((l) => ({ free: items(l.free), premium: items(l.premium), platinum: items(l.platinum) })),
    previewImage: String(row.previewImage ?? ""),
    activityBannerImage: String(row.activityBannerImage ?? ""),
    homeShowcaseImage: String(row.homeShowcaseImage ?? ""),
    inactiveBg: String(row.inactiveSeasonBg ?? ""),
    inactiveHeading: String(row.inactiveSeasonHeading ?? ""),
    inactiveDesc: String(row.inactiveSeasonDesc ?? ""),
    callToAction: cta(row.callToAction),
    platinumCallToAction: cta(row.platinumCallToAction),
  };
}

export function levelTable(gd: Gamedata): LevelTable {
  const t = (gd.single("constants").passportSeasonLevelTable as Row | undefined) ?? {};
  return {
    xpRequired: ((t.xpRequired as unknown[] | undefined) ?? []).map(num),
    costItem: num(t.levelPurchaseCostItem),
    cost: ((t.levelPurchaseCost as unknown[] | undefined) ?? []).map(num),
  };
}

/** A season is active from its begin while now is before its end. */
export const isActive = (s: Pick<Season, "begin" | "end">, now: number): boolean => s.begin <= now && now < s.end;

/** The active season (the first one in gamedata order whose served window holds now), or null. */
export function activeSeason(rows: readonly Row[], windows: readonly SeasonWindow[], now: number): Season | null {
  const byId = new Map(windows.map((w) => [w.id, w]));
  for (const row of rows) {
    const s = seasonOf(row, byId.get(BigInt(num(row.id))));
    if (isActive(s, now)) return s;
  }
  return null;
}

const held = (p: Player, id: number) => (id ? p.itemInventory.filter((i) => i.id === BigInt(id)).reduce((n, i) => n + i.count, 0n) : 0n);
/** the passholder feature is unlocked for the player (its level requirement met: the server unlocks it) */
export const passportUnlocked = (p: Pick<Player, "unlockedFeatures" | "disabledFeatures">): boolean => featureUnlocked(p, PASSPORT_FEATURE);
/** the Gold pass: owning the season's pass item */
export const hasGold = (p: Player, s: Season): boolean => held(p, s.passportItem) > 0n;
/** the Platinum pass: owning the season's Platinum item (a season without one has no Platinum) */
export const hasPlatinum = (p: Player, s: Season): boolean => !!s.platinumItem && held(p, s.platinumItem) > 0n;
/** the season XP the player has */
export const seasonXp = (p: Player, s: Season): number => Number(held(p, s.xpItem));

/**
 * The player's tier: the highest index whose required XP the XP reaches (at most the last; -1 below the first step,
 * which the data's first step of 0 never leaves).
 */
export function levelOf(t: LevelTable, xp: number): number {
  let level = -1;
  for (let i = 0; i < t.xpRequired.length; i++) {
    if (xp < t.xpRequired[i]!) return level;
    level = i;
  }
  return t.xpRequired.length - 1;
}

/** A tier can be bought while a next tier exists with a price. */
export const canBuyLevel = (t: LevelTable, level: number): boolean => level + 1 < t.xpRequired.length && level + 1 < t.cost.length;

/** The week the season is in now (1 in its first 7 days). */
export const currentWeek = (s: Season, now: number): number => Math.floor((now - s.begin) / 86400 / 7) + 1;

/** When the next quest week unlocks (begin + 7 days × n, the first one after now), or null in the last week. */
export function nextWeekStart(s: Season, now: number): number | null {
  if (!isActive(s, now)) return null;
  let at = s.begin;
  let week = 0;
  while (at < now && at < s.end) {
    at += 7 * 86400;
    week++;
  }
  return at <= s.end && week < s.weeks.length ? at : null;
}

export type Track = "free" | "premium" | "platinum";
export interface TrackState {
  items: ItemCount[];
  /** the track's pass is missing: its rewards are drawn dimmed under a lock */
  locked: boolean;
  /** the tier is passed and the track's pass held: paid */
  claimed: boolean;
}
export interface TierColumn {
  tier: number;
  /** the tier in progress: its XP label and BUY show */
  current: boolean;
  /** XP towards this tier within it (current tier only) */
  xp: number;
  span: number;
  /** the bar's fill: the fraction in the current tier, full once passed, empty before */
  fill: number;
  cost: number;
  last: boolean;
  tracks: Record<Track, TrackState>;
}

/** The rewards list's column `index` (tier index + 2). */
export function tierColumn(s: Season, t: LevelTable, xp: number, index: number, gold: boolean, platinum: boolean): TierColumn {
  const tier = index + FIRST_TIER;
  const min = t.xpRequired[index + 1] ?? 0;
  const max = t.xpRequired[tier] ?? min;
  const current = min <= xp && xp < max;
  const passed = min < xp && max <= xp;
  const r = s.rewards[tier] ?? { free: [], premium: [], platinum: [] };
  return {
    tier,
    current,
    xp: xp - min,
    span: max - min,
    fill: current ? (xp - min) / (max - min) : passed ? 1 : 0,
    cost: t.cost[tier] ?? 0,
    last: tier === s.rewards.length - 1,
    tracks: {
      free: { items: r.free, locked: false, claimed: passed },
      premium: { items: r.premium, locked: !gold, claimed: passed && gold },
      platinum: { items: r.platinum, locked: !platinum, claimed: passed && platinum },
    },
  };
}

/** how many columns the rewards list has */
export const tierCount = (s: Season): number => Math.max(0, s.rewards.length - FIRST_TIER);

/** The next tier's reward the quests bar shows: Platinum's first, else Gold's first (with that pass), else the free one. */
export function nextLevelReward(s: Season, level: number, gold: boolean, platinum: boolean): ItemCount | null {
  const r = s.rewards[level + 1];
  if (!r) return null;
  if (platinum && r.platinum[0]) return r.platinum[0];
  if (gold && r.premium[0]) return r.premium[0];
  return r.free[0] ?? null;
}

/** constants.itemSortOrder: the order inventory lists use (an item by its id, else by its type's last place) */
export interface SortableItem {
  itemId: number;
  itemType: string;
}

/** An item's place in the inventory order: its own entry, else the last entry of its type, else after them all. */
export function itemSortOrder(order: readonly SortableItem[], itemId: number, itemType: string): number {
  let place = order.length;
  for (let i = 0; i < order.length; i++) {
    if (order[i]!.itemId === itemId) return i;
    if (order[i]!.itemType === itemType) place = i;
  }
  return place;
}

/**
 * What a pass's track paid up to the player's tier, summed per item (the level-up popup's "missed" list), in the
 * inventory order (`sortOf`); null when nothing.
 */
export function missedRewards(s: Season, level: number, track: "premium" | "platinum", sortOf: (itemId: number) => number = () => 0): ItemCount[] | null {
  const sum = new Map<number, number>();
  for (let j = 0; j <= level && j < s.rewards.length; j++) for (const i of s.rewards[j]![track]) sum.set(i.itemId, (sum.get(i.itemId) ?? 0) + i.count);
  if (!sum.size) return null;
  return [...sum].map(([itemId, count]) => ({ itemId, count })).sort((a, b) => sortOf(a.itemId) - sortOf(b.itemId));
}

/**
 * A tier's rewards popup: BUY shows on the next tier when its track is usable (free, Gold with the Gold pass, Platinum
 * with Platinum) and a tier can still be bought; otherwise the popup says why (a loc key).
 */
export function multiRewardState(level: number, tier: number, track: Track, gold: boolean, platinum: boolean, canBuy: boolean): { buy: boolean; reason: string | null } {
  const usable = track === "free" || (track === "premium" ? gold : platinum);
  const next = tier === level + 1;
  if (next && usable && canBuy) return { buy: true, reason: null };
  const notPass = track === "premium" ? "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PREMIUM" : "PASSPORT_SEASON_MULTIREWARD_EARNED_TIER_NOT_PLATINUM";
  if (tier > level) return { buy: false, reason: next && !usable ? notPass : "PASSPORT_SEASON_MULTIREWARD_FUTURE_TIER" };
  return { buy: false, reason: usable ? "PASSPORT_SEASON_MULTIREWARD_ALREADY_EARNED" : notPass };
}

/** The quests tab's bar: the next tier, its fill and XP, the price of buying it; maxed at the last tier. */
export interface QuestBar {
  maxed: boolean;
  tier: number;
  fill: number;
  xp: number;
  span: number;
  cost: number;
}
export function questBar(t: LevelTable, level: number, xp: number): QuestBar {
  const next = level + 1;
  const start = t.xpRequired[level] ?? 0;
  const end = t.xpRequired[next] ?? start;
  if (next >= t.xpRequired.length) return { maxed: true, tier: level, fill: 1, xp: 0, span: 0, cost: 0 };
  return { maxed: false, tier: next, fill: (xp - start) / (end - start), xp: xp - start, span: end - start, cost: t.cost[next] ?? 0 };
}

/** the passholder quest types: the free ones and the Gold ones */
export const SEASON_TYPES: readonly T[] = [T.SEASONAL_FREE_PLAYER_ACTIVITY, T.SEASONAL_PLAYER_ACTIVITY];
export const isGoldQuest = (a: PlayerActivity): boolean => a.type === T.SEASONAL_PLAYER_ACTIVITY;
const ratio = (a: PlayerActivity) => (a.requiredValue === 0n ? 1 : Number(a.currentValue) / Number(a.requiredValue));
const cmp = (x: number | bigint, y: number | bigint) => (x < y ? -1 : x > y ? 1 : 0);

/** The quests' order: without Gold the Gold quests last; then the furthest along first; then by sort order. */
export function sortSeasonQuests(gold: boolean) {
  return (a: PlayerActivity, b: PlayerActivity): number => {
    if (a.type !== b.type && !gold) {
      if (isGoldQuest(a)) return 1;
      if (isGoldQuest(b)) return -1;
    }
    if (a.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY) return 1;
    if (b.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY) return -1;
    return cmp(ratio(b), ratio(a)) || cmp(a.sortOrder, b.sortOrder);
  };
}

/** The passholder quests the player has, in the list's order. */
export const seasonQuests = (p: Player, gold: boolean): PlayerActivity[] => p.activities.filter((a) => SEASON_TYPES.includes(a.type)).sort(sortSeasonQuests(gold));

/** a quest the QUESTS badge counts: finished, and free or (with Gold) a Gold quest */
export const badgedQuest = (a: PlayerActivity, gold: boolean): boolean =>
  SEASON_TYPES.includes(a.type) && a.currentValue >= a.requiredValue && (!isGoldQuest(a) || gold);

/** Why CLAIM does nothing for a quest (a loc key), or null when it can be claimed. */
export function claimRefusal(a: PlayerActivity, gold: boolean): string | null {
  if (a.currentValue < a.requiredValue) return "PLAYER_ACTIVITY_INCOMPLETE";
  if (isGoldQuest(a) && !gold) return "PASSPORT_SEASON_ACTIVITY_PREMIUM_CLAIM_FAIL";
  return null;
}
