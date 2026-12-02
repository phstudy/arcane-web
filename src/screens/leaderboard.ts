// A leaderboard contest: the contest view (leaderboard-bindings.ts) under the currency header, drawn on one canvas. The
// contest and the player's standing come from the server (get_current_leaderboard_challenges) when the screen opens; a
// contest opened for the first time is activated (once). The board tabs (contest group, clubs, everyone) each fetch
// their board; RANKINGS / REWARDS switch between the board and the rank rewards; the info icon explains how to earn
// points; EARN POINTS follows the contest's deep link; MILESTONES opens the contest's milestone rewards (their timer
// counting to the contest's end). The club board without a club opens the social section. The timer ticks. A board's
// row opens the player's profile, or on the club board the club's contributions popup.
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  ActivateLeaderboardChallengeRequestSchema,
  ActivateLeaderboardChallengeResponseSchema,
  GetCurrentLeaderboardChallengesRequestSchema,
  GetCurrentLeaderboardChallengesResponseSchema,
  GetLeaderboardChallengeClubLeaderboardRequestSchema,
  GetLeaderboardChallengeClubLeaderboardResponseSchema,
  GetLeaderboardChallengeGlobalLeaderboardRequestSchema,
  GetLeaderboardChallengeGlobalLeaderboardResponseSchema,
  GetLeaderboardChallengeLeaderboardRequestSchema,
  GetLeaderboardChallengeLeaderboardResponseSchema,
  type LeaderboardChallengeIdentifier,
  type LeaderboardChallengeStatus,
  type Player,
} from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import { StickyRow } from "../ui/sticky";
import { setActive, type ImageRef, type UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { boardCache } from "./contest-rank";
import { locateIcons } from "./bind";
import { followDeepLink } from "./deep-link";
import { friendsScreen } from "./friends";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import {
  applyContestBindings,
  applyContestInfoBindings,
  bandIcons,
  BOARD_TAB,
  contestTexts,
  LC,
  LC_INFO,
  LC_INFO_VIEW,
  LC_TABLES,
  LC_VIEW,
  refreshContestTimer,
  type ContestModel,
  type ContestPins,
} from "./leaderboard-bindings";
import { clubEntries, contestBoards, contestId, phase, playerEntries, rewardBands, standing, type Board, type Entry } from "./leaderboard-data";
import { popupView, type Nav } from "./nav";
import { profileScreen } from "./profile";
import { contributionsScreen } from "./contest-contributions";
import { fetchMissingImages } from "./view-parts";
import { milestoneScreen } from "./towers";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the contest shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneContest?: ReturnType<typeof contestTexts> & { info: boolean; /** each pinned list's copy: where it stands (null: not shown) */ pinned?: ("top" | "bottom" | null)[] };
  }
}

export interface ContestScene extends Scene {
  /** drawn in order: the contest, the header, the info popup (hidden while closed) */
  trees: [contest: UiTree, hud: UiTree, info: UiTree];
  model: ContestModel;
  status: LeaderboardChallengeStatus | undefined;
  player: Player;
  gd: Gamedata;
  contestImage: ImageRef | undefined;
  avatars: Map<bigint, ImageRef>;
  icons: Map<string, ImageRef>;
  /** the rows pinned as last bound */
  pins: ContestPins;
}

export interface ContestOptions {
  /** the contest to show; none: the first one running */
  id?: LeaderboardChallengeIdentifier;
  now?: () => number;
  tickMs?: number;
}

/** the board's entries from the server */
export async function fetchBoard(session: Session, id: LeaderboardChallengeIdentifier, board: Board, player: Player): Promise<Entry[]> {
  if (board === "personal") {
    const res = await read(session, "get_leaderboard_challenge_leaderboard", create(GetLeaderboardChallengeLeaderboardRequestSchema, { leaderboardChallenge: id }), GetLeaderboardChallengeLeaderboardResponseSchema, LIGHT_SCRIM);
    if (res.inventoryDelta?.items.length) await session.applyPlayer({ delta: res.inventoryDelta });
    return remembered(session, id, board, playerEntries(res.entries, player.id));
  }
  if (board === "global") {
    const res = await read(session, "get_leaderboard_challenge_global_leaderboard", create(GetLeaderboardChallengeGlobalLeaderboardRequestSchema, { leaderboardChallenge: id }), GetLeaderboardChallengeGlobalLeaderboardResponseSchema, LIGHT_SCRIM);
    if (res.inventoryDelta?.items.length) await session.applyPlayer({ delta: res.inventoryDelta });
    return remembered(session, id, board, playerEntries(res.entries, player.id));
  }
  const res = await read(session, "get_leaderboard_challenge_club_leaderboard", create(GetLeaderboardChallengeClubLeaderboardRequestSchema, { leaderboardChallenge: id }), GetLeaderboardChallengeClubLeaderboardResponseSchema, LIGHT_SCRIM);
  return remembered(session, id, board, clubEntries(res.entries, player.clubId));
}

