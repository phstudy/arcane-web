// The bonus loot details (ui_view_bonuslootdetailspopupview, a campaign map's or the club expedition's bonus loot info
// button): a row per bonus loot running there, its title and description. The scrim and the close button close it.
// Paths start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Loc } from "../content/loc";
import type { BonusLootData } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { listItemIn } from "./bind";
import { popupView, type Nav } from "./nav";
import { plainText } from "./squad-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the bonus loot details popup, on pages opened with ?e2e */
    __arcaneBonusLoot?: ReturnType<typeof bonusLootTexts>;
  }
}

export const BONUS_LOOT_VIEW = "ui_view_bonuslootdetailspopupview";
const BG = "Overlay Canvas/BG";
export const BONUS_LOOT = {
  scrim: "Overlay Canvas/Scrim",
  window: BG,
  close: `${BG}/Close Button`,
  list: `${BG}/Scroll View Canvas/Scroll View`,
  content: `${BG}/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each row */
export const BONUS_LOOT_ROW = { title: "Container/Title Label", description: "Container/Description Label" } as const;

/**
 * Whether a bonus loot info button shows: the bonus loot feature unlocked and the latest of the bonuses' ends still
 * ahead (`now` in epoch seconds).
 */
export function bonusLootShown(bonuses: readonly Pick<BonusLootData, "expireTimestamp">[], unlocked: boolean, now: number): boolean {
  const end = bonuses.reduce((m, b) => Math.max(m, Number(b.expireTimestamp)), 0);
  return unlocked && now < end;
}

export function applyBonusLootBindings(view: UiTree, bonuses: readonly BonusLootData[], loc: Pick<Loc, "t">): void {
  const proto = listItemIn(view, BONUS_LOOT.list);
  view.root.find(BONUS_LOOT.content).children = bonuses.map((b) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(BONUS_LOOT_ROW.title), plainText(loc.t(b.titleLocKey)));
    setText(row.find(BONUS_LOOT_ROW.description), plainText(loc.t(b.descriptionLocKey)));
    return row;
  });
}

export const bonusLootTexts = (view: UiTree) =>
  view.root.find(BONUS_LOOT.content).children.map((r) => ({ title: textOf(r.find(BONUS_LOOT_ROW.title)), description: textOf(r.find(BONUS_LOOT_ROW.description)) }));

export const bonusLootDetailsPopup = (bonuses: readonly BonusLootData[]) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("bonus-loot", "bonus loot details", true);
    view.run(
      async () => {
        const tree = await session.assets.prefab(BONUS_LOOT_VIEW);
        applyBonusLootBindings(tree, bonuses, session.loc);
        if (exposeForTests()) window.__arcaneBonusLoot = bonusLootTexts(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the bonus loot details",
      (e) => nav.log(e),
    );
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (tappedOutside(on, root.find(BONUS_LOOT.scrim), root.find(BONUS_LOOT.window)) || on.includes(root.find(BONUS_LOOT.close))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneBonusLoot;
      },
    };
  });
