// The expedition's info popup (ui_view_expeditioninfopopupview, the floor select's INFO): a title and a text (text
// keys), the text scrolling in its window. A tap on the scrim closes it. Paths start below the view's root and were read
// from the v29 prefab.
import type { Screen } from "../app";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { setText, textOf, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the expedition info popup, on pages opened with ?e2e */
    __arcaneExpeditionInfo?: { title: string; text: string };
  }
}

export const EXPEDITION_INFO_VIEW = "ui_view_expeditioninfopopupview";
const A = "Overlay Canvas/Area";
export const EXPEDITION_INFO = {
  scrim: "Overlay Canvas/Scrim",
  area: A,
  title: `${A}/Banner/Title`,
  viewport: `${A}/Window/Scroll Rect/Viewport`,
  content: `${A}/Window/Scroll Rect/Viewport/Content`,
  text: `${A}/Window/Scroll Rect/Viewport/Content/TXT_BODY`,
} as const;

export const expeditionInfoPopup = (titleKey: string, textKey: string) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("expedition-info", "expedition info", true);
    let scroll: VerticalScroll | null = null;
    view.run(
      async () => {
        const tree = await session.assets.prefab(EXPEDITION_INFO_VIEW);
        setText(tree.root.find(EXPEDITION_INFO.title), session.loc.t(titleKey));
        setText(tree.root.find(EXPEDITION_INFO.text), session.loc.t(textKey));
        scroll = new VerticalScroll(tree.root.find(EXPEDITION_INFO.viewport), tree.root.find(EXPEDITION_INFO.content));
        if (exposeForTests()) window.__arcaneExpeditionInfo = { title: textOf(tree.root.find(EXPEDITION_INFO.title)), text: textOf(tree.root.find(EXPEDITION_INFO.text)) };
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the expedition info",
      (e) => nav.log(e),
    );
    view.afterDraw = (laid) => scroll?.measure(laid[0]!);
    view.onPointer({
      drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
      wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        if (tappedOutside(view.hitsIn(0, x, y), root.find(EXPEDITION_INFO.scrim), root.find(EXPEDITION_INFO.area))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneExpeditionInfo;
      },
    };
  });
