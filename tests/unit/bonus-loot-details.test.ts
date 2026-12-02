import { expect, test } from "vitest";
import { bonusLootShown } from "../../src/screens/bonus-loot-details";

// The bonus loot info button: shown while the feature is unlocked and the latest bonus has not ended (epoch seconds).
test("the info button shows while the latest bonus loot runs and the feature is unlocked", () => {
  const bonuses = [{ expireTimestamp: 100n }, { expireTimestamp: 300n }];
  expect(bonusLootShown(bonuses, true, 200)).toBe(true);
  expect(bonusLootShown(bonuses, true, 300)).toBe(false);
  expect(bonusLootShown(bonuses, false, 200)).toBe(false);
  expect(bonusLootShown([], true, 0)).toBe(false);
});
