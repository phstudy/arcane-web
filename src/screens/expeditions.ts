// The club expedition: the floor select (get_expedition_status, get_expedition_progress, get_expedition_leaderboard)
// with SELECT DIFFICULTY before the club started (the difficulty select: start_expedition) and, once started, the
// floors' entrances in 3D behind it (three/expedition-floor-world.ts: dragged along, a widget over each floor, a floor
// unlocked since the last visit lighting up as the seeker reaches it) with ENTER FLOOR for the floor in view; the
// floor's board (get_floor_layout, get_marked_rooms) drawn in 3D under the board view (three/expedition-board-world.ts),
// where a tap on an open room opens its popup (get_room_info): a battle room lists its battles and BATTLE opens the
// expedition's squad select (club_expedition_battle_start through the remote battle route; the battle ends with
// club_expedition_battle_end and comes back to the board with the room's popup open again); the boss room shows the
// boss's health and its BATTLE; a treasure room's chest is taken (claim_chest_room) and claimed at once (claim_reward),
// its items opening as a pack; the floor chests waiting in the status open on the reward chest screen.
import { activeMutatorPopup } from "./active-mutator-popup";
import { SPELL_LIST, SPELL_LIST_VIEW } from "./spell-picker";
import { bonusLootDetailsPopup, bonusLootShown } from "./bonus-loot-details";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { refuse } from "./refusal";
import { frameStep, isPosed, onPose } from "../motion/clock";
import { create } from "@bufbuild/protobuf";
import { energyShort, headerEnergyTaps } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { ExpeditionBoardData } from "../content/expedition-board";
import type { UnitData } from "../content/unit";
import { ChatPopup } from "./chat-popup";
import { bindChatBadge } from "./chat-icon";
import {
  ChatChannelType,
  ExpeditionClaimChestRoomRequestSchema,
  ExpeditionClaimChestRoomResponseSchema,
  ExpeditionClaimRewardRequestSchema,
  ExpeditionClaimRewardResponseSchema,
  ExpeditionDefinitionRequestSchema,
  ExpeditionDefinitionResponseSchema,
  ExpeditionFloorLayoutRequestSchema,
  ExpeditionFloorLayoutResponseSchema,
  ExpeditionGetMarkedRoomsRequestSchema,
  ExpeditionGetMarkedRoomsResponseSchema,
  ExpeditionMarkRoomRequestSchema,
  ExpeditionMarkRoomResponseSchema,
  ExpeditionGetRoomInfoRequestSchema,
  ExpeditionGetRoomInfoResponseSchema,
  ExpeditionProgressRequestSchema,
  ExpeditionProgressResponseSchema,
  GetExpeditionLeaderboardRequestSchema,
  GetExpeditionLeaderboardResponseSchema,
  type ExpeditionDefinition,
  type ExpeditionFloorLayout,
  type ExpeditionGetRoomInfoResponse,
  type ExpeditionStatus,
  type ExpFloorProgress,
  type ExpRoomTypes,
  type InventoryDelta,
  type PendingRaidReward,
  RaidType,
  type Player,
  type PlayerLeaderboardEntry,
} from "../gen/serverproto_pb";
import { cellCentre, ExpeditionBoardWorld, type BoardProp } from "../three/expedition-board-world";
import { postPrograms } from "../three/unity-post";
import type { PostShaders } from "../content/post-shaders";
import { ExpeditionFloorWorld } from "../three/expedition-floor-world";
import type { ExpeditionFloorSceneData } from "../content/expedition-floor-scene";
import { EXPEDITION_DIFFICULTY_SCENE, EXPEDITION_FLOOR_SCENE } from "../content/plain";
import { cancelFrame, nextFrame } from "../frame-rate";
import { FloorRig, nearestFloor, SeekerFlight } from "../motion/expedition-floor";
import { readSeenRooms, writeSeenRooms } from "./expedition-seen-rooms";
import { difficultyWidgetPoint, floorSelectScene, readOutroSeen, writeOutroSeen } from "./expedition-floor-select";
import { floorSelectSetup, isFloorUnlocked, readFloorSelectKept, scrollBackFloor, writeFloorSelectKept, type FloorSelectSetup } from "./expedition-floor-select";
import { difficultyWidget, addWidgetContainer, bindFloorWidgets, placeFloorWidgets, setWidgetLock, WIDGET } from "./expedition-floor-widgets";
import { isInteractable, setInteractable } from "./button-state";
import { textOf, type UiNode } from "../ui/tree";
import { formatTimeLeft } from "../ui/time-format";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { CAMPAIGN_TABLES } from "./campaign-data";
import {
  applyBattleRoomBindings,
  applyBoardBindings,
  applyBossRoomBindings,
  applyDifficultyBindings,
  applyFloorBindings,
  disableFloorControls,
  BATTLE_ROOM_VIEW,
  BATTLE_ROW,
  battleRoomTexts,
  BOARD,
  BOARD_VIEW,
  boardTexts,
  BOSS,
  BOSS_ROOM_VIEW,
  bossRoomTexts,
  DIFFICULTY_VIEW,
  difficultyTexts,
  EXP_SQUAD_VIEW,
  EXP_UNIT_LIST_VIEW,
  FLOOR,
  FLOOR_VIEW,
  floorTexts,
  milestoneBar,
  ROOM,
  TIER,
  type BarIcons,
  type BattleRow,
  applyMarkingButtons,
} from "./expeditions-bindings";
import { avatarIcon } from "./avatar";
import {
  boardRooms,
  bossStatus,
  canStartExpedition,
  enterFloor,
  expeditionCard,
  expeditionProgress,
  expeditionTarget,
  floorSelectTitle,
  roomTap,
  sortedBattles,
  startExpedition,
  type ExpeditionBattleAt,
  canMarkTargets,
  markTap,
  roomMarks,
  type Cell,
  revealDelay,
  roomChanges,
  seenOf,
  spreadDistance,
  type RoomChange,
  type SeenRooms,
} from "./expeditions-data";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import type { RaidCard } from "./raids-data";
import { rewardChestScreen, type ChestOptions } from "./reward-chest";
import { rosterLook } from "./roster-bindings";
import { SQUAD, SQUAD_HIDDEN } from "./squad-bindings";
import { squadScreen } from "./squad-select";
import { applyBossPanel, applyRecommendedUnits, BossBoards, bossPanelTexts, PanelCategory, panelTab, RECOMMENDED_TABLES, recommendedIcons, recommendedUnits } from "./expedition-boss-panel";
import { deployRoomPopup } from "./deploy-room";
import { expeditionInfoPopup } from "./expedition-info-popup";
import { roomInfoPopup } from "./expedition-room-info";
import { milestoneScreen } from "./towers";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { fetchExpeditionStatus, onExpeditionSettled } from "./expedition-status";
import { SettledRewardsPopup } from "./milestone-popups";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce, type Sender } from "../server-requests";
import { claimOnce } from "./reward-claims";
import { packOpeningScreen } from "./pack-opening";
import * as THREE from "three";
import { NoiseRun } from "../cine/noise";
import { sound } from "../audio/sound";
import { serverNow } from "../net/server-clock";

const noisePos = new THREE.Vector3();
const noiseRot = new THREE.Vector3();

declare global {
  interface Window {
    /** what the expedition screens show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneExpeditions?: {
      screen: string;
      texts: Record<string, unknown>;
      notice: string;
      rooms?: { x: number; y: number; kind: string; open: boolean; completed?: boolean; at: { x: number; y: number } | null }[];
      /**
       * the board's tiles: what each shows ("animated:<its model's state>", "model", "faded", "none"), its turn about
       * the up axis (degrees), the particle systems it shows now, a boss room's orbs
       */
      tiles?: { x: number; y: number; shows: string; turn: number; particles: number; orbs: number; stencil: boolean }[];
      /** the board's ornamental tiles' cells ("x,y") and how many layout decorations stand */
      decor?: { ornaments: string[]; props: number };
      /** the 3D floor select: the floor in view, ENTER FLOOR open, each widget's label, lock and place on the page (CSS pixels) */
      floors?: {
        /** the difficulty select scene (before the expedition was entered) or the floors' */
        scene: "difficulty" | "floors";
        /** the difficulty select scene's door opening plays, then the floors show */
        outro: boolean;
        current: number;
        /** the floors this visit's camera has stood at, in order (the first visit's intro: the last, then the first) */
        visited: number[];
        enter: boolean;
        dragging: boolean;
        widgets: { title: string; locked: boolean; at: { x: number; y: number } | null }[];
      };
      /** the settled milestone rewards popup (null: not shown) */
      settled?: ReturnType<SettledRewardsPopup["texts"]>;
    };
  }
}

