import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerActivitySchema, PlayerActivityType as T, PlayerSchema, type PlayerActivity } from "../../src/gen/serverproto_pb";
import { ACHIEVEMENT_ROW, ACHIEVEMENTS, achievementTexts, applyAchievementBindings } from "../../src/screens/achievements-bindings";
import { achievementRows } from "../../src/screens/achievements";
import { lifetimeQuests } from "../../src/screens/quests-data";
import { build, image, label, other, view } from "../support/ui-tree";
import { rewardItem, scrollOf } from "../support/reward-item";

const loc = new Loc(new Map([["WIN", "Win Battles"], ["COLLECT", "Collect Units"]]));
const SELECTED: [number, number, number, number] = [1, 0, 0, 1];
const UNSELECTED: [number, number, number, number] = [0, 0, 1, 1];

function achievementsView() {
  const row = build("DailyActivityListItem", {
    [ACHIEVEMENT_ROW.selected]: [image()],
    [ACHIEVEMENT_ROW.check]: [image()],
    [ACHIEVEMENT_ROW.title]: [label("TITLE")],
    [ACHIEVEMENT_ROW.description]: [label()],
    [ACHIEVEMENT_ROW.badge]: [image()],
    [ACHIEVEMENT_ROW.energyTimer]: [label()],
    [ACHIEVEMENT_ROW.progress]: [label("10 / 10")],
  });
  row.components.push(other("PlayerActivityListItem", { colorRefs: { _selectedColor: SELECTED, _unselectedColor: UNSELECTED } }));
  const root = build("AchievementsView", {
    [ACHIEVEMENTS.list]: [other("WrappedScrollRect")],
    [ACHIEVEMENTS.content]: [],
    [ACHIEVEMENTS.rewardsLabel]: [label()],
    [ACHIEVEMENTS.claim]: [image()],
    [ACHIEVEMENTS.go]: [image()],
    [ACHIEVEMENTS.rewards]: scrollOf("shared:item"),
    [`${ACHIEVEMENTS.rewards}/Viewport/Content`]: [],
    [`-${ACHIEVEMENTS.allComplete}`]: [label("all complete")],
  });
  root.find(ACHIEVEMENTS.content).children.push(row); // the prefab holds its list item inline
  return view("ui_view_achievementsview", root, { "shared:item": rewardItem() });
}

const q = (id: number, current: number, required: number, sortOrder: number, name: string, type = T.LIFETIME_PLAYER_ACTIVITY, deepLink = 0n): PlayerActivity =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), currentValue: BigInt(current), requiredValue: BigInt(required), sortOrder: BigInt(sortOrder), type, name, description: name, deepLinkLocation: deepLink, rewards: [{ id: 31n, count: BigInt(id) }] });
const gd = () => Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 31, icon: "icons/gems" }] }) }, loc, ["inventoryItem"]);

describe("lifetime quests", () => {
  test("only the lifetime quests, the furthest along first", () => {
    const p = create(PlayerSchema, { activities: [q(1, 1, 4, 1, "WIN"), q(2, 3, 3, 9, "COLLECT"), q(3, 0, 1, 0, "D", T.DAILY_PLAYER_ACTIVITY), q(4, 0, 1, 0, "C", T.LIFETIME_CHOOSE_REWARD_PLAYER_ACTIVITY)] });
    expect(lifetimeQuests(p).map((a) => a.definitionId)).toEqual([2n, 1n]);
  });

  test("rows, the selected quest's rewards with CLAIM (done) or GO (not done; pressable with a place to go)", async () => {
    const v = achievementsView();
    const rows = achievementRows(create(PlayerSchema, { activities: [q(1, 1, 4, 1, "WIN", T.LIFETIME_PLAYER_ACTIVITY, 3n), q(2, 3, 3, 9, "COLLECT")] }), await gd());
    applyAchievementBindings(v, rows, 0, loc, new Map());
    expect(achievementTexts(v)).toEqual({
      rows: [
        { title: "Collect Units", progress: null, done: true },
        { title: "Win Battles", progress: "1 / 4", done: false },
      ],
      rewards: ["2"],
      buttons: ["claim"],
      allComplete: false,
    });
    const nodes = v.root.find(ACHIEVEMENTS.content).children;
    expect(nodes[0]!.find(ACHIEVEMENT_ROW.selected).component("Image")?.color).toEqual(SELECTED);
    expect(nodes[1]!.find(ACHIEVEMENT_ROW.selected).component("Image")?.color).toEqual(UNSELECTED);
    applyAchievementBindings(v, rows, 1, loc, new Map());
    expect(achievementTexts(v)).toMatchObject({ rewards: ["1"], buttons: ["go"] });
  });

  test("none left: the all-complete label, no buttons or rewards", () => {
    const v = achievementsView();
    applyAchievementBindings(v, [], 0, loc, new Map());
    expect(achievementTexts(v)).toEqual({ rows: [], rewards: [], buttons: [], allComplete: true });
    expect(v.root.find(ACHIEVEMENTS.rewardsLabel).active).toBe(false);
  });
});
