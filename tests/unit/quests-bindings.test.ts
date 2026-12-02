import { badgeLit } from "../../src/screens/badge";
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerActivitySchema, PlayerActivityType as T, PlayerEnergyTrackerSchema, PlayerSchema, type PlayerActivity } from "../../src/gen/serverproto_pb";
import { featureId } from "../../src/content/lockable-features";
import { applyDailyBindings, applyTabBindings, giftTexts, setResetTimer, tickGiftTimers, DAILY, DAILY_HIDDEN, dailyTexts, QuestTab, ROW, TAB_HIDDEN, TABS } from "../../src/screens/quests-bindings";
import { dailyData } from "../../src/screens/quests";
import { build, image, label, other, view } from "../support/ui-tree";
import { rewardItem, scrollOf } from "../support/reward-item";

const loc = new Loc(
  new Map([
    ["ELITE", "Complete Elite Battles"],
    ["ELITE_DESC", "Win 3 elite battles"],
    ["LOGIN", "Log In"],
    ["ALL", "Complete all quests"],
    ["TIME_SUFFIX_HOUR", "h"],
    ["TIME_SUFFIX_MINUTE", "m"],
    ["TIME_SUFFIX_SECOND", "s"],
    ["DAILY_ACTIVITY_RESET_SOON", "RESETTING SOON"],
    ["DAILY_ENERGY_EXPIRE_PREFIX", "AVAILABLE FOR:"],
    ["DAILY_ENERGY_PREVIEW_PREFIX", "AVAILABLE IN:"],
    ["PVE_GIFT", "FREE CAMPAIGN ENERGY"],
    ["GRAND_GIFT", "FREE GRAND CAMPAIGN ENERGY"],
  ]),
);
const SELECTED: [number, number, number, number] = [1, 0, 0, 1];
const UNSELECTED: [number, number, number, number] = [0, 0, 1, 1];

function dailyView() {
  const row = build("DailyActivityListItem", {
    [ROW.selected]: [image()],
    [ROW.check]: [image()],
    [ROW.title]: [label("TITLE")],
    [ROW.description]: [label()],
    [ROW.badge]: [image()],
    [ROW.energyTimer]: [label("EXPIRES")],
    [ROW.energyTime]: [label("00h 00m")],
    [ROW.progress]: [label("10 / 10")],
    [ROW.adIcon]: [image()],
  });
  row.components.push(other("PlayerActivityListItem", { colorRefs: { _selectedColor: SELECTED, _unselectedColor: UNSELECTED, _dailyOptionalSelectedColor: SELECTED, _dailyOptionalUnselectedColor: UNSELECTED } }));
  const root = build("DailyActivityView", {
    [DAILY.list]: scrollOf("daily:row"),
    [DAILY.content]: [],
    [DAILY.rewardsLabel]: [label()],
    [DAILY.claim]: [image()],
    [DAILY.go]: [image()],
    [DAILY.rewards]: scrollOf("shared:item"),
    [`${DAILY.rewards}/Viewport/Content`]: [],
    [DAILY.banner.incomplete]: [],
    [DAILY.banner.completed]: [],
    [DAILY.banner.title]: [label()],
    [DAILY.banner.description]: [label()],
    [DAILY.banner.rewards]: scrollOf("shared:item"),
    [`${DAILY.banner.rewards}/Viewport/Content`]: [],
    [DAILY.banner.claim]: [image()],
    [`-${DAILY.banner.progress}`]: [],
    [DAILY.banner.progressLabel]: [label()],
    [DAILY.banner.badge]: [image()],
    [DAILY.banner.level]: [label()],
    [DAILY.reset]: [label()],
    ...Object.fromEntries(DAILY_HIDDEN.map((h) => [h.path, [image()]])),
  });
  return view("ui_view_dailyactivityview", root, { "daily:row": row, "shared:item": rewardItem() });
}

const q = (id: number, current: number, required: number, sortOrder: number, name: string, type = T.DAILY_PLAYER_ACTIVITY, rewards: { id: bigint; count: bigint; vipExclusive?: boolean }[] = []): PlayerActivity =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), currentValue: BigInt(current), requiredValue: BigInt(required), sortOrder: BigInt(sortOrder), type, name, description: `${name}_DESC`, rewards });
const gd = () => Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 13, icon: "icons/gold" }, { id: 31, icon: "icons/gems" }] }) }, loc, ["inventoryItem"]);

