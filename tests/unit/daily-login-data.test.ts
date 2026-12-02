import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { DailyLoginSchema, DailyLoginStatusSchema, StreakRewardClaimStatus, StreakRewardSchema } from "../../src/gen/serverproto_pb";
import { autoSelectDay, dayButtons, dayLook, dayState, DayState, detailCount, shouldShowDailyLogin, streakInitialIndex, streakState, type LoginFacts } from "../../src/screens/daily-login-data";

const facts = (o: Partial<LoginFacts["status"]> & Partial<Omit<LoginFacts, "status">> = {}): LoginFacts => {
  const { daysClaimedThisMonth = 3n, todayClaimed = false, todayBonusGranted = false, startingDayToday = 4n, ...rest } = o;
  return { status: { daysClaimedThisMonth, todayClaimed, todayBonusGranted, startingDayToday }, today: 6, vip: false, bonusOpen: true, vipOpen: true, videoBonus: true, ...rest };
};
const login = create(DailyLoginSchema, { vipMultiplier: 3, rvaMultiplier: 2, vipClaimBonusText: "VIP_TEXT", rvaClaimBonusText: "" });

describe("calendar days", () => {
  test("today's slot: claim, then its bonus (VIP, or the doubled reward), then claimed", () => {
    expect(dayState(4, facts())).toBe(DayState.CanClaim);
    expect(dayState(4, facts({ todayClaimed: true }))).toBe(DayState.CanClaimVideoBonus);
    expect(dayState(4, facts({ todayClaimed: true, vip: true }))).toBe(DayState.CanClaimVipBonus);
    expect(dayState(4, facts({ todayClaimed: true, videoBonus: false }))).toBe(DayState.CanClaimVipBonus);
    expect(dayState(4, facts({ todayClaimed: true, videoBonus: false, vipOpen: false }))).toBe(DayState.Claimed);
    expect(dayState(4, facts({ todayClaimed: true, bonusOpen: false }))).toBe(DayState.Claimed);
    expect(dayState(4, facts({ todayClaimed: true, todayBonusGranted: true }))).toBe(DayState.Claimed);
  });
  test("other days: claimed, missed (the first buyable, later ones wait), ahead", () => {
    const f = facts({ daysClaimedThisMonth: 2n, startingDayToday: 3n });
    expect([1, 2].map((d) => dayState(d, f))).toEqual([DayState.Claimed, DayState.Claimed]);
    const g = facts({ daysClaimedThisMonth: 1n, startingDayToday: 6n });
    expect([2, 3, 6, 7].map((d) => dayState(d, g))).toEqual([DayState.ExpiredCanBuy, DayState.ExpiredCannotBuyYet, DayState.CanClaim, DayState.FutureDay]);
  });
  test("the opening selection: today's slot while something is open on it, else the last claimed day", () => {
    expect(autoSelectDay(facts(), 30)).toBe(3);
    expect(autoSelectDay(facts({ todayClaimed: true, todayBonusGranted: true, daysClaimedThisMonth: 4n }), 30)).toBe(4);
    expect(autoSelectDay(facts({ todayClaimed: true, todayBonusGranted: true, daysClaimedThisMonth: 6n }), 30)).toBe(5);
  });
  test("the selected day's count, buttons and look", () => {
    const r = { itemId: 13n, count: 2000n } as never;
    expect(detailCount(r, DayState.CanClaimVideoBonus, login)).toBe(4000n);
    expect(detailCount(r, DayState.CanClaimVipBonus, login)).toBe(6000n);
    expect(detailCount(r, DayState.CanClaim, login)).toBe(2000n);
    const f = facts({ daysClaimedThisMonth: 1n, startingDayToday: 6n });
    expect(dayButtons(5, DayState.CanClaim, f, login)).toMatchObject({ claim: { shown: true, enabled: true }, bonus: false, buyBack: { shown: false } });
    expect(dayButtons(5, DayState.CanClaimVipBonus, f, login)).toMatchObject({ claim: { shown: false }, bonus: true, vip: true, bonusText: "VIP_TEXT" });
    expect(dayButtons(1, DayState.ExpiredCanBuy, f, login)).toMatchObject({ buyBack: { shown: true, enabled: true }, blockedBy: null });
    expect(dayButtons(2, DayState.ExpiredCannotBuyYet, f, login)).toMatchObject({ buyBack: { shown: true, enabled: false }, blockedBy: 2 });
    expect(dayButtons(8, DayState.FutureDay, f, login)).toMatchObject({ claim: { shown: true, enabled: false }, availableIn: 3 });
    expect(dayLook(6, DayState.Claimed, facts({ startingDayToday: 6n, todayBonusGranted: true }))).toEqual({ claimed: true, bonusTaken: true, missed: false, todaysSlot: true, calendarToday: false });
    expect(dayLook(6, DayState.FutureDay, f).calendarToday).toBe(false);
  });
});

describe("streak calendars", () => {
  test("a reward's state from its claim status; the first selection is the current streak's day", () => {
    const s = create(StreakRewardSchema, { currentStreak: 2n, rewardsClaimStatus: [StreakRewardClaimStatus.STREAK_REWARD_CLAIMED, StreakRewardClaimStatus.STREAK_REWARD_UNLOCKED, StreakRewardClaimStatus.STREAK_REWARD_LOCKED] });
    expect([0, 1, 2, 9].map((i) => streakState(s, i))).toEqual([DayState.Claimed, DayState.CanClaim, DayState.FutureDay, DayState.FutureDay]);
    expect(streakInitialIndex(s, 7)).toBe(1);
    expect(streakInitialIndex(create(StreakRewardSchema, { currentStreak: 0n }), 7)).toBe(0);
  });
});

describe("the daily login opening over home", () => {
  test("only while today's reward waits and the player has a calendar", () => {
    const st = (todayClaimed: boolean, definitionId: bigint) => ({ dailyLoginStatus: create(DailyLoginStatusSchema, { todayClaimed, definitionId }) });
    expect(shouldShowDailyLogin(st(false, 7n))).toBe(true);
    expect(shouldShowDailyLogin(st(true, 7n))).toBe(false);
    expect(shouldShowDailyLogin(st(false, 0n))).toBe(false);
    expect(shouldShowDailyLogin({ dailyLoginStatus: undefined })).toBe(false);
  });
});
