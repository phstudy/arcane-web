// A raid boss's aura (ui_view_raiddetailsaurapopupview), opened by the aura icon on the boss's card in a
// non-sequential raid's summary: the raid info of that boss (gamedata raidConstants' raid info, by its boss) gives the
// aura's title and description, its icon in the effect widget, and its recommended units, one portrait each in the
// horizontal list (it scrolls); a portrait opens that unit's details. The scrim and the close button close it. Paths
// start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Loc } from "../content/loc";
import { tappedOutside, within } from "../ui/hit";
import { HorizontalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons, showTexture } from "./bind";
import { popupView, type Nav } from "./nav";
import { plainText } from "./squad-bindings";
import { unitDetailsScreen } from "./unit-details";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { fetchMissingImages } from "./view-parts";

declare global {
  interface Window {
    /** the raid aura popup, on pages opened with ?e2e */
    __arcaneRaidAura?: ReturnType<typeof raidAuraTexts>;
  }
}

export const RAID_AURA_VIEW = "ui_view_raiddetailsaurapopupview";
const P = "Overlay Canvas/Panel";
const LIST = `${P}/BottomPanel/ScrollViewCanvas/Scroll View`;
export const RAID_AURA = {
  scrim: "Overlay Canvas/Scrim",
  panel: P,
  close: `${P}/TopPanel/CloseButton`,
  name: `${P}/Aura/name`,
  desc: `${P}/Aura/Desc`,
  icon: `${P}/Aura/ImportantEffectWidget/icon`,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  item: `${LIST}/Viewport/Content/RecommendedUnitListitem`,
} as const;
/** below a recommended unit's list item */
const ITEM_ICON = "Unit Icon";

/** a raid boss's aura as the raid info gives it */
export interface RaidAura {
  boss: bigint;
  titleKey: string;
  descKey: string;
  icon: string;
  /** the recommended units' definition ids, in the list's order */
  units: bigint[];
}

/** the raid info of boss `boss` (gamedata raidConstants' raid info), null: the raid info names no such boss */
export function raidAuraOf(raidConstants: Record<string, unknown> | undefined, boss: bigint): RaidAura | null {
  const rows = (raidConstants?.raidInfo ?? []) as { boss?: number | string; title?: string; description?: string; iconPath?: string; recommendedUnitList?: (number | string)[] }[];
  const r = rows.find((x) => x.boss !== undefined && BigInt(x.boss) === boss);
  if (!r) return null;
  return { boss, titleKey: r.title ?? "", descKey: r.description ?? "", icon: r.iconPath ?? "", units: (r.recommendedUnitList ?? []).map((u) => BigInt(u)) };
}

/** a recommended unit: its definition id and its portrait */
export interface RecommendedUnit {
  id: bigint;
  portrait: string;
}

/**
 * Binds the popup: the aura's title and description, its icon in the effect widget, one list item per recommended unit
 * (the list's template cloned, its portrait shown). Returns the items, in the units' order.
 */
export function applyRaidAuraBindings(view: UiTree, aura: RaidAura, units: readonly RecommendedUnit[], loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): UiNode[] {
  const root = view.root;
  setText(root.find(RAID_AURA.name), plainText(loc.t(aura.titleKey)));
  setText(root.find(RAID_AURA.desc), plainText(loc.t(aura.descKey)));
  showTexture(root.find(RAID_AURA.icon), icons.get(aura.icon));
  const content = root.find(RAID_AURA.content);
  const proto = root.find(RAID_AURA.item);
  const items = units.map((u) => {
    const item = proto.clone();
    setActive(item, true);
    showTexture(item.find(ITEM_ICON), icons.get(u.portrait));
    return item;
  });
  content.children = [...content.children.filter((c) => c !== proto), ...items];
  return items;
}

export const raidAuraTexts = (view: UiTree) => ({
  name: textOf(view.root.find(RAID_AURA.name)),
  desc: textOf(view.root.find(RAID_AURA.desc)),
  units: view.root.find(RAID_AURA.content).children.filter((c) => c.active).length,
});

type AuraScene = Scene & { trees: [UiTree]; items: UiNode[] };

/** the popup of `aura`; `units`: its recommended units' portraits (the units the gamedata knows) */
export const raidAuraPopup = (aura: RaidAura, units: readonly RecommendedUnit[]) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<AuraScene>("raid-aura", "raid aura", true);
    let scroll: HorizontalScroll | null = null;
    view.run(
      async () => {
        const tree = await session.assets.prefab(RAID_AURA_VIEW);
        const icons = await locateIcons(session.assets, [aura.icon, ...units.map((u) => u.portrait)]);
        const items = applyRaidAuraBindings(tree, aura, units, session.loc, icons);
        scroll = new HorizontalScroll(tree.root.find(RAID_AURA.viewport), tree.root.find(RAID_AURA.content));
        if (exposeForTests()) window.__arcaneRaidAura = raidAuraTexts(tree);
        const scene: AuraScene = { trees: [tree], images: await sceneImages(session.assets, [tree]), items };
        await fetchMissingImages(session.assets, scene, scene.trees);
        return scene;
      },
      "the raid aura",
      (e) => nav.log(e),
    );
    view.afterDraw = (laid) => scroll?.measure(laid[0]!);
    view.onPointer({
      drag: (_dy, dx) => scroll?.byPixels(-dx) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (tappedOutside(on, root.find(RAID_AURA.scrim), root.find(RAID_AURA.panel)) || on.includes(root.find(RAID_AURA.close))) return nav.back();
        // a recommended unit: its details
        const i = scene.items.findIndex((item) => within(item, on));
        if (i >= 0) nav.push((n) => unitDetailsScreen(n, [units[i]!.id], 0));
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneRaidAura;
      },
    };
  });
