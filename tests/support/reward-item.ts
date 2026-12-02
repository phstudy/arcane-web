// A synthetic inventory item list item (the reward lists' item) and a scroll rect naming it.
import { REWARD } from "../../src/screens/reward-items";
import { build, image, label, other, raw } from "./ui-tree";

export const rewardItem = () =>
  build("InventoryItemListItem", {
    [REWARD.icon]: [raw()],
    [REWARD.label]: [label("000 - 000")],
    [REWARD.firstTime]: [image()],
    [REWARD.firstTimeLabel]: [label()],
    "Alert Background": [image()],
    CanUseGearIndicator: [image()],
    "Chance Icon": [image()],
    [REWARD.vip]: [image()],
    "Boost Icon": [image()],
    "InventoryItemIconWidget/Overlay 1": [image()],
    "InventoryItemIconWidget/Overlay 2": [image()],
  });

/** a scroll rect whose list item is the prefab under `key` */
export const scrollOf = (key: string) => [other("WrappedScrollRect", { prefabRefs: { _listItem: key } })];
