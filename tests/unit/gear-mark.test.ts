import { afterEach, describe, expect, test } from "vitest";
import { anyUnitCanUseGear, useBadges } from "../../src/badges/apply";
import { bindTierRewards, TIER, WIDE_ITEM, WIDE_REWARD_HIDDEN } from "../../src/screens/events-bindings";
import { bindReward, REWARD, REWARD_HIDDEN } from "../../src/screens/reward-items";
import { badgeModel } from "../support/badges";
import { build, label, other, raw, view } from "../support/ui-tree";
import { GEAR, GOLD, gamedata, heroUnit, playerWith } from "../support/unit-gamedata";

// The gear marker of an item list item: shown iff a unit of the player's can use the gear piece the item shows (every
// unequipped slot of a unit's current gear tier and what its recipe is made of), counted again on a player change.

const markers = (at: string) => Object.fromEntries([...REWARD_HIDDEN.map((h) => h.path), REWARD.chance, REWARD.gear].map((p) => [`${at}${p}`, []]));
const item = () => build("InventoryItemListItem", { [REWARD.icon]: [raw()], [REWARD.label]: [label("0")], [REWARD.firstTime]: [], [REWARD.firstTimeLabel]: [label()], ...markers("") });
const reward = (itemId: number) => ({ itemId: BigInt(itemId), icon: "", count: "1", vip: false });

async function session(equipped: boolean[] = []) {
  const unit = heroUnit({ gearTier: 1n, gearSlotEquipped: equipped });
  const player = playerWith([unit], {});
  const b = await badgeModel(player, await gamedata());
  useBadges(b.model);
  return { ...b, unit };
}

afterEach(() => useBadges(undefined));

describe("the gear marker", () => {
  test("a reward list item marks gear a unit can use, not other items; no session: none", async () => {
    const it = item();
    bindReward(it, reward(GEAR.a), new Map());
    expect(it.find(REWARD.gear).active).toBe(false);
    await session();
    expect(anyUnitCanUseGear(GEAR.a)).toBe(true);
    bindReward(it, reward(GEAR.a), new Map());
    expect(it.find(REWARD.gear).active).toBe(true);
    bindReward(it, reward(GOLD), new Map());
    expect(it.find(REWARD.gear).active).toBe(false);
  });

  test("a piece equipped is no longer usable once the player changed", async () => {
    const s = await session();
    expect(anyUnitCanUseGear(GEAR.a)).toBe(true);
    s.unit.gearSlotEquipped = [true];
    s.notify();
    expect(anyUnitCanUseGear(GEAR.a)).toBe(false);
    expect(anyUnitCanUseGear(GEAR.b)).toBe(true);
  });

  test("an event tier's rewards: listed and lone wide items", async () => {
    await session();
    const WIDE = "Tier Container/Rewards/Single Reward Wide Container";
    const tier = () => {
      const root = build("EventTierListItem", {
        [TIER.rewardsList]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } })],
        [TIER.rewardsContent]: [],
        [`${WIDE}/InventoryItemListItem/${WIDE_ITEM.icon}`]: [raw()],
        [`${WIDE}/InventoryItemListItem/${WIDE_ITEM.label}`]: [label("0")],
        ...Object.fromEntries([...WIDE_REWARD_HIDDEN.map((h) => h.path), REWARD.chance, REWARD.gear].map((p) => [`${WIDE}/InventoryItemListItem/${p}`, []])),
      });
      return { v: view("ui_view_eventview", root, { "shared:1": item() }), root };
    };
    const r = (itemId: number, wideIcon = "") => ({ itemId: BigInt(itemId), vip: false, icon: "i", wideIcon, count: "1", firstTime: false, chance: false });
    const list = tier();
    bindTierRewards(list.v, list.root, [r(GEAR.a), r(GOLD)], new Map(), "1ST");
    expect(list.root.find(TIER.rewardsContent).children.map((c) => c.find(REWARD.gear).active)).toEqual([true, false]);
    const wide = tier();
    bindTierRewards(wide.v, wide.root, [r(GEAR.a, "w")], new Map(), "1ST");
    expect(wide.root.find(`${WIDE}/InventoryItemListItem/${REWARD.gear}`).active).toBe(true);
  });
});
