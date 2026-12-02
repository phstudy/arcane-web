// Reward lists: an inventory item list item (the item's icon, its count, the first-time and VIP-only markers) per
// reward, as every view that lists rewards binds them (node previews, battle results, inbox attachments, quest rewards).
// Paths start below the list item prefab's root and were read from the v29 prefab.
import type { Gamedata } from "../content/gamedata";
import { create } from "@bufbuild/protobuf";
import { InventoryItemSchema, type InventoryItem, type ItemCount } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, showTexture, type Hidden } from "./bind";
import { abbreviated } from "../ui/number-format";
import { anyUnitCanUseGear } from "../badges/apply";

/** below each reward item */
export const REWARD = {
  icon: "InventoryItemIconWidget/Icon",
  label: "Label",
  /** the banner over a first-time drop */
  firstTime: "Exclusive Container",
  firstTimeLabel: "Exclusive Container/Exclusive Label",
  /** the marker of a reward only VIP players get */
  vip: "Vip Exclusive",
  /** the marker of a drop that is not guaranteed (a listed loot entry's "guaranteed" off) */
  chance: "Chance Icon",
  /** the marker of a gear piece a unit of the player's can use (set with the item, as every item list item does) */
  gear: "CanUseGearIndicator",
} as const;
export const REWARD_HIDDEN: readonly Hidden[] = [
  { path: "Alert Background", why: "the alert (\"CONVERTED\") marks items converted on grant, not a preview" },
  { path: REWARD.gear, why: "set per reward where the list item is bound with its item (showGearMark)" },
  { path: REWARD.vip, why: "set per reward where the list knows it (rewardItems); a preview without it shows none" },
  { path: "Boost Icon", why: "loot boosts need the bonus loot schedule" },
  { path: "InventoryItemIconWidget/Overlay 1", why: "the icon widget's overlays are set per item kind at run time; empty they draw white" },
  { path: "InventoryItemIconWidget/Overlay 2", why: "the icon widget's overlays are set per item kind at run time; empty they draw white" },
];

export interface Reward {
  itemId: bigint;
  /** gamedata icon of the item ("<bundle>/<asset>") */
  icon: string;
  /** as the list shows it: "5,000" */
  count: string;
  /** a reward only VIP players get (the list marks it) */
  vip: boolean;
  /** a drop that may not come (a loot entry not guaranteed): the list marks it, where the list item is bound from a
   *  loot entry (a payout table, a preview); granted items never are */
  chance?: boolean;
}

/**
 * Rewards as a list shows them, from the server's items: an item gamedata does not know is left out (the original
 * drops it too).
 */
export function rewardsOf(items: readonly InventoryItem[], gd: Gamedata): Reward[] {
  const known = gd.byId("inventoryItem");
  return items.flatMap((i) => {
    const row = known.get(Number(i.id));
    return row ? [{ itemId: i.id, icon: String(row.icon ?? ""), count: abbreviated(i.count), vip: i.vipExclusive }] : [];
  });
}

/**
 * Rewards given as item counts (a payout table, a band's rewards), as rewardsOf shows them; `chance`: the list item is
 * bound from the loot entry itself, so an entry not guaranteed is marked as a chance drop (the rank reward lists).
 */
export const rewardsOfCounts = (list: readonly ItemCount[], gd: Gamedata, chance = false): Reward[] =>
  list.flatMap((i) => rewardsOf([create(InventoryItemSchema, { id: i.itemId, count: i.count, vipExclusive: i.vipExclusive })], gd).map((r) => (chance ? { ...r, chance: !i.guaranteed } : r)));

/** the reward each bound reward list item shows (a tap on it opens the item's details: reward-details.ts) */
const shown = new WeakMap<UiNode, Pick<Reward, "itemId" | "vip">>();

/** Marks `item` as a list item showing reward `r` (bindReward does; a screen binding its own item rows calls it). */
export function markReward(item: UiNode, r: Pick<Reward, "itemId" | "vip">): void {
  shown.set(item, { itemId: r.itemId, vip: r.vip });
}

/** The reward shown by the list item among `path` (a tapped graphic and its ancestors), if any. */
export function rewardIn(path: readonly UiNode[]): Pick<Reward, "itemId" | "vip"> | undefined {
  for (const n of path) {
    const r = shown.get(n);
    if (r) return r;
  }
  return undefined;
}

/** Fills one reward list item. */
export function bindReward(item: UiNode, r: Reward, icons: ReadonlyMap<string, ImageRef>): void {
  markReward(item, r);
  setActive(item, true);
  hide(item, REWARD_HIDDEN);
  showTexture(item.find(REWARD.icon), icons.get(r.icon));
  setText(item.find(REWARD.label), r.count);
  setActive(item.find(REWARD.firstTime), false);
  setActive(item.find(REWARD.vip), r.vip);
  setActive(item.find(REWARD.chance), r.chance === true);
  showGearMark(item, r.itemId);
}

/** Shows the gear marker of an item list item bound with item `itemId` iff a unit of the player's can use it. */
export function showGearMark(item: UiNode, itemId: number | bigint): void {
  setActive(item.find(REWARD.gear), anyUnitCanUseGear(itemId));
}

/** Fills the scroll view at `scrollView` (a path under the view's root) with one copy of its list item per reward. */
export function bindRewardList(view: UiTree, scrollView: string, rewards: readonly Reward[], icons: ReadonlyMap<string, ImageRef>): void {
  const proto = listItemOf(view, scrollView);
  view.root.find(`${scrollView}/Viewport/Content`).children = rewards.map((r) => {
    const item = proto.clone();
    bindReward(item, r, icons);
    return item;
  });
}

/** The counts a bound reward list shows, in order (tests, end-to-end hooks). */
export function rewardTexts(view: UiTree, scrollView: string): string[] {
  return view.root.find(`${scrollView}/Viewport/Content`).children.map((i) => textOf(i.find(REWARD.label)));
}

/** A count range as reward lists show it: "5", or "5 - 10" (grouped). */
export const rangeText = (lo: number | bigint, hi: number | bigint): string =>
  BigInt(lo) === BigInt(hi) ? abbreviated(BigInt(hi)) : `${abbreviated(BigInt(lo))} - ${abbreviated(BigInt(hi))}`;

/** The rewards' icons, to locate before binding. */
export const rewardIcons = (rewards: readonly Reward[]): string[] => rewards.map((r) => r.icon);