describe("daily quests view", () => {
  test("rows, the selected quest's rewards with GO (not done) or CLAIM (done), the banner, the reset timer", async () => {
    const p = create(PlayerSchema, {
      level: 42n,
      dayEndTimestamp: 1000n + 5n * 3600n + 7n * 60n,
      activities: [
        q(1, 0, 3, 30, "ELITE", T.DAILY_PLAYER_ACTIVITY, [{ id: 13n, count: 200n }, { id: 13n, count: 200n, vipExclusive: true }]),
        q(2, 1, 1, 55, "LOGIN", T.DAILY_PLAYER_ACTIVITY, [{ id: 31n, count: 2n }]),
        q(6, 0, 1, 1000, "ALL", T.DAILY_COMPLETE_ALL, [{ id: 31n, count: 10n }]),
      ],
    });
    const data = dailyData(p, await gd(), 0);
    const v = dailyView();
    applyDailyBindings(v, data, 0, 1000, loc, new Map());
    expect(dailyTexts(v)).toEqual({
      rows: [
        { title: "Log In", progress: null, done: true },
        { title: "Complete Elite Battles", progress: "0 / 3", done: false },
      ],
      rewards: ["2"],
      buttons: ["claim"],
      banner: { title: "Complete all quests", rewards: ["10"], claim: false },
      reset: "5h 7m",
    });
    const rows = v.root.find(DAILY.content).children;
    expect(rows[0]!.find(ROW.selected).component("Image")?.color).toEqual(SELECTED);
    expect(rows[1]!.find(ROW.selected).component("Image")?.color).toEqual(UNSELECTED);
    expect(v.root.find(DAILY.banner.level).components[0]).toMatchObject({ text: "42" });
    for (const h of DAILY_HIDDEN) expect(v.root.find(h.path).active).toBe(false);

    applyDailyBindings(v, data, 1, 99999, loc, new Map());
    expect(dailyTexts(v)).toMatchObject({ rewards: ["200", "200"], buttons: ["go"], reset: "RESETTING SOON" });
    const vip = v.root.find(`${DAILY.rewards}/Viewport/Content`).children.map((i) => i.find("Vip Exclusive").active);
    expect(vip).toEqual([false, true]);
  });

  test("the banner: CLAIM once no quest is left; \"all complete\" once the complete-all reward was claimed", async () => {
    const v = dailyView();
    const g = await gd();
    v.root.find(DAILY.banner.badge).active = false; // off in the prefab: the view turns it on
    applyDailyBindings(v, dailyData(create(PlayerSchema, { activities: [q(6, 1, 1, 1000, "ALL", T.DAILY_COMPLETE_ALL)] }), g, 0), 0, 0, loc, new Map());
    expect(dailyTexts(v)).toMatchObject({ rows: [], buttons: [], banner: { claim: true } });
    expect(badgeLit(v.root.find(DAILY.banner.badge))).toBe(true);
    applyDailyBindings(v, dailyData(create(PlayerSchema, {}), g, 0), 0, 0, loc, new Map());
    expect(dailyTexts(v).banner).toBe("complete");
  });
});

describe("the reset timer", () => {
  test("ticks on its own: the rows and reward lists stay the nodes they were", async () => {
    const v = dailyView();
    const p = create(PlayerSchema, { dayEndTimestamp: 7200n, activities: [q(1, 0, 3, 30, "ELITE"), q(6, 0, 1, 1000, "ALL", T.DAILY_COMPLETE_ALL)] });
    applyDailyBindings(v, dailyData(p, await gd(), 0), 0, 0, loc, new Map());
    const rows = v.root.find(DAILY.content).children;
    const rewards = v.root.find(`${DAILY.rewards}/Viewport/Content`).children;
    setResetTimer(v, 7200, 60, loc);
    expect(dailyTexts(v).reset).toBe("1h 59m");
    expect(v.root.find(DAILY.content).children).toBe(rows);
    expect(v.root.find(`${DAILY.rewards}/Viewport/Content`).children).toBe(rewards);
    setResetTimer(v, 7200, 7200, loc);
    expect(dailyTexts(v).reset).toBe("RESETTING SOON");
  });
});

describe("quest tabs", () => {
  test("the daily tab shows selected (its icon colour, its glow); placeholders hidden", () => {
    const tab = () => [other("Tab", { colorRefs: { _selectedColor: SELECTED, _unselectedColor: UNSELECTED } })];
    const root = build("PlayerActivityTabView", {
      [TABS[QuestTab.PassportSeason]]: tab(),
      [`${TABS[QuestTab.PassportSeason]}/glow (3)`]: [image()],
      [TABS[QuestTab.Daily]]: tab(),
      [`${TABS[QuestTab.Daily]}/Tab Icon`]: [image()],
      [`${TABS[QuestTab.Daily]}/glow`]: [image()],
      [TABS[QuestTab.Club]]: tab(),
      [`${TABS[QuestTab.Club]}/Tab Icon`]: [image()],
      [`${TABS[QuestTab.Club]}/glow (1)`]: [image()],
      [TABS[QuestTab.Achievements]]: tab(),
      ...Object.fromEntries(TAB_HIDDEN.map((h) => [h.path, [image()]])),
    });
    const v = view("ui_view_playeractivitytabview", root);
    applyTabBindings(v, QuestTab.Daily);
    expect(root.find(`${TABS[QuestTab.Daily]}/Tab Icon`).component("Image")?.color).toEqual(SELECTED);
    expect(root.find(`${TABS[QuestTab.Daily]}/glow`).active).toBe(true);
    expect(root.find(`${TABS[QuestTab.Club]}/Tab Icon`).component("Image")?.color).toEqual(UNSELECTED);
    expect(root.find(`${TABS[QuestTab.Club]}/glow (1)`).active).toBe(false);
    expect(root.find(`${TABS[QuestTab.PassportSeason]}/glow (3)`).active).toBe(false);
    for (const h of TAB_HIDDEN) expect(root.find(h.path).active).toBe(false);
  });
});

