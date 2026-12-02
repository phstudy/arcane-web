import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { entryRequirements, requirementsText } from "../../src/screens/campaign-requirements";

// A locked campaign's entry requirements: level, campaigns to complete, star counts, its lockable feature.

const STAR = 77;
const battles = (n: number) => ({ nodes: Array.from({ length: n }, () => ({ battles: [{ nameKey: "B" }] })) });
const TABLES = {
  campaign: [
    { id: 1, nameKey: "GRAND", maps: [battles(2)], starType: STAR, lockingInfo: { requiredLevel: 0 } },
    { id: 2, nameKey: "SIDE", maps: [battles(1)], starType: STAR, lockingInfo: { requiredLevel: 15, completedCampaigns: [1], requiredStars: [{ starType: STAR, count: 4 }] }, lockableFeature: "INVALID" },
    { id: 3, nameKey: "HEROES", maps: [battles(1)], lockingInfo: { requiredLevel: 0 }, lockableFeature: "HERO_CAMPAIGN" },
  ],
  campaignGroup: [],
  inventoryItem: [{ id: STAR, nameKey: "STAR_NAME" }],
  lockableFeatures: [{ id: 1, lockableFeaturesList: [{ feature: "HERO_CAMPAIGN", lockedDescriptionKey: "HEROES_LOCKED" }] }],
};
const loc = new Loc(
  new Map([
    ["GRAND", "GRAND CAMPAIGN"],
    ["STAR_NAME", "MAIN STARS"],
    ["CAMPAIGN_REQUIRES_LEVEL", "REQUIRES LEVEL {0}"],
    ["CAMPAIGN_REQUIRES_CAMPAIGN", "COMPLETE {0}"],
    ["CAMPAIGN_REQUIRES_STARS", "REQUIRES {1} {0}"],
    ["CAMPAIGN_SATISFIED", "<color=#8BEB77>• {0}</color>"],
    ["CAMPAIGN_UNSATISFIED", "<color=#FF536F>• {0}</color>"],
    ["HEROES_LOCKED", "REQUIRES GRAND CAMPAIGN STAGE 2 COMPLETION"],
  ]),
);
const gamedata = () => Gamedata.load({ tables: async () => structuredClone(TABLES) }, loc, Object.keys(TABLES));
const progress = (stars: number[]) => stars.map((s, i) => ({ campaignIdentifier: { campaignId: 1n, mapIndex: 0n, nodeIndex: BigInt(i), battleIndex: 0n }, starLevel: BigInt(s) }));

describe("a locked campaign's entry requirements", () => {
  test("level, campaigns to complete (every star won) and star counts, each satisfied or not", async () => {
    const gd = await gamedata();
    const short = create(PlayerSchema, { level: 12n, campaignProgress: progress([3, 0]) });
    expect(entryRequirements(gd, loc, short, 2)).toEqual([
      { text: "REQUIRES LEVEL 15", satisfied: false },
      { text: "COMPLETE GRAND CAMPAIGN", satisfied: false },
      { text: "REQUIRES 4 MAIN STARS", satisfied: false },
    ]);
    const done = create(PlayerSchema, { level: 15n, campaignProgress: progress([3, 3]) });
    expect(entryRequirements(gd, loc, done, 2).map((l) => l.satisfied)).toEqual([true, true, true]);
  });

  test("a campaign behind a locked feature says the feature's locked text; open, it says nothing", async () => {
    const gd = await gamedata();
    expect(entryRequirements(gd, loc, create(PlayerSchema, { level: 30n }), 3)).toEqual([{ text: "REQUIRES GRAND CAMPAIGN STAGE 2 COMPLETION", satisfied: false }]);
    expect(entryRequirements(gd, loc, create(PlayerSchema, { level: 30n, unlockedFeatures: [37n] }), 3)).toEqual([]);
    // disabled by the server: the campaign-disabled line instead, unlocked or not
    expect(entryRequirements(gd, loc, create(PlayerSchema, { level: 30n, unlockedFeatures: [37n], disabledFeatures: [37n] }), 3).map((l) => l.text)).toEqual([loc.t("CAMPAIGN_DISABLED")]);
  });

  test("the popup's text: a line each in its colour", () => {
    expect(requirementsText([{ text: "A", satisfied: true }, { text: "B", satisfied: false }], loc)).toBe("<color=#8BEB77>• A</color>\n<color=#FF536F>• B</color>");
  });
});
