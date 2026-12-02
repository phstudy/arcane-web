import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import { Loc } from "../../src/content/loc";
import { ClubSupportRequestType, PlayerEnergyTrackerSchema, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import { applyChange } from "../../src/player-change";
import {
  bindEnergyRefresh,
  bonusGenerateActive,
  bonusGenerateText,
  ENERGY_REFRESH,
  ENERGY_REFRESH_VIEW,
  energyConstantsOf,
  energyRefreshModel,
  energyRefreshTap,
  energyRefreshTexts,
  isEnergyItem,
  nextGenerateAt,
} from "../../src/screens/energy-refresh";
import { build, image, label, raw, view } from "../support/ui-tree";

const ENERGY = 500;
const GEMS = 31;
const loc = new Loc(
  new Map([
    ["ENERGY_NAME", "ENERGY"],
    ["ENERGY_PURCHASE_PROMPT", "PURCHASE {0} ENERGY"],
    ["ENERGY_PURCHASE_NEXT_GENERATE_TIME", "{0} Energy will generate in:"],
    ["ENERGY_PURCHASE_NEXT_GENERATE_TIME_BONUS", "{0} + {1} Bonus Energy will generate in:"],
    ["ENERGY_PURCHASE_VIP_PROMPT", "GET +{0} ENERGY WITH EACH REFRESH"],
    ["ENERGY_PURCHASED_VIP_PROMPT", "+{0} ENERGY WITH EACH REFRESH"],
    ["ENERGY_GENERATE_AD_REWARD_CLAIM", "+{0} for {1} minutes"],
  ]),
);
const constants = {
  id: 1,
  inventoryItem: ENERGY,
  globalCap: 999,
  generatedFrequencySeconds: 360,
  generatedAmount: 1,
  refreshCostItemId: GEMS,
  refreshCostAmount: [50, 100],
  levelConstants: [{ generatedCap: 0, refreshGrantAmount: 0 }, { generatedCap: 60, refreshGrantAmount: 120 }],
  adRewardedCap: 5,
  bonusGeneratedAmount: 2,
  timesToApplyGeneratedBonus: 5,
  maxDailyBonusGenerateCap: 3,
  bonusRevsdkItem: "PVE_ENERGY_GENERATE_BONUS",
  bonusGenerationRevsdkItem: "DAILY_ACTIVITY_BONUS",
  clubSupportEnergyType: "PVE_ENERGY",
};
const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        energyConstants: [constants, { id: 2, inventoryItem: 600, refreshCostAmount: [], levelConstants: [{ generatedCap: 10 }], bonusRevsdkItem: "INVALID_REWARD_TYPE", clubSupportEnergyType: "INVALID" }],
        inventoryItem: [
          { id: ENERGY, nameKey: "ENERGY_NAME", icon: "icons/energy", type: "ENERGY" },
          { id: GEMS, icon: "icons/gems" },
        ],
        vipPerks: [{ energyPerks: [{ energyItem: ENERGY, perRefreshBonus: 30 }] }],
        lockableFeatures: [],
      }),
    },
    loc,
    ["energyConstants", "inventoryItem", "vipPerks", "lockableFeatures"],
  );
const ALL = ["AD_REWARDED_ENERGY", "BONUS_GENERATE_ENERGY", "VIP"].map((f) => BigInt(featureId(f)));
const player = (count: number, tracker: Partial<{ bought: number; videos: number; generated: number; end: number }> = {}, features = ALL): Player =>
  create(PlayerSchema, {
    level: 1n,
    itemInventory: [{ id: BigInt(ENERGY), count: BigInt(count) }],
    unlockedFeatures: features,
    energyTrackers: [
      create(PlayerEnergyTrackerSchema, {
        itemId: BigInt(ENERGY),
        dailyRefreshesPurchased: BigInt(tracker.bought ?? 0),
        dailyAdRewardCount: BigInt(tracker.videos ?? 0),
        dailyBonusGenerateClaims: BigInt(tracker.generated ?? 0),
        bonusGenerateEndTimestamp: BigInt(tracker.end ?? 0),
      }),
    ],
  });