describe("the daily energy gifts", () => {
  const PVE = 2n;
  const GRAND = 3n;
  const giftGd = () =>
    Gamedata.load(
      {
        tables: async () => ({
          inventoryItem: [{ id: 2, icon: "icons/pve" }, { id: 3, icon: "icons/grand" }, { id: 13, icon: "icons/gold" }],
          constants: [{ energyIds: { pve: { itemId: 2, energyConstants: 20 }, grandCampaign: { itemId: 3, energyConstants: 30 } } }],
          energyConstants: [
            { id: 20, inventoryItem: 2, globalCap: 999, dailyGiftExpireSeconds: 7200, dailyGiftTitleKey: "PVE_GIFT", dailyGiftDescKey: "PVE_GIFT_DESC", levelConstants: [{ dailyGiftAmount: 0 }, { dailyGiftAmount: 60 }] },
            { id: 30, inventoryItem: 3, globalCap: 999, dailyGiftExpireSeconds: 7200, dailyGiftTitleKey: "GRAND_GIFT", dailyGiftDescKey: "GRAND_GIFT_DESC", levelConstants: [{ dailyGiftAmount: 0 }, { dailyGiftAmount: 40 }] },
          ],
        }),
      },
      loc,
      ["inventoryItem", "constants", "energyConstants"],
    );
  const DAY = 100_000;
  const player = (features: string[]) =>
    create(PlayerSchema, {
      level: 5n,
      unlockedFeatures: features.map((f) => BigInt(featureId(f))),
      activities: [q(1, 0, 3, 30, "ELITE")],
      energyTrackers: [
        create(PlayerEnergyTrackerSchema, { itemId: GRAND, dailyGifts: [{ startTimestamp: BigInt(DAY + 68400) }] }),
        create(PlayerEnergyTrackerSchema, { itemId: PVE, dailyGifts: [{ startTimestamp: BigInt(DAY + 43200), claimed: true }, { startTimestamp: BigInt(DAY + 61200) }, { startTimestamp: BigInt(DAY + 68400) }] }),
      ],
    });

  test("open gifts first, then the quests, then the gifts opening later; the first open gift is selected with CLAIM", async () => {
    const g = await giftGd();
    const now = DAY + 61200 + 600; // the campaign energy's 17:00 gift is open; the grand campaign's opens at 19:00
    const data = dailyData(player(["DAILY_ENERGY_GIFT", "GRAND_CAMPAIGN", "HERO_CAMPAIGN"]), g, now);
    const v = dailyView();
    applyDailyBindings(v, data, 0, now, loc, new Map());
    expect(dailyTexts(v)).toMatchObject({ rows: [{ title: "FREE CAMPAIGN ENERGY", progress: null, done: false }, { title: "Complete Elite Battles" }, { title: "FREE GRAND CAMPAIGN ENERGY", progress: null, done: false }], rewards: ["60"], buttons: ["claim"] });
    expect(giftTexts(v, data)).toEqual([
      { index: 0, itemId: "2", title: "FREE CAMPAIGN ENERGY", prefix: "AVAILABLE FOR:", time: "1h 50m" },
      { index: 2, itemId: "3", title: "FREE GRAND CAMPAIGN ENERGY", prefix: "AVAILABLE IN:", time: "1h 50m" },
    ]);
    // a gift not open yet: CLAIM shows, not pressable; its rewards are its energy at the player's level
    applyDailyBindings(v, data, 2, now, loc, new Map());
    expect(dailyTexts(v)).toMatchObject({ rewards: ["40"], buttons: ["claim"] });
    // the timers tick on their own
    tickGiftTimers(v, data, now + 3600, loc);
    expect(giftTexts(v, data).map((t) => t.time)).toEqual(["50m 0s", "50m 0s"]);
  });

  test("none until the gifts are unlocked; the grand campaign's only once that campaign is open; claimed or expired gifts leave", async () => {
    const g = await giftGd();
    const now = DAY + 61200 + 600;
    expect(dailyData(player([]), g, now).rows).toHaveLength(1);
    expect(dailyData(player(["DAILY_ENERGY_GIFT", "HERO_CAMPAIGN"]), g, now).rows.map((r) => ("gift" in r ? r.gift.itemId : 0n))).toEqual([PVE, 0n]);
    // past 19:00 + 2 h every gift expired
    expect(dailyData(player(["DAILY_ENERGY_GIFT", "GRAND_CAMPAIGN", "HERO_CAMPAIGN"]), g, DAY + 68400 + 7200).rows).toHaveLength(1);
  });
});

