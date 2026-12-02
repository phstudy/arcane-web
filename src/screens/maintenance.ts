// The server under maintenance (its push as it stops, or the status a content update reads): the dialog over everything
// says so, with how long it lasts (or the server's own text), and RETRY starts the game over, as the original's fatal
// dialog does. It takes no other tap. A failed content update shows the same dialog with its own text and button.
import type { Session } from "../app";
import type { Loc } from "../content/loc";
import type { ServerMaintenanceModeDynamicMessage } from "../gen/serverproto_pb";
import { bindQuestion, dialogTree, questionTap, questionTexts } from "./confirm-dialog";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the maintenance (fatal) dialog's text while it shows, on pages opened with ?e2e */
    __arcaneMaintenance?: ReturnType<typeof questionTexts>;
  }
}

/** What the dialog says for a maintenance push (null: the server is not under maintenance). */
export function maintenanceText(m: Pick<ServerMaintenanceModeDynamicMessage, "underMaintenance" | "rawMessageOverride" | "messageOverride" | "maintenanceDuration">, loc: Pick<Loc, "t">): string | null {
  if (!m.underMaintenance) return null;
  if (m.rawMessageOverride) return m.rawMessageOverride;
  return loc.t(m.messageOverride || "SERVER_MAINTENANCE_TEXT", m.maintenanceDuration);
}

/** The maintenance dialog over the screens; RETRY calls `restart`. */
export function maintenanceScreen(session: Session, text: string, restart: () => void = () => location.reload()) {
  return fatalScreen(session, { text, button: session.loc.t("CONNECTION_FAILURE_DIALOG_RETRY") }, restart);
}

/** What the fatal dialog says when a content update fails: the client's version refused, or anything else. */
export function fatalTexts(failure: "connection" | "clientVersion", loc: Pick<Loc, "t">): { text: string; button: string } {
  return failure === "clientVersion"
    ? { text: loc.t("CLIENT_UPDATE_REQUIRED_TEXT"), button: loc.t("CLIENT_UDPATE_REQUIRED_BUTTON") }
    : { text: loc.t("CONNECTION_FAILURE_DIALOG_TEXT"), button: loc.t("CONNECTION_FAILURE_DIALOG_RETRY") };
}

/** A fatal dialog over the screens (maintenance, a failed content update): its one button calls `restart`. */
export function fatalScreen(session: Session, says: { text: string; button: string }, restart: () => void = () => location.reload()) {
  const view = new ViewCanvas<Scene>("maintenance", "fatal dialog", true);
  view.run(
    async () => {
      const tree = await dialogTree(session.assets);
      bindQuestion(tree, { ...says, alert: true }, session.loc);
      if (exposeForTests()) window.__arcaneMaintenance = questionTexts(tree);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]) };
    },
    "the fatal dialog",
    (e) => console.warn(e),
  );
  view.onPointer({
    tap(x, y) {
      const tree = view.scene?.trees[0];
      if (tree && questionTap(tree, view.hitsIn(0, x, y)) === "confirm") restart();
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneMaintenance;
    },
  };
}