const W = "Overlay Canvas/Window";
const tree = () =>
  view(
    ENERGY_REFRESH_VIEW,
    build("EnergyRefreshView", {
      "Overlay Canvas/Scrim": [image()],
      [`${W}/Close Button`]: [image()],
      [`${W}/TOP CONTAINER/Energy Icon`]: [raw()],
      [`${W}/TOP CONTAINER/Name`]: [label()],
      [`${W}/Energy Generate Parent/Energy Generate Prefix`]: [label()],
      [`${W}/Energy Generate Parent/Energy Generate Timer`]: [label()],
      [`${W}/Ad CONTAINER/Bonus Button`]: [image()],
      [`${W}/Ad CONTAINER/Bonus Generate Button`]: [image()],
      [`${W}/VIP CONTAINER/VIPBonusRefreshButton/VIPBonusRefreshText`]: [label()],
      [`${W}/BOTTOM CONTAINER/ClubSupportRequestButtonV2/Request Button`]: [image()],
      [`${W}/BOTTOM CONTAINER/Purchase Button/Purchase Prompt`]: [label()],
      [`${W}/BOTTOM CONTAINER/Purchase Button/Cost Text/Cost Image`]: [raw()],
      [`${W}/BOTTOM CONTAINER/Purchase Button/Cost Text`]: [label()],
      [`${W}/Maxed Container/Maxed Refreshes Prompt`]: [label()],
      [`${W}/Maxed Container/Maxed Energy Prompt`]: [label()],
      [`${W}/Maxed Container/Maxed Button`]: [image()],
    }),
  );