const TABLES = [...CAMPAIGN_TABLES];
const now = serverNow;
/** the expedition's energy and its XP (gamedata constants; the server's defaults when missing) */
const energyItem = (gd: Gamedata): number => Number(gd.single("constants").expeditionEnergy ?? 0);
const XP_ITEM_OF = (s: ExpeditionStatus | undefined): number => Number(s?.milestoneRewardStatus?.milestonePointItemId ?? 0n);

/** the squad view of expedition battles: the standard parts, with BATTLE ACTIVE… for a battle another member holds */
const EXP_SQUAD = {
  prefab: EXP_SQUAD_VIEW,
  paths: SQUAD,
  hidden: [...SQUAD_HIDDEN, { path: "Overlay Canvas/BattleButton_IsBusy", why: "shown only for a battle no longer open to join; the room's popup opens only open battles" }],
  // its own unit picker (the spent heroes with their cooldown); the standard spell list
  lists: {
    units: { prefab: EXP_UNIT_LIST_VIEW, panel: ["Overlay Canvas/BG", "Overlay Canvas/Button", "Overlay Canvas/tab"] },
    spells: { prefab: SPELL_LIST_VIEW, panel: [SPELL_LIST.panel] },
  },
};

export interface ExpeditionOptions {
  /** the time in epoch seconds */
  now?: () => number;
}

async function fetchDefinition(session: Session): Promise<{ definition?: ExpeditionDefinition; status?: ExpeditionStatus }> {
  return read(session, "get_expedition_definition", create(ExpeditionDefinitionRequestSchema, {}), ExpeditionDefinitionResponseSchema, NO_SCRIM);
}

/** The expedition as the club adventures screen shows it (its card): get_expedition_definition. */
export async function fetchExpeditionCard(session: Session): Promise<ExpeditionDefinition | undefined> {
  return (await fetchDefinition(session)).definition;
}

/** the header with the expedition's items (the first shown rightmost: the energy against its cap) */
async function expeditionHud(session: Session, gd: Gamedata, player: Player, ids: number[]): Promise<UiTree> {
  const hud = await session.assets.prefab(HUD_VIEW);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "expeditions", { items: ids }));
  return hud;
}

const itemIcon = (gd: Gamedata, id: bigint | null): string => (id === null ? "" : String(gd.byId("inventoryItem").get(Number(id))?.icon ?? ""));

/** what the player holds of an item (the milestone bar's score) */
const ownedOf =
  (p: Player) =>
  (item: bigint): bigint =>
    p.itemInventory.find((i) => i.id === item)?.count ?? 0n;

/** the milestone bar's icons (its point item's, the next milestone's first item's), located */
async function barIconsOf(session: Session, gd: Gamedata, status: ExpeditionStatus | undefined, player: Player, into: Map<string, ImageRef>): Promise<BarIcons | undefined> {
  const bar = milestoneBar(status, ownedOf(player));
  if (!bar) return undefined;
  const icons = { point: itemIcon(gd, bar.pointItem), next: itemIcon(gd, bar.nextItem) };
  for (const [k, v] of await locateIcons(session.assets, [icons.point, icons.next].filter((n) => n.includes("/")))) into.set(k, v);
  return icons;
}


/** the screen's notice and its test hook */
function noticeAndHook(view: ViewCanvas<Scene>, assets: Session["assets"], screen: string, texts: () => Record<string, unknown> | null, extra: () => Partial<NonNullable<Window["__arcaneExpeditions"]>> = () => ({})) {
  let notice = "";
  const publish = () => {
    const t = texts();
    if (t && exposeForTests()) window.__arcaneExpeditions = { screen, texts: t, notice, ...extra() };
  };
  const say = (text: string) => {
    notice = text;
    if (text) refuse(assets, view, text, "default");
    publish();
  };
  return { say, publish };
}


/**
 * The milestone rewards the server settles with an expedition status answer, over an expedition screen: the settled
 * rewards popup, once the screen is ready (`ready`); it takes the screen's taps while shown.
 */
function settledOver(nav: Nav, view: ViewCanvas<Scene>, publish: () => void) {
  let ready = false;
  const waiting: InventoryDelta[] = [];
  const popup = new SettledRewardsPopup(nav, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const show = (delta: InventoryDelta) => void popup.show(delta).catch((e: unknown) => nav.log(e));
  const stop = onExpeditionSettled(nav.session, (delta) => (ready ? show(delta) : waiting.push(delta)));
  return {
    popup,
    /** the screen shows: a popup that waited shows now */
    ready() {
      ready = true;
      for (const d of waiting.splice(0)) show(d);
    },
    stop,
  };
}

// ---- floor select ---------------------------------------------------------------------------------------------------

interface FloorScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  gd: Gamedata;
  def: ExpeditionDefinition | undefined;
  status: ExpeditionStatus | undefined;
  hudIds: number[];
  /** the floors in 3D, once the expedition started (null: not started, or the scene did not load) */
  floors: Floors3d | null;
}

interface Floors3d {
  data: ExpeditionFloorSceneData;
  setup: FloorSelectSetup;
  account: bigint | string;
  /** the widgets' container in the view's overlay */
  widgets: UiNode;
  rig: FloorRig;
  seeker: SeekerFlight | null;
  /** the floor in view (the one ENTER FLOOR enters) */
  current: number;
  /** the floors the camera has stood at so far, in order (the end-to-end hook) */
  visited: number[];
  /** the floor the seeker flies to */
  unlocking: number | null;
  /** the virtual camera's noise (null: none) */
  noise: NoiseRun | null;
  /**
   * the difficulty select scene (no floors) instead of the floors': its widget's place on its canvas, and whether its
   * outro plays (the expedition started, its door not yet seen opening)
   */
  difficulty: { widget: ExpeditionFloorSceneData["difficultyWidget"]; outro: boolean } | null;
}

/** the floor select view's overlay: the floor widgets stand in it, under its controls */
const FLOOR_OVERLAY = "Overlay Canvas";
/** the drag's pixels are a device's screen pixels; a browser has none, so they are taken on a screen 1080 lines high */
const SCREEN_LINES = 1080;

