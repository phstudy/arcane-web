// The club dungeon (club adventures' card, the club hub's button): the dungeon view over its world, where its maps stand
// in a list scrolled up and down (each map's cave where its list item is, its four node widgets drawn where the view's
// camera sees them; the list opens on the player's map); the
// dungeon's state and timer, the attempts panel (the bonus attempt, the VIP part), the rewards panel, the exchange and
// the leaderboards (club_leaderboard / club_member_leaderboard). A node opens its details (the campaign node details
// view); BATTLE checks what the original checks (club-dungeon-data.ts battleRefusal) and opens the squad select
// (club_dungeon_battle_start); a won battle leaves a door to choose (club-dungeon-doors.ts), opened first whenever
// the dungeon is entered with one pending. A node's member count opens the members on it.
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import {
  ClaimBonusClubDungeonAttemptRequestSchema,
  ClaimBonusClubDungeonAttemptResponseSchema,
  ClubDungeonRequestSchema,
  ClubDungeonResponseSchema,
  ClubDungeonStatusRequestSchema,
  ClubDungeonStatusResponseSchema,
  type Club,
  type ClubDungeon,
  type ClubDungeonNode,
  type ClubDungeonStatus,
  type Player,
} from "../gen/serverproto_pb";
import { motionNow } from "../motion/clock";
import type { StageTree, ViewStage } from "../three/view-stage";
import type { Matrix } from "../ui/layout";
import { formatTimeLeft } from "../ui/time-format";
import { tappedOutside, within } from "../ui/hit";
import { setActive, type ImageRef, type UiTree } from "../ui/tree";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce, type RequestScrim } from "../server-requests";
import * as THREE from "three";
import { locateIcons } from "./bind";
import { CAMPAIGN_TABLES } from "./campaign-data";
import { getClub } from "./club-actions";
import {
  applyDungeonBindings,
  applyNodeWidget,
  applyPlayersPopup,
  applyRewardGroups,
  DUNGEON_VIEW,
  dungeonTexts,
  field,
  NODE,
  NODE_WIDGETS,
  nodeWidgetTexts,
  PLAYERS_POPUP,
  PLAYERS_VIEW,
  playersTexts,
  rewardGroupRows,
  splitAsset,
  WORLD,
  type NodePlayer,
} from "./club-dungeon-bindings";
import {
  attemptsPanel,
  battleRefusal,
  clubDungeonTarget,
  currentIndex,
  currentMapIndex,
  dungeonState,
  MAP_LIST,
  mapItemY,
  mapListOffset,
  mapListRange,
  mapNodes,
  NODES_PER_MAP,
  playersOn,
  selectAlert,
  stateLine,
} from "./club-dungeon-data";
import { clubDungeonDoorsScreen, doorPaths } from "./club-dungeon-doors";
import { followHeader } from "./header-energy";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { hudFor } from "./hud-config";
import { keepingContent, popupView, type Nav } from "./nav";
import { loadNodeDetails, type NodeScene } from "./node-details";
import { DETAILS } from "./node-details-bindings";
import { raidLeaderboardScreen } from "./raid-leaderboard";
import { BoardKind } from "./raid-leaderboard-data";
import { refuse } from "./refusal";
import { rewardIcons, rewardsOfCounts } from "./reward-items";
import { vipStoreItem } from "./saved-squads";
import { plainText } from "./squad-bindings";
import { squadScreen } from "./squad-select";
import { openExchange, storeScreen } from "./store";
import { rafTicker, type Ticker } from "./unit-details";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { MountedStage } from "./view-stage-mount";
import { ScrollAxis, scrollBy, scrollMotionOf } from "../ui/scroll-inertia";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club dungeon shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubDungeon?: { screen: string; texts: Record<string, unknown> };
  }
}

const TABLES = [...CAMPAIGN_TABLES, "vipPerks", "raidConstants", "lockableFeatures"] as const;
const VIP_FEATURE = "VIP";
const BONUS_FEATURE = "CLUB_DUNGEON_BONUS_ATTEMPTS";
/** the club dungeon's lockable feature (its card and hub button show while it is unlocked) */
export const CLUB_DUNGEON_FEATURE = "CLUB_DUNGEON";

/** whether the player has the club dungeon (the server's unlock rule decides) */
export const clubDungeonUnlocked = (p: Pick<Player, "unlockedFeatures" | "disabledFeatures">): boolean => featureUnlocked(p, featureId(CLUB_DUNGEON_FEATURE));

const publishHook = (screen: string, texts: Record<string, unknown>) => {
  if (exposeForTests()) window.__arcaneClubDungeon = { screen, texts };
};

