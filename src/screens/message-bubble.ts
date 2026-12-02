// The game's message bubble (its tutorial message view) over whatever screen shows, as a popup of its own: its text and
// OK; only OK takes a tap, and closes it. The store says what unlocks a locked item this way.
import type { Screen } from "../app";
import { setText, type UiTree } from "../ui/tree";
import { within } from "../ui/hit";
import { BUBBLE, BUBBLE_VIEW } from "./guide-runner";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the message bubble popup's text (absent: none), on pages opened with ?e2e */
    __arcaneMessageBubble?: string;
  }
}

/** Fills the bubble: the text and the button's DIALOG_OK. */
export function bindMessageBubble(tree: UiTree, text: string, ok: string): void {
  setText(tree.root.find(BUBBLE.message), text);
  setText(tree.root.find(BUBBLE.okText), ok);
}

/** The message bubble saying `text` (already localized) over the screen shown. */
export const messageBubble = (text: string) =>
  popupView((nav: Nav): Screen => {
    const view = new ViewCanvas<Scene & { trees: UiTree[] }>("message-bubble", "message bubble", true);
    let closed = false;
    view.run(
      async () => {
        const tree = await nav.session.assets.prefab(BUBBLE_VIEW);
        bindMessageBubble(tree, text, nav.session.loc.t("DIALOG_OK"));
        if (exposeForTests()) window.__arcaneMessageBubble = text;
        return { trees: [tree], images: await sceneImages(nav.session.assets, [tree]) };
      },
      "the message bubble",
      (e) => nav.log(e),
    );
    view.onPointer({
      tap(x, y) {
        const tree = view.scene?.trees[0];
        if (!tree || closed || !within(tree.root.find(BUBBLE.ok), view.hitsIn(0, x, y))) return;
        closed = true;
        nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneMessageBubble;
      },
    };
  });