export function expeditionFloorScreen(nav: Nav, options: ExpeditionOptions = {}): Screen {
  const session = nav.session;
  const clock = options.now ?? now;
  const view = new ViewCanvas<FloorScene>("expedition-floors", "club expedition");
  const floorsHook = () => {
    const scene = view.scene;
    const f = scene?.floors;
    if (!scene || !f) return {};
    const rect = view.canvas.getBoundingClientRect();
    const k = view.canvas.width ? rect.width / view.canvas.width : 1;
    const widgets = f.widgets.children.map((w, i) => {
      const p = world.project(world.widgetAt(i));
      return { title: textOf(w.find(WIDGET.title)), locked: w.find(WIDGET.lock).active, at: p && { x: rect.left + p.x * k, y: rect.top + p.y * k } };
    });
    return { floors: { scene: f.difficulty ? ("difficulty" as const) : ("floors" as const), outro: !!f.difficulty?.outro, current: f.current, visited: f.visited, enter: isInteractable(scene.trees[0].root.find(FLOOR.enter)), dragging: f.rig.dragging, widgets } };
  };
  const { say, publish } = noticeAndHook(view as unknown as ViewCanvas<Scene>, nav.session.assets, "floors", () => (view.scene ? floorTexts(view.scene.trees[0]) : null), () => ({ ...floorsHook(), settled: settled.popup.texts() }));
  const chat = new ChatPopup(session, { view: view as unknown as ViewCanvas<Scene>, say, log: (e) => nav.log(e) });
  const worldCanvas = document.createElement("canvas");
  worldCanvas.className = "world";
  worldCanvas.setAttribute("aria-label", "expedition floors");
  view.underlay(worldCanvas);
  const world = new ExpeditionFloorWorld(worldCanvas);
  let disposed = false;
  let raf = 0;
  /** while the motion clock is posed (a picture compared run to run): the scene shown that many seconds in, the rig
   *  and the seeker holding still, the camera at the rig without its noise (a wobble from a random start each visit) */
  let posedAt = 0;
  const unpose = onPose((seconds) => (posedAt = seconds));
  /** the floor select scene's ambience while it plays */
  let floorAmbience: string | null = null;
  const settled = settledOver(nav, view as unknown as ViewCanvas<Scene>, publish);
  view.run(
    async () => {
      const [gd, player, got, status, , board] = await Promise.all([
        session.gamedata(...TABLES),
        session.player(),
        fetchDefinition(session),
        fetchExpeditionStatus(session),
        read(session, "get_expedition_progress", create(ExpeditionProgressRequestSchema, {}), ExpeditionProgressResponseSchema, NO_SCRIM),
        read(session, "get_expedition_leaderboard", create(GetExpeditionLeaderboardRequestSchema, {}), GetExpeditionLeaderboardResponseSchema, NO_SCRIM),
      ]);
      const def = got.definition;
      const v = await session.assets.prefab(FLOOR_VIEW);
      const icons = new Map<string, ImageRef>();
      bindFloor(v, def, status, player, board.leaderboard, await barIconsOf(session, gd, status, player, icons), icons);
      const hudIds = [energyItem(gd)].filter((id) => id !== 0);
      const hud = await expeditionHud(session, gd, player, hudIds);
      const which = floorSelectScene(def, status, readOutroSeen(player.id));
      const floors = which.difficulty ? await loadDifficulty(v, def, status, player.id, which.outro) : status ? await loadFloors(v, def, status, player.id) : null;
      return { trees: [v, hud], images: await sceneImages(session.assets, [v, hud]), gd, def, status, hudIds, floors };
    },
    "the club expedition",
    (e) => nav.log(e),
    (scene) => {
      if (scene.floors) showFloors(scene, scene.floors);
      view.draw();
      settled.ready();
      publish();
      // floor chests and treasure waiting from before: opened first, one after the other
      const pending = scene.status?.pendingRewards ?? [];
      if (pending.length) nav.push((n) => expeditionChestScreen(n, pending, 0));
    },
  );
  /** the floors' scene and their widgets in the view (null when the scene does not load: the view alone) */
  const loadFloors = async (v: UiTree, def: ExpeditionDefinition | undefined, status: ExpeditionStatus, account: bigint | string): Promise<Floors3d | null> => {
    const data = await session.assets.expeditionFloorScene(EXPEDITION_FLOOR_SCENE).catch((e: unknown) => {
      console.warn("expedition floor scene:", e);
      return null;
    });
    if (!data) return null;
    const setup = floorSelectSetup(def, status, readFloorSelectKept(account), clock());
    const widgets = addWidgetContainer(v.root.find(FLOOR_OVERLAY));
    bindFloorWidgets(widgets, data.widget, setup.widgets, setup.numFloors, session.loc, clock());
    const seeker = data.seeker ? new SeekerFlight(data.seeker, data.seeker.position) : null;
    const noise = data.noise ? new NoiseRun(data.noise.profile, data.noise.amplitudeGain, data.noise.frequencyGain, new THREE.Vector3(Math.random() * 2000 - 1000, Math.random() * 2000 - 1000, Math.random() * 2000 - 1000)) : null;
    return { data, setup, account, widgets, rig: new FloorRig(data.scroll), seeker, current: -1, visited: [], unlocking: null, noise, difficulty: null };
  };
  /**
   * The difficulty select scene before the club's expedition was entered: no floors, its widget (SELECT DIFFICULTY
   * with the club's progress) over the view, its entrance's door sequence (its skinned doors loaded as models).
   */
  const loadDifficulty = async (v: UiTree, def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, account: bigint | string, outro: boolean): Promise<Floors3d | null> => {
    const data = await session.assets.expeditionFloorScene(EXPEDITION_DIFFICULTY_SCENE).catch((e: unknown) => {
      console.warn("expedition difficulty scene:", e);
      return null;
    });
    if (!data) return null;
    const models = data.door
      ? (
          await Promise.all(
            data.door.models.map((m) =>
              session.assets.unit(m.unit).then(
                (d) => ({ data: d, node: m.node }),
                (e: unknown) => {
                  console.warn("expedition door:", e);
                  return null;
                },
              ),
            ),
          )
        ).flatMap((m) => (m ? [m] : []))
      : [];
    doorModels = models;
    // the door opening: the view's controls are put away until the floors show (the header stays)
    if (outro) disableFloorControls(v);
    const widgets = addWidgetContainer(v.root.find(FLOOR_OVERLAY));
    if (data.difficultyWidget) widgets.children = [difficultyWidget(data.widget, expeditionProgress(status), session.loc)];
    const setup: FloorSelectSetup = { numFloors: 0, initialFloor: 0, highestUnlocked: -1, unlock: null, firstVisit: false, widgets: [], keep: readFloorSelectKept(account) ?? { expedition: String(def?.endTime ?? 0n), lastFloor: 0, shownUnlocked: 0 } };
    const noise = data.noise ? new NoiseRun(data.noise.profile, data.noise.amplitudeGain, data.noise.frequencyGain, new THREE.Vector3(Math.random() * 2000 - 1000, Math.random() * 2000 - 1000, Math.random() * 2000 - 1000)) : null;
    return { data, setup, account, widgets, rig: new FloorRig(data.scroll), seeker: null, current: -1, visited: [], unlocking: null, noise, difficulty: { widget: data.difficultyWidget, outro } };
  };
  /** the difficulty select scene's door models, once loaded */
  let doorModels: { data: UnitData; node: number }[] = [];

  const showFloors = (scene: FloorScene, f: Floors3d) => {
    const { setup, rig, data } = f;
    // the scene's ambience in place of the music, until the screen goes
    sound.stopMusic();
    floorAmbience = data.ambience;
    if (floorAmbience) sound.play(floorAmbience);
    world.resize(view.canvas.width, view.canvas.height);
    world.show(data, setup.numFloors, setup.highestUnlocked);
    if (data.door) world.setSequence({ cinematic: data.door.cinematic, parent: data.door.parent, models: doorModels });
    if (setup.numFloors > 0) rig.configure(world.entranceAt(0), world.entranceAt(setup.numFloors - 1), world.entranceAt(setup.initialFloor));
    else rig.configure(data.difficultySelect, data.difficultySelect, data.difficultySelect);
    const unlock = setup.unlock;
    if (unlock) {
      // the new floor waits dark (its lock off) with the camera at the floor before it
      world.setUnlocked(unlock.floor, false);
      setWidgetLock(f.widgets, unlock.floor, false);
      rig.set(world.entranceAt(unlock.floor - 1));
    }
    const opened = () => {
      if (disposed) return;
      // the expedition started but its door was not seen opening: it opens, then the floors show
      if (f.difficulty?.outro) {
        world.playSequence(() => {
          if (disposed) return;
          writeOutroSeen(f.account, scene.def);
          nav.replace(expeditionFloors);
        });
        return;
      }
      if (f.difficulty) return;
      writeFloorSelectKept(f.account, setup.keep);
      if (unlock?.play && f.seeker && data.seeker) playUnlock(f, unlock.floor, data.seeker.cameraDuration);
    };
    // the expedition's first visit: in at the last floor, a moment there, then back to the first; else in where it stands
    const s = data.scroll;
    if (setup.firstVisit && setup.numFloors > 0) rig.firstTimeIntro(world.entranceAt(0), world.entranceAt(setup.numFloors - 1), s.zoomInOffset, s.zoomInDuration, s.hold, s.backToStartDuration, opened);
    else rig.zoomIn(s.zoomInOffset, s.zoomInDuration, opened);
    tick(scene, 0);
    let last = performance.now();
    const loop = (t: number) => {
      if (disposed) return;
      const dt = isPosed() ? 0 : frameStep((t - last) / 1000);
      last = t;
      tick(scene, dt);
      raf = nextFrame(loop);
    };
    raf = nextFrame(loop);
  };

  /** the seeker flies from the floor before to the new one, the camera following; the floor lights up as it lands */
  const playUnlock = (f: Floors3d, floor: number, cameraDuration: number) => {
    const from = world.seekerAt(floor - 1);
    const to = world.seekerAt(floor);
    f.unlocking = floor;
    const [, y, z] = f.rig.position;
    f.rig.set([from[0], y, z]);
    f.rig.moveTo([to[0], y, z], cameraDuration, true);
    if (f.data.unlockSound) sound.play(f.data.unlockSound);
    f.seeker!.fly(from, to, () => {
      world.setUnlocked(floor, true);
      setWidgetLock(f.widgets, floor, false);
    });
  };

  let sceneTime = 0;
  let drawnAt = "";
  /** a frame: the rig and the seeker move, the floor in view follows the rig, the scene and the widgets are drawn */
  const tick = (scene: FloorScene, dt: number) => {
    const f = scene.floors;
    if (!f) return;
    sceneTime += dt;
    f.rig.update(dt);
    if (f.seeker) {
      const frame = f.seeker.update(dt);
      if (f.unlocking !== null) {
        if (frame.emission) world.setEmission(f.unlocking, frame.emission);
        if (frame.showUnlocked) world.showUnlocked(f.unlocking);
      }
      world.setSeeker(f.seeker.trail, frame.burst);
    }
    f.noise?.advance(dt);
    world.setRig(f.rig.position, f.noise && !isPosed() ? { position: f.noise.position(noisePos), orientation: f.noise.orientation(noiseRot) } : undefined);
    const xs = Array.from({ length: f.setup.numFloors }, (_, i) => world.entranceAt(i)[0]);
    const floor = xs.length ? nearestFloor(xs, f.rig.position[0]) : -1;
    if (floor !== f.current) {
      f.current = floor;
      if (floor >= 0) f.visited.push(floor);
      setInteractable(scene.trees[0].root.find(FLOOR.enter), isFloorUnlocked(scene.def, scene.status, floor, clock()));
    }
    world.render(isPosed() ? posedAt : sceneTime);
    const w = view.canvas.width || 1;
    const h = view.canvas.height || 1;
    const at = f.difficulty
      ? f.widgets.children.map(() => (f.difficulty?.widget ? difficultyWidgetPoint(f.difficulty.widget, w, h) : null))
      : xs.map((_, i) => {
          const p = world.project(world.widgetAt(i));
          return p && { x: p.x / w, y: 1 - p.y / h };
        });
    const key = JSON.stringify(at) + f.widgets.children.map((c) => c.find(WIDGET.lock).active).join() + f.rig.dragging;
    if (key !== drawnAt) {
      drawnAt = key;
      placeFloorWidgets(f.widgets, at);
      view.draw();
      publish();
    }
  };

  /** a floor picked: the camera zooms into its entrance and the floor's board opens */
  const selectFloor = (scene: FloorScene, f: Floors3d, floor: number) => {
    const def = scene.def;
    if (!def) return;
    writeFloorSelectKept(f.account, { ...f.setup.keep, lastFloor: floor });
    const s = f.data.scroll;
    const e = world.entranceAt(floor);
    f.rig.moveTo([e[0] + s.selectedOffset[0], e[1] + s.selectedOffset[1], e[2] + s.selectedOffset[2]], s.selectedDuration, false, {
      at: s.wipeDelay,
      fn: () => {
        if (!disposed) nav.push((n) => expeditionBoardScreen(n, def, floor));
      },
    });
  };

  const bindFloor = (v: UiTree, def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, player: Player, leaderboard: readonly PlayerLeaderboardEntry[], barIcons: BarIcons | undefined, icons: ReadonlyMap<string, ImageRef>) => {
    const t = (k: string) => session.loc.t(k);
    applyFloorBindings(
      v,
      {
        title: floorSelectTitle(def, status, t),
        endsIn: def ? formatTimeLeft(Number(def.endTime) - clock(), session.loc) : "",
        started: status !== undefined,
        progress: expeditionProgress(status),
        leaderboard,
        milestones: milestoneBar(status, ownedOf(player)),
        ...(barIcons ? { barIcons } : {}),
        bonusLoot: bonusLootShown(status?.bonusLoot ?? [], featureUnlocked(player, featureId("BONUS_LOOT_UI")), clock()),
      },
      session.loc,
      icons,
    );
    // the chat icon's badge: the club chat's unseen messages
    bindChatBadge(v.root.find(FLOOR.chat), session.chat, player);
  };
  // an energy the header shows opens its refresh popup
  const stopEnergy = headerEnergyTaps(nav, view);
  // the chat icon's badge follows the club chat
  const stopChat = session.chat.onChange(() => {
    const scene = view.scene;
    if (!scene) return;
    void session.player().then((p) => {
      bindChatBadge(scene.trees[0].root.find(FLOOR.chat), session.chat, p);
      view.invalidate();
    });
  });
  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene) return;
    void session.player().then((p) => {
      refreshHudCounts(scene.trees[1], p, view);
      view.invalidate();
    });
  });
  view.onPointer({
    drag(dy, dx) {
      const f = view.scene?.floors;
      if (chat.open || !f) return void chat.scrollBy(dy);
      // screen pixels of the original: right and up
      const k = SCREEN_LINES / (view.canvas.height || SCREEN_LINES);
      f.rig.drag(dx * k, -dy * k);
    },
    wheel: (dy) => chat.scrollBy(-dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || settled.popup.tap(x, y) || chat.tap(x, y)) return;
      const [v, hud] = scene.trees;
      const f = scene.floors;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      // the door opening: the view's controls are put away meanwhile
      if (f?.difficulty?.outro) return;
      const on = view.hitsIn(0, x, y);
      const at = (p: string) => on.includes(v.root.find(p));
      if (at(FLOOR.selectDifficulty) && v.root.find(FLOOR.unstarted).active) {
        if (!scene.def) return say(session.loc.t("CLUB_EXPEDITION_JOIN_CLUB"));
        const def = scene.def;
        return nav.push((n) => expeditionDifficultyScreen(n, def));
      }
      if (f) {
        // a floor's widget: an open floor's button enters it
        const i = f.widgets.children.findIndex((w) => w.active && on.includes(w.find(WIDGET.button)));
        if (i >= 0) return f.setup.widgets[i]?.unlocked ? selectFloor(scene, f, i) : undefined;
      }
      if (at(FLOOR.enter) && v.root.find(FLOOR.started).active && scene.def) {
        const def = scene.def;
        if (!f) return nav.push((n) => expeditionBoardScreen(n, def, enterFloor(scene.status)));
        // greyed (the floor in view is not open): the camera scrolls back instead
        if (!isInteractable(v.root.find(FLOOR.enter))) {
          return f.rig.moveTo(world.entranceAt(scrollBackFloor(def, scene.status, clock())), f.data.scroll.selectedDuration, true);
        }
        return selectFloor(scene, f, f.current);
      }
      if (at(FLOOR.milestones) && v.root.find(FLOOR.started).active) {
        const table = scene.status?.milestoneRewardStatus?.rewardTableId;
        if (table) return nav.push((n) => milestoneScreen(n, table, "expedition"));
      }
      if (at(FLOOR.info)) return nav.push(expeditionInfoPopup("EXPEDITION_INFO_TITLE", "EXPEDITION_INFO"));
      // the bonus loot info button (shown while a bonus loot runs): its details
      if (at(FLOOR.bonusLoot) && v.root.find(FLOOR.bonusLoot).active) return nav.push(bonusLootDetailsPopup(scene.status?.bonusLoot ?? []));
      if (at(FLOOR.chat)) return void session.player().then((p) => chat.show(ChatChannelType.CLUB_CHANNEL, p)).catch((e: unknown) => nav.log(e));
      if (at(FLOOR.collection)) nav.log(new Error("That is not in this client yet."));
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      cancelFrame(raf);
      unpose();
      if (floorAmbience) sound.stop(floorAmbience);
      world.dispose();
      chat.dispose();
      settled.stop();
      stopListening();
      stopChat();
      stopEnergy();
      view.dispose();
      delete window.__arcaneExpeditions;
    },
  };
}

