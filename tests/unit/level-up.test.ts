import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerLevelUpSchema } from "../../src/gen/serverproto_pb";
import { plainRichText } from "../../src/ui/draw";
import { bindLevelUp, featureLines, LEVEL_UP, levelRewards } from "../../src/screens/level-up";
import { textOf } from "../../src/ui/tree";
import { rewardItem, scrollOf } from "../support/reward-item";
import { build, image, label, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["PLAYER_LEVEL_UP_PVE_ENERGY_INCREASE", "<color=#8DF479>Max Energy Increased to {0}"],
    ["PLAYER_LEVEL_UP_GRAND_CAMPAIGN_ENERGY_INCREASE", "<color=#FF8E08>Max Grand Energy Increased to {0}"],
    ["LOCKABLE_FEATURE_NAME_CLUBS", "Clubs"],
    ["LOCKABLE_FEATURE_NAME_PVP", "Arena"],
  ]),
);
const caps = (...c: number[]) => c.map((generatedCap) => ({ generatedCap }));
const gamedata = (grandAt = 1) =>
  Gamedata.load(
    {
      tables: async () => ({
        inventoryItem: [{ id: 30, icon: "icons/xp" }, { id: 31, icon: "icons/gems" }, { id: 13, icon: "icons/gold" }],
        constants: [{ playerLevelTable: { xpInventoryItem: 30 }, energyIds: { pve: { energyConstants: 1 }, grandCampaign: { energyConstants: 2 } } }],
        energyConstants: [
          { id: 1, levelConstants: caps(0, 60, 62, 62, 64) },
          { id: 2, levelConstants: caps(0, 61, 62, 63) },
        ],
        lockableFeatures: [
          {
            lockableFeaturesList: [
              { feature: "GRAND_CAMPAIGN", unlockRequirement: `PlayerLevelGreaterThanOrEqualTo${grandAt}`, nameKey: "G" },
              { feature: "CLUBS", unlockRequirement: "PlayerLevelGreaterThanOrEqualTo4", nameKey: "LOCKABLE_FEATURE_NAME_CLUBS" },
              { feature: "PVP", unlockRequirement: "PlayerLevelGreaterThanOrEqualTo3", nameKey: "LOCKABLE_FEATURE_NAME_PVP" },
              { feature: "COLLECTION", unlockRequirement: "PlayerLevelGreaterThanOrEqualTo4", nameKey: "" },
              { feature: "ONBOARD", unlockRequirement: "ONBOARDING_COMPLETE", nameKey: "LOCKABLE_FEATURE_NAME_CLUBS" },
            ],
          },
        ],
      }),
    },
    loc,
    ["inventoryItem", "constants", "energyConstants", "lockableFeatures"],
  );

describe("level up", () => {
  test("energy caps that grew (named by the new cap), grand campaign only once open, then the named features the levels unlock", async () => {
    const lines = featureLines(await gamedata(), loc, 3, 4);
    expect(lines.map((l) => [l.kind, plainRichText(l.text)])).toEqual([
      ["pveEnergy", "Max Energy Increased to 64"],
      ["unlock", "Clubs"],
    ]);
    expect(featureLines(await gamedata(), loc, 1, 3).map((l) => [l.kind, plainRichText(l.text)])).toEqual([
      ["grandEnergy", "Max Grand Energy Increased to 63"],
      ["unlock", "Arena"],
    ]);
    expect(featureLines(await gamedata(9), loc, 2, 3).map((l) => l.kind)).toEqual(["unlock"]);
  });

  test("the rewards leave the XP out", async () => {
    const up = create(PlayerLevelUpSchema, { playerLevel: 4n, inventoryDelta: { items: [{ id: 30n, count: 50n }, { id: 31n, count: 25n }, { id: 13n, count: 1000n }] } });
    expect((levelRewards(await gamedata(), up)).map((r) => [r.itemId, r.count])).toEqual([
      [31n, "25"],
      [13n, "1,000"],
    ]);
  });

  test("the popup: rewards and feature lines with their icons; empty lists hidden; the 3D effect off", () => {
    const line = build("Level Up List Item", { "Feature Name": [label()], PveEnergy: [raw()], GrandEnergy: [raw()], Unlock: [image()] });
    const v = view(
      "ui_view_playerlevelupview",
      build("PlayerLevelUpView", {
        [LEVEL_UP.rewards]: scrollOf("r:1"),
        [`${LEVEL_UP.rewards}/Viewport/Content`]: [],
        [`${LEVEL_UP.features}/Viewport/Content`]: [],
        [`${LEVEL_UP.continue}/Text`]: [label()],
        vfx_PlayerLevelUp: [],
        "Overlay Canvas_levelUpVfx/RawImage_vfxCam": [raw()],
      }),
      { "r:1": rewardItem() },
    );
    v.root.find(`${LEVEL_UP.features}/Viewport/Content`).children = [line];
    bindLevelUp(v, [{ itemId: 31n, icon: "icons/gems", count: "25", vip: false }], [{ kind: "pveEnergy", text: "<color=#00FF00>Max Energy Increased to 64" }, { kind: "unlock", text: "Clubs" }], new Map());
    const items = v.root.find(`${LEVEL_UP.features}/Viewport/Content`).children;
    // the line keeps its colour tag: the drawing colours it (rich text)
    expect(items.map((i) => textOf(i.find("Feature Name")))).toEqual(["<color=#00FF00>Max Energy Increased to 64", "Clubs"]);
    expect(items.map((i) => [i.find("PveEnergy").active, i.find("Unlock").active])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(v.root.find(LEVEL_UP.rewardsCanvas).active).toBe(true);
    expect(v.root.find("vfx_PlayerLevelUp").active).toBe(false);
    bindLevelUp(v, [], [], new Map());
    expect(v.root.find(LEVEL_UP.rewardsCanvas).active).toBe(false);
    expect(v.root.find(LEVEL_UP.featuresCanvas).active).toBe(false);
  });
});
