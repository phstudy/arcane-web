// The purchased daily-reward calendars (gamedata dailyReward, the player's Player.daily_rewards entries) as the daily
// login popup's tabs show them: which entries get a tab, in which order, the calendar's current tier, each reward's
// state (claimed, to claim now, ahead), whether today's reward was taken, the buttons and the countdown; and the one
// home opens the popup on by itself.
import type { Gamedata, Row } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { DailyReward, Player } from "../gen/serverproto_pb";

export const DAILY_REWARD_TABLES = ["dailyReward", "inventoryItem"];

/** a calendar's look: a path (OCCASIONAL) or a grid (PURCHASABLE, every other) */
export type RewardLayout = "path" | "grid";

export interface RewardTab {
  kind: "reward";
  entry: DailyReward;
  def: Row;
  layout: RewardLayout;
}

const layoutOf = (def: Row): RewardLayout => (def.type === "OCCASIONAL" ? "path" : "grid");

/**
 * The calendars that get a tab (while DAILY_REWARD is open): every entry not completed whose calendar the gamedata
 * knows; an entry still on offer (a preview, not taken yet) only while its offer lasts. In the calendars' sort order.
 */
export function rewardTabs(player: Pick<Player, "dailyRewards" | "unlockedFeatures" | "disabledFeatures">, gd: Gamedata, now: number): RewardTab[] {
  if (!featureUnlocked(player, featureId("DAILY_REWARD"))) return [];
  const defs = gd.byId("dailyReward");
  const out: RewardTab[] = [];
  for (const entry of player.dailyRewards) {
    if (entry.completed) continue;
    const def = defs.get(Number(entry.rewardId));
    if (!def) continue;
    if (entry.isPreview && !(Number(entry.storeItemAvailableTime) > now)) continue;
    out.push({ kind: "reward", entry, def, layout: layoutOf(def) });
  }
  return out.sort((a, b) => Number(a.def.sortOrder ?? 0) - Number(b.def.sortOrder ?? 0));
}

/**
 * The calendar home opens the daily login popup on by itself: the first entry taken (not a preview) whose next reward
 * is due (its reset time passed). A completed calendar is skipped: this server keeps finished entries.
 */
export function claimableDailyReward(player: Pick<Player, "dailyRewards">, now: number): bigint | null {
  const e = player.dailyRewards.find((r) => !r.isPreview && !r.completed && Number(r.resetTime) < now);
  return e ? e.rewardId : null;
}

export interface TierReward {
  itemId: number;
  count: bigint;
}

export interface RewardTier {
  rewards: TierReward[];
  nameKey: string;
  subtitleKey: string;
  /** the picture next to the last reward ("" none) */
  image: string;
  /** how many rewards the tiers before this one hold */
  before: number;
}

const rewardsOfTier = (t: Row | undefined): TierReward[] =>
  ((t?.rewards as Row[] | undefined) ?? []).map((r) => ({ itemId: Number(r.itemId ?? 0), count: BigInt(Number(r.count ?? 0)) }));

/** the tier the entry is on */
export function rewardTier(def: Row, entry: Pick<DailyReward, "tierIndex">): RewardTier {
  const tiers = (def.tiers as Row[] | undefined) ?? [];
  const at = Number(entry.tierIndex);
  const t = tiers[at];
  return {
    rewards: rewardsOfTier(t),
    nameKey: String(t?.nameKey ?? ""),
    subtitleKey: String(t?.subtitleNameKey ?? ""),
    image: String(t?.image ?? ""),
    before: tiers.slice(0, at).reduce((n, x) => n + rewardsOfTier(x).length, 0),
  };
}

/** a reward's state as its cell shows it (the original's order) */
export const GridState = { Unclaimed: 0, Claimed: 1, CanClaim: 2 } as const;
export type GridState = (typeof GridState)[keyof typeof GridState];

/** today's reward of the calendar was taken: the next one waits for the reset time */
export const claimedToday = (entry: Pick<DailyReward, "resetTime">, now: number): boolean => Number(entry.resetTime) > now;

export function gridState(index: number, entry: Pick<DailyReward, "rewardIndex" | "completed">, today: boolean): GridState {
  const next = Number(entry.rewardIndex);
  if (index < next || entry.completed) return GridState.Claimed;
  return index === next && !today ? GridState.CanClaim : GridState.Unclaimed;
}

export interface GridButtons {
  /** CLAIM: a calendar taken; pressable while today's reward waits */
  claim: { shown: boolean; enabled: boolean };
  /** BUY: a calendar on offer; its price (count 0: free) */
  buy: { shown: boolean; costItem: number; cost: bigint };
  /** the countdown: to the next reward (taken) or to the offer's end (preview); null hides it */
  timerUntil: number | null;
}

export function gridButtons(entry: DailyReward, now: number): GridButtons {
  const preview = entry.isPreview;
  const until = Number(preview ? entry.storeItemAvailableTime : entry.resetTime);
  return {
    claim: { shown: !preview, enabled: !preview && !claimedToday(entry, now) },
    buy: { shown: preview, costItem: Number(entry.storeItemCostItemId), cost: entry.storeItemCostCount },
    timerUntil: until > now && !entry.completed ? until : null,
  };
}
