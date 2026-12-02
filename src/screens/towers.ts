// The tower screens. The tower select (home Tower) lists the Towers of Endurance's maps (tower, tower_status); an open
// map opens its tower. A tower event's map opens its tower from the limited time events. The tower screen draws the
// map's 3D scene (three/tower-world.ts) behind the tower view: dragging climbs the camera along the scene's dolly
// clip, and a banner per floor stands on the floor's marker. A tap on a floor opens its details over the view (its
// enemies with the health they kept on the current floor, its rewards, BATTLE); BATTLE opens the squad select for the
// floor (towers-data.ts towerTarget: the heroes' kept health, the fallen left out), the battle ends through its tower
// mode and the tower shows again with the server's status. RESTART (refresh_tower), the progression chest
// (claim_tower_progression_loot), AUTO COMPLETE (tower_event_auto_win) and the VIP auto win (tower_auto_win) are sent
// once; all but the chest ask first in a dialog (confirm-dialog.ts), and the checkpoint's info says what checkpoints
// are in one; the milestones open their rewards (milestone screen). The server's cache expiry
// pushes for tower_status refetch the status.
import { frameStep } from "../motion/clock";
import { cancelFrame, nextFrame } from "../frame-rate";
import { headerEnergyTaps } from "./header-energy";
import { bindLockableFeatures } from "./lockable-features";
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { TowerSceneData } from "../content/tower-scene";
import {
  ClaimEventMilestoneRewardRequestSchema,
  ClaimEventMilestoneRewardResponseSchema,
  ClaimTowerProgressionLootRequestSchema,
  ClaimTowerProgressionLootResponseSchema,
  DynamicMessageType,
  ExpireRpcCacheMessageSchema,
  GetEventMilestoneRewardsRequestSchema,
  GetEventMilestoneRewardsResponseSchema,
  RefreshTowerRequestSchema,
  RefreshTowerResponseSchema,
  TowerAutoWinRequestSchema,
  TowerAutoWinResponseSchema,
  TowerEventAutoWinRequestSchema,
  TowerEventAutoWinResponseSchema,
  TowerRequestSchema,
  TowerResponseSchema,
  TowerStatusRequestSchema,
  TowerStatusResponseSchema,
  type EventMilestoneRewardTable,
  type InventoryDelta,
  type Player,
  type Tower,
  type TowerMap,
  type TowerStatus,
} from "../gen/serverproto_pb";
import { TowerWorld } from "../three/tower-world";
import { postPrograms } from "../three/unity-post";
import type { PostShaders } from "../content/post-shaders";
import { HorizontalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, type ImageRef, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { CAMPAIGN_TABLES, restrictionPasses } from "./campaign-data";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor, type HudExtra } from "./hud-config";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { applyNodeDetailsBindings, DETAILS, DETAILS_VIEW, enemyCards, nodeDetailsData, nodeDetailsTexts, type NodeDetailsData } from "./node-details-bindings";
import { EnemyHold } from "./mini-unit-details";
import { InstantBattlePopup, towerEventInstant } from "./instant-battle-popup";
import { bindAutoWinFace, INSTANT_FEATURE } from "./instant-battle";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { levelUpScreen } from "./level-up";
import type { PlayerLevelUp } from "../gen/serverproto_pb";
import { claimOnce, type Granted } from "./reward-claims";
import { packOpeningScreen } from "./pack-opening";
import { TOWER_CHEST_REWARDS_S } from "../motion/recipes";
import { rangeText } from "./reward-items";
import { ConfirmDialog } from "./confirm-dialog";
import { rosterLook } from "./roster-bindings";
import { squadScreen } from "./squad-select";
import { openExchange, storeScreen } from "./store";
import {
  applyMilestoneBindings,
  applySelectBindings,
  applyTowerViewBindings,
  firstUnclaimed,
  floorNodes,
  MILESTONE,
  MILESTONE_ITEM,
  MILESTONE_VIEW,
  milestoneIcons,
  milestoneRows,
  milestoneTexts,
  milestoneTimer,
  SELECT,
  SELECT_VIEW,
  selectIcons,
  selectTexts,
  DETAILS_SIM,
  TOWER,
  TOWER_VIEW,
  towerViewTexts,
  FLOOR,
  type MilestoneViewData,
} from "./towers-bindings";
import {
  allHeroesDown,
  autoCompleteTap,
  canClaimChest,
  isVip,
  simTap,
  towerHudItems,
  vipAutoWinTap,
  type HudIds,
  firstSelectIndex,
  towerCardIndex,
  floorBanners,
  floorTap,
  heroStates,
  idOf,
  isEventTower,
  isFinalMap,
  selectCards,
  statusOf,
  towerTarget,
  towerViewState,
  type FloorTap,
  type TowerId,
} from "./towers-data";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce, type Sender } from "../server-requests";
import { alertLayer, refuse } from "./refusal";
import type { AlertAudio } from "./alert-text";
import { applyInstantRewards, instantRewards, instantRewardsTap, instantRewardsTexts, INSTANT_REWARDS_VIEW } from "./instant-battle-rewards";
import { milestoneInfoTexts, openMilestoneInfo, type MilestoneKind } from "./milestone-popups";
import { PopupLayer } from "./popup-layer";
import { serverNow } from "../net/server-clock";
import { answerPointAt } from "./guide-targets";

