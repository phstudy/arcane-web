import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { CampaignProgressSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyAttemptBindings, applyRefreshBindings, ATTEMPTS, attemptInfo, attemptTexts, normalLeft, outOfAttempts, REFRESH, refreshTap, vipLeft } from "../../src/screens/campaign-attempts";
import { textOf } from "../../src/ui/tree";
import { build, image, label, raw, view } from "../support/ui-tree";

const GEMS = 31;
const loc = new Loc(
  new Map([
    ["HARD_ATTEMPT_COUNT", "x{0}"],
    ["NODE_DETAILS_ATTEMPTS_REMAINING", "ATTEMPTS REMAINING:"],
    ["NODE_DETAILS_ATTEMPTS_RESET_IN", "ATTEMPTS REFRESH IN:"],
    ["NODE_DETAILS_REFRESH_ATTEMPTS", "REFRESH ATTEMPTS"],
    ["GEMS_SHORT", "NOT ENOUGH GEMS"],
  ]),
);
const ELITE = { campaignId: 7, mapIndex: 0, nodeIndex: 0, battleIndex: 0 };
const OVERRIDE = { ...ELITE, nodeIndex: 1 };
const GRAND = { campaignId: 8, mapIndex: 0, nodeIndex: 0, battleIndex: 0 };
const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        campaign: [
          { id: 7, attemptLimitType: "DAILY", attemptLimitNum: 3, maps: [{ nodes: [{ battles: [{}] }, { battles: [{ shouldOverrideAttempts: true, overrideAttempts: 1 }] }] }] },
          { id: 8, maps: [{ nodes: [{ battles: [{}] }] }] },
        ],
        constants: [{ hardRefreshCostItem: GEMS, hardRefreshCosts: [50, 100] }],
        vipPerks: [{ eliteBonusAttempts: 1 }],
        inventoryItem: [{ id: GEMS, icon: "icons/gems", insufficientCountKey: "GEMS_SHORT" }],
      }),
    },
    loc,
    ["campaign", "constants", "vipPerks", "inventoryItem"],
  );
const progress = (count: number, refreshes: number, reset: number) =>
  create(PlayerSchema, { campaignProgress: [create(CampaignProgressSchema, { campaignIdentifier: { campaignId: 7n, mapIndex: 0n, nodeIndex: 0n, battleIndex: 0n }, starLevel: 3n, limitedAttemptCount: BigInt(count), limitedAttemptRefreshCount: BigInt(refreshes), limitedAttemptResetTime: BigInt(reset) })] });

describe("limited attempts", () => {
  test("the limit: the campaign's, a battle's override, the VIP's bonus on top; none without a limit", async () => {
    const gd = await gamedata();
    const none = create(PlayerSchema, {});
    expect(attemptInfo(gd, none, GRAND, false, 100)).toBeNull();
    expect(attemptInfo(gd, none, ELITE, false, 100)).toMatchObject({ normalMax: 3, vipMax: 0, remaining: 3, refreshCost: 0 });
    expect(attemptInfo(gd, none, OVERRIDE, true, 100)).toMatchObject({ normalMax: 1, vipMax: 1, remaining: 2 });
  });

  test("left today: the limit less those used until the reset time passes; the next refresh's price, the last past the list", async () => {
    const gd = await gamedata();
    expect(attemptInfo(gd, progress(2, 0, 1000), ELITE, false, 500)).toMatchObject({ remaining: 1, refreshCost: 50, resetTime: 1000 });
    expect(attemptInfo(gd, progress(3, 5, 1000), ELITE, false, 500)).toMatchObject({ remaining: 0, refreshCost: 100 });
    expect(attemptInfo(gd, progress(3, 0, 1000), ELITE, false, 1001)!.remaining).toBe(3);
    const vip = attemptInfo(gd, progress(1, 0, 1000), ELITE, true, 500)!;
    expect([vip.remaining, normalLeft(vip), vipLeft(vip)]).toEqual([3, 2, 1]);
    expect(outOfAttempts(attemptInfo(gd, progress(3, 0, 1000), ELITE, false, 500)!, 500)).toBe(true);
  });

  test("the details: hearts left, the VIP heart (locked for a non-VIP), and with none left the timer and REFRESH ATTEMPTS in BATTLE's place", async () => {
    const gd = await gamedata();
    const spec: Record<string, ReturnType<typeof label>[]> = {};
    for (const p of [ATTEMPTS.label, ATTEMPTS.timer, ATTEMPTS.count, ATTEMPTS.vipCount, ATTEMPTS.refreshText]) spec[p] = [label()];
    for (const p of [ATTEMPTS.heart, ATTEMPTS.vip, ATTEMPTS.vipLock, ATTEMPTS.main, ATTEMPTS.clubSupport]) spec[p] = [image()];
    const v = view("ui_view_campaignnodedetailsview", build("CampaignNodeDetailsView", spec));
    applyAttemptBindings(v, attemptInfo(gd, progress(1, 0, 1000), ELITE, false, 500), { unlocked: true, vip: false }, loc, 500);
    expect(attemptTexts(v)).toEqual({ shown: true, label: "ATTEMPTS REMAINING:", hearts: "x2", vip: null, vipLock: true, timer: null, refresh: false, battle: true });
    applyAttemptBindings(v, attemptInfo(gd, progress(4, 0, 1000), ELITE, true, 500), { unlocked: true, vip: true }, loc, 500);
    expect(attemptTexts(v)).toMatchObject({ label: "ATTEMPTS REFRESH IN:", hearts: null, vip: null, vipLock: false, refresh: true, battle: false });
    expect(attemptTexts(v).timer).not.toBeNull();
    applyAttemptBindings(v, attemptInfo(gd, progress(1, 0, 1000), ELITE, true, 500), { unlocked: true, vip: true }, loc, 500);
    expect(attemptTexts(v)).toMatchObject({ hearts: "x2", vip: "x1", vipLock: false });
    applyAttemptBindings(v, null, { unlocked: true, vip: false }, loc, 500);
    expect(attemptTexts(v).shown).toBe(false);
  });

  test("the refresh popup: hearts, price; REFRESH buys or says the shortage", async () => {
    const gd = await gamedata();
    const spec: Record<string, ReturnType<typeof label>[]> = { [REFRESH.count]: [label()], [REFRESH.vipCount]: [label()], [REFRESH.timer]: [label()], [REFRESH.cost]: [label()], [REFRESH.costIcon]: [raw()], [REFRESH.close]: [image()] };
    const v = view("ui_view_campaignlimitedattemptrefreshpopupview", build("CampaignLimitedAttemptRefreshPopupView", spec));
    const a = attemptInfo(gd, progress(3, 1, 1000), ELITE, false, 500)!;
    applyRefreshBindings(v, a, gd, { unlocked: true, vip: false }, loc, new Map(), 500);
    expect([textOf(v.root.find(REFRESH.count)), textOf(v.root.find(REFRESH.cost)), v.root.find(REFRESH.vipCount).active]).toEqual(["x3", "100", false]);
    expect(refreshTap(gd, loc, a, 100n)).toEqual({ kind: "buy" });
    expect(refreshTap(gd, loc, a, 99n)).toEqual({ kind: "short", text: "NOT ENOUGH GEMS" });
  });
});
