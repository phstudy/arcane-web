// The tournament's leaderboard (the lobby's LEADERBOARD, the victory view's RANKS): a popup view over the screen it
// opens from (ui_view_kothleaderboardview). The server's board (leaderboard, the tournament's type) in its order, the
// place being the row's position; each row a player row (player-row.ts), the player's own row in its own colour; the
// time to the daily payout counts down under the title. While the board loads a spinner shows; a failed load says so.
// The first time in a session the board scrolls to the player's row. A row opens that player's profile; the close
// button, a tap outside the window or back take the popup off.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import { PlayerLeaderboardRequestSchema, PlayerLeaderboardResponseSchema, PlayerLeaderboardType, type PlayerLeaderboardResponse } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import type { Loc } from "../content/loc";
import { frameIcon, locateAvatars } from "./avatar";
import { listItemIn } from "./bind";
import type { Nav } from "./nav";
import { bindPlayerRow, playerRowTexts, type PlayerRowData } from "./player-row";
import { profileScreen } from "./profile";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the tournament leaderboard shows, on pages opened with ?e2e */
    __arcaneKothLeaderboard?: ReturnType<typeof kothLeaderboardTexts>;
  }
}

export const KOTH_LEADERBOARD_VIEW = "ui_view_kothleaderboardview";
const P = "Overlay Canvas/Popup";
const LIST = `${P}/Scroll View Canvas/Scroll Rect`;
export const KOTH_BOARD = {
  scrim: "Overlay Canvas/Scrim",
  popup: P,
  close: `${P}/Close Button`,
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  loading: `${P}/Scroll View Canvas/Scrim`,
  error: `${P}/Error label`,
  payout: `${P}/Header/countdown/Payout countdown`,
  payoutTime: `${P}/Header/countdown/Payout countdown/ETA`,
} as const;

/** The board's rows: the entries in the server's order, the place their position; the player's own marked. */
export function kothBoardRows(res: PlayerLeaderboardResponse, playerId: string): PlayerRowData[] {
  return res.entries.flatMap((e, i) =>
    e.player ? [{ profile: e.player, rank: i + 1, rankDelta: e.rankDelta, score: e.currentScore, own: e.player.id === playerId }] : [],
  );
}

export type BoardState = { rows: PlayerRowData[] } | "loading" | "failed";

/** Fills the popup: the rows (or the spinner, or the error) and the payout countdown at `now` (epoch seconds). */
export function applyKothBoardBindings(view: UiTree, state: BoardState, payoutAt: number, now: number, loc: Loc, images: { avatars: ReadonlyMap<bigint, ImageRef>; frames: ReadonlyMap<bigint, ImageRef> }): void {
  const root = view.root;
  const proto = listItemIn(view, KOTH_BOARD.list);
  const rows = typeof state === "string" ? [] : state.rows;
  root.find(KOTH_BOARD.content).children = rows.map((r, i) => {
    const row = proto.clone();
    bindPlayerRow(row, r, i, images);
    return row;
  });
  setActive(root.find(KOTH_BOARD.loading), state === "loading");
  setActive(root.find(KOTH_BOARD.error), state === "failed");
  setPayout(view, payoutAt, now, loc);
}

/** The payout countdown (hidden without a payout time); ticks alone. */
export function setPayout(view: UiTree, payoutAt: number, now: number, loc: Loc): void {
  setActive(view.root.find(KOTH_BOARD.payout), payoutAt > 0);
  if (payoutAt > 0) setText(view.root.find(KOTH_BOARD.payoutTime), formatTimeLeft(Math.max(0, payoutAt - now), loc));
}

export function kothLeaderboardTexts(view: UiTree): { rows: ReturnType<typeof playerRowTexts>[]; payout: string | null; loading: boolean; failed: boolean } {
  const root = view.root;
  return {
    rows: root.find(KOTH_BOARD.content).children.map(playerRowTexts),
    payout: root.find(KOTH_BOARD.payout).active ? textOf(root.find(KOTH_BOARD.payoutTime)) : null,
    loading: root.find(KOTH_BOARD.loading).active,
    failed: root.find(KOTH_BOARD.error).active,
  };
}