declare global {
  interface Window {
    /** what the tower screens show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneTowers?: { select?: ReturnType<typeof selectTexts>; tower?: ReturnType<typeof towerViewTexts> & { details: ReturnType<typeof nodeDetailsTexts> | null; time: number; dialog: ReturnType<ConfirmDialog["texts"]>; rewards: ReturnType<typeof instantRewardsTexts> | null }; milestones?: ReturnType<typeof milestoneTexts>; info?: ReturnType<typeof milestoneInfoTexts> | null; notice: string };
  }
}

const TOWER_TABLES = [...CAMPAIGN_TABLES];

const now = serverNow;

async function fetchTower(session: Session, towerId?: bigint): Promise<Tower> {
  const res = await read(session, "tower", create(TowerRequestSchema, towerId === undefined ? {} : { towersDefIds: [towerId] }), TowerResponseSchema, NO_SCRIM);
  const t = res.tower ?? res.towers[0];
  if (!t) throw new Error("the server sent no tower");
  return t;
}

async function fetchStatuses(session: Session, ids: TowerId[]): Promise<TowerStatus[]> {
  const res = await read(session, "tower_status", create(TowerStatusRequestSchema, { towers: ids }), TowerStatusResponseSchema, NO_SCRIM);
  return res.statuses.length ? res.statuses : res.status ? [res.status] : [];
}

/** the gamedata ids the tower header shows (constants.currencyIds / energyIds) */
function hudIds(gd: Gamedata): HudIds {
  const c = gd.single("constants") as { currencyIds?: { tower?: number; premium?: number }; energyIds?: { towerEvent?: { itemId?: number } } };
  return { towerCurrency: Number(c.currencyIds?.tower ?? 0), premium: Number(c.currencyIds?.premium ?? 31), towerEventEnergy: Number(c.energyIds?.towerEvent?.itemId ?? 0) };
}

/** binds the header for a map (towers-data.ts towerHudItems; none: the tower select's tower currency) */
async function bindTowerHud(session: Session, gd: Gamedata, player: Player, hud: UiTree, extra: HudExtra): Promise<void> {
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "towers", extra));
}

// ---- tower select ------------------------------------------------------------------------------------------------

interface SelectScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  maps: TowerMap[];
  statuses: TowerStatus[];
}

