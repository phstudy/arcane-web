// The popup home opens by itself when it is entered, the first that applies, in this order: a deep link the page was
// opened with (its screen), the passholder tiers paid while the player was elsewhere (their level-up), the cards that
// became unlockable (the card unlock tracker), today's daily login reward (the daily login calendar), a purchased
// calendar's next reward (the same popup on that calendar). Home may open one only while no guide message (a pointer,
// a message bubble or a guide dialog) is on screen, and a calendar only while its feature is open.
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { PassportSeasonLevelUp, Player } from "../gen/serverproto_pb";
import { shouldShowDailyLogin } from "./daily-login-data";
import { claimableDailyReward } from "./daily-reward-data";

export type HomePopup = { kind: "deepLink"; location: number } | { kind: "passportLevelUp"; levelUp: PassportSeasonLevelUp } | { kind: "cardUnlocks" } | { kind: "dailyLogin" } | { kind: "dailyReward"; rewardId: bigint };

export interface HomePopupFacts {
  player: Pick<Player, "dailyLoginStatus" | "dailyRewards" | "unlockedFeatures" | "disabledFeatures">;
  /** passholder tiers paid while elsewhere, waiting for their popup */
  passportLevelUp: PassportSeasonLevelUp | undefined;
  /** a guide message is on screen now */
  guideShowing: boolean;
  /** the deep link location the page was opened with and not yet followed (with a screen here), if any */
  deepLink?: number | null;
  /** cards became unlockable and wait for the tracker */
  cardUnlocks?: boolean;
  /** epoch seconds */
  now: number;
}

export function homePopup(f: HomePopupFacts): HomePopup | null {
  if (f.guideShowing) return null;
  if (f.deepLink) return { kind: "deepLink", location: f.deepLink };
  if (f.passportLevelUp) return { kind: "passportLevelUp", levelUp: f.passportLevelUp };
  if (f.cardUnlocks) return { kind: "cardUnlocks" };
  if (featureUnlocked(f.player, featureId("DAILY_LOGIN")) && shouldShowDailyLogin(f.player)) return { kind: "dailyLogin" };
  const reward = featureUnlocked(f.player, featureId("DAILY_REWARD")) ? claimableDailyReward(f.player, f.now) : null;
  return reward === null ? null : { kind: "dailyReward", rewardId: reward };
}
