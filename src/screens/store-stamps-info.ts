// The stamps' how-to popup (ui_view_stampsinfoview), the stamp card's "i": its pages (the terms, how stamps work,
// what they reward) one at a time with a pip each, the arrows to the page before or after (each shown when there is
// one). It turns to the next page by itself after the served wait (stamps' waitBeforeAutoslide) until the last page,
// and no more once an arrow was tapped. The how-to page's bottom line says how many stamps a gold one counts as
// (hidden when the settings name none). The scrim or the close button closes it.
import type { Screen } from "../app";
import { motion } from "../motion/clock";
import type { Sequence } from "../motion/tween";
import { within } from "../ui/hit";
import { refNode, setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { goldStampCount, servedStampsOf } from "./stamps-data";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the stamps' how-to popup, on pages opened with ?e2e */
    __arcaneStampsInfo?: { page: number; pages: number; left: boolean; right: boolean; bottom: string };
  }
}

export const STAMPS_INFO_VIEW = "ui_view_stampsinfoview";

const F = "_serializedFields.";
const fieldOf = (tree: UiTree, name: string): UiNode | undefined => refNode(tree.root, tree.root, `${F}${name}`);
const listOf = (tree: UiTree, name: string): UiNode[] => {
  const out: UiNode[] = [];
  for (let i = 0; ; i++) {
    const n = fieldOf(tree, `${name}.${i}`);
    if (!n) return out;
    out.push(n);
  }
};

export const stampsInfoPopup = () =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("stamps-info", "stamps info", true);
    let page = 0;
    let auto = true;
    let wait = 0;
    let timer: Sequence | null = null;
    let disposed = false;

    const show = (tree: UiTree) => {
      const sets = listOf(tree, "InfoSet");
      sets.forEach((s, i) => setActive(s, i === page));
      listOf(tree, "Pips").forEach((p, i) => setActive(p, i === page));
      const left = fieldOf(tree, "NavigateLeft");
      const right = fieldOf(tree, "NavigateRight");
      if (left) setActive(left, sets.length > 1 && page > 0);
      if (right) setActive(right, sets.length > 1 && page < sets.length - 1);
      if (exposeForTests())
        window.__arcaneStampsInfo = { page, pages: sets.length, left: !!left?.active, right: !!right?.active, bottom: textOf(fieldOf(tree, "Intro1BottomText") ?? tree.root) };
      view.invalidate();
    };
    /** the next page after the wait, while it turns by itself and a page is left */
    const schedule = (tree: UiTree) => {
      timer?.kill();
      const pages = listOf(tree, "InfoSet").length;
      if (!auto || page >= pages - 1 || wait <= 0) return;
      timer = view.play(
        motion.sequence("scaled").appendInterval(wait).onCompleted(() => {
          if (disposed || !auto) return;
          page = (page + 1) % pages;
          if (page === pages - 1) auto = false;
          show(tree);
          schedule(tree);
        }),
      );
    };

    view.run(
      async () => {
        const [tree, served] = await Promise.all([session.assets.prefab(STAMPS_INFO_VIEW), servedStampsOf(session)]);
        wait = served.autoSlideS;
        const bottom = fieldOf(tree, "Intro1BottomText");
        const gold = goldStampCount(served);
        if (bottom) {
          setText(bottom, session.loc.t("STAMPS_INTRO_DESC", String(gold)));
          setActive(bottom, gold !== 0);
        }
        page = 0;
        show(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the stamps info",
      (e) => nav.log(e),
      (scene) => schedule(scene.trees[0]),
    );
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const tree = scene.trees[0];
        const on = view.hitsIn(0, x, y);
        const hit = (n: UiNode | undefined) => !!n && n.active && within(n, on);
        const pages = listOf(tree, "InfoSet").length;
        if (hit(fieldOf(tree, "NavigateLeft"))) {
          auto = false;
          page = Math.max(0, page - 1);
          timer?.kill();
          return show(tree);
        }
        if (hit(fieldOf(tree, "NavigateRight"))) {
          auto = false;
          page = Math.min(pages - 1, page + 1);
          timer?.kill();
          return show(tree);
        }
        if (listOf(tree, "CloseHandlers").some(hit)) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        disposed = true;
        timer?.kill();
        view.dispose();
        delete window.__arcaneStampsInfo;
      },
    };
  });
