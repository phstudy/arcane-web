// The daily login calendar and the streak calendars as their views show them: which tabs the popup lists, each calendar
// day's state (claim it now, claimed, its bonus to take, missed and buyable, missed behind an earlier one, still ahead),
// the day the popup selects when it opens, what the selected day shows (its reward, the bonus count) and which buttons;
// a streak calendar's rewards (locked, to claim, claimed) and its first selection.
import type { Gamedata, Row } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { rewardTabs, type RewardTab } from "./daily-reward-data";
import { StreakRewardClaimStatus, type DailyLogin, type DailyLoginStatus, type ItemCount, type Player, type StreakReward } from "../gen/serverproto_pb";

export const DAILY_LOGIN_TABLES = ["inventoryItem", "streakReward", "constants", "vipPerks", "dailyReward"];

/** a calendar day's state (the order is the original's) */
export const DayState = {
  CanClaim: 0,
  CanClaimVipBonus: 1,
  CanClaimVideoBonus: 2,
  Claimed: 3,
  ExpiredCanBuy: 4,
  ExpiredCannotBuyYet: 5,
  FutureDay: 6,
} as const;
export type DayState = (typeof DayState)[keyof typeof DayState];

/** what the day states need of the player and the calendar */
export interface LoginFacts {
  status: Pick<DailyLoginStatus, "daysClaimedThisMonth" | "todayClaimed" | "todayBonusGranted" | "startingDayToday">;
  /** the calendar's day of the month today (the player's day) */
  today: number;
  vip: boolean;
  /** the bonus after today's claim is open (DAILY_LOGIN_BONUS) */
  bonusOpen: boolean;
  /** the VIP feature is open */
  vipOpen: boolean;
  /** the calendar offers its doubled bonus without VIP */
  videoBonus: boolean;
}

export function loginFacts(player: Player, login: Pick<DailyLogin, "canClaimRvaBonus">, today: number, vip: boolean): LoginFacts {
  const s = player.dailyLoginStatus;
  return {
    status: {
      daysClaimedThisMonth: s?.daysClaimedThisMonth ?? 0n,
      todayClaimed: s?.todayClaimed ?? false,
      todayBonusGranted: s?.todayBonusGranted ?? false,
      startingDayToday: s?.startingDayToday ?? 0n,
    },
    today,
    vip,
    bonusOpen: featureUnlocked(player, featureId("DAILY_LOGIN_BONUS")),
    vipOpen: featureUnlocked(player, featureId("VIP")),
    videoBonus: login.canClaimRvaBonus,
  };
}

/** The state of calendar day `day` (1-based). */
export function dayState(day: number, f: LoginFacts): DayState {
  const s = f.status;
  const claimed = Number(s.daysClaimedThisMonth);
  if (Number(s.startingDayToday) === day) {
    if (!s.todayClaimed) return DayState.CanClaim;
    if (s.todayBonusGranted || !f.bonusOpen) return DayState.Claimed;
    if (!f.vip && f.videoBonus) return DayState.CanClaimVideoBonus;
    return f.vipOpen ? DayState.CanClaimVipBonus : DayState.Claimed;
  }
  if (claimed < day) {
    if (day > f.today) return DayState.FutureDay;
    return day === claimed + 1 ? DayState.ExpiredCanBuy : DayState.ExpiredCannotBuyYet;
  }
  return DayState.Claimed;
}

/** The day selected when the popup opens (0-based): today's while today's claim or bonus is open, else the next one to act on. */
export function autoSelectDay(f: LoginFacts, days: number): number {
  const s = f.status;
  const pick = !s.todayClaimed || !s.todayBonusGranted ? Number(s.startingDayToday) - 1 : Number(s.daysClaimedThisMonth) - (Number(s.daysClaimedThisMonth) === f.today ? 1 : 0);
  return Math.min(Math.max(0, pick), Math.max(0, days - 1));
}

/** the selected day's reward count: with the VIP or the doubled bonus's multiplier while that bonus is to take */
export function detailCount(reward: ItemCount, state: DayState, login: Pick<DailyLogin, "vipMultiplier" | "rvaMultiplier">): bigint {
  if (state === DayState.CanClaimVipBonus && login.vipMultiplier > 1) return reward.count * BigInt(login.vipMultiplier);
  if (state === DayState.CanClaimVideoBonus && login.rvaMultiplier > 1) return reward.count * BigInt(login.rvaMultiplier);
  return reward.count;
}

/** the buttons the selected day shows */
export interface DayButtons {
  claim: { shown: boolean; enabled: boolean };
  /** the bonus row (VIP button or the doubled-reward button) */
  bonus: boolean;
  vip: boolean;
  video: boolean;
  /** the bonus button's label key (the calendar's own text, when it gives one) */
  bonusText: string;
  buyBack: { shown: boolean; enabled: boolean };
  /** "You must claim day {0} first": the day to claim before this one (null: not shown) */
  blockedBy: number | null;
  /** "Available in {0} day(s)" (null: not shown) */
  availableIn: number | null;
}