export function towerSelectScreen(nav: Nav): Screen {
  const session = nav.session;
  const view = new ViewCanvas<SelectScene>("towers", "tower select");
  let scroll: HorizontalScroll | null = null;
  let notice = "";
  /** a tower the select refuses: the plain alert (the published notice says it too) */
  const refused = (text: string) => {
    notice = text;
    refuse(session.assets, view, text, "default");
    publish();
  };
  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcaneTowers = { select: selectTexts(view.scene.trees[0]), notice };
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(
    async () => {
      const [gd, player, tower] = await Promise.all([session.gamedata(...TOWER_TABLES), session.player(), fetchTower(session)]);
      const maps = [...tower.maps];
      const statuses = await fetchStatuses(session, []);
      const [sel, hud] = await Promise.all([session.assets.prefab(SELECT_VIEW), session.assets.prefab(HUD_VIEW)]);
      const cards = selectCards(maps, statuses);
      const icons = await locateIcons(session.assets, selectIcons(cards, gd));
      applySelectBindings(sel, cards, session.loc, icons, gd);
      await bindTowerHud(session, gd, player, hud, maps[0] ? towerHudItems(maps[0], hudIds(gd)) : { currencies: [hudIds(gd).towerCurrency] });
      return { trees: [sel, hud], images: await sceneImages(session.assets, [sel, hud]), maps, statuses };
    },
    "the towers",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new HorizontalScroll(root.find(`${SELECT.list}/Viewport`), root.find(SELECT.content));
      // a guide's "*tower:…" names a tower's card: the list scrolls to it (asked from the first draw on)
      answerPointAt(scene.trees[0], "TowerSelectView", (t) => {
        const i = towerCardIndex(scene.maps, t);
        if (i < 0) return undefined;
        goToIndex(i);
        return root.find(SELECT.content).children[i];
      });
      view.draw();
      // to the first tower whose chest is still to claim
      goToIndex(firstSelectIndex(scene.maps, scene.statuses));
      publish();
    },
  );
  const move = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };
  /** the list's card `i` to the start, as far as the list goes */
  const goToIndex = (i: number) => {
    const offset = scroll?.indexOffset(view.laid[0] ?? [], i);
    if (offset != null && scroll!.to(offset)) view.draw();
  };
  view.onPointer({
    drag: (_dy, dx) => move(-dx),
    wheel: (dy) => move(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [sel, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const i = sel.root.find(SELECT.content).children.findIndex((c) => on.includes(c));
      const m = scene.maps[i];
      if (!m) return;
      if (!statusOf(scene.statuses, idOf(m))) return refused(session.loc.t("TOWER_SELECT_TOWER_LOCKED"));
      nav.push((n) => towerScreen(n, idOf(m)));
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneTowers;
    },
  };
}

// ---- tower -------------------------------------------------------------------------------------------------------

interface TowerScene extends Scene {
  /** drawn in order: the tower view, the floor details (shown while open), the header, the enemy's mini details while held */
  trees: [view: UiTree, details: UiTree, hud: UiTree, ...over: UiTree[]];
  gd: Gamedata;
  tower: Tower;
  map: TowerMap;
  status: TowerStatus;
  world: TowerSceneData | null;
  /** the pipeline's post-processing programs for the scene */
  post: PostShaders | null;
  icons: Map<string, ImageRef>;
}

export interface TowerOptions {
  /** where a restarted tower event goes (the limited time events): default back */
  afterEventRestart?: (nav: Nav) => void;
  /** the VIP store a non-VIP's VIP button opens */
  store?: ScreenFactory;
}

/** The scene bundle of a map ("<bundle>/<prefab>" → bundle). */
const sceneBundle = (m: TowerMap): string => m.scene.split("/")[0] ?? m.scene;

export function towerScreen(nav: Nav, id: TowerId, options: TowerOptions = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<TowerScene>("tower", "tower", true);
  const worldCanvas = document.createElement("canvas");
  worldCanvas.className = "world";
  worldCanvas.setAttribute("aria-label", "tower scene");
  view.underlay(worldCanvas);
  const world = new TowerWorld(worldCanvas);
  let disposed = false;
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  /** the scroll's normalized position (0: the foot of the tower) */
  let pos = 0;
  let selected: number | null = null;
  let details: Extract<FloorTap, { kind: "details" }> | null = null;
  let notice = "";

  const say = (text: string) => {
    notice = text;
    if (text) refuse(nav.session.assets, view, text, "default");
    publish();
  };
  /** a battle the tower refuses: the negative alert (the published notice says it too) */
  const refused = (text: string, audio: AlertAudio = "negative") => {
    notice = text;
    refuse(session.assets, view, text, audio);
    publish();
  };
  const failed = (e: unknown) => {
    nav.log(e);
  };
  const timeOf = (p: number) => world.duration * Math.min(1, Math.max(0, p));
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneTowers = { tower: { ...towerViewTexts(scene.trees[0]), details: details ? nodeDetailsTexts(scene.trees[1]) : null, time: timeOf(pos), dialog: dialog.texts(), rewards: rewardsPopup ? instantRewardsTexts(rewardsPopup) : null }, notice };
    window.__arcaneInstant = instantPopup?.texts() ?? undefined;
  };

  /** the floor banners' places on the overlay canvas for the camera now (from the last layout of the view) */
  const bannerPlaces = (scene: TowerScene) => {
    const data = scene.world;
    if (!data) return scene.map.nodes.map(() => null);
    const overlay = scene.trees[0].root.find(TOWER.overlay);
    const laid = view.laid[0]?.find((l) => l.node === overlay);
    if (!laid) return scene.map.nodes.map(() => null);
    const [a, , , d, e, f] = laid.matrix;
    return scene.map.nodes.map((_, i) => {
      const p = data.markers[i] && world.project(data.markers[i]!);
      return p ? { x: (p.x - e) / a, y: (p.y - f) / d } : null;
    });
  };

  const bindView = (scene: TowerScene, player: Player) => {
    bindLockableFeatures(scene.trees[0], player);
    const final = isFinalMap(scene.tower.maps.length, scene.map);
    const state = towerViewState(scene.map, scene.status, final, now());
    const iconName = String(scene.gd.byId("inventoryItem").get(Number(state.autoComplete.costId))?.icon ?? "");
    applyTowerViewBindings(
      scene.trees[0],
      {
        state,
        banners: floorBanners(scene.map, scene.status, selected),
        at: bannerPlaces(scene),
        refreshText: state.refresh.timerAt !== null ? formatTimeLeft(state.refresh.timerAt - now(), session.loc) : "",
        vip: isEventTower(scene.map) ? null : { member: isVip(player, now()) },
        autoCompleteIcon: iconName,
        shipments: !isEventTower(scene.map) || scene.map.shipmentDefIdOverride !== 0n,
      },
      session.loc,
      scene.icons,
    );
    refreshHudCounts(scene.trees[2], player, view);
  };

  /** poses the camera at the scroll's time, renders the scene, places the banners, draws the view */
  const frame = async () => {
    const scene = view.scene;
    if (!scene || disposed) return;
    world.setTime(timeOf(pos));
    world.render();
    bindView(scene, await session.player());
    if (disposed) return;
    view.draw();
    publish();
  };
  let pending = 0;
  const redraw = () => {
    if (pending) return;
    pending = nextFrame(() => {
      pending = 0;
      void frame().catch(failed);
    });
  };

  /** the chest's animation runs on the app's frames for a while (its opening) */
  let chestFrame = 0;
  /** the chest's animator runs every frame while the tower shows, as the game's does (its idle and its opening) */
  const animateChest = () => {
    if (chestFrame) return;
    let last = 0;
    const step = (t: number) => {
      world.tick(last ? frameStep((t - last) / 1000) : 0);
      last = t;
      void frame().catch(failed);
      chestFrame = disposed ? 0 : nextFrame(step);
    };
    chestFrame = nextFrame(step);
  };
  /** the progression chest's model in the scene: open once claimed, else closed */
  const showChest = (scene: TowerScene) => {
    const d = scene.world?.chestModel;
    if (!d) return;
    session.assets
      .unit(`${sceneBundle(scene.map)}/${d.ref}`)
      .then((data) => {
        if (disposed) return;
        world.setChest(data, d.parent);
        if (scene.status.claimedProgressionLoot) world.chestState("open");
        animateChest();
      })
      .catch((e: unknown) => console.warn("tower chest:", e));
  };

  const goToFloor = (scene: TowerScene, i: number) => {
    const d = scene.world;
    if (!d || !world.duration) return;
    const at = d.goTo[Math.min(Math.max(i, 0), d.goTo.length - 1)] ?? 0;
    pos = at / world.duration;
  };

  /** the camera to the progression chest (its clip time; past the clip's end: the end) */
  const goToChest = (scene: TowerScene) => {
    const d = scene.world;
    if (!d || !world.duration) return;
    pos = Math.min(1, Math.max(0, d.chestGoTo / world.duration));
  };

  const bindDetails = async (scene: TowerScene) => {
    const tree = scene.trees[1];
    tree.root.active = !!details;
    if (!details) return;
    const player = await session.player();
    const data = nodeDetailsData(details.node, scene.gd);
    data.boss = null; // the tower's details show no boss card (the boss highlight is the campaign's)
    data.bossPreview = null;
    if (details.enemies) {
      const s = details.node.enemyStats;
      data.enemies = details.enemies.map((e) => ({
        definitionId: e.preview.contentId,
        level: Number(s?.level ?? 0n),
        rarity: Number(s?.rarity ?? 0n),
        gearTier: Number(s?.gearTier ?? 0n),
        portrait: e.preview.icon,
        stone: null,
        ...(e.health ? { health: e.health.alive ? e.health.percent : 0 } : {}),
      }));
      data.enemyPreviews = details.enemies.map((e) => e.preview);
    }
    detailsData = data;
    if (!details.firstTime) data.rewards = data.rewards.filter((r) => !r.firstTime);
    const icons = await locateIcons(session.assets, [...data.enemies.map((e) => e.portrait), ...data.rewards.map((r) => r.icon)]);
    for (const [k, v] of icons) scene.icons.set(k, v);
    applyNodeDetailsBindings(tree, data, session.loc, rosterLook(scene.gd), scene.icons);
    // BATTLE: hidden on a floor won (event towers replay it instantly), dimmed on a floor above
    const battle = tree.root.find(DETAILS.battle);
    setActive(battle, details.battle !== 2);
    // the instant battle button: shown for event towers (usable on a won floor), dimmed when not usable
    const sim = tree.root.find(DETAILS_SIM);
    setActive(sim, details.sim !== 0);
    // its face as on a campaign node: the floor's entry cost and the instant battle feature's lock
    const costId = Number(details.node.entryCostId ?? 0n);
    const costIcon = String(scene.gd.byId("inventoryItem").get(costId)?.icon ?? "");
    for (const [k, v] of await locateIcons(session.assets, [costIcon])) scene.icons.set(k, v);
    bindAutoWinFace(tree, { locked: !featureUnlocked(player, featureId(INSTANT_FEATURE)), cost: String(details.node.entryCostCount ?? 0n), costIcon }, session.loc, scene.icons);
    const simImg = sim.component("Image");
    if (simImg) simImg.color = [simImg.color[0], simImg.color[1], simImg.color[2], details.sim === 3 ? 1 : 0.5];
    const img = battle.component("Image");
    if (img) img.color = [img.color[0], img.color[1], img.color[2], details.battle === 0 && !details.autoWinUsed && passes(scene, player) ? 1 : 0.5];
    await fetchMissingImages(session.assets, scene, [tree]);
  };

  /** the squad the floor asks for can be fielded from the heroes still standing */
  const passes = (scene: TowerScene, player: Player) => {
    const states = heroStates(scene.status);
    const standing = { ...player, unitInventory: player.unitInventory.filter((u) => states.get(u.definitionId)?.alive !== false) } as Player;
    return restrictionPasses(scene.gd, standing, Number(details?.node.battleRestriction ?? 0n));
  };

  const load = async (): Promise<TowerScene> => {
    const [gd, player, tower] = await Promise.all([session.gamedata(...TOWER_TABLES), session.player(), fetchTower(session, id.towerId)]);
    const map = tower.maps.find((m) => m.id?.mapId === id.mapId);
    if (!map) throw new Error(`the tower has no map ${id.mapId}`);
    const [statuses, v, det, hud, sceneData, post] = await Promise.all([
      fetchStatuses(session, [id]),
      session.assets.prefab(TOWER_VIEW),
      session.assets.prefab(DETAILS_VIEW),
      session.assets.prefab(HUD_VIEW),
      session.assets.towerScene(sceneBundle(map)).catch((e: unknown) => {
        console.warn(`tower scene ${map.scene}:`, e);
        return null;
      }),
      postPrograms(session.assets),
    ]);
    const status = statusOf(statuses, id);
    if (!status) throw new Error("the server sent no status for this tower");
    await bindTowerHud(session, gd, player, hud, towerHudItems(map, hudIds(gd)));
    det.root.active = false;
    const scene: TowerScene = { trees: [v, det, hud], images: new Map(), gd, tower, map, status, world: sceneData, post, icons: new Map() };
    const iconName = String(gd.byId("inventoryItem").get(Number(map.autoCompleteCostId))?.icon ?? "");
    if (iconName.includes("/")) for (const [k, val] of await locateIcons(session.assets, [iconName])) scene.icons.set(k, val);
    bindView(scene, player);
    await fetchMissingImages(session.assets, scene, [v, hud]);
    return scene;
  };

  const showScene = (scene: TowerScene) => {
    if (scene.world) world.show(scene.world, scene.post);
    showChest(scene);
    const s = scene.status;
    const done = Number(s.currentNode) >= scene.map.nodes.length;
    // to the chest once the climb is done (or the chest waits), else to the current floor, selected
    if (done || towerViewState(scene.map, s, false, now()).chestClaimable) goToChest(scene);
    else {
      goToFloor(scene, Number(s.currentNode));
      selected = Number(s.currentNode);
      const t = floorTap(scene.map, s, selected, null);
      details = t.kind === "details" ? t : null;
    }
    void bindDetails(scene).then(() => frame()).then(() => frame()).catch(failed); // twice: the banners need the view's layout
  };

  /** fetches the status again (after a claim, a restart, the server's cache expiry) */
  const reload = async () => {
    const scene = view.scene;
    if (!scene || disposed) return;
    const statuses = await fetchStatuses(session, [id]);
    const s = statusOf(statuses, id);
    if (!s || disposed) return;
    scene.status = s;
    if (details) {
      const t = floorTap(scene.map, s, details.index, null);
      details = t.kind === "details" ? t : null;
      if (!details) selected = null;
    }
    await bindDetails(scene);
    await frame();
  };

  view.afterDraw = () => world.resize(view.canvas.width, view.canvas.height);
  view.run(load, "the tower", (e) => nav.log(e), showScene);

  const stopPushes = session.conn.onPush((m) => {
    if (m.type !== DynamicMessageType.EXPIRE_RPC_CACHE_MESSAGE) return;
    if (fromBinary(ExpireRpcCacheMessageSchema, m.payload).rpcName === "tower_status") void reload().catch(failed);
  });
  // an energy the header shows opens its refresh popup
  const stopEnergy = headerEnergyTaps(nav, view);
  const stopListening = session.onPlayerChange(() => redraw());

  const granted = (scene: TowerScene, got: Granted[]) => got.map((g) => `${g.count} ${session.loc.t(String(scene.gd.byId("inventoryItem").get(Number(g.itemId))?.name ?? ""))}`).join(", ");

  /** asks in the dialog; the action runs once the player takes it */
  const confirm = (text: string, button: string, then: () => void) =>
    void dialog.ask({ text, ...(button ? { button } : {}) }, then).catch(failed);

  /** the instant battle rewards popup while it shows */
  let rewardsPopup: UiTree | null = null;
  const closeRewards = () => {
    const scene = view.scene;
    const i = rewardsPopup && scene ? scene.trees.lastIndexOf(rewardsPopup) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    rewardsPopup = null;
    view.invalidate();
    publish();
  };
  /** an auto win (VIP, or an event's AUTO COMPLETE): once; then the celebration alert and the rewards popup */
  const autoWin = async (scene: TowerScene, call: (out: Sender) => Promise<{ inventoryDelta?: InventoryDelta }>) => {
    try {
      const got = await sendOnce(session, `tower auto ${id.towerId}/${id.mapId}`, LIGHT_SCRIM, async (out) => {
        const res = await call(out);
        await session.applyPlayer(res.inventoryDelta ? { delta: res.inventoryDelta } : {});
        return res.inventoryDelta;
      });
      if (got === "busy" || disposed) return;
      alertLayer(session.assets, view).show(session.loc.t("TOWER_AUTO_WIN_CELEBRATION")).catch(failed);
      const gd = await session.gamedata("inventoryItem");
      const rewards = instantRewards(got, gd);
      const [tree, icons] = await Promise.all([session.assets.prefab(INSTANT_REWARDS_VIEW), locateIcons(session.assets, rewards.map((r) => r.icon))]);
      applyInstantRewards(tree, rewards, 0, icons, session.loc);
      const now = view.scene;
      if (!now || disposed) return;
      if (rewardsPopup) closeRewards();
      await fetchMissingImages(session.assets, now, [tree]);
      for (const ref of icons.values()) if (!now.images.has(`${ref.bundle}:${ref.pathId}`)) now.images.set(`${ref.bundle}:${ref.pathId}`, await session.assets.image(ref.bundle, ref.pathId));
      now.trees.push(tree);
      rewardsPopup = tree;
      view.invalidate();
      publish();
      await reload();
    } catch (e) {
      failed(e);
    }
  };

  const send = async <T extends object & { inventoryDelta?: InventoryDelta }>(scene: TowerScene, key: string, call: (out: Sender) => Promise<T>, done?: (got: Granted[]) => void) => {
    try {
      const got = await claimOnce(session, key, LIGHT_SCRIM, call);
      if (got === "busy" || disposed) return;
      done?.(got);
      if (got.length) say(granted(scene, got));
      await reload();
    } catch (e) {
      failed(e);
    }
  };

  /** the progression chest claimed: it opens, and its rewards show in the pack opening a moment later */
  const claimChest = async (scene: TowerScene) => {
    try {
      const got = await claimOnce(session, `tower chest ${id.towerId}/${id.mapId}`, LIGHT_SCRIM, (out) =>
        out.call("claim_tower_progression_loot", create(ClaimTowerProgressionLootRequestSchema, { id }), ClaimTowerProgressionLootResponseSchema),
      );
      if (got === "busy" || disposed) return;
      scene.status.claimedProgressionLoot = true;
      world.chestState("opening");
      animateChest();
      void reload().catch(failed);
      window.setTimeout(() => {
        if (!disposed) nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
      }, TOWER_CHEST_REWARDS_S * 1000);
    } catch (e) {
      failed(e);
    }
  };

  const tapFloor = (scene: TowerScene, i: number) => {
    const t = floorTap(scene.map, scene.status, i, selected);
    if (t.kind === "alert") {
      details = null;
      selected = null;
      say(session.loc.t(t.key));
    } else if (t.kind === "close") {
      details = null;
      selected = null;
    } else {
      details = t;
      selected = i;
    }
    void bindDetails(scene).then(frame).catch(failed);
  };

  /** every hero who fought on the map is down and no other unit is left to field */
  const heroesAllDown = (scene: TowerScene, player: Player) =>
    allHeroesDown(scene.status) && !player.unitInventory.some((u) => !heroStates(scene.status).has(u.definitionId));

  const battle = async (scene: TowerScene) => {
    if (!details) return;
    const player = await session.player();
    if (details.battle === 1) return refused(session.loc.t("TOWER_NODE_LOCKED_ALERT"));
    if (details.battle === 2) return;
    if (heroesAllDown(scene, player)) return refused(session.loc.t("TOWER_ALL_UNITS_DEAD"));
    if (!passes(scene, player)) return refused(session.loc.t("NODE_DETAILS_FAILS_RESTRICTIONS"));
    if (details.autoWinUsed) return refused(session.loc.t("TOWER_AUTO_WIN_BATTLE_ALERT"));
    const { map, status } = scene;
    const index = details.index;
    nav.push(keepingContent((n) => squadScreen(n, () => towerTarget(map, status, index))));
  };

  /** the details' instant battle button (towers-data.ts simTap) */
  const instant = async (scene: TowerScene) => {
    if (!details) return;
    const player = await session.player();
    const t = simTap(details, { allDown: heroesAllDown(scene, player), passes: passes(scene, player) });
    if (t.kind === "alert") return say(session.loc.t(t.key));
    if (t.kind !== "instant") return;
    // the floor replayed instantly: the instant battle popup over the details, its runs the floor's
    const node = scene.map.nodes[details.index]?.battleData;
    const costId = Number(node?.entryCostId ?? 0n);
    const count = Number(node?.entryCostCount ?? 0n);
    const cost = costId && count ? { itemId: costId, count } : null;
    const costIcon = cost ? String(scene.gd.byId("inventoryItem").get(cost.itemId)?.icon ?? "") : "";
    instantPopup?.close();
    instantPopup = new InstantBattlePopup(session, instantHost, towerEventInstant(session, idOf(scene.map), details.index, cost, costIcon));
    await instantPopup.open();
  };
  /** the instant battle popup of an event tower's floor won (open while it shows) */
  let instantPopup: InstantBattlePopup | null = null;
  const instantHost = {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i: number, x: number, y: number) => view.hitsIn(i, x, y),
    notice: (t: string) => say(t),
    log: (e: unknown) => nav.log(e),
    // a run levelled the player up: the level-up popup over the rewards
    levelUp: (up: PlayerLevelUp, from: number) => nav.push((n) => levelUpScreen(n, up, from)),
    changed: () => publish(),
  };

  // a long press on an enemy card of the floor's details holds its mini details open
  let detailsData: NodeDetailsData | null = null;
  const hold = new EnemyHold(
    session,
    {
      get scene() {
        return view.scene;
      },
      invalidate: () => view.invalidate(),
      draw: () => view.draw(),
      play: (t) => view.play(t),
      hitsIn: (i, x, y) => view.hitsIn(i, x, y),
      cards: () => {
        const s = view.scene;
        return s && details && detailsData ? { tree: 1, cards: enemyCards(s.trees[1], detailsData) } : null;
      },
    },
    () => rosterLook(view.scene!.gd),
    () => view.scene?.icons ?? new Map(),
  );
  view.onPointer({
    press: (x, y) => hold.press(x, y),
    release: () => hold.release(),
    drag: (dy) => {
      const scene = view.scene;
      if (!scene?.world) return;
      const range = Math.max(1, scene.world.scrollHeight - view.canvas.height);
      pos = Math.min(1, Math.max(0, pos + dy / range));
      redraw();
    },
    wheel: (dy) => {
      const scene = view.scene;
      if (!scene?.world) return;
      const range = Math.max(1, scene.world.scrollHeight - view.canvas.height);
      pos = Math.min(1, Math.max(0, pos - dy / range));
      redraw();
    },
    tap(x, y) {
      const scene = view.scene;
      if (!scene || hold.tookTap) return;
      if (dialog.tap(x, y)) return publish();
      if (instantPopup?.tap(x, y)) return publish();
      if (rewardsPopup) {
        if (instantRewardsTap(rewardsPopup, view.hitsIn(scene.trees.lastIndexOf(rewardsPopup), x, y)) === "close") closeRewards();
        return;
      }
      const [tv, det, hud] = scene.trees;
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      if (details) {
        const onDetails = view.hitsIn(1, x, y);
        if (onDetails.includes(det.root.find(DETAILS.battle))) return void battle(scene);
        if (onDetails.includes(det.root.find(DETAILS_SIM))) return void instant(scene);
        if (onDetails.includes(det.root.find(DETAILS.panel))) return;
      }
      const on = view.hitsIn(0, x, y);
      const root = tv.root;
      const floor = floorNodes(tv).findIndex((f) => on.includes(f.find(FLOOR.banner)) || on.includes(f.find(FLOOR.boss)));
      if (floor >= 0) return tapFloor(scene, floor);
      const at = (p: string) => on.includes(root.find(p));
      const state = towerViewState(scene.map, scene.status, isFinalMap(scene.tower.maps.length, scene.map), now());
      const event = isEventTower(scene.map);
      if (at(TOWER.refresh)) {
        if (!state.refresh.available) return refused(session.loc.t("TOWER_REFRESH_INACTIVE"), "default");
        return confirm(session.loc.t(event ? "TOWER_EVENT_REFRESH_CONFIRM" : "TOWER_REFRESH_CONFIRM"), session.loc.t("TOWER_REFRESH_BUTTON"), () =>
          void send(scene, `tower refresh ${id.towerId}/${id.mapId}`, (out) => out.call("refresh_tower", create(RefreshTowerRequestSchema, { id }), RefreshTowerResponseSchema), () => {
            // an event tower goes back to its event; the standard tower opens again from its first floor
            if (event) (options.afterEventRestart ?? ((n: Nav) => n.back()))(nav);
            else nav.replace((n) => towerScreen(n, id, options));
          }),
        );
      }
      if (at(TOWER.chest)) {
        if (!canClaimChest(scene.map, scene.status)) return;
        return void claimChest(scene);
      }
      if (at(TOWER.next) && state.nextTower) return nav.replace((n) => towerScreen(n, { towerId: id.towerId, mapId: id.mapId + 1n }, options));
      if (at(TOWER.milestone) && state.milestoneTable) return nav.push((n) => milestoneScreen(n, state.milestoneTable, "tower"));
      if (at(TOWER.autoComplete) && state.autoComplete.shown) {
        return void session.player().then((player) => {
          const cost = state.autoComplete;
          const held = player.itemInventory.filter((i) => i.id === cost.costId).reduce((t, i) => t + i.count, 0n);
          const insufficient = String(scene.gd.byId("inventoryItem").get(Number(cost.costId))?.insufficientCountKey || "INSUFFICIENT_CURRENCY");
          const t = autoCompleteTap(cost, held, insufficient);
          if (t.kind === "alert") return refused(session.loc.t(t.key), "default");
          confirm(session.loc.t("TOWER_EVENT_AUTO_WIN_ALERT", String(cost.cost)), session.loc.t("TOWER_AUTO_WIN_ALERT_CONFIRM"), () =>
            void autoWin(scene, (out) => out.call("tower_event_auto_win", create(TowerEventAutoWinRequestSchema, { id }), TowerEventAutoWinResponseSchema)),
          );
        });
      }
      if (at(TOWER.vip) && !event) {
        return void session.player().then((player) => {
          const t = vipAutoWinTap(scene.status, isVip(player, now()));
          if (t.kind === "store") return nav.push(options.store ?? ((n: Nav) => storeScreen(n)));
          if (t.kind === "alert") return refused(session.loc.t(t.key), "default");
          confirm(session.loc.t("TOWER_AUTO_WIN_ALERT", String(scene.status.highestNodeReached)), session.loc.t("TOWER_AUTO_WIN_ALERT_CONFIRM"), () =>
            void autoWin(scene, (out) => out.call("tower_auto_win", create(TowerAutoWinRequestSchema, { id }), TowerAutoWinResponseSchema)),
          );
        });
      }
      if (at(TOWER.checkpointInfo) && root.find(TOWER.checkpointInfo).active) return void dialog.alert(session.loc.t("TOWER_CHECKPOINT_INFO")).catch(failed);
      if (at(TOWER.shipments)) return openExchange(nav, "tower", isEventTower(scene.map) ? scene.map.shipmentDefIdOverride : 0n);
      if (at(TOWER.info)) return nav.log(new Error("That is not in this client yet."));
      if (details) {
        details = null;
        selected = null;
        void bindDetails(scene).then(frame).catch(failed);
      }
    },
  });

  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    dispose() {
      disposed = true;
      cancelFrame(pending);
      cancelFrame(chestFrame);
      stopPushes();
      stopListening();
      stopEnergy();
      hold.dispose();
      world.dispose();
      view.dispose();
      delete window.__arcaneTowers;
      delete window.__arcaneInstant;
    },
  };
}

