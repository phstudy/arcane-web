import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { InventoryDeltaSchema } from "../../src/gen/serverproto_pb";
import { applyInstantRewards, INSTANT_REWARDS, instantRewards, instantRewardsTap, instantRewardsTexts } from "../../src/screens/instant-battle-rewards";
import { textOf } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["INSTANT_BATTLE_REWARDS_REBATTLE_MULTI", "BATTLE x{0}"]]));
const gamedata = () =>
  Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 13, icon: "icons/gold" }, { id: 21, icon: "icons/club" }, { id: 9, icon: "icons/energy" }] }) }, loc, ["inventoryItem"]);

const popup = () => {
  const item = build("InventoryItemListItem", { "InventoryItemIconWidget/Icon": [raw()], Label: [label()], "Exclusive Container": [], "Vip Exclusive": [], "Alert Background": [], CanUseGearIndicator: [], "Chance Icon": [], "Boost Icon": [], "InventoryItemIconWidget/Overlay 1": [], "InventoryItemIconWidget/Overlay 2": [] });
  return view(
    "ui_view_instantbattlerewardsview",
    build("InstantBattleRewardsView", {
      [INSTANT_REWARDS.scrim]: [image()],
      [INSTANT_REWARDS.rebattle]: [image()],
      [INSTANT_REWARDS.rebattleMulti]: [image()],
      [INSTANT_REWARDS.rebattleMultiText]: [label()],
      [INSTANT_REWARDS.done]: [image()],
      [INSTANT_REWARDS.list]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } })],
      [`${INSTANT_REWARDS.list}/Viewport/Content`]: [],
      "Overlay Canvas/BG": [image()],
      "Overlay Canvas/Image": [image()],
      "Overlay Canvas/border": [image()],
      "Overlay Canvas/banner": [image()],
    }),
    { "shared:1": item },
  );
};

describe("instant battle rewards popup", () => {
  test("lists the items granted (a count above zero, or a club item), not the cost spent", async () => {
    const gd = await gamedata();
    const delta = create(InventoryDeltaSchema, { items: [{ id: 13n, count: 150n }, { id: 9n, count: -6n }, { id: 21n, count: 0n, clubExclusive: true }] });
    expect(instantRewards(delta, gd).map((r) => [r.itemId, r.count])).toEqual([
      [13n, "150"],
      [21n, "0"],
    ]);
  });

  test("binds the rewards; the rebattle buttons only with battles left (the multi one needs its count)", async () => {
    const gd = await gamedata();
    const v = popup();
    applyInstantRewards(v, instantRewards(create(InventoryDeltaSchema, { items: [{ id: 13n, count: 150n }] }), gd), 0, new Map(), loc);
    expect(instantRewardsTexts(v)).toEqual({ rewards: ["150"], rebattle: false });
    expect(v.root.find(INSTANT_REWARDS.rebattleMulti).active).toBe(false);
    applyInstantRewards(v, [], 3, new Map(), loc);
    expect([v.root.find(INSTANT_REWARDS.rebattle).active, v.root.find(INSTANT_REWARDS.rebattleMulti).active]).toEqual([true, false]);
    applyInstantRewards(v, [], 5, new Map(), loc);
    expect(v.root.find(INSTANT_REWARDS.rebattleMulti).active).toBe(true);
    expect(textOf(v.root.find(INSTANT_REWARDS.rebattleMultiText))).toBe("BATTLE x5");
  });

  test("CONTINUE and a tap outside the panel close it; the panel does not", () => {
    const v = popup();
    expect(instantRewardsTap(v, [v.root.find(INSTANT_REWARDS.done)])).toBe("close");
    expect(instantRewardsTap(v, [v.root.find(INSTANT_REWARDS.scrim), v.root])).toBe("close");
    expect(instantRewardsTap(v, [v.root.find("Overlay Canvas/BG"), v.root.find(INSTANT_REWARDS.scrim), v.root])).toBeNull();
  });
});
