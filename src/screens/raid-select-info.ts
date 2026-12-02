// The raids' rules (ui_view_raidselectinfoview, the club adventures' INFO): a title and the rules, the rule texts one
// after the other, each on its own line. The scrim and the close button close it. Paths start below the view's root and
// were read from the v29 prefab.
import type { Screen } from "../app";
import { tappedOutside } from "../ui/hit";
import { setText, textOf, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the raids' rules popup, on pages opened with ?e2e */
    __arcaneRaidInfo?: { title: string; rules: string };
  }
}

export const RAID_INFO_VIEW = "ui_view_raidselectinfoview";
const P = "Overlay Canvas/Popup";
export const RAID_INFO = {
  scrim: "Overlay Canvas/Scrim",
  window: P,
  title: `${P}/Header Label`,
  close: `${P}/Close Button`,
  rules: `${P}/Info Label`,
} as const;

/** the rule texts the view lists, in its order (its serialized key list) */
export const RAID_RULE_KEYS = ["RAID_SUMMARY_INFO", "RAID_RULES_INFO"] as const;

/** the rules label: each rule's text followed by a line break */
export const raidRulesText = (t: (key: string) => string): string => RAID_RULE_KEYS.map((k) => `${t(k)}\n`).join("");

export function applyRaidInfoBindings(tree: UiTree, t: (key: string) => string): void {
  setText(tree.root.find(RAID_INFO.rules), raidRulesText(t));
}

export const raidInfoTexts = (tree: UiTree) => ({ title: textOf(tree.root.find(RAID_INFO.title)), rules: textOf(tree.root.find(RAID_INFO.rules)) });

export const raidSelectInfoPopup = popupView((nav: Nav): Screen => {
  const session = nav.session;
  const view = new ViewCanvas<Scene & { trees: [UiTree] }>("raid-info", "raid rules", true);
  view.run(
    async () => {
      const tree = await session.assets.prefab(RAID_INFO_VIEW);
      applyRaidInfoBindings(tree, (k) => session.loc.t(k));
      if (exposeForTests()) window.__arcaneRaidInfo = raidInfoTexts(tree);
      return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
    },
    "the raid rules",
    (e) => nav.log(e),
  );
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hitsIn(0, x, y);
      if (tappedOutside(on, root.find(RAID_INFO.scrim), root.find(RAID_INFO.window)) || on.includes(root.find(RAID_INFO.close))) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneRaidInfo;
    },
  };
});