// ---- difficulty select ------------------------------------------------------------------------------------------------

interface DifficultyScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
}

export function expeditionDifficultyScreen(nav: Nav, def: ExpeditionDefinition): Screen {
  const session = nav.session;
  const view = new ViewCanvas<DifficultyScene>("expedition-difficulty", "select difficulty");
  let disposed = false;
  const { say, publish } = noticeAndHook(view as unknown as ViewCanvas<Scene>, nav.session.assets, "difficulty", () => (view.scene ? difficultyTexts(view.scene.trees[0]) : null));
  view.run(
    async () => {
      const [gd, player, v] = await Promise.all([session.gamedata(...TABLES), session.player(), session.assets.prefab(DIFFICULTY_VIEW)]);
      applyDifficultyBindings(v, def, session.loc);
      const hud = await expeditionHud(session, gd, player, []);
      return { trees: [v, hud], images: await sceneImages(session.assets, [v, hud]) };
    },
    "the difficulties",
    (e) => nav.log(e),
    () => {
      view.draw();
      publish();
    },
  );
  const start = async (difficulty: number) => {
    const player = await session.player();
    if (!canStartExpedition(player.clubRole)) return say(session.loc.t("CLUB_EXPEDITION_MUST_BE_LEADER_TO_START"));
    try {
      if ((await startExpedition(session, difficulty)) === "started" && !disposed) nav.back(); // the floor select again, with the club's status now
    } catch (e) {
      nav.log(e);
    }
  };
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [v, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const i = v.root.find("Overlay Canvas/Difficulty Scroll Canvas/Scroll View/Viewport/Content").children.findIndex((c) => on.includes(c.find(TIER.select)));
      if (i >= 0) void start(i);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      view.dispose();
      delete window.__arcaneExpeditions;
    },
  };
}

