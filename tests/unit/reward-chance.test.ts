import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { ItemCountRangeSchema, ItemCountSchema } from "../../src/gen/serverproto_pb";
import { previewRewards } from "../../src/screens/rewards-preview";
import { bindReward, REWARD, REWARD_HIDDEN, rewardsOfCounts } from "../../src/screens/reward-items";
import { build, image, label } from "../support/ui-tree";

const source: GamedataSource = { tables: async () => ({ inventoryItem: [{ id: 1, icon: "a/b" }, { id: 2, icon: "c/d" }] }) };
const gamedata = () => Gamedata.load(source, new Loc(new Map()), ["inventoryItem"]);

test("a loot entry not guaranteed is marked as a chance drop where the list item is bound from the entry; granted items never", async () => {
  const gd = await gamedata();
  const counts = [create(ItemCountSchema, { itemId: 1n, count: 5n, guaranteed: true }), create(ItemCountSchema, { itemId: 2n, count: 1n })];
  expect(rewardsOfCounts(counts, gd, true).map((r) => r.chance)).toEqual([false, true]);
  expect(rewardsOfCounts(counts, gd).map((r) => r.chance)).toEqual([undefined, undefined]); // a list bound from granted items
  const ranges = [create(ItemCountRangeSchema, { itemId: 2n, countMin: 1, countMax: 2, vipExclusive: true })];
  expect(previewRewards(ranges, gd)).toMatchObject([{ chance: true, vip: true, count: "1 - 2" }]);

  const item = () => build("InventoryItemListItem", { "InventoryItemIconWidget/Icon": [image()], Label: [label()], "Exclusive Container": [], [REWARD.vip]: [image()], [REWARD.chance]: [image()], ...Object.fromEntries(REWARD_HIDDEN.map((h) => [h.path, [image()]])) });
  const chance = item();
  bindReward(chance, { itemId: 2n, icon: "c/d", count: "1", vip: false, chance: true }, new Map());
  expect(chance.find(REWARD.chance).active).toBe(true);
  const sure = item();
  bindReward(sure, { itemId: 1n, icon: "a/b", count: "5", vip: false }, new Map());
  expect(sure.find(REWARD.chance).active).toBe(false);
});