/** a board loaded is kept for the contest points toast's rank up (contest-rank.ts) */
function remembered(session: Session, id: LeaderboardChallengeIdentifier, board: Board, entries: Entry[]): Entry[] {
  boardCache(session).remember(id, board, entries);
  return entries;
}

function modelFor(scene: Pick<ContestScene, "status">, def: ContestModel["def"], board: Board, now: number): ContestModel {
  const tier = scene.status?.personalChallengeTier ?? 0;
  const s = standing(scene.status, board);
  return {
    def,
    boards: contestBoards(def),
    board,
    menu: "ranks",
    entries: null,
    bands: rewardBands(def, board, tier),
    rank: s.rank,
    points: s.points,
    hidden: phase(def, now) === "hidden",
    ends: Number(def.endTime),
  };
}

async function loadForSession(session: Session, options: ContestOptions, now: number): Promise<ContestScene> {
  const [gd, player, res, contest, hud, info] = await Promise.all([
    session.gamedata(...LC_TABLES),
    session.player(),
    read(session, "get_current_leaderboard_challenges", create(GetCurrentLeaderboardChallengesRequestSchema, {}), GetCurrentLeaderboardChallengesResponseSchema, LIGHT_SCRIM),
    session.assets.prefab(LC_VIEW),
    session.assets.prefab(HUD_VIEW),
    session.assets.prefab(LC_INFO_VIEW),
  ]);
  if (res.invDelta?.items.length) await session.applyPlayer({ delta: res.invDelta });
  const want = options.id;
  const running = res.leaderboardChallenges
    .filter((d) => Number(d.startTime) <= now && now < Number(d.cooldownEndTime || d.endTime))
    .sort((a, b) => Number(a.sortOrder - b.sortOrder));
  const def = want ? res.leaderboardChallenges.find((d) => d.definitionId === want.definitionId && d.startTime === want.startTime) : running[0];
  if (!def) throw new Error("no leaderboard contest is running");
  const status = res.currentStatuses.find((s) => s.challengeId === def.definitionId && s.startTime === def.startTime);
  const id = contestId(def);
  const model = modelFor({ status }, def, "personal", now);
  model.entries = await fetchBoard(session, id, "personal", player);
  const visual = def.visualAsset;
  const [icons, avatars] = await Promise.all([
    locateIcons(session.assets, [...bandIcons(gd, contestBoards(def).flatMap((b) => rewardBands(def, b, status?.personalChallengeTier ?? 0))), ...(visual ? [visual] : [])]),
    locateAvatars(session.assets, gd, model.entries.map((e) => e.avatarId)),
  ]);
  const scene = { model, status, player, gd, contestImage: visual ? icons.get(visual) : undefined, avatars, icons };
  const pins = applyContestBindings(contest, model, now, session.loc, gd, { contest: scene.contestImage, avatars, icons });
  applyContestInfoBindings(info, def, phase(def, now) === "over", session.loc);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "leaderboard"));
  setActive(info.root, false);
  const trees: ContestScene["trees"] = [contest, hud, info];
  return { ...scene, pins, trees, images: await sceneImages(session.assets, trees) };
}

/** Activates a contest the player opens for the first time (once); a failure is the caller's to show. */
async function activate(session: Session, def: ContestModel["def"]): Promise<void> {
  if (def.isActivated) return;
  const key = `contest activate ${def.definitionId}`;
  await sendOnce(session, key, LIGHT_SCRIM, async (send) => {
    await send.call("activate_leaderboard_challenge", create(ActivateLeaderboardChallengeRequestSchema, { challengeId: contestId(def), endTime: def.endTime }), ActivateLeaderboardChallengeResponseSchema);
    def.isActivated = true;
  });
}