/** the dungeon's status for the player (its badge input is set from every answer) */
export async function fetchDungeonStatus(session: Pick<Session, "badges">, scrim: RequestScrim = LIGHT_SCRIM): Promise<ClubDungeonStatus | undefined> {
  const status = (await read(session, "club_dungeon_status", create(ClubDungeonStatusRequestSchema, {}), ClubDungeonStatusResponseSchema, scrim)).status;
  session.badges.set("clubDungeon", status);
  return status;
}

async function fetchDungeon(session: Session): Promise<ClubDungeon | undefined> {
  return (await read(session, "club_dungeon", create(ClubDungeonRequestSchema, {}), ClubDungeonResponseSchema, NO_SCRIM)).dungeon;
}

/** a node of the dungeon by its global index */
const nodeAt = (d: ClubDungeon, index: number): ClubDungeonNode | undefined => d.maps[Math.floor(index / NODES_PER_MAP)]?.nodes[index % NODES_PER_MAP];

/** the furthest node of the player and the members on the map (the rewards panel marks its group) */
const furthestNode = (s: ClubDungeonStatus): number => Math.max(currentIndex(s), ...s.otherPlayers.map((p) => currentIndex(p)));

interface DungeonScene extends Scene {
  /** the node widgets first (drawn under the overlay), then the overlay and the header */
  trees: UiTree[];
  view: UiTree;
  hud: UiTree;
  gd: Gamedata;
  player: Player;
  club: Club | null;
  dungeon: ClubDungeon;
  status: ClubDungeonStatus;
  /** the map the list opened on: the player's (0-based) */
  map: number;
  /** each map's node widgets, each a world-space canvas placed where the camera sees it */
  maps: (UiTree & { toScreen?: Matrix; distance?: number })[][];
  /** the map list's scroll (canvas units: how far it is scrolled; past either end while it springs back) */
  list: ScrollAxis;
  /** the map list as a drag moves it (its scale: screen pixels per world canvas unit, as of the last drag) */
  listTarget: { axis: ScrollAxis; along: "y"; pixelsPerUnit: number };
  rewardsShown: boolean;
  icons: Map<string, ImageRef>;
}

export interface DungeonOptions {
  now?: () => number;
  ticker?: Ticker;
  /** no 3D world (tests): the node widgets are not placed */
  noStage?: boolean;
}

/** the map list's scroll, opening on map `index` (its scroll rect's motion; the canvas is its viewport) */
function mapList(view: UiTree, maps: number, index: number): Pick<DungeonScene, "list" | "listTarget"> {
  const list = new ScrollAxis(scrollMotionOf(view.root.find(WORLD.list)));
  list.viewSize = MAP_LIST.canvasHeight;
  list.setRange(mapListRange(maps));
  list.to(mapListOffset(maps, index));
  return { list, listTarget: { axis: list, along: "y", pixelsPerUnit: 1 } };
}

