// What a purchase turned into other items (ui_view_itemconversionpopupview): the items as bought in the left column, what
// each became in the right one (a unit's tokens past its last star become the token shop's currency), each with its
// count; a tap on an item opens its details; CLOSE and the scrim close it. Paths start below the view's root and were
// read from the v29 prefab.
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { InventoryItemConversion } from "../gen/serverproto_pb";
import type { Conversion } from "./pack-deal";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { abbreviated } from "../ui/number-format";
import { listItemIn, locateIcons } from "./bind";
import { bindItemIcon } from "./item-icon";
import { popupView, type Nav } from "./nav";
import { rewardDetailsTaps } from "./reward-details";
import { markReward } from "./reward-items";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the item conversion popup, on pages opened with ?e2e */
    __arcaneConversion?: ReturnType<typeof conversionTexts>;
  }
}

export const CONVERSION_VIEW = "ui_view_itemconversionpopupview";
const B = "Overlay Canvas/Popup/BG";
export const CONVERSION = {
  scrim: "Overlay Canvas/Scrim",
  title: `${B}/Title`,
  from: `${B}/Left Column Canvas/Scroll View`,
  to: `${B}/Right Column Canvas/Scroll View`,
  close: `${B}/StandardButton`,
} as const;
/** below each item of a column (an inventory item list item) */
const ITEM = { icon: "InventoryItemIconWidget", label: "Label" } as const;

/** a delta's conversions as the popup takes them */
export const conversionsOf = (list: readonly InventoryItemConversion[]): Conversion[] =>
  list.map((c) => ({ from: { itemId: c.from?.id ?? 0n, count: c.from?.count ?? 0n }, to: { itemId: c.to?.id ?? 0n, count: c.to?.count ?? 0n } }));

/** one side of each conversion: the item and its count (as a positive number) */
const sides = (list: readonly Conversion[], side: "from" | "to") => list.map((c) => ({ itemId: c[side].itemId, count: c[side].count < 0n ? -c[side].count : c[side].count }));

export function applyConversionBindings(view: UiTree, conversions: readonly Conversion[], gd: Gamedata, icons: ReadonlyMap<string, ImageRef>): void {
  const items = gd.byId("inventoryItem");
  for (const [path, side] of [[CONVERSION.from, "from"], [CONVERSION.to, "to"]] as const) {
    const proto = listItemIn(view, path);
    view.root.find(`${path}/Viewport/Content`).children = sides(conversions, side).map((s) => {
      const item = proto.clone();
      setActive(item, true);
      bindItemIcon(item.find(ITEM.icon), String(items.get(Number(s.itemId))?.icon ?? ""), icons);
      setText(item.find(ITEM.label), abbreviated(s.count));
      markReward(item, { itemId: s.itemId, vip: false });
      return item;
    });
  }
}

export const conversionTexts = (view: UiTree) => {
  const col = (p: string) => view.root.find(`${p}/Viewport/Content`).children.map((i) => textOf(i.find(ITEM.label)));
  return { title: textOf(view.root.find(CONVERSION.title)), from: col(CONVERSION.from), to: col(CONVERSION.to) };
};

/** the icons the popup needs: both sides' items' */
export const conversionIcons = (conversions: readonly Conversion[], gd: Gamedata): string[] =>
  [...sides(conversions, "from"), ...sides(conversions, "to")].map((s) => String(gd.byId("inventoryItem").get(Number(s.itemId))?.icon ?? "")).filter((n) => n.includes("/"));

export const itemConversionPopup = (conversions: readonly Conversion[]) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("item-conversion", "items converted", true);
    view.run(
      async () => {
        const [tree, gd] = await Promise.all([session.assets.prefab(CONVERSION_VIEW), session.gamedata("inventoryItem")]);
        applyConversionBindings(tree, conversions, gd, await locateIcons(session.assets, conversionIcons(conversions, gd)));
        if (exposeForTests()) window.__arcaneConversion = conversionTexts(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the items converted",
      (e) => nav.log(e),
    );
    const stopDetails = rewardDetailsTaps(nav, view);
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        // its close handlers: the scrim (a tap outside the popup lands on it alone) and CLOSE
        if (on.includes(root.find(CONVERSION.close)) || tappedOutside(on, root.find(CONVERSION.scrim), root.find(B))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        stopDetails();
        view.dispose();
        delete window.__arcaneConversion;
      },
    };
  });