export function leaderboardScreen(nav: Nav, options: ContestOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ContestScene>("contest", "leaderboard contest");
  const stopHud = followHeader(nav, view);
  let list: VerticalScroll | undefined;
  let rewards: VerticalScroll | undefined;
  /** the pinned rows of the board and of the rank rewards (ui/sticky.ts) */
  let pinned: StickyRow[] = [];
  const pin = (scene: ContestScene) => {
    for (const p of pinned) p.dispose();
    const r = scene.trees[0].root;
    const { board, rewards: band } = scene.pins;
    pinned = [
      ...(board ? [new StickyRow(r.find(LC.list), r.find(LC.listViewport), r.find(LC.listContent), board.index, board.copy)] : []),
      ...(band ? [new StickyRow(r.find(LC.rewardList), r.find(LC.rewardViewport), r.find(LC.rewardContent), band.index, band.copy)] : []),
    ];
  };
  let infoOpen = false;
  let disposed = false;
  let timer = 0;

  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneContest = { ...contestTexts(scene.trees[0]), info: infoOpen, pinned: pinned.map((p) => (p.copy ? (p.bottom ? "bottom" : "top") : null)) };
  };
  const redraw = () => {
    view.draw();
    publish();
  };
  const rebind = async (scene: ContestScene) => {
    for (const p of pinned) p.dispose();
    scene.pins = applyContestBindings(scene.trees[0], scene.model, now(), session.loc, scene.gd, { contest: scene.contestImage, avatars: scene.avatars, icons: scene.icons });
    pin(scene);
    await fetchMissingImages(session.assets, scene, [scene.trees[0]]);
    if (!disposed) redraw();
  };

  const showBoard = async (scene: ContestScene, board: Board) => {
    if (board === "club" && !scene.player.clubId) return nav.push((n) => friendsScreen(n)); // the social section, to find a club
    const key = `contest board ${board}`;
    try {
      await sendOnce(session, key, NO_SCRIM, async () => {
        const menu = scene.model.menu;
        scene.model = { ...modelFor(scene, scene.model.def, board, now()), menu };
        list?.to(0);
        rewards?.to(0);
        void rebind(scene);
        const entries = await fetchBoard(session, contestId(scene.model.def), board, scene.player);
        if (disposed || scene.model.board !== board) return;
        scene.model.entries = entries;
        for (const [id, ref] of await locateAvatars(session.assets, scene.gd, entries.map((e) => e.avatarId).filter((a) => !scene.avatars.has(a)))) scene.avatars.set(id, ref);
        await rebind(scene);
      });
    } catch (e) {
      nav.log(e);
    }
  };

  const scrollBy = (pixels: number) => {
    const scene = view.scene;
    if (!scene || infoOpen) return;
    const s = scene.model.menu === "ranks" ? list : rewards;
    if (s?.byPixels(pixels)) {
      view.invalidate();
      publish();
    }
  };
  view.afterDraw = (laid) => {
    list?.measure(laid[0]!);
    rewards?.measure(laid[0]!);
    let changed = false;
    for (const p of pinned) changed = p.update(laid[0]!) || changed;
    if (changed) {
      view.invalidate();
      publish();
    }
  };
  view.run(() => loadForSession(session, options, now()), "the leaderboard contest", (e) => nav.log(e), (scene) => {
    const r = scene.trees[0].root;
    list = new VerticalScroll(r.find(LC.listViewport), r.find(LC.listContent));
    rewards = new VerticalScroll(r.find(LC.rewardViewport), r.find(LC.rewardContent));
    pin(scene);
    activate(session, scene.model.def).catch((e: unknown) => {
      nav.log(e);
    });
    timer = window.setInterval(() => {
      if (!view.scene || disposed) return;
      refreshContestTimer(view.scene.trees[0], view.scene.model, now(), session.loc);
      view.invalidate();
    }, options.tickMs ?? 1000);
    redraw();
  });
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [contest, hud, info] = scene.trees;
      if (infoOpen) {
        const on = view.hitsIn(2, x, y);
        if (on.includes(info.root.find(LC_INFO.close)) || !on.includes(info.root.find(LC_INFO.panel))) {
          infoOpen = false;
          setActive(info.root, false);
          redraw();
        }
        return;
      }
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const at = (p: string) => on.includes(contest.root.find(p));
      for (const b of scene.model.boards) if (b !== scene.model.board && at(BOARD_TAB[b])) return void showBoard(scene, b);
      if (at(LC.rankTab) && scene.model.menu !== "ranks") {
        scene.model.menu = "ranks";
        return void rebind(scene);
      }
      if (at(LC.rewardTab) && scene.model.menu !== "rewards") {
        scene.model.menu = "rewards";
        return void rebind(scene);
      }
      if (at(LC.info)) {
        infoOpen = true;
        setActive(info.root, true);
        return void fetchMissingImages(session.assets, scene, [info]).then(() => !disposed && redraw());
      }
      if (at(LC.earn)) {
        if (!followDeepLink(nav, scene.model.def.deepLinkLocation, scene.model.def.deepLinkSublocation)) nav.log(new Error("That place is not in this client yet."));
        return;
      }
      // the contest's own milestones, their timer counting to the contest's end
      if (at(LC.milestones)) {
        const def = scene.model.def;
        return nav.push((n) => milestoneScreen(n, def.personalMilestoneTableId, "contest", { expiry: def.endTime }));
      }
      // a board's row: the player's profile, or a club's contributions to the contest
      if (scene.model.menu === "ranks" && !scene.model.hidden) {
        const i = pinned.find((p) => p.rowOf(on) !== null)?.index ?? contest.root.find(LC.listContent).children.findIndex((r) => on.includes(r));
        const entry = scene.model.entries?.[i];
        if (!entry?.id) return;
        const def = scene.model.def;
        if (scene.model.board === "club") return nav.push(popupView((n) => contributionsScreen(n, def, entry.id)));
        return nav.push((n) => profileScreen(n, { id: entry.id }));
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(timer);
      stopHud();
      view.dispose();
      delete window.__arcaneContest;
    },
  };
}
