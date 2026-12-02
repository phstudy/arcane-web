import { describe, expect, test } from "vitest";
import { bindTierRewards, TIER, WIDE_ITEM, WIDE_REWARD_HIDDEN } from "../../src/screens/events-bindings";
import { REWARD, REWARD_HIDDEN } from "../../src/screens/reward-items";
import { build, label, other, raw, view } from "../support/ui-tree";

// An event tier's POSSIBLE REWARDS, as the original binds its tier list item.

const WIDE = "Tier Container/Rewards/Single Reward Wide Container";
const hidden = (at: string) => Object.fromEntries([...REWARD_HIDDEN.map((h) => h.path), REWARD.chance].map((p) => [`${at}${p}`, []]));
const item = () => build("InventoryItemListItem", { [REWARD.icon]: [raw()], [REWARD.label]: [label("0")], [REWARD.firstTime]: [], [REWARD.firstTimeLabel]: [label()], ...hidden("") });
function tier() {
  const root = build("EventTierListItem", {
    [TIER.rewardsList]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } })],
    [TIER.rewardsContent]: [],
    [`${WIDE}/InventoryItemListItem/${WIDE_ITEM.icon}`]: [raw()],
    [`${WIDE}/InventoryItemListItem/${WIDE_ITEM.label}`]: [label("0")],
    ...Object.fromEntries([...WIDE_REWARD_HIDDEN.map((h) => h.path), REWARD.chance, REWARD.gear].map((p) => [`${WIDE}/InventoryItemListItem/${p}`, []])),
  });
  return { v: view("ui_view_eventview", root, { "shared:1": item() }), root };
}
const icons = new Map([
  ["icons/coin", { bundle: "icons", pathId: 1n }],
  ["icons/wide_coin_pile", { bundle: "icons", pathId: 2n }],
  ["icons/gem", { bundle: "icons", pathId: 3n }],
]);

describe("an event tier's rewards", () => {
  test("a single reward whose item has a wide icon shows it wide in place of the list", () => {
    const { v, root } = tier();
    bindTierRewards(v, root, [{ itemId: 1n, vip: false, icon: "icons/coin", wideIcon: "icons/wide_coin_pile", count: "10,000 - 20,000", firstTime: false, chance: false }], icons, "1ST");
    expect(root.find(WIDE).active).toBe(true);
    expect(root.find(TIER.rewardsList).active).toBe(false);
    expect(root.find(`${WIDE}/InventoryItemListItem/${WIDE_ITEM.icon}`).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 2n });
    expect(root.find(`${WIDE}/InventoryItemListItem/${WIDE_ITEM.label}`).component("Text")!.text).toBe("10,000 - 20,000");
  });

  test("several rewards, or one without a wide icon: the list, one item each", () => {
    const { v, root } = tier();
    bindTierRewards(v, root, [{ itemId: 1n, vip: false, icon: "icons/gem", wideIcon: "", count: "5", firstTime: true, chance: false }], icons, "1ST");
    expect(root.find(WIDE).active).toBe(false);
    expect(root.find(TIER.rewardsList).active).toBe(true);
    expect(root.find(TIER.rewardsContent).children).toHaveLength(1);
    const two = tier();
    bindTierRewards(two.v, two.root, [
      { itemId: 1n, vip: false, icon: "icons/coin", wideIcon: "icons/wide_coin_pile", count: "1", firstTime: false, chance: false },
      { itemId: 1n, vip: false, icon: "icons/gem", wideIcon: "", count: "2", firstTime: false, chance: false },
    ], icons, "1ST");
    expect(two.root.find(WIDE).active).toBe(false);
    expect(two.root.find(TIER.rewardsContent).children).toHaveLength(2);
  });
});
