// The club raid leaderboards (the raid list's and a raid summary's LEADERBOARD): a popup view over the screen it opens
// from (ui_view_clubleaderboardview). Its tabs are the boards (raid-leaderboard-data.ts); it opens on the board asked
// for. A board is the server's (get_raid_leaderboard) in its order, with the time to its reset; while it loads a
// spinner shows, a failed load says so, an empty board says it has no entries. The first club of a board is shown on
// the club card (get_club: its avatar, name, members; the board's rank and points); a tap on a row shows that club,
// VIEW YOUR CLUB the player's own (its place on the board: get_club_raid_leaderboard_rank). CLUB PROFILE opens the
// shown club's lobby. The close button, a tap outside or back take the popup off. Opened from the club dungeon, its
// tabs are the dungeon's boards: every club (club_leaderboard) and the player's club's members (club_member_leaderboard:
// a player row per member, with its avatar in its frame; a tapped member shows on the player card, whose VIEW PROFILE
// opens that player's profile).
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  GetClubRaidLeaderboardRankRequestSchema,
  GetClubRaidLeaderboardRankResponseSchema,
  GetRaidLeaderboardRequestSchema,
  GetRaidLeaderboardResponseSchema,
  ClubLeaderboardRequestSchema,
  ClubLeaderboardResponseSchema,
  ClubLeaderboardType,
  ClubMemberLeaderboardRequestSchema,
  ClubMemberLeaderboardResponseSchema,
  ClubMemberLeaderboardType,
  type ClubLeaderboardEntry,
  type RaidDefinition,
} from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { within } from "../ui/hit";
import { formatTimeLeft } from "../ui/time-format";
import type { ImageRef, UiTree } from "../ui/tree";
import { frameIcon, locateAvatars } from "./avatar";
import { getClub } from "./club-actions";
import { clubHubScreen } from "./club-hub";
import { clubConstants } from "./clubs-data";
import type { Nav } from "./nav";
import { applyClubCard, applyClubRows, applyPlayerCard, applyPlayerRows, applyTabs, CLUB_LEADERBOARD_VIEW, RAID_BOARD, raidBoardTexts, setReset, type CardState, type ClubBoardState, type PlayerBoardState } from "./raid-leaderboard-bindings";
import { boardRequest, boardTabs, BoardKind, clubRows, dungeonTabs, isDungeonBoard, memberRows, openingBoard, tabIndex, type Board, type ClubRow } from "./raid-leaderboard-data";
import type { PlayerRowData } from "./player-row";
import { profileScreen } from "./profile";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the raid leaderboards show, on pages opened with ?e2e */
    __arcaneRaidLeaderboard?: ReturnType<typeof raidBoardTexts>;
  }
}

interface BoardScene extends Scene {
  trees: [UiTree];
  gd: Gamedata;
  clubId: string;
  tabs: Board[];
  rows: ClubRow[];
  /** a board of players (the club's members): its rows and the member on the player card */
  players: PlayerRowData[] | null;
  shownPlayer: PlayerRowData | null;
  playerId: string;
  expiry: number;
  avatars: Map<bigint, ImageRef>;
  frames: Map<bigint, ImageRef>;
}

export interface RaidLeaderboardOptions {
  /** the board to open on: every raid (the raid list) or a raid's own (its summary) */
  board: Pick<Board, "kind" | "raidId">;
  /** the raids running (the raid list's definitions, as the raid screens fetch them) */
  raids: () => Promise<readonly Pick<RaidDefinition, "id" | "nameKey">[]>;
  /** the time in epoch seconds */
  now?: () => number;
}

