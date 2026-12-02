import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { featureId } from "../../src/content/lockable-features";
import { DailyLoginStatusSchema, DailyRewardSchema, PassportSeasonLevelUpSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { homePopup } from "../../src/screens/home-popups";

const NOW = 1_700_000_000;
const open = (...names: string[]) => names.map((n) => BigInt(featureId(n)));
const player = (o: { login?: boolean; reward?: boolean; features?: bigint[] } = {}) =>
  create(PlayerSchema, {
    unlockedFeatures: o.features ?? open("DAILY_LOGIN", "DAILY_REWARD"),
    dailyLoginStatus: create(DailyLoginStatusSchema, { definitionId: 5n, todayClaimed: !(o.login ?? true) }),
    dailyRewards: o.reward ?? true ? [create(DailyRewardSchema, { rewardId: 77n, resetTime: BigInt(NOW - 5) })] : [],
  });
const levelUp = create(PassportSeasonLevelUpSchema, {});
const kind = (p: ReturnType<typeof homePopup>) => p?.kind ?? null;

describe("the popup home opens on entry", () => {
  test("in order: passholder tiers, today's daily login, a purchased calendar's due reward", () => {
    expect(kind(homePopup({ player: player(), passportLevelUp: levelUp, guideShowing: false, now: NOW }))).toBe("passportLevelUp");
    expect(kind(homePopup({ player: player(), passportLevelUp: undefined, guideShowing: false, now: NOW }))).toBe("dailyLogin");
    expect(homePopup({ player: player({ login: false }), passportLevelUp: undefined, guideShowing: false, now: NOW })).toEqual({ kind: "dailyReward", rewardId: 77n });
    expect(homePopup({ player: player({ login: false, reward: false }), passportLevelUp: undefined, guideShowing: false, now: NOW })).toBeNull();
  });
  test("none while a guide message is on screen", () => {
    expect(homePopup({ player: player(), passportLevelUp: levelUp, guideShowing: true, now: NOW })).toBeNull();
  });
  test("a calendar only while its feature is open", () => {
    expect(kind(homePopup({ player: player({ features: open("DAILY_REWARD") }), passportLevelUp: undefined, guideShowing: false, now: NOW }))).toBe("dailyReward");
    expect(homePopup({ player: player({ features: [] }), passportLevelUp: undefined, guideShowing: false, now: NOW })).toBeNull();
  });
});
