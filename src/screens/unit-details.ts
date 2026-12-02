// The unit details: the unit details view (unit-details-bindings.ts) over the 3D stage (the detail model on its
// marker, three/unit-details-stage.ts) over the view's own 2D background, with the currency header. The cycle buttons
// step through the list the screen was opened with (the collection's order), wrapping around; dragging the stage turns
// the model. LEVEL UP opens the level-up popup, the power block the stats popup; PROMOTE / UNLOCK, TIER UP and EQUIP
// ALL go to the server at once (one request at a time: unit-requests.ts); a promotion shows its celebration; a cost the
// player cannot pay (gold, level-up potions) opens the gem conversion popup; a gear slot opens the gear view, an ability
// the ability upgrade view; the skins button opens the skin preview (WEAR / REMOVE a skin), the heart marks the unit a
// favourite, the stone socket opens the sorcerer stone screen. A refused request shows the server's reason over the
// screen.
import { answerPointAt } from "./guide-targets";
import { tierView, type Rgba, type TierColours, type TierTween } from "../three/tier-colours";
import { ShardToken, SkinShard } from "./unit-shard-token";
import { cancelFrame, nextFrame } from "../frame-rate";
import { globalBackdrop } from "./backdrop";
import type { Screen } from "../app";
import type { ArenaData } from "../content/arena";
import { detailPrefab, STAGE_PARTS, UNIT_DETAILS_SCENE_BUNDLE, unitBundleOf } from "../content/plain";
import type { PrefabPart } from "../content/prefab-part";
import type { CinematicData } from "../content/cinematic";
import type { UnitStage } from "../content/unit-stage";
import type { Gamedata, Row } from "../content/gamedata";
import { playCelebrationSound } from "./unit-sounds";
import type { Player } from "../gen/serverproto_pb";
import { buildUnit, placeholderUnit } from "../three/unit";
import { turnFields, UnitDetailsStage, viewRoot, type CameraPose, type TurnFields, type ViewRoot } from "../three/unit-details-stage";
import type { UnityEnv } from "../three/unity-material";
import { postPrograms } from "../three/unity-post";
import type { PostShaders } from "../content/post-shaders";
import type { CanvasDepth, LaidOut } from "../ui/layout";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { locateIcons } from "./bind";
import { fetchMissingImages, treeOf } from "./view-parts";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader, headerEnergy } from "./header-energy";
import { askShortfall } from "./shortfall-dialog";
import { hudFor } from "./hud-config";
import type { Nav, ScreenFactory } from "./nav";
import { bindDetails, DETAILS, DETAILS_TABLES, DETAILS_VIEW, detailsIcons, detailsModel, detailsTarget, detailsTexts, slotBackgrounds, type DetailsModel, type DetailsTexts } from "./unit-details-bindings";
import { UnitRequests, type Outcome } from "./unit-requests";
import { bindRoleDetail, bindStatDescription, bindStats, ROLE_DETAIL_VIEW, STAT_DESCRIPTION_VIEW, STATS, STATS_VIEW, statsModel, type StatsModel } from "./unit-stats-bindings";
import { bindCelebration, bindTraining, levelAt, TRAINING, TRAINING_VIEW, trainingLook, trainingModel, type TrainingLook, type TrainingModel } from "./unit-training-bindings";
import { canPromote, gearSlots, ownedBy, promotionGoldCost, promotionTable, TRAINING_REFUSED, trainingCost, trainingStatus, trainingTable } from "./unit-upgrades";
import { BACKGROUND_RGB, exposeForTests, ViewCanvas, type BehindStageHandle, type Scene } from "./view-canvas";
import type { StageBackdrop } from "../three/stage-backdrop";
import { itemFindScreen } from "./item-find-screen";
import { sawNew } from "./new-items";
import { favoriteButton, toggleFavorite } from "./favorites";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { conversionTap, conversionTexts, loadConversion, shortOf, type ConversionModel, type ShortOf } from "./gem-conversion";
import { bindCelebration as bindPromotion, CELEBRATION, CELEBRATION_VIEW, celebrationTexts, playCelebration } from "./unit-celebration";
import { bindSkins, SKINS, skinPreview, skinsOf, skinTexts, stepSkin } from "./unit-skins";
import { sorcererStoneScreen } from "./sorcerer-stone";
import { refuse } from "./refusal";

declare global {
  interface Window {
    /** what the unit details show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneUnitDetails?: DetailsTexts & {
      busy: boolean;
      popup: string | null;
      model: "loading" | "shown" | "placeholder";
      favorite: boolean | null;
      skins: ReturnType<typeof skinTexts>;
      /** the skin shard picture filmed beside the preview's count (null: none) */
      skinShard: string | null;
      conversion: ReturnType<typeof conversionTexts> | null;
      celebration: ReturnType<typeof celebrationTexts> | null;
      /** the skin the stage shows (0: the unit's own look) */
      shownSkin: number;
    };
  }
}