export function raidLeaderboardScreen(nav: Nav, options: RaidLeaderboardOptions): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<BoardScene>("raid-leaderboard", "raid leaderboards", true);
  let tab = 0;
  let scroll: VerticalScroll | undefined;
  /** the players' list (a board of players) */
  let playerScroll: VerticalScroll | undefined;
  /** the board tabs' column, scrolled on its own (a press on it steers drags and the wheel to it) */
  let tabScroll: VerticalScroll | undefined;
  let onTabs = false;
  let disposed = false;
  /** the latest board or card asked for: an older answer is dropped */
  let boardAsk = 0;
  let cardAsk = 0;
  let card: CardState = "none";
  let shownClub: string | null = null;

  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcaneRaidLeaderboard = raidBoardTexts(view.scene.trees[0]);
  };
  const failed = (e: unknown) => nav.log(e);
  const avatarsFor = async (s: BoardScene, ids: bigint[]) => {
    const want = ids.filter((id) => !s.avatars.has(id));
    if (want.length) for (const [id, ref] of await locateAvatars(session.assets, s.gd, want)) s.avatars.set(id, ref);
  };
  const framesFor = async (s: BoardScene, ids: bigint[]) => {
    const want = ids.filter((id) => id !== 0n && !s.frames.has(id));
    if (want.length) for (const [id, ref] of await locateAvatars(session.assets, s.gd, want, frameIcon)) s.frames.set(id, ref);
  };
  const redraw = async (s: BoardScene) => {
    const board = s.tabs[tab];
    if (s.players) applyPlayerCard(s.trees[0], s.shownPlayer, s);
    else applyClubCard(s.trees[0], card, !!board && board.kind <= BoardKind.RaidRegional && s.clubId !== "", s.avatars, session.loc);
    await fetchMissingImages(session.assets, s, s.trees);
    if (disposed) return;
    view.draw();
    publish();
  };

  /** the club card: that club (get_club) with the board's points and rank */
  const showClub = async (s: BoardScene, entry: Pick<ClubLeaderboardEntry, "id" | "currentScore" | "rank">) => {
    const ask = ++cardAsk;
    card = "loading";
    await redraw(s);
    try {
      const club = await getClub(session, entry.id);
      const avatarId = club.settings?.avatarId ?? 0n;
      await avatarsFor(s, [avatarId]);
      if (disposed || ask !== cardAsk) return;
      shownClub = club.id;
      card = { card: { name: club.name, avatarId, members: club.roster.length, maxMembers: clubConstants(s.gd).maxRoster, points: entry.currentScore, rank: entry.rank } };
    } catch (e) {
      if (ask !== cardAsk) return;
      card = "none";
      failed(e);
    }
    await redraw(s);
  };

  /** the selected board: its rows, its reset time; its first club on the card (a board of players: the card empty) */
  const loadBoard = async (s: BoardScene) => {
    const ask = ++boardAsk;
    const board = s.tabs[tab];
    const ofPlayers = board?.kind === BoardKind.ClubDungeonMembers;
    applyTabs(s.trees[0], s.tabs, tab);
    s.players = ofPlayers ? [] : null;
    s.shownPlayer = null;
    if (ofPlayers) applyPlayerRows(s.trees[0], "loading", s);
    else applyClubRows(s.trees[0], "loading", s.avatars);
    card = "none";
    shownClub = null;
    cardAsk++;
    await redraw(s);
    if (!board) return;
    if (ofPlayers) {
      let state: PlayerBoardState = "failed";
      try {
        const res = await read(session, "club_member_leaderboard", create(ClubMemberLeaderboardRequestSchema, { type: ClubMemberLeaderboardType.DUNGEON_a23e }), ClubMemberLeaderboardResponseSchema, NO_SCRIM);
        if (disposed || ask !== boardAsk) return;
        const rows = memberRows(res.entries, s.playerId);
        await Promise.all([avatarsFor(s, rows.map((r) => r.profile.avatarId)), framesFor(s, rows.map((r) => r.profile.frameId))]);
        s.players = rows;
        state = { rows };
      } catch (e) {
        failed(e);
      }
      if (disposed || ask !== boardAsk) return;
      applyPlayerRows(s.trees[0], state, s);
      setReset(s.trees[0], null);
      playerScroll?.by(-1e9);
      return redraw(s);
    }
    let state: ClubBoardState = "failed";
    try {
      const res = await fetchBoard(board);
      if (disposed || ask !== boardAsk) return;
      s.rows = clubRows(res.entries, s.clubId);
      s.expiry = res.expiry;
      await avatarsFor(s, s.rows.map((r) => r.entry.avatarId));
      state = { rows: s.rows };
    } catch (e) {
      failed(e);
    }
    if (disposed || ask !== boardAsk) return;
    applyClubRows(s.trees[0], state, s.avatars);
    setReset(s.trees[0], s.expiry > 0 ? formatTimeLeft(Math.max(0, s.expiry - now()), session.loc) : null);
    scroll?.by(-1e9);
    await redraw(s);
    const first = s.rows[0];
    if (first) await showClub(s, first.entry);
  };

  /** a board of clubs' rows and reset: a raid board as the server ranks it, or the club dungeon's clubs */
  const fetchBoard = async (board: Board): Promise<{ entries: ClubLeaderboardEntry[]; expiry: number }> => {
    if (board.kind === BoardKind.ClubDungeon) {
      const res = await read(session, "club_leaderboard", create(ClubLeaderboardRequestSchema, { type: ClubLeaderboardType.DUNGEON_a71c }), ClubLeaderboardResponseSchema, NO_SCRIM);
      return { entries: res.entries, expiry: 0 };
    }
    const res = await read(session, "get_raid_leaderboard", create(GetRaidLeaderboardRequestSchema, boardRequest(board)), GetRaidLeaderboardResponseSchema, NO_SCRIM);
    return { entries: res.leaderboard, expiry: Number(res.leaderboardExpiryTime) };
  };

  /** VIEW YOUR CLUB: the player's club, with its place on this board */
  const showMyClub = async (s: BoardScene) => {
    const board = s.tabs[tab];
    if (!board || !s.clubId) return;
    try {
      const res = await read(session, "get_club_raid_leaderboard_rank", create(GetClubRaidLeaderboardRankRequestSchema, boardRequest(board)), GetClubRaidLeaderboardRankResponseSchema, NO_SCRIM);
      if (res.clubLeaderboardEntry && !disposed) await showClub(s, res.clubLeaderboardEntry);
    } catch (e) {
      failed(e);
    }
  };

  view.run(
    async () => {
      const [player, gd, tree, raids] = await Promise.all([session.player(), session.gamedata("inventoryItem", "constants"), session.assets.prefab(CLUB_LEADERBOARD_VIEW), options.raids()]);
      const dungeon = isDungeonBoard(options.board.kind);
      const tabs = dungeon ? dungeonTabs(player.clubId !== "", session.loc) : boardTabs(raids, player.clubId !== "", session.loc);
      tab = tabIndex(tabs, dungeon ? options.board : openingBoard(options.board, raids));
      applyTabs(tree, tabs, tab);
      applyClubRows(tree, "loading", new Map());
      applyClubCard(tree, "none", false, new Map(), session.loc);
      setReset(tree, null);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), gd, clubId: player.clubId, playerId: player.id, tabs, rows: [], players: null, shownPlayer: null, expiry: 0, avatars: new Map(), frames: new Map() };
    },
    "the raid leaderboards",
    failed,
    (s) => {
      const root = s.trees[0].root;
      scroll = new VerticalScroll(root.find(RAID_BOARD.clubViewport), root.find(RAID_BOARD.clubContent));
      playerScroll = new VerticalScroll(root.find(RAID_BOARD.playerViewport), root.find(RAID_BOARD.playerContent));
      tabScroll = new VerticalScroll(root.find(`${RAID_BOARD.tabs}/Viewport`), root.find(RAID_BOARD.tabContent));
      view.afterDraw = (laid) => {
        scroll?.measure(laid[0]!);
        playerScroll?.measure(laid[0]!);
        tabScroll?.measure(laid[0]!);
      };
      void loadBoard(s).catch(failed);
    },
  );
  const ticker = window.setInterval(() => {
    const s = view.scene;
    if (!s || s.expiry <= 0) return;
    setReset(s.trees[0], formatTimeLeft(Math.max(0, s.expiry - now()), session.loc));
    view.invalidate();
  }, 1000);
  /** what a drag or the wheel scrolls: the tabs' column when pressed on it, else the board's list */
  const listScroll = () => (onTabs ? tabScroll : view.scene?.players ? playerScroll : scroll);
  view.onPointer({
    press: (x, y) => {
      const s = view.scene;
      onTabs = !!s && within(s.trees[0].root.find(RAID_BOARD.tabs), view.hits(x, y));
    },
    drag: (dy) => listScroll()?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => listScroll()?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      const root = s.trees[0].root;
      const on = view.hits(x, y);
      const at = (p: string) => root.find(p).active && on.includes(root.find(p));
      if (on.includes(root.find(RAID_BOARD.close))) return nav.back();
      const t = root.find(RAID_BOARD.tabContent).children.findIndex((c) => on.includes(c));
      if (t >= 0) {
        if (t !== tab) {
          tab = t;
          void loadBoard(s).catch(failed);
        }
        return;
      }
      if (s.players) {
        const p = s.players[root.find(RAID_BOARD.playerContent).children.findIndex((c) => on.includes(c))];
        if (p) {
          s.shownPlayer = p;
          return void redraw(s).catch(failed);
        }
        const shown = s.shownPlayer;
        if (shown && at(RAID_BOARD.profileButton)) return nav.push((n) => profileScreen(n, { id: shown.profile.id }));
      }
      const r = root.find(RAID_BOARD.clubContent).children.findIndex((c) => on.includes(c));
      const row = s.rows[r];
      if (row && !s.players) return void showClub(s, row.entry).catch(failed);
      if (at(RAID_BOARD.myClubButton)) return void showMyClub(s).catch(failed);
      if (at(RAID_BOARD.clubButton) && shownClub) {
        const id = shownClub;
        return nav.push((n) => clubHubScreen(n, id));
      }
      if (tappedOutside(on, root.find(RAID_BOARD.scrim), root.find(RAID_BOARD.window), root.find(RAID_BOARD.card), root.find(RAID_BOARD.playerCard), root.find(RAID_BOARD.tabs))) return nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(ticker);
      view.dispose();
      delete window.__arcaneRaidLeaderboard;
    },
  };
}