// ---- board ------------------------------------------------------------------------------------------------------------

interface BoardScene extends Scene {
  /** the board's overlay, the header, the battle room popup, the boss room popup */
  trees: [view: UiTree, hud: UiTree, room: UiTree, boss: UiTree];
  gd: Gamedata;
  status: ExpeditionStatus | undefined;
  layout: ExpeditionFloorLayout;
  world: ExpeditionBoardData | null;
  hudIds: number[];
  icons: Map<string, ImageRef>;
  /** the leaders' marked targets as the server keeps them (get_marked_rooms) */
  marked: Cell[];
  /** the player may mark targets (the club's leader or a co-leader) */
  mayMark: boolean;
  /** the floor's rooms as the expedition's progress holds them (the room info popup), null: not given */
  progress: ExpFloorProgress | null;
  /** the player's id: what the browser keeps of the board is the player's */
  account: string;
  /** the tiles' animated models by unit asset id (a model that does not load stays still) */
  tileUnits: Map<string, UnitData>;
  /** the pipeline's post-processing programs for the board scene (null: none) */
  post: PostShaders | null;
  /** the layout's decorations (one whose prefab does not load is left out) */
  props: BoardProp[];
}

/**
 * The layout's decorations with their prefabs ("<bundle>/<prefab>") as scene data, each prefab loaded once; one that
 * does not load is left out.
 */
async function boardProps(session: Session, layout: ExpeditionFloorLayout): Promise<BoardProp[]> {
  const names = [...new Set(layout.props.map((p) => p.prefab))];
  const parts = new Map(
    await Promise.all(
      names.map(async (name) => {
        const at = name.indexOf("/");
        const part = await session.assets.prefabPart(name.slice(0, at), name.slice(at + 1), "").catch((e: unknown) => {
          console.warn("expedition board decoration:", name, e);
          return null;
        });
        return [name, part] as const;
      }),
    ),
  );
  return layout.props.flatMap((p) => {
    const data = parts.get(p.prefab);
    return data ? [{ x: p.x, y: p.y, sizeX: p.sizeX, sizeY: p.sizeY, data }] : [];
  });
}

/** The board's tiles' animated models (RoomTileModels.animated), by unit asset id; one that does not load is left out. */
async function tileUnits(session: Session, d: ExpeditionBoardData): Promise<Map<string, UnitData>> {
  const ids = [...new Set([...d.tiles.empty, d.tiles.battle, d.tiles.deploy, d.tiles.chest, d.tiles.boss].flatMap((t) => (t.animated ? [t.animated.unit] : [])))];
  const got = await Promise.all(
    ids.map((id) =>
      session.assets.unit(id).then(
        (u) => [id, u] as const,
        (e: unknown) => {
          console.warn("expedition tile:", e);
          return null;
        },
      ),
    ),
  );
  return new Map(got.flatMap((g) => (g ? [g] : [])));
}

/** the room whose popup is open, with what get_room_info answered */
interface OpenRoom {
  x: number;
  y: number;
  info: ExpeditionGetRoomInfoResponse;
  /** the battle room's rows as shown, with their battles' indexes */
  order: number[];
}

/**
 * Where the board comes back to after a battle: the room fought in (`completed`: the battle completed it, as the
 * battle's end says; the board then plays its tile completing instead of opening its popup again).
 */
export interface BoardReturn {
  x: number;
  y: number;
  completed: boolean;
}