export function dayButtons(index: number, state: DayState, f: LoginFacts, login: Pick<DailyLogin, "vipClaimBonusText" | "rvaClaimBonusText">): DayButtons {
  const bonus = state === DayState.CanClaimVipBonus || state === DayState.CanClaimVideoBonus;
  return {
    claim: { shown: state === DayState.CanClaim || state === DayState.FutureDay, enabled: state === DayState.CanClaim },
    bonus,
    vip: state === DayState.CanClaimVipBonus,
    video: state === DayState.CanClaimVideoBonus,
    bonusText: state === DayState.CanClaimVipBonus ? login.vipClaimBonusText : state === DayState.CanClaimVideoBonus ? login.rvaClaimBonusText : "",
    buyBack: { shown: state === DayState.ExpiredCanBuy || state === DayState.ExpiredCannotBuyYet, enabled: state === DayState.ExpiredCanBuy },
    blockedBy: state === DayState.ExpiredCannotBuyYet ? index : null,
    availableIn: state === DayState.FutureDay ? index + 1 - f.today : null,
  };
}

/** a calendar day's look in the grid */
export interface DayLook {
  /** the claimed scrim (claimed, or claimed with its bonus still to take) */
  claimed: boolean;
  /** the bonus mark on today's day once its bonus was taken */
  bonusTaken: boolean;
  /** the buy-back mark on a missed day */
  missed: boolean;
  /** today's slot: its own background sprite */
  todaysSlot: boolean;
  /** the calendar's date today (another slot): its background tinted */
  calendarToday: boolean;
}

export function dayLook(day: number, state: DayState, f: LoginFacts): DayLook {
  const slot = Number(f.status.startingDayToday) === day;
  return {
    claimed: state === DayState.Claimed || state === DayState.CanClaimVipBonus || state === DayState.CanClaimVideoBonus,
    bonusTaken: slot && f.status.todayBonusGranted,
    missed: state === DayState.ExpiredCanBuy || state === DayState.ExpiredCannotBuyYet,
    todaysSlot: slot,
    calendarToday: !slot && day === f.today,
  };
}

// --- the popup's tabs ----------------------------------------------------------------------------------------------

export type LoginTab = { kind: "login" } | RewardTab | { kind: "streak"; streak: StreakReward; def: Row };

/**
 * The popup's tabs: the daily login calendar (when its feature is open and the player has one), the purchased
 * calendars (rewardTabs), then each streak calendar the player runs.
 */
export function loginTabs(player: Player, gd: Gamedata, now: number): LoginTab[] {
  const out: LoginTab[] = [];
  if (featureUnlocked(player, featureId("DAILY_LOGIN")) && (player.dailyLoginStatus?.definitionId ?? 0n) !== 0n) out.push({ kind: "login" });
  out.push(...rewardTabs(player, gd, now));
  const defs = gd.byId("streakReward");
  for (const s of player.dailyLoginStatus?.streakRewards ?? []) {
    const def = defs.get(Number(s.definitionId));
    if (def) out.push({ kind: "streak", streak: s, def });
  }
  return out;
}

// --- a streak calendar ---------------------------------------------------------------------------------------------

export interface StreakRewardItem {
  itemId: number;
  count: bigint;
}

export function streakRewards(def: Row): StreakRewardItem[] {
  return ((def.rewards as Row[] | undefined) ?? []).map((r) => ({ itemId: Number(r.itemId ?? 0), count: BigInt(Number(r.count ?? 0)) }));
}

/** a streak reward's state as its day shows it */
export function streakState(streak: StreakReward, index: number): DayState {
  const s = streak.rewardsClaimStatus[index] ?? StreakRewardClaimStatus.STREAK_REWARD_LOCKED;
  if (s === StreakRewardClaimStatus.STREAK_REWARD_CLAIMED) return DayState.Claimed;
  if (s === StreakRewardClaimStatus.STREAK_REWARD_UNLOCKED) return DayState.CanClaim;
  return DayState.FutureDay;
}

/** the day a streak calendar selects when it opens: the current streak's (0-based) */
export const streakInitialIndex = (streak: StreakReward, count: number): number => Math.min(Math.max(0, Number(streak.currentStreak) - 1), Math.max(0, count - 1));

/** how many of the streak's rewards sit in its first row (the rest below, when there are more) */
export const firstSetCount = (def: Row): number => Number(def.firstSetCount ?? 0);

/**
 * The daily login opens over home by itself (each time home is entered) while today's reward is unclaimed and the
 * player has a daily login calendar.
 */
export const shouldShowDailyLogin = (p: Pick<Player, "dailyLoginStatus">): boolean => !!p.dailyLoginStatus && !p.dailyLoginStatus.todayClaimed && p.dailyLoginStatus.definitionId !== 0n;