export function clubDungeonScreen(nav: Nav, options: DungeonOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<DungeonScene>("club-dungeon", "club dungeon");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  const stopHud = followHeader(nav, view);
  let mount: MountedStage | null = null;
  /** each map's copy on the stage (null until it came) */
  let mapTrees: (StageTree | null)[] = [];
  let disposed = false;
  let selected: number | null = null;

  const publish = () => {
    const s = view.scene;
    if (!s) return;
    const nodes = s.maps[s.map] ?? [];
    publishHook("dungeon", {
      ...dungeonTexts(s.view),
      viewTree: s.trees.indexOf(s.view),
      nodeTrees: nodes.map((n) => s.trees.indexOf(n)),
      map: s.map,
      maps: s.maps.length,
      offset: s.list.offset,
      range: mapListRange(s.maps.length),
      placedMaps: s.maps.map((m) => m.some((n) => !!n.toScreen)),
      nodes: nodes.map((n) => ({ ...nodeWidgetTexts(n.root), placed: !!n.toScreen, at: n.toScreen ? [n.toScreen[4], n.toScreen[5]] : null })),
      rewards: s.rewardsShown,
    });
  };

  /** binds the overlay from the status now */
  const bind = (s: DungeonScene) => {
    const t = now();
    const state = dungeonState(s.dungeon, t);
    const line = stateLine(s.dungeon, state);
    const vip = Number(s.player.vipExpireTimestamp) > t;
    const panel = attemptsPanel(s.status, {
      vipFeature: featureUnlocked(s.player, featureId(VIP_FEATURE)),
      vip,
      vipBonus: Number((s.gd.single("vipPerks") as { cavernCrawlBonusAttempts?: number }).cavernCrawlBonusAttempts ?? 0),
      bonusFeature: featureUnlocked(s.player, featureId(BONUS_FEATURE)),
    });
    applyDungeonBindings(s.view, { state, stateKey: line.key, timer: line.until !== null ? formatTimeLeft(line.until - t, session.loc) : null, attempts: panel, reset: formatTimeLeft(panel.resetAt - t, session.loc) }, session.loc);
    s.maps.forEach((nodes, map) => {
      const models = mapNodes(s.dungeon, s.status, map);
      nodes.forEach((n, i) => {
        const m = models[i];
        setActive(n.root, !!m);
        if (m) applyNodeWidget(n.root, m, selected === m.index, s.view);
      });
    });
  };

  view.run(
    async () => {
      const [gd, player, status, dungeon, v, hud] = await Promise.all([
        session.gamedata(...TABLES),
        session.player(),
        fetchDungeonStatus(session),
        fetchDungeon(session),
        session.assets.prefab(DUNGEON_VIEW),
        session.assets.prefab(HUD_VIEW),
      ]);
      if (!status || !dungeon) throw new Error("the server sent no club dungeon");
      const club = player.clubId ? await getClub(session, player.clubId).catch(() => null) : null;
      const map = currentMapIndex(dungeon, status);
      const maps = await Promise.all(
        dungeon.maps.map(async (m) => {
          const [bundle, prefab] = splitAsset(m.mapPrefab);
          const mapView = await session.assets.prefab(bundle, prefab);
          return NODE_WIDGETS.map((path) => ({ ...mapView, root: mapView.root.find(path) }));
        }),
      );
      const groups = rewardGroupRows(dungeon.rewardGroups, furthestNode(status), session.loc, (g) => rewardsOfCounts(g.rewards, gd));
      const icons = await locateIcons(session.assets, groups.flatMap((g) => rewardIcons(g.rewards)));
      applyRewardGroups(v, groups, icons, false);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "clubDungeon"));
      const trees = [...maps.flat(), v, hud];
      return { trees, view: v, hud, images: await sceneImages(session.assets, trees), gd, player, club, dungeon, status, map, maps, ...mapList(v, maps.length, map), rewardsShown: false, icons };
    },
    "the club dungeon",
    (e) => nav.log(e),
    (s) => {
      // a won battle's door is still to choose: the door select first, as the original enters it
      if (s.status.hasPendingDoorSelection) return nav.push((n) => clubDungeonDoorsScreen(n));
      session.badges.sawClubDungeon(s.status.dungeonId);
      bind(s);
      view.draw();
      publish();
      if (!options.noStage) void showWorld(s);
    },
  );

  /** the view's world on the stage; each map where its list item stands (its own scale, the item's place), the node
   *  widgets following it */
  const showWorld = async (s: DungeonScene) => {
    try {
      const m = new MountedStage(session.assets, { bundle: DUNGEON_VIEW, prefab: "ClubDungeonView", tree: s.view, camera: WORLD.camera });
      mount = m;
      view.underlay(m.canvas);
      view.attachStage(s.view, m.binding);
      mapTrees = s.dungeon.maps.map(() => null);
      // the player's map first: it is the one in sight
      const order = s.dungeon.maps.map((_, i) => i).sort((a, b) => Number(b === s.map) - Number(a === s.map));
      for (const i of order) {
        const tree = await m.addPrefabAt(s.dungeon.maps[i]!.mapPrefab, WORLD.canvas);
        if (disposed || !tree) return;
        // a map's doors belong to the door select: the dungeon shows its node widgets only
        const root = s.maps[i]?.[0]?.root.parent;
        if (root) for (const p of doorPaths(root)) if (tree.find(p) >= 0) tree.node(tree.find(p)).setActive(false);
        mapTrees[i] = tree;
        placeMaps(s);
      }
    } catch (e) {
      console.warn("club dungeon world:", e);
    }
  };

  /** each map at its list item's centre, as the list is scrolled */
  const placeMaps = (s: DungeonScene) => mapTrees.forEach((t, i) => t?.rootPosition.set(0, mapItemY(i, s.list.offset), 0));

  const stopTicker = (options.ticker ?? rafTicker)(() => {
    const s = view.scene;
    const stage = mount?.stage;
    if (!s || disposed) return;
    bind(s);
    if (stage) {
      stage.resize(view.canvas.width, view.canvas.height);
      placeMaps(s);
      stage.update(motionNow());
      s.maps.forEach((nodes, map) => {
        const tree = mapTrees[map];
        nodes.forEach((n, i) => {
          n.toScreen = tree ? canvasOnScreen(stage, tree, NODE_WIDGETS[i]!) : undefined;
          n.distance = tree ? canvasDistance(stage, tree, NODE_WIDGETS[i]!) : Infinity;
        });
      });
    }
    s.trees = [...s.maps.flat().filter((n) => n.toScreen), s.view, s.hud];
    view.invalidate();
    publish();
  });

  const openNode = (s: DungeonScene, index: number) => {
    const alert = selectAlert(s.status, index);
    if (alert) refuse(session.assets, view, plainText(session.loc.t(alert)), "default");
    const node = nodeAt(s.dungeon, index);
    if (!node) return;
    selected = index;
    nav.push(popupView((n) => dungeonNodeScreen(n, s, node, index, now, () => (selected = null))));
  };

  const openPlayers = (s: DungeonScene, index: number) => {
    const ids = playersOn(s.status, index);
    const roster = new Map((s.club?.roster ?? []).map((e) => [e.player?.id ?? "", e.player] as const));
    const players: NodePlayer[] = ids.map((id) => ({ name: roster.get(id)?.username ?? id, level: Number(roster.get(id)?.level ?? 0n) }));
    nav.push(popupView((n) => dungeonPlayersScreen(n, players)));
  };

  const claimBonus = async (s: DungeonScene) => {
    const got = await sendOnce(session, "club dungeon bonus attempt", LIGHT_SCRIM, (send) => send.call("bonus_club_dungeon_attempt", create(ClaimBonusClubDungeonAttemptRequestSchema, {}), ClaimBonusClubDungeonAttemptResponseSchema));
    if (got === "busy" || disposed) return;
    refuse(session.assets, view, plainText(session.loc.t("CLUB_DUNGEON_BONUS_ATTEMPTS_CLAIMED")), "default");
    s.status = (await fetchDungeonStatus(session)) ?? s.status;
    bind(s);
    view.invalidate();
  };

  view.onPointer({
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      const hudAt = s.trees.indexOf(s.hud);
      const onHud = view.hitsIn(hudAt, x, y);
      if (onHud.includes(s.hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(s.hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(s.trees.indexOf(s.view), x, y);
      const at = (name: string) => field(s.view, name).active && on.includes(field(s.view, name));
      if (at("BonusAttemptVideoButton")) return void claimBonus(s).catch((e: unknown) => nav.log(e));
      if (at("VIPButton") || at("VIPBonusAttemptButton")) return toVipStore();
      if (at("ShipmentButton")) return openExchange(nav, "club");
      if (at("LeaderboardButton")) return nav.push(popupView((n) => raidLeaderboardScreen(n, { board: { kind: BoardKind.ClubDungeon, raidId: 0n }, raids: async () => [] })));
      if (at("RewardsButton")) {
        s.rewardsShown = !s.rewardsShown;
        setActive(field(s.view, "RewardsWidget"), s.rewardsShown);
        return view.invalidate();
      }
      if (s.rewardsShown && !on.includes(field(s.view, "RewardsWidget"))) {
        s.rewardsShown = false;
        setActive(field(s.view, "RewardsWidget"), false);
        return view.invalidate();
      }
      // the node widgets are world canvases: the press goes to the nearest one with a raycast target under it
      const widgets = s.maps.flatMap((nodes, map) => nodes.map((n, i) => ({ n, index: map * NODES_PER_MAP + i })));
      const hit = view.worldRaycastAt(widgets.map(({ n }) => ({ tree: n.root.active ? s.trees.indexOf(n) : -1, distance: n.distance ?? Infinity })), x, y);
      const found = hit ? widgets.find(({ n }) => s.trees.indexOf(n) === hit.tree) : undefined;
      if (found) {
        const { n, index } = found;
        if (n.root.find(NODE.players).active && within(n.root.find(NODE.players), hit!.path)) return openPlayers(s, index);
        if (within(n.root.find(NODE.button), hit!.path)) return openNode(s, index);
      }
    },
    // the map list scrolls up and down: a drag moves it by the canvas units the drag covers on the world canvas
    drag(dy) {
      const s = view.scene;
      const stage = mount?.stage;
      const tree = mount?.view;
      if (!s || !stage || !tree) return;
      const at = canvasOnScreen(stage, tree, WORLD.canvas);
      const unit = at ? Math.hypot(at[2], at[3]) : 0;
      if (!unit) return;
      // the list moves as its scroll rect moves it (past its ends with a rubber band; on after the release)
      s.listTarget.pixelsPerUnit = unit;
      scrollBy(s.listTarget, -dy);
    },
  });

  const toVipStore = () => void session.gamedata("vipPerks").then((gd) => nav.push((n) => storeScreen(n, { item: vipStoreItem(gd) })));

  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopTicker();
      stopHud();
      mount?.dispose();
      view.dispose();
      delete window.__arcaneClubDungeon;
    },
  };
}