/** the board was scrolled to the player's row once this session (the original does it on the first opening only) */
let scrolledThisSession = false;

interface BoardScene extends Scene {
  trees: [UiTree];
  rows: PlayerRowData[];
  payoutAt: number;
}

/** The tournament leaderboard popup (a popup view: the screen it opens from stays under it). */
export function kothLeaderboardScreen(nav: Nav, options: { now?: () => number; tickMs?: number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<BoardScene>("koth-leaderboard", "tournament leaderboard", true);
  let scroll: VerticalScroll | undefined;
  let scrollTo: number | null = null;
  let disposed = false;
  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcaneKothLeaderboard = kothLeaderboardTexts(view.scene.trees[0]);
  };
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    const scene = view.scene;
    if (scrollTo === null || !scene) return;
    const root = scene.trees[0].root;
    const at = laid[0]!.find((l) => l.node === root.find(KOTH_BOARD.content).children[scrollTo!]);
    const vp = laid[0]!.find((l) => l.node === root.find(KOTH_BOARD.viewport));
    if (!at || !vp) return;
    scrollTo = null;
    if (scroll?.by((at.rect.y - vp.rect.y) / vp.scale)) view.invalidate();
  };
  view.run(
    async () => {
      const [player, tree] = await Promise.all([session.player(), session.assets.prefab(KOTH_LEADERBOARD_VIEW)]);
      const payoutAt = Number(player.kothPayoutTimestamp);
      applyKothBoardBindings(tree, "loading", payoutAt, now(), session.loc, { avatars: new Map(), frames: new Map() });
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), rows: [], payoutAt };
    },
    "the tournament leaderboard",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new VerticalScroll(root.find(KOTH_BOARD.viewport), root.find(KOTH_BOARD.content));
      publish();
      void (async () => {
        const [player, gd] = await Promise.all([session.player(), session.gamedata("inventoryItem")]);
        let state: BoardState = "failed";
        let images = { avatars: new Map<bigint, ImageRef>(), frames: new Map<bigint, ImageRef>() };
        try {
          const res = await read(session, "leaderboard", create(PlayerLeaderboardRequestSchema, { type: PlayerLeaderboardType.KOTH_a52e }), PlayerLeaderboardResponseSchema, NO_SCRIM);
          const rows = kothBoardRows(res, player.id);
          const [avatars, frames] = await Promise.all([
            locateAvatars(session.assets, gd, rows.map((r) => r.profile.avatarId)),
            locateAvatars(session.assets, gd, rows.flatMap((r) => (r.profile.frameId ? [r.profile.frameId] : [])), frameIcon),
          ]);
          images = { avatars, frames };
          state = { rows };
          scene.rows = rows;
          const own = rows.findIndex((r) => r.own);
          if (!scrolledThisSession && own > 0) scrollTo = own;
          scrolledThisSession = true;
        } catch (e) {
          nav.log(e);
        }
        if (disposed) return;
        applyKothBoardBindings(scene.trees[0], state, scene.payoutAt, now(), session.loc, images);
        await fetchMissingImages(session.assets, scene, scene.trees);
        if (disposed) return;
        view.draw();
        publish();
      })();
    },
  );
  const ticker = window.setInterval(() => {
    const scene = view.scene;
    if (!scene) return;
    setPayout(scene.trees[0], scene.payoutAt, now(), session.loc);
    view.invalidate();
  }, options.tickMs ?? 1000);
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      if (on.includes(root.find(KOTH_BOARD.close)) || tappedOutside(on, root.find(KOTH_BOARD.scrim), root.find(KOTH_BOARD.popup))) return nav.back();
      const i = root.find(KOTH_BOARD.content).children.findIndex((r) => on.includes(r));
      const id = scene.rows[i]?.profile.id;
      if (id) nav.push((n) => profileScreen(n, { id }));
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(ticker);
      view.dispose();
      delete window.__arcaneKothLeaderboard;
    },
  };
}
