// A chest's possible contents (ui_view_loottableinfopopupview): its title, a row per item it may hold (icon, name, the
// count or count range, how many the player owns, CHANCE unless the item is guaranteed, VIP for a VIP-only item), the
// chest's own picture when it has one, or a war place's chest. A tap on an item opens its details; the scrim and the
// close button close it. Paths start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { ItemCountRange, Player } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, locateIcons, showTexture } from "./bind";
import { EXCHANGE_TABLES, ownedText } from "./exchange-data";
import { bindItemIcon } from "./item-icon";
import { popupView, type Nav } from "./nav";
import { rewardDetailsTaps } from "./reward-details";
import { markReward, rangeText } from "./reward-items";
import { plainText } from "./squad-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the chest contents popup, on pages opened with ?e2e */
    __arcaneLootInfo?: ReturnType<typeof lootInfoTexts>;
  }
}

export const LOOT_INFO_VIEW = "ui_view_loottableinfopopupview";
const O = "Overlay Canvas";
const M = `${O}/Main Container`;
const W = `${M}/Non Layout Elements/Resizing Window Root`;
const I = `${M}/Info Container`;
export const LOOT_INFO = {
  scrim: `${O}/Scrim`,
  window: M,
  close: `${W}/Close Button`,
  title: `${W}/Title`,
  drops: `${M}/Chance Items Scroll Canvas`,
  list: `${M}/Chance Items Scroll Canvas/Chance Items Scroll Rect`,
  content: `${M}/Chance Items Scroll Canvas/Chance Items Scroll Rect/Viewport/Content`,
  ranks: [`${I}/Image_1st_Rank`, `${I}/Image_2nd_Rank`, `${I}/Image_3rd_Rank`],
  image: `${I}/Custom Chest`,
} as const;
/** below each item row */
export const LOOT_ROW = {
  icon: "Image/InventoryItemIconWidget",
  vip: "Image/VipIcon",
  name: "Item Name",
  quantity: "Quantity Fitter",
  count: "Quantity Fitter/Quantity",
  owned: "Owned Fitter",
  ownedCount: "Owned Fitter/Owned",
  chance: "ChanceIcon",
} as const;

/**
 * What the popup shows: the chest's title and its possible items; `image` the chest's own picture ("<bundle>/<asset>"),
 * `rank` a war place's chest (1, 2, 3: that place's chest picture).
 */
export interface LootInfo {
  title: string;
  items: readonly ItemCountRange[];
  image?: string;
  rank?: number;
}

/** A war place's chest title: "1ST PLACE REWARD FOR <tier>" (the place, then the header, then the tier's name). */
export function warChestTitle(rank: number, tierNameKey: string, loc: Pick<Loc, "t">): string {
  const place = rank === 1 ? "CLUB_WAR_REWARD_TIER_1ST_PLACE" : rank === 2 ? "CLUB_WAR_REWARD_TIER_2ND_PLACE" : "CLUB_WAR_REWARD_TIER_3RD_PLACE";
  return `${loc.t(place)}${loc.t("CLUB_WAR_REWARD_TIER_CHEST_INFO_HEADER")}${loc.t(tierNameKey)}`;
}

/**
 * The window makes room for its title as the view does when it is given its data: the popup root moves up by half the
 * title's height, the window inside it down by as much and shorter by the whole height.
 */
function fitTitle(root: UiNode): void {
  const field = (f: string) => refNode(root, root, `_serializedFields.${f}`);
  const [popup, window, title] = [field("PopupRoot"), field("ResizingWindowRoot"), field("TitleLabel")];
  const h = title?.rect?.sizeDelta.y;
  if (!popup?.rect || !window?.rect || h === undefined) return;
  popup.rect = { ...popup.rect, anchoredPosition: { x: popup.rect.anchoredPosition.x, y: popup.rect.anchoredPosition.y + h / 2 } };
  window.rect = {
    ...window.rect,
    anchoredPosition: { x: window.rect.anchoredPosition.x, y: window.rect.anchoredPosition.y - h / 2 },
    sizeDelta: { x: window.rect.sizeDelta.x, y: window.rect.sizeDelta.y - h },
  };
}