const tmpM = new THREE.Matrix4();
const tmpV = new THREE.Vector3();
const s0 = new THREE.Vector2();
const s1 = new THREE.Vector2();
const s2 = new THREE.Vector2();

/**
 * Where the stage's camera sees a world-space canvas of `tree` (its rect space, y up, origin at its pivot, mapped to
 * the canvas's pixels by the plane's projection at its origin); undefined while it is not on the stage.
 */
export function canvasOnScreen(stage: ViewStage, tree: StageTree, path: string): Matrix | undefined {
  const at = tree.find(path);
  if (at < 0 || !tree.rig.poses[at]!.active) return undefined;
  tree.clientWorld(at, tmpM);
  // a canvas point (x, y) in the engine is (−x, y) in the client's mirrored space
  const o = stage.toScreen(tmpV.set(0, 0, 0).applyMatrix4(tmpM), s0);
  const x = stage.toScreen(tmpV.set(-1, 0, 0).applyMatrix4(tmpM), s1);
  const y = stage.toScreen(tmpV.set(0, 1, 0).applyMatrix4(tmpM), s2);
  return [x.x - o.x, x.y - o.y, y.x - o.x, y.y - o.y, o.x, o.y];
}

/**
 * How far in front of the stage's camera a world-space canvas of `tree` stands (its origin's depth along the view): the
 * event system gives a press over overlapping world canvases to the nearest one. Infinity while it is not on the stage.
 */