export function expeditionBoardScreen(nav: Nav, def: ExpeditionDefinition, floor: number, reopen?: BoardReturn): Screen {
  const session = nav.session;
  const view = new ViewCanvas<BoardScene>("expedition-board", "expedition floor", true);
  const worldCanvas = document.createElement("canvas");
  worldCanvas.className = "world";
  worldCanvas.setAttribute("aria-label", "expedition board");
  view.underlay(worldCanvas);
  const world = new ExpeditionBoardWorld(worldCanvas);
  let disposed = false;
  let open: OpenRoom | null = null;
  let busy = false;
  /** the board scene's ambience and music while they play */
  let boardAudio: { ambience: string | null; music: string | null } | null = null;
  /** the room kinds left open in the room info popup, for its next opening */
  const expandedKinds = new Set<ExpRoomTypes>();
  /** MARK TARGETS: marking mode, the targets chosen in it and those the server holds */
  let marking = false;
  let selected: Cell[] = [];
  let confirmed: Cell[] = [];
  /** the marks' particles run on the scene's clock, in frames of their own while any mark shows */
  let markTime = 0;
  let markRaf = 0;
  /** rooms that opened or were completed, waiting to play their tile's change (at a time on the scene's clock) */
  let reveals: (RoomChange & { at: number })[] = [];
  /** the rooms whose tiles wait for the popup over the board to close before they play their change */
  let queued: RoomChange[] = [];
  /** the rooms as the board shows them: what a changed layout is told from */
  let boardSeen: SeenRooms = new Map();
  /** the expedition the seen rooms belong to (its end time names it) */
  const expedition = String(def.endTime);

  /** the rooms with where their cells' centres show on the page (CSS pixels), for the end-to-end test */
  const roomsAt = () => {
    const scene = view.scene;
    const d = scene?.world;
    if (!scene || !d) return [];
    const rect = view.canvas.getBoundingClientRect();
    const k = view.canvas.width ? rect.width / view.canvas.width : 1;
    return boardRooms(scene.layout).map((r) => {
      const c = world.project(cellCentre(d, r.x, r.y));
      return { ...r, at: c && { x: rect.left + c.x * k, y: rect.top + c.y * k } };
    });
  };
  const texts = () => {
    const scene = view.scene;
    if (!scene) return null;
    const room = open?.info.battleRoom && scene.trees[2].root.active ? battleRoomTexts(scene.trees[2]) : null;
    const boss = open?.info.bossRoom && scene.trees[3].root.active ? { ...bossRoomTexts(scene.trees[3]), panel: bossPanelTexts(scene.trees[3]) } : null;
    return { ...boardTexts(scene.trees[0]), room, boss, marking, marked: selected.map((c) => `${c.x},${c.y}`), mayMark: scene.mayMark };
  };
  const { say, publish } = noticeAndHook(view as unknown as ViewCanvas<Scene>, nav.session.assets, "board", texts, () => ({ rooms: roomsAt(), tiles: world.tilesShown(), decor: world.decorShown(), settled: settled.popup.texts() }));
  const settled = settledOver(nav, view as unknown as ViewCanvas<Scene>, publish);
  const failed = (e: unknown) => {
    nav.log(e);
  };

  const bindOverlay = (scene: BoardScene, player: Player, barIcons: BarIcons | undefined) => {
    applyBoardBindings(
      scene.trees[0],
      {
        floor,
        floorId: scene.status?.floorIds[floor] ?? null,
        boss: bossStatus(scene.layout),
        milestones: milestoneBar(scene.status, ownedOf(player)),
        ...(barIcons ? { barIcons } : {}),
        bonusLoot: bonusLootShown(scene.status?.bonusLoot ?? [], featureUnlocked(player, featureId("BONUS_LOOT_UI")), now()),
      },
      session.loc,
      scene.icons,
    );
  };

  const frame = () => {
    if (disposed || !view.scene) return;
    world.render(markTime);
    view.draw();
    publish();
  };
  /** frames for the marks' particles while any shows */
  const animateMarks = () => {
    if (markRaf || !(world.animating || reveals.length)) return;
    let last = performance.now();
    const loop = (t: number) => {
      markRaf = 0;
      if (disposed || !(world.animating || reveals.length)) return;
      markTime += frameStep((t - last) / 1000);
      last = t;
      // the changed rooms whose wait is over play their tile's change, with its sound
      for (const r of reveals.filter((x) => markTime >= x.at)) {
        const audio = world.reveal(r.x, r.y);
        if (audio) sound.play(audio);
      }
      reveals = reveals.filter((x) => markTime < x.at);
      frame();
      markRaf = nextFrame(loop);
    };
    markRaf = nextFrame(loop);
  };
  /**
   * The rooms queued play their change, each after its wait (spreading from `from`, a room just completed, else from
   * each tile itself); the board's rooms count as seen from now, here and in what the browser keeps.
   */
  const playQueued = (scene: BoardScene, from?: { x: number; y: number }) => {
    const d = scene.world;
    boardSeen = seenOf(scene.layout);
    writeSeenRooms(scene.account, expedition, floor, boardSeen);
    reveals = [...reveals, ...queued.map((c) => ({ ...c, at: markTime + revealDelay(d ? spreadDistance(d, c, from) : 0, Math.random()) }))];
    queued = [];
    animateMarks();
  };
  /**
   * A layout changed while the board shows (a chamber put out): the rooms opened or completed since the board showed
   * them keep their faded model until the popup over the board closes, then play their change.
   */
  const layoutChanged = (scene: BoardScene, layout: ExpeditionFloorLayout) => {
    scene.layout = layout;
    queued = roomChanges(boardSeen, layout);
    world.setRooms(boardRooms(layout, queued));
    frame();
  };
  /** a tile's mark on or off, with the tile's sound for it */
  const setMark = (x: number, y: number, on: boolean) => {
    const audio = world.setMarked(x, y, on);
    if (audio) sound.play(audio);
  };
  /** every tile's mark for a set of marked cells (each tile says its change, as the original's tiles do) */
  const showMarks = (scene: BoardScene, cells: readonly Cell[]) => {
    for (const m of roomMarks(scene.layout, cells)) setMark(m.x, m.y, m.marked);
    animateMarks();
  };
  const markingButtons = (scene: BoardScene) => {
    applyMarkingButtons(scene.trees[0], scene.mayMark, marking);
    frame();
  };
  /** SUBMIT: the chosen targets go to the server (mark_room with the whole set); they are the club's from its answer */
  const submitMarks = async () => {
    const cells = [...selected];
    await sendOnce(session, `mark rooms ${floor}`, LIGHT_SCRIM, (send) =>
      send.call("mark_room", create(ExpeditionMarkRoomRequestSchema, { x: cells.map((c) => c.x), y: cells.map((c) => c.y), floor }), ExpeditionMarkRoomResponseSchema),
    ).then((got) => {
      if (got !== "busy") confirmed = cells;
    });
  };

  const load = async (): Promise<BoardScene> => {
    const [gd, player, layout, status, v, room, boss, data, progress, marks, post] = await Promise.all([
      session.gamedata(...TABLES),
      session.player(),
      read(session, "get_floor_layout", create(ExpeditionFloorLayoutRequestSchema, { level: floor }), ExpeditionFloorLayoutResponseSchema, NO_SCRIM).then((r) => r.layout!),
      fetchExpeditionStatus(session),
      session.assets.prefab(BOARD_VIEW),
      session.assets.prefab(BATTLE_ROOM_VIEW),
      session.assets.prefab(BOSS_ROOM_VIEW),
      session.assets.expeditionBoard(BOARD_VIEW).catch((e: unknown) => {
        console.warn("expedition board scene:", e);
        return null;
      }),
      read(session, "get_expedition_progress", create(ExpeditionProgressRequestSchema, {}), ExpeditionProgressResponseSchema, NO_SCRIM),
      read(session, "get_marked_rooms", create(ExpeditionGetMarkedRoomsRequestSchema, { floor }), ExpeditionGetMarkedRoomsResponseSchema, NO_SCRIM),
      postPrograms(session.assets),
    ]);
    const hudIds = [energyItem(gd), XP_ITEM_OF(status)].filter((id) => id !== 0);
    const header = await expeditionHud(session, gd, player, hudIds);
    room.root.active = false;
    boss.root.active = false;
    const scene: BoardScene = {
      trees: [v, header, room, boss],
      images: new Map(),
      gd,
      status,
      layout,
      world: data,
      hudIds,
      icons: new Map(),
      marked: marks.x.map((x, i) => ({ x, y: marks.y[i] ?? 0 })),
      progress: progress.floors.find((f) => f.floor === floor) ?? null,
      mayMark: canMarkTargets(player.clubRole),
      account: player.id,
      tileUnits: data ? await tileUnits(session, data) : new Map(),
      post,
      props: data ? await boardProps(session, layout) : [],
    };
    const energyIcon = String(gd.byId("inventoryItem").get(energyItem(gd))?.icon ?? "");
    for (const [k, val] of await locateIcons(session.assets, [energyIcon].filter((n) => n.includes("/")))) scene.icons.set(k, val);
    bindOverlay(scene, player, await barIconsOf(session, gd, status, player, scene.icons));
    applyMarkingButtons(v, scene.mayMark, false);
    scene.images = await sceneImages(session.assets, scene.trees);
    return scene;
  };

  const showScene = (scene: BoardScene) => {
    if (scene.world) {
      // the board's ambience and music, until the screen goes
      boardAudio = { ambience: scene.world.ambience, music: scene.world.music };
      if (boardAudio.ambience) sound.play(boardAudio.ambience);
      if (boardAudio.music) sound.playMusic(boardAudio.music);
      world.show(scene.world, scene.post);
      world.setUnits(scene.tileUnits);
      // the rooms opened or completed since the floor last showed (every open room on its first showing in an
      // expedition) open one after another; back from a battle that completed its room, that tile completes first and
      // the others' openings spread from it
      boardSeen = readSeenRooms(scene.account, expedition, floor);
      queued = roomChanges(boardSeen, scene.layout);
      world.setRooms(boardRooms(scene.layout, queued), reopen ?? "layout");
      world.setProps(scene.props);
      const justCompleted = reopen?.completed ? reopen : undefined;
      if (justCompleted) queued = queued.filter((c) => c.x !== justCompleted.x || c.y !== justCompleted.y);
      playQueued(scene, justCompleted);
      if (justCompleted) {
        const audio = world.complete(justCompleted.x, justCompleted.y);
        if (audio) sound.play(audio);
      }

      // the club's marked targets on their tiles
      confirmed = scene.marked;
      selected = [...confirmed];
      showMarks(scene, confirmed);
    }
    world.resize(view.canvas.width, view.canvas.height);
    frame();
    settled.ready();
    if (reopen && !reopen.completed) void tapRoom(reopen.x, reopen.y).catch(failed);
  };

  view.afterDraw = () => world.resize(view.canvas.width, view.canvas.height);
  view.run(load, "the expedition floor", (e) => nav.log(e), showScene);

  // an energy the header shows opens its refresh popup

  const stopEnergy = headerEnergyTaps(nav, view);

  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene) return;
    void session.player().then((p) => {
      refreshHudCounts(scene.trees[1], p, view);
      view.invalidate();
    });
  });

  /** shows the popup of a room (its get_room_info answer), or closes the popup (null) */
  const showRoom = async (scene: BoardScene, next: OpenRoom | null) => {
    open = next;
    const [, , room, boss] = scene.trees;
    // a popup shows once it is bound (its icons located): never its prefab's template rows and texts
    if (!next?.info.battleRoom) room.root.active = false;
    if (!next?.info.bossRoom) boss.root.active = false;
    const energyIcon = String(scene.gd.byId("inventoryItem").get(energyItem(scene.gd))?.icon ?? "");
    const look = rosterLook(scene.gd);
    if (next?.info.battleRoom) {
      const br = next.info.battleRoom;
      const sorted = sortedBattles(br.battles);
      next.order = sorted.map((s) => s.index);
      const rows: BattleRow[] = sorted.map(({ battle }) => ({
        battle,
        ...(battle.completedPlayer ? { completedAvatar: avatarIcon(scene.gd, battle.completedPlayer.avatarId) ?? "" } : {}),
        enemies: battle.unitPreviews.map((p, i) => ({
          definitionId: p.contentId,
          level: Number(battle.unitStatOverrides?.level ?? 0),
          rarity: Number(battle.unitStatOverrides?.rarity ?? 0),
          gearTier: Number(battle.unitStatOverrides?.gearTier ?? 0),
          portrait: p.icon,
          stone: null,
          health: battle.unitBattleStates[i]?.isAlive === false ? 0 : (battle.unitBattleStates[i]?.healthPercent ?? 1),
        })),
      }));
      const names = rows.flatMap((r) => [...r.enemies.map((e) => e.portrait), r.completedAvatar ?? ""]);
      for (const [k, val] of await locateIcons(session.assets, names.filter((n) => n.includes("/")))) scene.icons.set(k, val);
      if (open !== next) return;
      applyBattleRoomBindings(room, br, rows, energyIcon, session.loc, look, scene.icons);
      room.root.active = true;
      await fetchMissingImages(session.assets, scene, [room]);
    }
    if (next?.info.bossRoom) {
      const b = next.info.bossRoom;
      const names = [b.imagePath, ...b.activeMutators.map((m) => m.icon)].filter((n) => n.includes("/"));
      for (const [k, val] of await locateIcons(session.assets, names)) scene.icons.set(k, val);
      if (open !== next) return;
      applyBossRoomBindings(boss, b, energyIcon, session.loc, scene.icons);
      boss.root.active = true;
      showPanel(scene, b, bossPanel);
      await fetchMissingImages(session.assets, scene, [boss]);
    }
    frame();
  };

  /** the boss room's left panel shown (kept for the next opening) and the rooms' leaderboards */
  let bossPanel: PanelCategory = PanelCategory.Mutators;
  const bossBoards = new BossBoards(session);
  const showPanel = (scene: BoardScene, b: NonNullable<OpenRoom["info"]["bossRoom"]>, shown: PanelCategory) => {
    bossPanel = shown;
    const boss = scene.trees[3];
    applyBossPanel(boss, shown, null);
    if (shown === PanelCategory.Recommended) {
      void (async () => {
        const [gd, player] = await Promise.all([session.gamedata(...RECOMMENDED_TABLES), session.player()]);
        const rec = recommendedUnits(gd, player, b.recommendedUnits);
        if (!rec) return;
        for (const [k, val] of await locateIcons(session.assets, recommendedIcons(rec))) scene.icons.set(k, val);
        if (disposed || open?.info.bossRoom !== b || bossPanel !== PanelCategory.Recommended) return;
        applyRecommendedUnits(boss, rec, rosterLook(gd), scene.icons, session.loc);
        await fetchMissingImages(session.assets, scene, [boss]);
        if (!disposed) frame();
      })().catch(failed);
      return;
    }
    if (shown !== PanelCategory.Leaderboard) return;
    void bossBoards
      .get(floor, b.x, b.y)
      .then((rows) => {
        if (disposed || open?.info.bossRoom !== b || bossPanel !== PanelCategory.Leaderboard) return;
        applyBossPanel(boss, PanelCategory.Leaderboard, rows);
        frame();
      })
      .catch(failed);
  };

  const roomInfo = (x: number, y: number) => read(session, "get_room_info", create(ExpeditionGetRoomInfoRequestSchema, { level: floor, x, y }), ExpeditionGetRoomInfoResponseSchema, LIGHT_SCRIM);

  const tapRoom = async (x: number, y: number) => {
    const scene = view.scene;
    if (!scene || busy) return;
    const tap = roomTap(scene.layout, x, y);
    if (tap.kind === "none") return;
    busy = true;
    try {
      if (tap.kind === "deploy") {
        const room = (await roomInfo(x, y)).deployRoom;
        if (!room || disposed) return;
        nav.push(
          deployRoomPopup({
            room,
            floor,
            unitStatus: scene.status?.unitStatus,
            // a chamber put out: the board's rooms and the boss's beacons follow
            layoutChanged: (layout) => {
              layoutChanged(scene, layout);
              void session
                .player()
                .then(async (p) => {
                  bindOverlay(scene, p, await barIconsOf(session, scene.gd, scene.status, p, scene.icons));
                  frame();
                })
                .catch(failed);
            },
          }),
        );
        return;
      }
      if (tap.kind === "chest") {
        const res = await sendOnce(session, `expedition chest ${floor}/${x}/${y}`, LIGHT_SCRIM, (send) =>
          send.call("claim_chest_room", create(ExpeditionClaimChestRoomRequestSchema, { x, y, floor, roomIndex: tap.room.index }), ExpeditionClaimChestRoomResponseSchema),
        );
        if (res === "busy") return;
        // the chest room's tile completes when the board shows again after the chest (its rooms told from what the
        // board showed before)
        if (res.updatedLayout) scene.layout = res.updatedLayout;
        // its chest is claimed at once and its items open as a pack (no chest screen)
        const reward = res.reward;
        if (!reward || disposed) return;
        const got = await claimOnce(session, `expedition reward ${reward.id}`, LIGHT_SCRIM, (send) => claimExpeditionReward(send, reward));
        if (got !== "busy" && !disposed) nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
        return;
      }
      const info = await roomInfo(x, y);
      if (disposed) return;
      await showRoom(scene, { x, y, info, order: [] });
    } finally {
      busy = false;
    }
  };

  /** BATTLE on a battle row (its index in the room) or on the boss: the squad select of that battle */
  const battle = (scene: BoardScene, battleIndex: number, boss: boolean) => {
    if (!open) return;
    const info = open.info;
    const room = boss ? info.bossRoom : info.battleRoom;
    if (!room) return;
    const at: ExpeditionBattleAt = {
      floor,
      x: open.x,
      y: open.y,
      battleIndex,
      boss,
      restriction: Number(room.battleRestriction),
      energy: room.energyCost ? { itemId: Number(room.energyItem), count: room.energyCost } : null,
    };
    const status = scene.status;
    const back: BoardReturn = { x: open.x, y: open.y, completed: false };
    // the battle's energy short: its refresh popup over the room (the cost button checks it first)
    void energyShort(nav, view, at.energy)
      .then((short) => {
        if (!short && !disposed) toSquad(at, status, back);
      })
      .catch(failed);
  };
  /** the squad select of a room's battle; back from the battle, the board again with the room */
  const toSquad = (at: ExpeditionBattleAt, status: ExpeditionStatus | undefined, back: BoardReturn) => {
    // coming back from the battle opens this room's popup again; a battle another member holds meanwhile comes back
    // at once with the original's alert
    nav.remember((n) => expeditionBoardScreen(n, def, floor, back));
    nav.push(
      keepingContent((n) =>
        squadScreen(n, () =>
          expeditionTarget(at, status, EXP_SQUAD, () => nav.back(), (end) => {
            back.completed = end.roomCompleted;
          }),
        ),
      ),
    );
  };

  view.onPointer({
    drag(dy, dx) {
      if (open) return;
      world.pan(dx, dy);
      frame();
    },
    tap(x, y) {
      const scene = view.scene;
      if (!scene || settled.popup.tap(x, y)) return;
      const [v, hud, room, boss] = scene.trees;
      if (open) {
        if (room.root.active) {
          const on = view.hitsIn(2, x, y);
          if (on.includes(room.root.find(ROOM.close))) return void showRoom(scene, null).catch(failed);
          if (on.includes(room.root.find(ROOM.refresh))) {
            const o = open;
            return void roomInfo(o.x, o.y)
              .then((info) => showRoom(scene, { ...o, info }))
              .catch(failed);
          }
          const rows = room.root.find(ROOM.content).children;
          const i = rows.findIndex((r) => on.includes(r.find(BATTLE_ROW.battle)) && r.find(BATTLE_ROW.battle).active && r.find(BATTLE_ROW.active).active);
          if (i >= 0) return battle(scene, open.order[i] ?? i, false);
          if (rows.some((r) => on.includes(r.find(BATTLE_ROW.busy)) && r.find(BATTLE_ROW.busy).active)) return say(session.loc.t("EXP_BATTLE_BUSY_ALERT"));
          return;
        }
        if (boss.root.active) {
          const on = view.hitsIn(3, x, y);
          if (on.includes(boss.root.find(BOSS.close))) return void showRoom(scene, null).catch(failed);
          const tab = panelTab(boss, on);
          if (tab !== null && open.info.bossRoom) {
            showPanel(scene, open.info.bossRoom, tab);
            return frame();
          }
          // a mutator row: the boss's active mutators in their details popup
          const mutators = boss.root.find(BOSS.mutatorsRoot);
          if (mutators.active && mutators.children.some((m) => m.active && on.includes(m)) && open.info.bossRoom)
            return nav.push(activeMutatorPopup(open.info.bossRoom.activeMutators, "EXP_BATTLE_MUTATOR_HEADER"));
          if (on.includes(boss.root.find(BOSS.battle)) && boss.root.find(BOSS.battle).active) return battle(scene, 0, true);
          if (on.includes(boss.root.find(BOSS.busy)) && boss.root.find(BOSS.busy).active) return say(session.loc.t("EXP_BATTLE_BUSY_ALERT"));
          return;
        }
      }
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const at = (p: string) => on.includes(v.root.find(p));
      if (at(BOARD.milestones)) {
        const table = scene.status?.milestoneRewardStatus?.rewardTableId;
        if (table) return nav.push((n) => milestoneScreen(n, table, "expedition"));
        return;
      }
      // MARK TARGETS: marking mode; SUBMIT sends the chosen targets and leaves it; CANCEL leaves it, the choice back to the club's
      if (scene.mayMark && !marking && at(BOARD.mark)) {
        marking = true;
        return markingButtons(scene);
      }
      if (marking && at(BOARD.submitMarking)) {
        marking = false;
        markingButtons(scene);
        return void submitMarks().catch(failed);
      }
      if (marking && at(BOARD.cancelMarking)) {
        marking = false;
        selected = [...confirmed];
        return markingButtons(scene);
      }
      if (at(BOARD.bonusLoot) && scene.trees[0].root.find(BOARD.bonusLoot).active) return nav.push(bonusLootDetailsPopup(scene.status?.bonusLoot ?? []));
      // INFO: the floor's rooms by kind and restriction, with what is completed
      if (at(BOARD.info)) {
        if (scene.progress) nav.push(roomInfoPopup(scene.progress, expandedKinds, TABLES));
        return;
      }
      const r = world.roomAt(x, y);
      if (!r) return;
      if (marking) {
        // a room tapped while marking: chosen or no longer chosen, its tile marked as it goes
        const stub = scene.layout.rooms.find((q) => q.x === r.x && q.y === r.y);
        if (!stub) return;
        const did = markTap(selected, stub);
        selected = did.selected;
        setMark(r.x, r.y, did.marked);
        animateMarks();
        return frame();
      }
      void tapRoom(r.x, r.y).catch(failed);
    },
  });
  return {
    el: view.el,
    // the popup over the board closed (a chamber's): the tiles of the rooms it changed play their change
    covered(on) {
      const scene = view.scene;
      if (!on && scene && queued.length) playQueued(scene);
    },
    dispose() {
      disposed = true;
      if (markRaf) cancelFrame(markRaf);
      if (boardAudio?.music) sound.stopMusic();
      if (boardAudio?.ambience) sound.stop(boardAudio.ambience);
      settled.stop();
      stopListening();
      stopEnergy();
      world.dispose();
      view.dispose();
      delete window.__arcaneExpeditions;
    },
  };
}