export function applyLootInfoBindings(view: UiTree, info: LootInfo, player: Player, gd: Gamedata, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(LOOT_INFO.title), plainText(info.title));
  fitTitle(root);
  setActive(root.find(LOOT_INFO.drops), info.items.length > 0);
  // a war place's chest: 1st, 2nd, any other place the 3rd's picture
  if (info.rank !== undefined) setActive(root.find(LOOT_INFO.ranks[info.rank === 1 ? 0 : info.rank === 2 ? 1 : 2]), true);
  const image = root.find(LOOT_INFO.image);
  setActive(image, !!info.image);
  if (info.image) showTexture(image, icons.get(info.image));
  const proto = listItemIn(view, LOOT_INFO.list);
  const items = gd.byId("inventoryItem");
  root.find(LOOT_INFO.content).children = info.items.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    const def = items.get(Number(r.itemId));
    bindItemIcon(row.find(LOOT_ROW.icon), String(def?.icon ?? ""), icons);
    setText(row.find(LOOT_ROW.name), plainText(loc.t(String(def?.nameKey ?? ""))));
    setText(row.find(LOOT_ROW.count), rangeText(r.countMin, r.countMax));
    setActive(row.find(LOOT_ROW.chance), !r.guaranteed);
    setActive(row.find(LOOT_ROW.vip), r.vipExclusive);
    setText(row.find(LOOT_ROW.ownedCount), ownedText(Number(r.itemId), player, gd, loc).text);
    // a row without a count (both ends 0) shows neither its count nor what the player owns
    const counted = r.countMin !== 0 || r.countMax !== 0;
    setActive(row.find(LOOT_ROW.owned), counted);
    setActive(row.find(LOOT_ROW.quantity), counted);
    markReward(row, { itemId: r.itemId, vip: r.vipExclusive });
    return row;
  });
}

export const lootInfoTexts = (view: UiTree) => {
  const root = view.root;
  const rows = root.find(LOOT_INFO.content).children;
  return {
    title: textOf(root.find(LOOT_INFO.title)),
    names: rows.map((r) => textOf(r.find(LOOT_ROW.name))),
    counts: rows.map((r) => textOf(r.find(LOOT_ROW.count))),
    owned: rows.map((r) => textOf(r.find(LOOT_ROW.ownedCount))),
    chance: rows.map((r) => r.find(LOOT_ROW.chance).active),
    image: root.find(LOOT_INFO.image).active,
    rank: LOOT_INFO.ranks.findIndex((p) => root.find(p).active) + 1,
  };
};

/** the icons a popup needs: its items' and the chest's own picture */
const iconsOf = (info: LootInfo, gd: Gamedata): string[] => [
  ...info.items.map((r) => String(gd.byId("inventoryItem").get(Number(r.itemId))?.icon ?? "")),
  ...(info.image ? [info.image] : []),
];

export const lootTableInfoPopup = (info: LootInfo) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("loot-info", "chest contents", true);
    view.run(
      async () => {
        const [tree, gd, player] = await Promise.all([session.assets.prefab(LOOT_INFO_VIEW), session.gamedata(...EXCHANGE_TABLES), session.player()]);
        const icons = await locateIcons(session.assets, iconsOf(info, gd).filter((n) => n.includes("/")));
        applyLootInfoBindings(tree, info, player, gd, session.loc, icons);
        if (exposeForTests()) window.__arcaneLootInfo = lootInfoTexts(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the chest contents",
      (e) => nav.log(e),
    );
    const stopDetails = rewardDetailsTaps(nav, view);
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (tappedOutside(on, root.find(LOOT_INFO.scrim), root.find(LOOT_INFO.window)) || on.includes(root.find(LOOT_INFO.close))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        stopDetails();
        view.dispose();
        delete window.__arcaneLootInfo;
      },
    };
  });