export function canvasDistance(stage: ViewStage, tree: StageTree, path: string): number {
  const at = tree.find(path);
  if (at < 0 || !tree.rig.poses[at]!.active) return Infinity;
  stage.camera.updateMatrixWorld();
  return -tmpV.setFromMatrixPosition(tree.clientWorld(at, tmpM)).applyMatrix4(stage.camera.matrixWorldInverse).z;
}

/**
 * A node's details over the dungeon (the campaign node details view: its enemies, its rewards); BATTLE refuses as the
 * original does (another node, joined after the start, the dungeon not running, no attempts left), else the squad
 * select of the club dungeon in its place.
 */
function dungeonNodeScreen(nav: Nav, s: DungeonScene, node: ClubDungeonNode, index: number, now: () => number, closed: () => void): Screen {
  const session = nav.session;
  const view = new ViewCanvas<NodeScene>("club-dungeon-node", "club dungeon node", true);
  const stopHud = followHeader(nav, view);
  view.run(
    async () => (node.battleData ? loadNodeDetails(session.assets, session.loc, s.gd, s.player, node.battleData) : Promise.reject(new Error("the node has no battle"))),
    "the node",
    (e) => nav.log(e),
    (scene) => publishHook("node", { index, battle: scene.trees[0].root.find(DETAILS.battle).active }),
  );
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [details, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      if (on.includes(details.root.find(DETAILS.battle))) {
        const why = battleRefusal(s.status, dungeonState(s.dungeon, now()), index);
        if (why) return refuse(session.assets, view, plainText(session.loc.t(why)));
        return nav.replace(keepingContent((n) => squadScreen(n, () => clubDungeonTarget(node))));
      }
      if (!on.includes(details.root.find(DETAILS.panel))) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      closed();
      stopHud();
      view.dispose();
    },
  };
}

/** The club members standing on a node. */
function dungeonPlayersScreen(nav: Nav, players: readonly NodePlayer[]): Screen {
  const session = nav.session;
  const view = new ViewCanvas<Scene>("club-dungeon-players", "club dungeon players", true);
  view.run(
    async () => {
      const v = await session.assets.prefab(PLAYERS_VIEW);
      applyPlayersPopup(v, players, session.loc);
      return { trees: [v], images: await sceneImages(session.assets, [v]) };
    },
    "the players",
    (e) => nav.log(e),
    (scene) => publishHook("players", playersTexts(scene.trees[0]!)),
  );
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const on = view.hitsIn(0, x, y);
      const root = scene.trees[0]!.root;
      if (on.includes(root.find(PLAYERS_POPUP.close)) || tappedOutside(on, root.find(PLAYERS_POPUP.scrim), root.find(PLAYERS_POPUP.window))) nav.back();
    },
  });
  return { el: view.el, dispose: () => view.dispose() };
}