describe("energy refresh popup", () => {
  test("an energy is an item an energy constants row names", async () => {
    const gd = await gamedata();
    expect(isEnergyItem(gd, ENERGY)).toBe(true);
    expect(isEnergyItem(gd, GEMS)).toBe(false);
    expect(energyRefreshModel(gd, loc, player(0), GEMS, 0)).toBeNull();
  });

  test("a refill to buy: the day's price, the level's grant, the bonus buttons, VIP's extra, the club support type", async () => {
    const gd = await gamedata();
    const m = energyRefreshModel(gd, loc, player(10, { bought: 1 }), ENERGY, 1000)!;
    expect(m.purchase).toEqual({ kind: "buy", prompt: "PURCHASE 120 ENERGY", cost: 100, costItem: GEMS });
    expect(m.generating).toBe(true);
    expect(m.generateText).toBe("1 Energy will generate in:");
    expect(m.nextGenerate).toBe(1080);
    expect(m.bonus).toEqual({ shown: true, usable: true });
    expect(m.bonusGenerate).toEqual({ shown: true, usable: true });
    expect(m.vip).toEqual({ text: "GET +30 ENERGY WITH EACH REFRESH" });
    expect(m.support).toBe(ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY);
  });

  test("the energy near its global cap, the day's refills all bought, the video claims used up", async () => {
    const gd = await gamedata();
    expect(energyRefreshModel(gd, loc, player(900), ENERGY, 0)!.purchase).toEqual({ kind: "energyMaxed" });
    expect(energyRefreshModel(gd, loc, player(60), ENERGY, 0)!.generating).toBe(false);
    const used = energyRefreshModel(gd, loc, player(10, { bought: 2, videos: 5, generated: 3 }), ENERGY, 0)!;
    expect(used.purchase).toEqual({ kind: "refreshesMaxed", any: true });
    expect(used.bonus.usable).toBe(false);
    expect(used.bonusGenerate.usable).toBe(false);
    // locked features hide the video buttons and the VIP line
    const locked = energyRefreshModel(gd, loc, player(10, {}, []), ENERGY, 0)!;
    expect([locked.bonus.shown, locked.bonusGenerate.shown, locked.vip]).toEqual([false, false, null]);
    // an energy with no refills, no video and no club support
    const other = energyRefreshModel(gd, loc, create(PlayerSchema, { level: 1n }), 600, 0)!;
    expect(other.purchase).toEqual({ kind: "refreshesMaxed", any: false });
    expect([other.bonus.shown, other.support]).toEqual([false, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_INVALID]);
  });

  test("bonus generation running: the bonus text, its button gone; it ends when no whole generation is left", async () => {
    const gd = await gamedata();
    const p = player(10, { end: 1000 });
    expect(bonusGenerateActive(p, ENERGY, 360, 900)).toBe(true);
    expect(bonusGenerateActive(p, ENERGY, 360, 1001)).toBe(false);
    const m = energyRefreshModel(gd, loc, p, ENERGY, 900)!;
    expect(m.generateText).toBe("1 + 1 Bonus Energy will generate in:");
    expect(m.bonusGenerate.shown).toBe(false);
    expect(nextGenerateAt(360, 720)).toBe(1080);
    // counted from the day's midnight by whole seconds: 7 minutes do not divide a day, so the next multiple after
    // 00:00:30 on day 2 is 00:07:00 of that day, not the epoch's next multiple of 420 s; the fraction is kept
    const day2 = 2 * 86400;
    expect(nextGenerateAt(420, day2 + 30.5)).toBe(day2 + 420.5);
    expect(nextGenerateAt(420, day2 + 420)).toBe(day2 + 840);
    // the minutes part of the time left (90 min → 30)
    expect(bonusGenerateText(loc, energyConstantsOf(gd, ENERGY)!, 1000 + 90 * 60, 1000)).toBe("+1 for 30 minutes");
  });

  test("bound: the purchase row or the maxed box; taps on its parts", async () => {
    const gd = await gamedata();
    const t = tree();
    bindEnergyRefresh(t, energyRefreshModel(gd, loc, player(10, { videos: 5 }), ENERGY, 1000)!, loc, new Map(), 1000);
    expect(energyRefreshTexts(t)).toMatchObject({ name: "ENERGY", bonus: "off", bonusGenerate: "on", purchase: "PURCHASE 120 ENERGY 50", maxed: null, support: true, vip: "GET +30 ENERGY WITH EACH REFRESH" });
    const at = (p: string) => t.root.find(p);
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.purchase)])).toBe("purchase");
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.bonus)])).toBe("bonus");
    expect(energyRefreshTap(t, [at(`${ENERGY_REFRESH.support}/Request Button`), at(ENERGY_REFRESH.support)])).toBe("support");
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.close)])).toBe("close");
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.scrim)])).toBe("close");
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.window)])).toBeNull();
    bindEnergyRefresh(t, energyRefreshModel(gd, loc, player(900), ENERGY, 1000)!, loc, new Map(), 1000);
    expect(energyRefreshTexts(t)).toMatchObject({ purchase: null, maxed: "energy", support: false });
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.purchase)])).toBeNull();
    expect(energyRefreshTap(t, [at(ENERGY_REFRESH.maxedButton)])).toBe("close");
  });

  test("the player's energy day as the server answered: refills, videos, bonus generation", () => {
    const p = create(PlayerSchema, {});
    applyChange(p, { energyTracker: { itemId: 9n, dailyRefreshesPurchased: 2n } });
    applyChange(p, { energyTracker: { itemId: 9n, dailyAdRewardCount: 1n } });
    applyChange(p, { energyTracker: { itemId: 9n, bonusGenerateEndTimestamp: 500n, bonusGenerateClaimed: true } });
    expect(p.energyTrackers).toHaveLength(1);
    expect(p.energyTrackers[0]).toMatchObject({ dailyRefreshesPurchased: 2n, dailyAdRewardCount: 1n, bonusGenerateEndTimestamp: 500n, dailyBonusGenerateClaims: 1n });
  });
});
