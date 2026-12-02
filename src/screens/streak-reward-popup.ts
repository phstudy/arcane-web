// The streak reward popup (ui_view_streakrewardpopupview), shown over the streak calendar after CLAIM took a reward:
// the reward's first item (its icon and "X<count>"), the day it was for, the streak reached and the come-back line.
// CONTINUE or a tap on the scrim closes it. Paths start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Granted } from "./reward-claims";
import { tappedCloseHandler, within } from "../ui/hit";
import { setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { locateIcons, showTexture } from "./bind";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the streak reward popup, on pages opened with ?e2e */
    __arcaneStreakReward?: { header: string; description: string; count: string; day: string; icon: boolean };
  }
}

export const STREAK_REWARD_VIEW = "ui_view_streakrewardpopupview";
const O = "Overlay Canvas";
export const STREAK_REWARD = {
  scrim: `${O}/Scrim`,
  window: `${O}/BG`,
  header: `${O}/StreakHeader/Label`,
  description: `${O}/StreakDescription/Label`,
  item: `${O}/Daily Login Item`,
  image: `${O}/Daily Login Item/Image`,
  count: `${O}/Daily Login Item/Reward Count`,
  day: `${O}/Daily Login Item/Day Label`,
  continue: `${O}/Continue Button`,
} as const;

/** What the popup shows: the reward's first item and the reward's place in the streak (0: the first day). */
export interface StreakReward {
  item: Granted | undefined;
  icon: string;
  index: number;
}

/** Binds the popup: the item's icon and count, the day (index + 1) in the day label and the header, the description. */
export function applyStreakRewardBindings(tree: UiTree, r: StreakReward, icons: ReadonlyMap<string, ImageRef>, t: (key: string, ...args: (string | number)[]) => string): void {
  const root = tree.root;
  const day = r.index + 1;
  showTexture(root.find(STREAK_REWARD.image), r.item ? icons.get(r.icon) : undefined);
  setText(root.find(STREAK_REWARD.count), r.item ? `X${r.item.count}` : "");
  setText(root.find(STREAK_REWARD.day), t("STREAK_REWARD_DAY", day));
  setText(root.find(STREAK_REWARD.header), t("STREAK_CALENDAR_REWARD_TITLE", day));
  setText(root.find(STREAK_REWARD.description), t("STREAK_CALENDAR_REWARD_DESC"));
}

export const streakRewardPopup = (r: StreakReward) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("streak-reward", "streak reward", true);
    view.run(
      async () => {
        const tree = await session.assets.prefab(STREAK_REWARD_VIEW);
        const icons = await locateIcons(session.assets, r.icon ? [r.icon] : []);
        applyStreakRewardBindings(tree, r, icons, (k, ...a) => session.loc.t(k, ...a.map(String)));
        if (exposeForTests()) {
          const root = tree.root;
          window.__arcaneStreakReward = {
            header: textOf(root.find(STREAK_REWARD.header)),
            description: textOf(root.find(STREAK_REWARD.description)),
            count: textOf(root.find(STREAK_REWARD.count)),
            day: textOf(root.find(STREAK_REWARD.day)),
            icon: root.find(STREAK_REWARD.image).active,
          };
        }
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the streak reward",
      (e) => nav.log(e),
    );
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (within(root.find(STREAK_REWARD.continue), on) || tappedCloseHandler(scene.trees[0], on)) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneStreakReward;
      },
    };
  });
