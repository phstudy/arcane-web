// An OK alert over whatever screen shows, as a popup of its own (the game's system dialog): a closed feature a link
// leads to says so this way. OK or the scrim close it.
import type { UiTree } from "../ui/tree";
import { ConfirmDialog } from "./confirm-dialog";
import type { Screen } from "../app";
import { popupView, type Nav } from "./nav";
import { exposeForTests, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the alert popup's text (absent: none), on pages opened with ?e2e */
    __arcaneAlertPopup?: string;
  }
}

/** The alert saying `text` over the screen shown. */
export const alertPopup = (text: string) =>
  popupView((nav: Nav): Screen => {
    const view = new ViewCanvas<Scene & { trees: UiTree[] }>("alert", "alert", true);
    const dialog = new ConfirmDialog(nav.session.assets, nav.session.loc, {
      get scene() {
        return view.scene;
      },
      invalidate: () => view.invalidate(),
      hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      nav.back();
    };
    view.run(
      async () => ({ trees: [], images: new Map() }),
      "the alert",
      (e) => nav.log(e),
      () =>
        void dialog
          .ask({ text, alert: true }, close, close)
          .then(() => {
            if (exposeForTests()) window.__arcaneAlertPopup = text;
          })
          .catch((e: unknown) => nav.log(e)),
    );
    view.onPointer({ tap: (x, y) => void dialog.tap(x, y) });
    return {
      el: view.el,
      dispose() {
        dialog.close();
        view.dispose();
        delete window.__arcaneAlertPopup;
      },
    };
  });
