// The tournament's defense log (the lobby's DEFENSE LOG): a popup view over the lobby (ui_view_kothbattlehistoryview)
// with the attacks on the player's defense, newest first (koth_battle_history): the attacker (avatar, name, club,
// level, power, squad), the player's rank after it, whether the defense held, and how long ago. An attacker opens
// their profile; the close button, a tap outside the window or back take the popup off.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import { KothBattleHistoryRequestSchema, KothBattleHistoryResponseSchema } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import type { UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyDefenseLogBindings, DEFENSE_LOG, DEFENSE_LOG_VIEW, defenseLogTexts, LOG_ROW, type DefenseRow } from "./koth-bindings";
import { opponentRow, rowIcons } from "./koth";
import { KOTH_TABLES } from "./koth-data";
import type { Nav } from "./nav";
import { profileScreen } from "./profile";
import { rosterLook } from "./roster-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the tournament's defense log shows, on pages opened with ?e2e */
    __arcaneKothDefenseLog?: ReturnType<typeof defenseLogTexts>;
  }
}

interface LogScene extends Scene {
  trees: [UiTree];
  rows: DefenseRow[];
}

export function kothDefenseLogScreen(nav: Nav, options: { now?: () => number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<LogScene>("koth-defense-log", "tournament defense log", true);
  let scroll: VerticalScroll | undefined;
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(
    async () => {
      const [gd, tree, history] = await Promise.all([
        session.gamedata(...KOTH_TABLES),
        session.assets.prefab(DEFENSE_LOG_VIEW),
        read(session, "koth_battle_history", create(KothBattleHistoryRequestSchema, {}), KothBattleHistoryResponseSchema, NO_SCRIM),
      ]);
      const t = now();
      const rows: DefenseRow[] = history.defenseHistory.flatMap((h) =>
        h.opponent ? [{ ...opponentRow(h.opponent, gd), won: h.playerWon, playerRank: h.playerRank, ago: t - Number(h.battleEndTime) }] : [],
      );
      const icons = await locateIcons(session.assets, rowIcons(rows));
      applyDefenseLogBindings(tree, rows, session.loc, rosterLook(gd), icons);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), rows };
    },
    "the defense log",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new VerticalScroll(root.find(DEFENSE_LOG.viewport), root.find(DEFENSE_LOG.content));
      if (exposeForTests()) window.__arcaneKothDefenseLog = defenseLogTexts(scene.trees[0]);
    },
  );
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      if (on.includes(root.find(DEFENSE_LOG.close)) || tappedOutside(on, root.find(DEFENSE_LOG.scrim), root.find(DEFENSE_LOG.window))) return nav.back();
      const i = root.find(DEFENSE_LOG.content).children.findIndex((r) => on.includes(r.find(LOG_ROW.profile)));
      const id = scene.rows[i]?.opponent.profile?.id;
      if (id) nav.push((n) => profileScreen(n, { id }));
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneKothDefenseLog;
    },
  };
}