/** Calls `frame(now)` (seconds) once per display frame until stopped. */
export type Ticker = (frame: (now: number) => void) => () => void;
export const rafTicker: Ticker = (frame) => {
  let id = nextFrame(function loop(t) {
    frame(t / 1000);
    id = nextFrame(loop);
  });
  return () => cancelFrame(id);
};

/** what the screen needs of the 3D stage (a stand-in in tests without WebGL) */
/** the details view's level up effect (a particle system under its camera) */
export const CELEBRATION_EFFECT = "World Space/Camera/vfx_ui_char_level_up_01";

/** whether an upgrade's celebration plays the view's level up effect: a level up and equipping all gear do */
export const celebrationEffectPlays = (kind: "train" | "promote" | "gearTierUp" | "equipAll"): boolean => kind === "train" || kind === "equipAll";

export interface Stage {
  resize(w: number, h: number): void;
  show(unit: ReturnType<typeof buildUnit>, stage: UnitStage): void;
  /** lights the stage for a model and gives the environment to build it with */
  light(stage: UnitStage, rigEuler?: [number, number, number]): UnityEnv;
  idle(now: number): void;
  drag(dx: number, now: number, f: TurnFields): void;
  release(now: number, f: TurnFields): void;
  update(now: number): void;
  /** the tier colours the stage holds now (three/unit-details-stage.ts; null: no tier effect) */
  tierState?(): { colours: TierColours; tween: TierTween } | null;
  /** the stage's own 3D parts (three/unit-details-stage.ts) */
  setPart?(which: "marker" | "effect", data: PrefabPart | null, post?: PostShaders | null): void;
  /** the view's scene under the stage: its ambient and reflection (three/unit-details-stage.ts) */
  setScene?(data: ArenaData, root: ViewRoot | null): void;
  /** the view's cameras and store timeline (Assets.cinematic of the view) */
  setCinematic?(data: CinematicData): void;
  /** a view's own fixed camera instead (three/unit-details-stage.ts viewCamera) */
  setViewCamera?(pose: CameraPose, seconds?: number): void;
  /** after a level up: the store camera pulls back and plays its timeline again once the model idles */
  zoomStoreCamIn?(): void;
  /** the view's celebration effect (still until played) and its play (three/unit-details-stage.ts) */
  setCelebrationEffect?(data: PrefabPart | null): void;
  playCelebrationEffect?(): void;
  /** what the view's camera films behind the model (three/unit-details-stage.ts) */
  setBackdrop?(backdrop: StageBackdrop | null): void;
  /** how the camera sees a screen space camera canvas at that distance (three/unit-details-stage.ts) */
  canvasDepth?(planeDistance: number): CanvasDepth | null;
  dispose(): void;
}

/**
 * The view's world canvas (a screen space camera canvas its camera films far behind the model) drawn behind `stage`:
 * the stage draws it as its background, over the screen's colour (ViewCanvas.drawBehindStage).
 */
export function behindStage(view: ViewCanvas<Scene>, stage: Pick<Stage, "setBackdrop">, node: UiNode, worldSpace = false): BehindStageHandle {
  const behind = view.drawBehindStage(node, worldSpace);
  behind.clear(BACKGROUND_RGB);
  stage.setBackdrop?.(behind);
  return behind;
}

/**
 * The view's screen space camera canvas behind the stage (`behind`, its root `node`) as the camera films it: its parts
 * standing off its plane (their local z) nearer or farther (layout.ts CanvasDepth). Called each frame; a lens that did
 * not change films nothing new.
 */
export function filmScreenCanvas(behind: BehindStageHandle | null, stage: Pick<Stage, "canvasDepth">, node: UiNode | undefined): void {
  const plane = node?.component("Canvas")?.planeDistance;
  const depth = behind && plane !== undefined ? stage.canvasDepth?.(plane) : null;
  if (depth) behind!.film({ depth });
}

export interface UnitDetailsOptions {
  ticker?: Ticker;
  stage?: (canvas: HTMLCanvasElement) => Stage;
  /** the gear view of a unit's slot */
  gear?: (definitionId: bigint, slot: number) => ScreenFactory;
  /** the ability upgrade view of a unit's ability (its place in the details order) */
  ability?: (definitionId: bigint, at: number) => ScreenFactory;
}

const OVERLAY = "Overlay Canvas";

/** The tier effect prefab standing on the stage ("bundle/prefab"): the unit's own override, else its visual tier's. */
export function stageEffect(def: Row, gd: Gamedata): string | null {
  const own = typeof def.vfxPrefabOverride === "string" ? def.vfxPrefabOverride : "";
  const tier = gd.byId("unitTierVisualDef").get(Number(def.visualTierCategory ?? 0));
  const name = own || (typeof tier?.vfxPrefabName === "string" ? tier.vfxPrefabName : "");
  return name.includes("/") ? name : null;
}