// ---- chests ---------------------------------------------------------------------------------------------------------

/** claims an expedition reward (a floor chest, a treasure room's chest), answering with what it granted */
async function claimExpeditionReward(send: Sender, reward: PendingRaidReward): Promise<{ inventoryDelta?: InventoryDelta }> {
  const r = await send.call("claim_reward", create(ExpeditionClaimRewardRequestSchema, { id: reward.id }), ExpeditionClaimRewardResponseSchema);
  return r.invDelta ? { inventoryDelta: r.invDelta } : {};
}

/** The expedition's floor chests waiting, one after the other, on the reward chest screen (reward-chest.ts). */
export function expeditionChestScreen(nav: Nav, rewards: readonly PendingRaidReward[], index: number, options: ChestOptions = {}): Screen {
  return rewardChestScreen(nav, rewards, index, {
    source: "expedition",
    label: "expedition rewards",
    // the expedition's chests open as a standard raid's (on the pedestal)
    raidType: RaidType.STANDARD,
    claim: claimExpeditionReward,
    next: (i) => (n) => expeditionChestScreen(n, rewards, i, options),
    hook: (view, texts) => ({ ...noticeAndHook(view, nav.session.assets, "chest", texts), forget: () => delete window.__arcaneExpeditions }),
  }, options);
}

/** the floor select, as the club adventures card opens it */
export const expeditionFloors: ScreenFactory = (n) => expeditionFloorScreen(n);

/**
 * The expedition's card for the club adventures screen (after the raids): get_expedition_definition, with the
 * gamedata's default expedition image; outside a club the card asks to join one.
 */
export async function expeditionCards(session: Session, inClub: boolean): Promise<RaidCard[]> {
  const [gd, def] = await Promise.all([session.gamedata("raidConstants"), inClub ? fetchExpeditionCard(session) : Promise.resolve(undefined)]);
  return [expeditionCard(def, inClub, String(gd.single("raidConstants").clubExpeditionDefaultPreviewImagePath ?? ""))];
}