// ---- milestone rewards -------------------------------------------------------------------------------------------

interface MilestoneScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  gd: Gamedata;
  table: EventMilestoneRewardTable;
}

/**
 * The milestone rewards of `tableId`, milestones of `kind` (its info button says how they work). `expiry`: the end the
 * timer counts to instead of the table's own (a contest's milestones count to the contest's end).
 */
export function milestoneScreen(nav: Nav, tableId: bigint, kind: MilestoneKind, options: { expiry?: bigint } = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<MilestoneScene>("milestones", "milestone rewards");
  /** the info popup (a tap closes it) */
  const info = new PopupLayer({
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
  });
  let disposed = false;
  let notice = "";
  let scroll: HorizontalScroll | null = null;
  const say = (text: string) => {
    notice = text;
    if (text) refuse(nav.session.assets, view, text, "default");
    publish();
  };
  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcaneTowers = { milestones: milestoneTexts(view.scene.trees[0]), notice, info: info.tree ? milestoneInfoTexts(info.tree) : null };
  };
  const data = (scene: MilestoneScene, player: Player): MilestoneViewData => {
    const point = scene.table.milestonePointItemId;
    const points = player.itemInventory.filter((i) => i.id === point).reduce((t, i) => t + i.count, 0n);
    return {
      nameKey: scene.table.name,
      descKey: scene.table.description,
      timer: milestoneTimer(options.expiry ?? scene.table.expirationTimestamp, now(), session.loc),
      pointIcon: String(scene.gd.byId("inventoryItem").get(Number(point))?.icon ?? ""),
      rows: milestoneRows(scene.table, points, (r) =>
        r.items.flatMap((i) => {
          const row = scene.gd.byId("inventoryItem").get(Number(i.itemId));
          const count = rangeText(i.countMin, i.countMax);
          return row ? [{ itemId: i.itemId, icon: String(row.icon ?? ""), count, vip: false }] : [];
        }),
      ),
    };
  };
  const bind = async (scene: MilestoneScene) => {
    const player = await session.player();
    const d = data(scene, player);
    const icons = await locateIcons(session.assets, milestoneIcons(d));
    applyMilestoneBindings(scene.trees[0], d, session.loc, icons);
    refreshHudCounts(scene.trees[1], player, view);
    await fetchMissingImages(session.assets, scene, scene.trees);
    if (disposed) return d;
    view.draw();
    publish();
    return d;
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(
    async () => {
      const [gd, player, res, v, hud] = await Promise.all([
        session.gamedata(...TOWER_TABLES),
        session.player(),
        read(session, "get_event_milestone_rewards", create(GetEventMilestoneRewardsRequestSchema, { rewardTableId: tableId }), GetEventMilestoneRewardsResponseSchema, LIGHT_SCRIM),
        session.assets.prefab(MILESTONE_VIEW),
        session.assets.prefab(HUD_VIEW),
      ]);
      if (!res.rewardTable) throw new Error("the server sent no milestones");
      const point = Number(res.rewardTable.milestonePointItemId);
      await bindTowerHud(session, gd, player, hud, { items: [point] });
      return { trees: [v, hud], images: new Map(), gd, table: res.rewardTable };
    },
    "the milestones",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new HorizontalScroll(root.find(`${MILESTONE.list}/Viewport`), root.find(MILESTONE.content));
      return bind(scene)
        .then((d) => {
          // to the first milestone not claimed yet
          const items = root.find(MILESTONE.content).children;
          const a = view.laid[0]?.find((l) => l.node === items[firstUnclaimed(d.rows)]);
          const b = view.laid[0]?.find((l) => l.node === items[0]);
          if (a && b && scroll?.byPixels(a.rect.x - b.rect.x)) view.draw();
        })
        .catch((e: unknown) => nav.log(e));
    },
  );
  // an energy the header shows opens its refresh popup
  const stopEnergy = headerEnergyTaps(nav, view);
  const stopListening = session.onPlayerChange(() => {
    if (view.scene) void bind(view.scene).catch((e: unknown) => nav.log(e));
  });

  const claim = async (scene: MilestoneScene, i: number) => {
    const r = scene.table.personalRewards[i];
    if (!r || r.claimed) return;
    try {
      const got = await claimOnce(session, `milestone ${tableId}/${r.id}`, LIGHT_SCRIM, (send) =>
        send.call("claim_event_milestone_reward", create(ClaimEventMilestoneRewardRequestSchema, { rewardTableId: tableId, rewardId: r.id, isClubReward: false }), ClaimEventMilestoneRewardResponseSchema),
      );
      if (got === "busy" || disposed) return;
      r.claimed = true;
      await bind(scene);
      say(got.map((g) => `${g.count} ${session.loc.t(String(scene.gd.byId("inventoryItem").get(Number(g.itemId))?.name ?? ""))}`).join(", "));
    } catch (e) {
      nav.log(e);
    }
  };

  const move = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };
  view.onPointer({
    drag: (_dy, dx) => move(-dx),
    wheel: (dy) => move(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || info.tap(info.tree ? view.hitsIn(scene.trees.lastIndexOf(info.tree), x, y) : [])) return;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(scene.trees[1].root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(scene.trees[1].root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      if (on.includes(scene.trees[0].root.find(MILESTONE.info))) return void openMilestoneInfo(session, info, kind).catch((e: unknown) => nav.log(e));
      const items = scene.trees[0].root.find(MILESTONE.content).children;
      const i = items.findIndex((item) => on.includes(item.find(MILESTONE_ITEM.claim)));
      if (i >= 0) void claim(scene, i);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopListening();
      stopEnergy();
      view.dispose();
      delete window.__arcaneTowers;
    },
  };
}

/** the tower screen of a tower event map, as the limited time events open it */
export const towerEventScreen = (id: TowerId, options: TowerOptions = {}): ScreenFactory => (n) => towerScreen(n, id, options);