/**
 * The view's 2D arcane circle and background follow the stage's tier colours (three/tier-colours.ts tierView), as the
 * stage's handler sets them each frame. True when a colour changed (the view is drawn again).
 */
export function tintStageBackground(root: UiNode, at: { arcane: string; background: string }, tier: { colours: TierColours; tween: TierTween } | null): boolean {
  if (!tier) return false;
  const arcane = root.find(at.arcane).component("RawImage");
  const background = root.find(at.background).component("Image");
  const shown: Rgba = background ? [...background.color] : [...tier.tween.background];
  const next = tierView(tier.colours, tier.tween, shown);
  let changed = false;
  const set = (target: { color: Rgba } | null | undefined, colour: Rgba) => {
    if (!target || target.color.every((v, i) => v === colour[i])) return;
    target.color = colour;
    changed = true;
  };
  set(arcane, next.arcane);
  set(background, next.background);
  return changed;
}

interface DetailsScene extends Scene {
  gd: Gamedata;
  player: Player;
  def: Row;
  view: UiTree;
  hud: UiTree;
  slotBackgrounds: ReturnType<typeof slotBackgrounds>;
}

export function unitDetailsScreen(nav: Nav, cycle: readonly bigint[], index: number, options: UnitDetailsOptions = {}): Screen {
  const session = nav.session;
  const definitionId = cycle[index] ?? 0n;
  const ticker = options.ticker ?? rafTicker;
  const view = new ViewCanvas<DetailsScene>("unit-details", "unit details", true);
  // the header follows the player; the screen's own state too (a push, a conversion, a request of another screen)
  const stopHud = followHeader(nav, view, () => {
    if (view.scene && !disposed && !requests.busy) void rebind(view.scene).catch(failed);
  });
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "unit model");
  view.underlay(world);
  const stage: Stage = (options.stage ?? ((c) => new UnitDetailsStage(c)))(world);
  /** the view's world canvas, filmed by its camera behind the model (once the view is loaded) */
  let behind: BehindStageHandle | null = null;
  let disposed = false;
  // the view's prefab (its cameras, timelines and where its root stands)
  const viewData = session.assets.cinematic(DETAILS_VIEW, STAGE_PARTS[DETAILS_VIEW]!.prefab);
  // the scene the view loads under it: its RenderSettings light the stage (the models' reflections), its light probes
  // the renderers where the view stands
  Promise.all([session.assets.arena(UNIT_DETAILS_SCENE_BUNDLE), viewData]).then(
    ([d, v]) => !disposed && stage.setScene?.(d, viewRoot(v)),
    (e: unknown) => console.warn("unit details scene:", e),
  );
  let now = 0;
  let model: "loading" | "shown" | "placeholder" = "loading";
  let current: DetailsModel | null = null;
  let popup: null | { kind: "stats"; tree: UiTree; model: StatsModel; pressed: UiTree | null } | { kind: "training"; tree: UiTree; look: TrainingLook; model: TrainingModel; celebrating: boolean } | { kind: "promotion"; tree: UiTree } = null;
  /** the gem conversion popup, over everything else */
  let conversion: { tree: UiTree; model: ConversionModel; short: Extract<ShortOf, { kind: "convert" }> } | null = null;
  /** the skin preview: the skin shown (its place in the unit's skins), null while closed */
  /**
   * the details' sections played their intro (after a unit's unlock celebration): from then the favourite button
   * follows its feature; before, it stands as the view has it, for any player
   */
  let sectionsIntroduced = false;
  let skinIndex: number | null = null;
  /** the skin the stage shows (0: the unit's own look) */
  let shownSkin = -1;
  /** a drag on the model turns it as the view's fields say (null: not dragging the model) */
  let dragging: TurnFields | null = null;
  /** the level slider's slide area while a press on it lasts, and where the pointer is along it */
  let slidingAt: LaidOut | null = null;
  let lastX = 0;

  const toast = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  /** shows why something failed (a screen that left shows nothing) */
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };

  const requests = new UnitRequests(session, definitionId, {
    changed: () => expose(),
    redraw: async () => {
      if (view.scene && !disposed) await rebind(view.scene);
    },
    failed,
  });
  const unitOf = (s: DetailsScene) => s.player.unitInventory.find((u) => u.definitionId === definitionId);
  const owned = (s: DetailsScene) => ownedBy(s.player);

  const expose = () => {
    if (!exposeForTests() || !view.scene) return;
    window.__arcaneUnitDetails = {
      ...detailsTexts(view.scene.view),
      busy: requests.busy,
      popup: popup?.kind ?? null,
      model,
      favorite: current?.favorite ?? null,
      skins: skinTexts(view.scene.view),
      skinShard: skinShard.shown,
      conversion: conversion ? conversionTexts(conversion.tree) : null,
      celebration: popup?.kind === "promotion" ? celebrationTexts(popup.tree) : null,
      shownSkin: Math.max(shownSkin, 0),
    };
  };

  const pressedTree = () => (popup?.kind === "stats" ? popup.pressed : null);
  const trees = (s: DetailsScene): UiTree[] => [treeOf(s.view, OVERLAY), s.hud, ...(popup ? [popup.tree] : []), ...(pressedTree() ? [pressedTree()!] : []), ...(conversion ? [conversion.tree] : [])];
  /** the conversion popup's tree index (the last) */
  const conversionLayer = () => 2 + (popup ? 1 : 0) + (pressedTree() ? 1 : 0);

  /** binds the details to the session's player as it is now */
  const rebind = async (s: DetailsScene) => {
    s.player = await session.player();
    const unit = unitOf(s);
    const favorite = favoriteButton(s.player, Number(definitionId), sectionsIntroduced);
    const m = detailsModel(s.def, unit, s.gd, session.loc, Number(s.player.level), owned(s), { favorite, stones: featureUnlocked(s.player, featureId("SORCERER_STONE")) });
    current = m;
    const preview = skinIndex === null ? null : skinPreview(skinsOf(s.def, s.gd), skinIndex, unit, owned(s), session.loc);
    const icons = await locateIcons(session.assets, detailsIcons(m));
    bindDetails(s.view, m, session.loc, { cycle: cycle.length > 1, loading: model === "loading", icons, slotBackgrounds: s.slotBackgrounds, findUnlocked: featureUnlocked(s.player, featureId("ITEM_FIND")) });
    bindSkins(s.view, preview);
    // a guide step points at a gear slot or an ability row of the unit as it is now
    answerPointAt(s.view, "UnitDetailsView", (t) => detailsTarget(s.view, t, s.def, unit, owned(s), s.gd.byId("inventoryItem")));
    // the previewed skin's shard, filmed into the count's icon while the preview is open
    void skinShard
      .show(s.view, DETAILS_VIEW, STAGE_PARTS[DETAILS_VIEW]!.prefab, preview?.shard || null, SKINS.icon, () => {
        view.invalidate();
        expose();
      })
      .catch((e: unknown) => console.warn("unit skin shard:", e));
    setActive(s.view.root.find(OVERLAY), popup?.kind !== "training" && popup?.kind !== "promotion");
    await fetchMissingImages(session.assets, s, [s.view]);
    if (disposed) return;
    s.trees = trees(s);
    view.draw();
    expose();
  };


  /** sends an upgrade, then rebinds from the player the response changed */
  const upgrade = async (send: () => Promise<Outcome>): Promise<Outcome | null> => {
    const s = view.scene;
    if (!s || requests.busy) return null;
    try {
      return await send();
    } catch (e) {
      failed(e);
      return null;
    }
  };

  /** the skin the stage should show: the previewed one, else the one worn */
  const wantedSkin = (s: DetailsScene): number => (skinIndex !== null ? (skinsOf(s.def, s.gd)[skinIndex]?.skinItemId ?? 0) : Number(unitOf(s)?.skinItemId ?? 0n));

  /** loads the model again when the look to show changed */
  const refreshModel = (s: DetailsScene) => {
    if (wantedSkin(s) !== shownSkin && model !== "loading") void loadModel(s).catch(failed);
  };

  /** the stage around the model: the view's part under the marker (once), the unit's tier effect (per unit) */
  let markerPart: "none" | "loading" | "shown" = "none";
  let shownEffect: string | null = null;
  const loadStageParts = async (s: DetailsScene) => {
    const part = STAGE_PARTS[DETAILS_VIEW];
    if (part && markerPart === "none") {
      markerPart = "loading";
      Promise.all([session.assets.prefabPart(DETAILS_VIEW, part.prefab, part.path), postPrograms(session.assets)]).then(
        ([d, post]) => !disposed && (stage.setPart?.("marker", d, post), (markerPart = "shown")),
        (e: unknown) => console.warn("unit stage:", e),
      );
      // the view's level up effect under its camera, played by a level up and by equipping all gear
      session.assets.prefabPart(DETAILS_VIEW, part.prefab, CELEBRATION_EFFECT).then(
        (d) => !disposed && stage.setCelebrationEffect?.(d),
        (e: unknown) => console.warn("unit stage celebration:", e),
      );
    }
    const effect = stageEffect(s.def, s.gd);
    if (effect === shownEffect) return;
    shownEffect = effect;
    if (!effect) return stage.setPart?.("effect", null);
    const at = effect.indexOf("/");
    try {
      const d = await session.assets.prefabPart(effect.slice(0, at), effect.slice(at + 1), "");
      if (!disposed && shownEffect === effect) {
        stage.setPart?.("effect", d);
      }
    } catch (e) {
      console.warn(`unit stage effect ${effect}:`, e);
    }
  };

  // the view's cameras: the store camera's move is its timeline
  const cinematic = viewData
    .then((d) => void (!disposed && stage.setCinematic?.(d)))
    .catch((e: unknown) => console.warn("unit details cameras:", e));

  const loadModel = async (s: DetailsScene) => {
    shownSkin = wantedSkin(s);
    const prefab = detailPrefab(s.def as { prefab?: string }, shownSkin);
    try {
      const values = await session.assets.unitStage(unitBundleOf(prefab), prefab.slice(prefab.indexOf("/") + 1));
      const data = await session.assets.unit(prefab);
      if (disposed) return;
      stage.show(buildUnit(data, stage.light(values)), values);
      model = "shown";
      void loadStageParts(s);
    } catch (e) {
      if (disposed) return;
      console.warn(`unit model ${prefab}:`, e);
      stage.show(placeholderUnit(String(e)), { offset: { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] }, camera: { startPos: [0, 0, 0], startFov: 60, targetPos: [0, 0.25, 0.63], targetFov: 50, targetEuler: [0, 0, 0] }, lights: null });
      model = "placeholder";
    }
    await cinematic;
    if (disposed) return;
    stage.idle(now);
    await rebind(s); // the spinner goes
  };

  view.afterDraw = () => {
    const s = view.scene;
    if (!s) return;
    behind ??= behindStage(view, stage, s.view.root.find(DETAILS.background));
    stage.resize(view.canvas.width, view.canvas.height);
  };

  const shardToken = new ShardToken(session.assets);
  const skinShard = new SkinShard(session.assets);
  view.run(
    async () => {
      const [gd, player, details, hud] = await Promise.all([
        session.gamedata(...DETAILS_TABLES),
        session.player(),
        session.assets.prefab(DETAILS_VIEW),
        session.assets.prefab(HUD_VIEW),
      ]);
      const def = gd.byId("unit").get(Number(definitionId));
      if (!def) throw new Error(`no unit ${definitionId} in the gamedata`);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "unitDetails"));
      const scene: DetailsScene = { gd, player, def, view: details, hud, trees: [], images: new Map(), slotBackgrounds: slotBackgrounds(details) };
      await fetchMissingImages(session.assets, scene, [details, hud]);
      return scene;
    },
    "the unit",
    (e) => nav.log(e),
    (s) => {
      // the promotion token: its frame filmed into the promotion images
      void shardToken.show(s.view, DETAILS_VIEW, STAGE_PARTS[DETAILS_VIEW]!.prefab, s.gd, s.def, () => view.invalidate()).catch((e: unknown) => console.warn("unit shard token:", e));
      // the model loads once the details are bound (the spinner shows meanwhile), unless the screen left
      void rebind(s)
        .then(() => (disposed ? undefined : loadModel(s)))
        .catch(failed);
    },
  );

  const stopTicker = ticker((t) => {
    now = t;
    stage.update(t);
    // the view's arcane circle and background follow the stage's tier colours
    const s = view.scene;
    if (s && !disposed && tintStageBackground(s.view.root, DETAILS.tierTint, stage.tierState?.() ?? null)) view.draw();
    if (s && !disposed) filmScreenCanvas(behind, stage, s.view.root.find(DETAILS.background));
  });

  // --- popups ------------------------------------------------------------------------------------------------------

  const openStats = async (s: DetailsScene) => {
    const tree = await session.assets.prefab(STATS_VIEW);
    const m = statsModel(s.def, unitOf(s), s.gd, session.loc);
    bindStats(tree, m, await locateIcons(session.assets, [m.portrait]));
    await fetchMissingImages(session.assets, s, [tree]);
    if (disposed) return;
    popup = { kind: "stats", tree, model: m, pressed: null };
    s.trees = trees(s);
    view.draw();
    expose();
  };

  /** a stats popup's pressed popup: a stat row's description or the role's details */
  const openPressed = async (s: DetailsScene, kind: "stat" | "role", row: number) => {
    if (popup?.kind !== "stats") return;
    const stats = popup;
    const tree = await session.assets.prefab(kind === "stat" ? STAT_DESCRIPTION_VIEW : ROLE_DETAIL_VIEW);
    if (kind === "stat") bindStatDescription(tree, stats.model.rows[row]!);
    else bindRoleDetail(tree, stats.model.role!, stats.tree.root.find(STATS.roleIcon).component("Image")?.sprite ?? null);
    await fetchMissingImages(session.assets, s, [tree]);
    if (disposed || popup !== stats) return;
    stats.pressed = tree;
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const showTraining = (s: DetailsScene, value?: number) => {
    if (popup?.kind !== "training") return;
    const unit = unitOf(s);
    if (!unit) return;
    popup.model = trainingModel(s.def, unit, Number(s.player.level), owned(s), s.gd, value);
    bindTraining(popup.tree, popup.model, session.loc, popup.look, trainingIcons);
    view.draw();
  };
  let trainingIcons: ReadonlyMap<string, ImageRef> = new Map();

  const openTraining = async (s: DetailsScene) => {
    const unit = unitOf(s);
    if (!unit) return;
    const tree = await session.assets.prefab(TRAINING_VIEW);
    const look = trainingLook(tree);
    const m = trainingModel(s.def, unit, Number(s.player.level), owned(s), s.gd);
    trainingIcons = await locateIcons(session.assets, [m.potionIcon, m.goldIcon]);
    bindTraining(tree, m, session.loc, look, trainingIcons);
    await fetchMissingImages(session.assets, s, [tree]);
    if (disposed) return;
    popup = { kind: "training", tree, look, model: m, celebrating: false };
    setActive(s.view.root.find(OVERLAY), false); // the details' own UI gives way to the popup
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const closePopup = (s: DetailsScene) => {
    popup = null;
    setActive(s.hud.root, true); // the header hidden under the promotion's celebration comes back
    void rebind(s).catch(failed);
  };

  /**
   * An upgrade went through (a level up, a promotion, a gear tier up, all gear equipped): its sound plays and the store
   * camera pulls back and zooms in again once the model idles, as the original's details view celebrates each of them.
   */
  const celebrateUpgrade = (s: DetailsScene, kind: "train" | "promote" | "gearTierUp" | "equipAll") => {
    playCelebrationSound(session.assets, s.gd, s.def, kind);
    stage.zoomStoreCamIn?.();
    if (celebrationEffectPlays(kind)) stage.playCelebrationEffect?.();
  };

  const train = async (s: DetailsScene) => {
    if (popup?.kind !== "training" || popup.celebrating) return;
    const m = popup.model;
    if (m.value <= m.level) return;
    const t = trainingTable(s.gd);
    const cost = trainingCostTo(m.value);
    if (m.gold.short) return void openShort(s, t.currency, cost.gold).catch(failed);
    if (m.potions.short) return void openShort(s, t.material, cost.xp).catch(failed);
    const before = unitOf(s);
    const out = await upgrade(() => requests.train(m.value));
    if (!out || out === "busy" || popup?.kind !== "training" || !before) return;
    popup.celebrating = true;
    celebrateUpgrade(s, "train");
    bindCelebration(popup.tree, before, out.unit ?? unitOf(s) ?? before, session.loc);
    setActive(s.view.root.find(OVERLAY), false);
    s.trees = trees(s);
    view.draw();
  };

  /** what reaching `level` costs from the unit's level now */
  const trainingCostTo = (level: number) => {
    const s = view.scene!;
    return trainingCost(Number(unitOf(s)?.level ?? 0n), level, trainingTable(s.gd));
  };

  /** a cost the player cannot pay: the conversion popup, or the item's own text in a dialog (GO TO STORE where it has a "get more" link) */
  const openShort = async (s: DetailsScene, item: number, cost: number) => {
    const lack = shortOf(s.gd, owned(s), item, cost);
    if (!lack) return;
    if (lack.kind === "alert") return askShortfall(headerEnergy(nav, view).dialog, nav, session.loc, session.loc.t(lack.key), lack.getMore);
    if (lack.kind === "unpriced") return nav.log(new Error(`no gem price for item ${lack.item}`));
    const opened = await loadConversion(session.assets, s.gd, session.loc, owned(s), lack);
    await fetchMissingImages(session.assets, s, [opened.tree]);
    if (disposed) return;
    conversion = opened;
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const closeConversion = (s: DetailsScene) => {
    conversion = null;
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const promote = async (s: DetailsScene) => {
    const before = unitOf(s);
    const out = await upgrade(() => requests.promote());
    if (!out || out === "busy" || !before || disposed) return;
    celebrateUpgrade(s, "promote");
    const after = out.unit ?? unitOf(s);
    if (!after) return;
    // its overlay over the details' stage; its own camera's canvas (a dimming backdrop and a bottom glow) is not seen over
    // the details' cameras (measured on the device: the stage stays as bright under the celebration)
    const full = await session.assets.prefab(CELEBRATION_VIEW);
    const tree = treeOf(full, "Overlay Canvas");
    bindPromotion(tree, before, after, session.loc);
    await fetchMissingImages(session.assets, s, [tree]);
    if (disposed) return;
    popup = { kind: "promotion", tree };
    setActive(s.hud.root, false); // the celebration shows without the header, as the original's does
    setActive(s.view.root.find(OVERLAY), false);
    s.trees = trees(s);
    const star = playCelebration(view.sequencesOf(tree, {}, full.root), tree, before, after, full.root, () => expose()); // the new star shown: the hook follows
    if (star) view.play(star);
    view.draw();
    expose();
  };

  const slide = (x: number) => {
    const s = view.scene;
    if (!s || !slidingAt || popup?.kind !== "training") return;
    showTraining(s, levelAt(popup.model, (x - slidingAt.rect.x) / (slidingAt.rect.w || 1)));
  };

  // --- input -------------------------------------------------------------------------------------------------------

  const tapDetails = (s: DetailsScene, on: UiNode[]) => {
    const at = (p: string) => s.view.root.find(p);
    const hit = (p: string) => on.includes(at(p));
    const m = current;
    if (!m) return;
    const unit = unitOf(s);
    if (m.favorite !== null && hit(DETAILS.favorite)) {
      toggleFavorite(s.player.id, Number(definitionId));
      return void rebind(s).catch(failed);
    }
    const skins = skinsOf(s.def, s.gd);
    if (m.skins && hit(SKINS.button)) {
      sawNew("skins", s.player.id, [Number(definitionId)]);
      session.badges.refresh();
      skinIndex = skinIndex === null ? 0 : null;
      refreshModel(s);
      return void rebind(s).catch(failed);
    }
    if (skinIndex !== null) {
      if (hit(SKINS.left) || hit(SKINS.right)) {
        skinIndex = stepSkin(skinIndex, hit(SKINS.left) ? -1 : 1, skins.length);
        refreshModel(s);
        return void rebind(s).catch(failed);
      }
      const skin = skins[skinIndex];
      if (skin && hit(SKINS.find)) return nav.push((n) => itemFindScreen(n, skin.skinItemId));
      if (skin && (hit(SKINS.equip) || hit(SKINS.unequip))) {
        if (!unit) return refuse(session.assets, view, session.loc.t("UNIT_SKIN_EQUIP_ERROR_UNIT_UNOWNED"));
        if (requests.busy) return;
        const wearing = hit(SKINS.equip) ? skin.skinItemId : 0;
        return void upgrade(() => requests.equipSkin(wearing)).then((out) => {
          if (!out || out === "busy" || disposed) return;
          skinIndex = null; // the original closes the preview once the look changed
          refreshModel(s);
          return rebind(s);
        });
      }
    }
    if (hit(DETAILS.cycleLeft) || hit(DETAILS.cycleRight)) {
      if (cycle.length < 2) return;
      const next = (index + (hit(DETAILS.cycleLeft) ? -1 : 1) + cycle.length) % cycle.length;
      return nav.replace((n) => unitDetailsScreen(n, cycle, next, options));
    }
    // the worn stone (or its empty socket): the sorcerer stone screen, stepping through the same units
    if (current?.stoneButton && hit(DETAILS.stone)) return nav.push((n) => sorcererStoneScreen(n, cycle, index));
    if (hit(DETAILS.stats) || hit(DETAILS.statsButton)) {
      if (s.def.mysteryDetails === true) return toast(session.loc.t("UNIT_DETAILS_MYSTERY"));
      return void openStats(s).catch(failed);
    }
    // FIND: where the unit's tokens are found (the promote part's, or the locked unit's)
    if ((unit && m.promotable && !m.enoughShards && hit(DETAILS.find)) || (!unit && !m.enoughShards && hit(DETAILS.lockedFind)))
      return nav.push((n) => itemFindScreen(n, Number(s.def.promotionMaterial ?? 0)));
    if (requests.busy) return; // the upgrade buttons wait for the request out
    if (unit && hit(DETAILS.train)) {
      const status = trainingStatus(unit, Number(s.player.level), owned(s), trainingTable(s.gd));
      const refused = TRAINING_REFUSED[status];
      if (refused) return refuse(session.assets, view, session.loc.t(refused)); // the last level, or the player's level reached
      return void openTraining(s).catch(failed);
    }
    if (hit(DETAILS.promote) || hit(DETAILS.unlock)) {
      if (!m.canPromoteNow) return;
      const t = promotionTable(s.gd);
      const gold = promotionGoldCost(s.def, unit, t);
      if (unit && owned(s)(t.currency) < gold) return void openShort(s, t.currency, gold).catch(failed);
      if (!canPromote(s.def, unit, owned(s), t)) return;
      if (!unit)
        return void upgrade(() => requests.promote()).then((out) => {
          if (!out || out === "busy") return;
          void playCelebrationSound(session.assets, s.gd, s.def, "unlock");
          sectionsIntroduced = true;
          void rebind(s).catch(failed);
        });
      return void promote(s).catch(failed);
    }
    if (unit && hit(DETAILS.tierUp) && m.canTierUp) return void upgrade(() => requests.tierUp()).then((out) => out && out !== "busy" && celebrateUpgrade(s, "gearTierUp"));
    if (unit && hit(DETAILS.equipAll) && m.canEquipAny) return void upgrade(() => requests.equipAll()).then((out) => out && out !== "busy" && celebrateUpgrade(s, "equipAll"));
    if (unit) {
      const slots = at(DETAILS.gearSlots).children;
      const slot = slots.findIndex((n) => on.includes(n));
      if (slot >= 0 && slot < gearSlots(s.def, unit).length && options.gear) return nav.push(options.gear(definitionId, slot));
    }
    const ability = at(DETAILS.abilityContent).children.findIndex((n) => on.includes(n));
    if (ability >= 0) {
      if (!unit) return;
      if (s.def.mysteryDetails === true) return toast(session.loc.t("UNIT_DETAILS_MYSTERY"));
      if (options.ability) return nav.push(options.ability(definitionId, ability));
    }
  };

  const tapPopup = (s: DetailsScene, on: UiNode[]) => {
    if (!popup) return;
    const at = (p: string) => popup!.tree.root.find(p);
    const hit = (p: string) => on.includes(at(p));
    if (popup.kind === "promotion") {
      if (hit(CELEBRATION.continue)) closePopup(s);
      return;
    }
    if (popup.kind === "stats") {
      // a stat's description or the role's details show while pressed: the next tap takes them away
      if (popup.pressed) {
        popup.pressed = null;
        s.trees = trees(s);
        view.draw();
        return;
      }
      if (tappedOutside(on, at(STATS.scrim), at(STATS.window))) return closePopup(s);
      if (hit(STATS.close)) return closePopup(s);
      const rows = at(STATS.content).children;
      const row = rows.findIndex((n) => on.includes(n));
      if (row >= 0 && popup.model.rows[row]) return void openPressed(s, "stat", row).catch(failed);
      if (popup.model.role && hit(STATS.role)) return void openPressed(s, "role", 0).catch(failed);
      return;
    }
    if (popup.celebrating) {
      if (hit(TRAINING.continue)) closePopup(s);
      return;
    }
    const m = popup.model;
    if (hit(TRAINING.increment)) return showTraining(s, m.value + 1);
    if (hit(TRAINING.decrement)) return showTraining(s, m.value - 1);
    if (m.capped !== null && hit(TRAINING.capped)) return showTraining(s, m.capped);
    if (hit(TRAINING.train) && m.canTrain && !requests.busy) return void train(s).catch(failed);
  };

  view.onPointer({
    press(x, y) {
      const s = view.scene;
      if (!s) return;
      dragging = null;
      slidingAt = null;
      lastX = x;
      if (popup?.kind === "training" && !popup.celebrating) {
        const area = popup.tree.root.find(TRAINING.slideArea);
        const laid = view.laid[2]?.find((l) => l.node === area);
        if (laid && x >= laid.rect.x && x <= laid.rect.x + laid.rect.w && y >= laid.rect.y && y <= laid.rect.y + laid.rect.h) {
          slidingAt = laid;
          slide(x);
        }
        return;
      }
      if (!popup && view.hitsIn(0, x, y).includes(s.view.root.find(DETAILS.drag))) dragging = turnFields(s.view.root);
    },
    drag(_dy, dx) {
      if (slidingAt) {
        lastX += dx;
        slide(lastX);
      } else if (dragging) stage.drag(dx, now, dragging);
    },
    release() {
      if (dragging) stage.release(now, dragging);
      dragging = null;
      slidingAt = null;
    },
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      toast("");
      if (conversion) {
        const c = conversion;
        const tap = conversionTap(c.tree, c.model, view.hitsIn(conversionLayer(), x, y));
        if (tap === "close") closeConversion(s);
        if (tap === "convert" && !requests.busy) {
          closeConversion(s);
          void upgrade(() => requests.convertGems(c.short.item, c.short.cost)).then(() => {
            if (popup?.kind === "training") showTraining(s, popup.model.value);
          });
        }
        return;
      }
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(s.hud.root.find(HUD_BACK))) return popup ? closePopup(s) : nav.back();
      if (onHud.includes(s.hud.root.find(HUD_HOME))) return nav.home();
      if (popup) return tapPopup(s, view.hitsIn(2, x, y));
      tapDetails(s, view.hitsIn(0, x, y));
    },
  });

  // the backdrop's patterns are hidden while the view is there (its state shows no global backdrop either)
  globalBackdrop.setPattern(0, false);
  globalBackdrop.setPattern(1, false);
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    dispose() {
      disposed = true;
      globalBackdrop.setPattern(0, true);
      globalBackdrop.setPattern(1, true);
      requests.dispose();
      stopTicker();
      stage.dispose();
      shardToken.dispose();
      skinShard.dispose();
      stopHud();
      view.dispose();
      if (exposeForTests()) delete window.__arcaneUnitDetails;
    },
  };
}
