import { describe, expect, test } from "vitest";
import { shouldShowUpsell, type UpsellFacts } from "../../src/screens/passport-upsell";
import type { Season } from "../../src/screens/passport-data";

const NOW = 1_800_000_000;
const DAY = 86400;
const season = { id: 1, platinumItem: 9, platinumLevel: 40, end: NOW + 2 * DAY } as Season;
const constants = { passportSeasonUpsellVgpPlacementTriggers: ["home_screen"], passportSeasonUpsellPassportLevelRequirement: 25, passportSeasonUpsellShowDaysFromEnd: 3, passportSeasonUpsellShowFrequencySeconds: DAY };
const facts = (f: Partial<UpsellFacts> = {}): UpsellFacts => ({ season, gold: false, platinum: false, playerLevel: 50, tier: 30, seen: null, constants, now: NOW, ...f });

describe("when the passholder upsell shows", () => {
  test("at a named placement, a season running, in its last days, tier reached, not seen lately", () => {
    expect(shouldShowUpsell("home_screen", facts())).toBe(true);
    expect(shouldShowUpsell("store", facts())).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ season: null }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ tier: 24 }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ season: { ...season, end: NOW + 4 * DAY } }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ seen: NOW - 3600 }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ seen: NOW - DAY }))).toBe(true);
  });

  test("a Gold player sees it only while Platinum is within reach", () => {
    expect(shouldShowUpsell("home_screen", facts({ gold: true }))).toBe(true);
    expect(shouldShowUpsell("home_screen", facts({ gold: true, platinum: true }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ gold: true, playerLevel: 39 }))).toBe(false);
    expect(shouldShowUpsell("home_screen", facts({ gold: true, season: { ...season, platinumItem: 0 } }))).toBe(false);
    // without Gold, Platinum out of reach does not matter
    expect(shouldShowUpsell("home_screen", facts({ playerLevel: 1 }))).toBe(true);
  });
});
