import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { bindReward, markReward, REWARD_HIDDEN, rewardIn } from "../../src/screens/reward-items";
import { build, image, label } from "../support/ui-tree";

describe("reward list items open their item's details", () => {
  test("a bound reward item is found from a tapped graphic's path, with its VIP flag", () => {
    const item = build("InventoryItemListItem", { "InventoryItemIconWidget/Icon": [image()], Label: [label()], "Exclusive Container": [], "Chance Icon": [], ...Object.fromEntries(REWARD_HIDDEN.map((h) => [h.path, [image()]])) });
    bindReward(item, { itemId: 7n, icon: "x", count: "5", vip: true }, new Map());
    const icon = item.find("InventoryItemIconWidget/Icon");
    expect(rewardIn([icon, item.find("InventoryItemIconWidget"), item])).toEqual({ itemId: 7n, vip: true });
    expect(rewardIn([icon])).toBeUndefined();
    const cell = build("Cell", {});
    markReward(cell, { itemId: 9n, vip: false });
    expect(rewardIn([cell])).toEqual({ itemId: 9n, vip: false });
  });

  // the lists the original opens an item's details from (with the list's VIP flag): their screens take the taps
  test.each([
    ["quests", "the daily quests' rewards and the complete-all banner's"],
    ["achievements", "the lifetime quests' rewards"],
    ["club-quests", "the club quests' rewards"],
    ["events", "an event tier's possible rewards and its rewards preview"],
    ["pvp-rank-rewards", "the arena rank rewards"],
    ["koth-rank-rewards", "the tournament rank rewards"],
    ["raids", "a raid's rewards and its tier select's"],
    ["club-dungeon", "the club dungeon's reward groups"],
    ["node-details", "a campaign node's possible rewards"],
    ["daily-login", "the occasional calendars' rewards"],
    ["item-find-screen", "a find row's battle rewards"],
    ["club-war", "an opened club war chest's items"],
    ["unit-gear", "the gear view's find rows' battle rewards"],
  ])("%s takes reward item taps (%s)", (file) => {
    expect(readFileSync(`src/screens/${file}.ts`, "utf8")).toMatch(/rewardDetailsTaps\(nav, view\)/);
  });
});
