// The gear view of a unit's slot (unit-gear-bindings.ts) with the unit's detail model on the view's 3D stage (gearStage:
// over the view's world canvas, beside the slots), with the currency header:
// tapping a slot selects it; EQUIP equips the selected slot's item (or says why not), EQUIP ALL every slot whose item is
// on hand, TIER UP moves to the next tier once every slot is on; for VIP players BUY AND EQUIP / BUY ALL (two taps:
// the second confirms) buy what is not on hand. The crafting tree (unit-crafting.ts) beside it: tapping an ingredient
// opens its own recipe, COMBINE crafts one of a column's item. A cost the player cannot pay opens the gem conversion
// popup (gem-conversion.ts) or says what is missing. One request at a time (unit-requests.ts); the content scrolls
// sideways as the view's scroll rect does, and to its end when a slot is chosen or the crafting trail changes (on
// opening only for a slot to be found whose item has a recipe).
import { answerPointAt } from "./guide-targets";
import { askShortfall } from "./shortfall-dialog";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Screen } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { Player } from "../gen/serverproto_pb";
import { within } from "../ui/hit";
import { HorizontalScroll, VerticalScroll } from "../ui/scroll";
import type { UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { energyShort, followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { fetchMissingImages, treeOf } from "./view-parts";
import { slotBackgrounds } from "./unit-details-bindings";
import { conversionTap, conversionTexts, loadConversion, shortOf, type ConversionModel, type ShortOf } from "./gem-conversion";
import { ConfirmDialog } from "./confirm-dialog";
import { pressRequest, requestLook } from "./club-item-request";
import { bindCrafting, refreshRequests, combineTap, craftCurrency, craftingIcons, craftingTap, craftingTexts, craftingTree, tapIngredient, trailOf, unitsUsingGear, type Crumb, type CraftingTree } from "./unit-crafting";
import { FIND_TABLES, findIcons, findTap, findTapTarget, type FindRow } from "./item-find";
import { FindBattles } from "./item-find-battles";
import { rewardDetailsTaps } from "./reward-details";
import { costCheck } from "./cost-check";
import { findItem, findTargetScreen, RowBuyer, ITEM_FIND_FEATURE, type StoreRowHost } from "./item-find-flow";
import { bindGear, bindGearFind, gearFindTexts, GEAR_PATHS, GEAR_VIEW, gearIcons, gearModel, gearTarget, gearTexts, setConfirming, type GearModel } from "./unit-gear-bindings";
import { UnitRequests, type Outcome } from "./unit-requests";
import { canCraft, equipRefusal, gearSlots, isVip, opensAtEnd, ownedBy, UPGRADE_TABLES } from "./unit-upgrades";
import { exposeForTests, ViewCanvas, type BehindStageHandle, type Scene } from "./view-canvas";
import { detailPrefab, STAGE_PARTS, UNIT_GEAR_SCENE_BUNDLE, unitBundleOf } from "../content/plain";
import { buildUnit, placeholderUnit } from "../three/unit";
import type { V3 } from "../content/unit-stage";
import { ABILITY_LIGHTS_EULER, gearModelStage, SIDE_STAGE_LENS, UnitDetailsStage, viewCamera, viewRoot } from "../three/unit-details-stage";
import { postPrograms } from "../three/unity-post";
import { behindStage, rafTicker, stageEffect, tintStageBackground, type Stage } from "./unit-details";
import { setActive, UiNode } from "../ui/tree";
import { refuse } from "./refusal";
import { playCelebrationSound } from "./unit-sounds";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the gear view shows, on pages opened with ?e2e */
    __arcaneUnitGear?: ReturnType<typeof gearTexts> & {
      find: ReturnType<typeof gearFindTexts>; busy: boolean; model: "loading" | "shown" | "placeholder"; info: boolean; crafting: ReturnType<typeof craftingTexts>; conversion: ReturnType<typeof conversionTexts> | null; confirming: string | null; dialog: string | null };
  }
}

interface GearScene extends Scene {
  gd: Gamedata;
  player: Player;
  def: Row;
  view: UiTree;
  hud: UiTree;
  slotBackgrounds: ReturnType<typeof slotBackgrounds>;
}

export interface UnitGearOptions {
  /** the time now in seconds (VIP status) */
  now?: () => number;
  /** the 3D stage (a stand-in in tests without WebGL) */
  stage?: (canvas: HTMLCanvasElement) => Stage & Pick<UnitDetailsStage, "startParallax" | "parallax" | "setWorldCanvas" | "filmedCanvas" | "setBackdrop">;
}

/** the gear view's prefab (its cameras and the part under its marker) */
const GEAR_VIEW_PREFAB = "UnitGearView";
/** the view's camera: the model's gear view camera setup sets its place, turn and field of view */
const GEAR_CAMERA = "World/Camera";
/** the light rig's turn under the gear view's marker (UnitDetailsViewV2_Lights: half a turn, as the ability view's) */
const GEAR_LIGHTS_EULER = ABILITY_LIGHTS_EULER;

/** a tree that draws nothing (the world canvas's place: it is drawn under the 3D stage) */
const NOTHING = (view: UiTree): UiTree => ({ ...view, root: new UiNode({ name: view.root.name, active: false, rect: null, components: [], children: [] }) });

/**
 * A world space canvas's place in its view's space (the view's root is the stage's origin): its pivot's position and
 * its scale, through its parents' places and scales (the gear view's canvas and its parent are unturned). A canvas
 * under a plain transform stands at its anchored position (its parent has no rect to anchor in) and its local z.
 */
export function worldCanvasPlace(root: UiNode, path: string): { position: V3; scale: number } {
  const chain: UiNode[] = [];
  for (let n: UiNode | null = root.find(path); n && n !== root; n = n.parent) chain.unshift(n);
  let position: V3 = [0, 0, 0];
  let scale = 1;
  for (const n of chain) {
    const p = n.rect ? n.rect.anchoredPosition : n.localPosition;
    position = [position[0] + scale * p.x, position[1] + scale * p.y, position[2] + scale * n.localZ];
    scale *= n.scale.x;
  }
  return { position, scale };
}

/**
 * The gear view's 3D stage, as the original's gear view sets it up: the view's world canvas (a world space canvas its
 * camera films far behind the model, drawn by the stage behind its scene where the camera sees it) under the unit's detail model on
 * the view's marker, with the view's pedestal and card and the unit's tier effect, lit by the model's own lights and
 * filmed by the view's camera, which clears depth only. When the view is ready the marker turns to face the camera
 * (the view runs its scroll handler once); the model stands at the marker's origin turned by its gear offset, and the
 * camera then takes the model's gear view setup at once. As the content scrolls, the marker (turning to the camera)
 * and the world canvas keep their screen points moved as much as the content moved.
 */
function gearStage(session: Nav["session"], view: ViewCanvas<GearScene>, definitionId: bigint, make: NonNullable<UnitGearOptions["stage"]>) {
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "unit model");
  view.underlay(world);
  const stage = make(world);
  /** the world canvas drawn under the stage (once the view is loaded) */
  let behind: BehindStageHandle | null = null;
  let disposed = false;
  let model: "loading" | "shown" | "placeholder" = "loading";
  /** the scroll's state its handler last ran for: the content's move (screen pixels, right), its range and size */
  let scrolled = "";
  /** the scroll's state as last drawn, and the content's move then */
  let current = "";
  let movedNow = 0;
  let started = false;
  const cinematic = session.assets.cinematic(GEAR_VIEW, GEAR_VIEW_PREFAB).catch((e: unknown) => {
    console.warn("gear view camera:", e);
    return null;
  });
  // the scene under the view: its RenderSettings and its light probes (lighting the renderers where the view stands)
  Promise.all([session.assets.arena(UNIT_GEAR_SCENE_BUNDLE), cinematic]).then(
    ([d, v]) => !disposed && stage.setScene?.(d, v && viewRoot(v)),
    (e: unknown) => console.warn("gear view scene:", e),
  );
  const stop = rafTicker((t) => {
    stage.update(t);
    // the world canvas's arcane circle and background follow the stage's tier colours
    const s = view.scene;
    if (s && !disposed && tintStageBackground(s.view.root, GEAR_PATHS.tierTint, stage.tierState?.() ?? null)) view.draw();
  });
  return {
    get model() {
      return model;
    },
    /** the stage's size and the world canvas under it, as the view was laid out (`offset`: the content's scroll,
     *  canvas units; `pixelsPerUnit`: screen pixels per unit; `range`: how far it scrolls). The scroll's handler runs
     *  as a scroll rect calls it: when the content moved or its bounds or the viewport's changed
     *  (ScrollRect.LateUpdate's value changed), with the camera as it is then. */
    drawn(s: GearScene, offset: number, pixelsPerUnit: number, range: number) {
      if (!behind) {
        behind = behindStage(view, stage, s.view.root.find(GEAR_PATHS.background), true);
        stage.setWorldCanvas(worldCanvasPlace(s.view.root, GEAR_PATHS.background));
      }
      stage.resize(view.canvas.width, view.canvas.height);
      const moved = -offset * pixelsPerUnit;
      movedNow = moved;
      current = `${moved}|${range}|${view.canvas.width}x${view.canvas.height}`;
      if (started && current !== scrolled) {
        scrolled = current;
        stage.parallax(moved, 0);
      }
      behind.film(stage.filmedCanvas());
    },
    async load(s: GearScene, onChange: () => void) {
      const d = await cinematic;
      if (disposed) return;
      const prefabCamera = d ? viewCamera(d, SIDE_STAGE_LENS, GEAR_CAMERA) : null;
      if (prefabCamera) stage.setViewCamera?.(prefabCamera);
      // the view's scroll handler runs once as it loads: the marker turns to the view's camera where it stands (its
      // start is its prefab place, the content's unscrolled place; the content may have moved since)
      stage.startParallax(true);
      stage.parallax(movedNow, 0);
      started = true;
      scrolled = current;
      const unit = s.player.unitInventory.find((u) => u.definitionId === definitionId);
      const prefab = detailPrefab(s.def as { prefab?: string }, Number(unit?.skinItemId ?? 0n));
      try {
        const values = gearModelStage(await session.assets.unitStage(unitBundleOf(prefab), prefab.slice(prefab.indexOf("/") + 1)));
        const data = await session.assets.unit(prefab);
        if (disposed) return;
        stage.show(buildUnit(data, stage.light(values, GEAR_LIGHTS_EULER)), values);
        const own = d && values.viewCameras?.gear ? viewCamera(d, SIDE_STAGE_LENS, GEAR_CAMERA, values.viewCameras.gear) : null;
        if (own) stage.setViewCamera?.(own);
        model = "shown";
        const part = STAGE_PARTS[GEAR_VIEW];
        const effect = stageEffect(s.def, s.gd);
        const [marker, fx, post] = await Promise.all([
          part ? session.assets.prefabPart(GEAR_VIEW, part.prefab, part.path) : null,
          effect ? session.assets.prefabPart(effect.slice(0, effect.indexOf("/")), effect.slice(effect.indexOf("/") + 1), "") : null,
          postPrograms(session.assets),
        ]);
        if (disposed) return;
        stage.setPart?.("marker", marker, post);
        stage.setPart?.("effect", fx);
      } catch (e) {
        if (disposed) return;
        console.warn(`gear view model ${prefab}:`, e);
        stage.show(placeholderUnit(String(e)), gearModelStage({ offset: { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] }, camera: { startPos: [0, 0, 0], startFov: 60, targetPos: [0, 0.25, 0.63], targetFov: 50, targetEuler: [0, 0, 0] }, lights: null }));
        model = "placeholder";
      }
      stage.idle(performance.now() / 1000);
      onChange();
    },
    dispose() {
      disposed = true;
      stop();
      stage.dispose();
    },
  };
}

export function unitGearScreen(nav: Nav, definitionId: bigint, slot: number, options: UnitGearOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<GearScene>("unit-gear", "gear", true);
  const stage = gearStage(session, view, definitionId, options.stage ?? ((c) => new UnitDetailsStage(c, SIDE_STAGE_LENS)));
  rewardDetailsTaps(nav, view); // a find row's battle rewards open their details
  // the header follows the player; the screen's own state too (a push, a conversion, a request of another screen)
  const stopHud = followHeader(nav, view, () => {
    if (view.scene && !disposed && !requests.busy) void rebind(view.scene).catch(failed);
  });
  let selected = slot;
  let model: GearModel | null = null;
  let trail: Crumb[] = [];
  let tree: CraftingTree | null = null;
  /** the gem conversion popup over the view */
  let popup: { tree: UiTree; model: ConversionModel; short: Extract<ShortOf, { kind: "convert" }> } | null = null;
  /** FIND for the trail's last item when it has no recipe: its rows once item_find answered (by item) */
  const found = new Map<number, FindRow[]>();
  const finding = new Set<number>();
  /** a cost button waiting for its confirming second tap */
  let confirming: "buyAndEquip" | "buyAll" | null = null;
  let scroll: HorizontalScroll | undefined;
  /** the find list scrolls up and down on its own (a drag that starts on it, the wheel) */
  let findScroll: VerticalScroll | undefined;
  let onFind = false;
  /**
   * the next bind scrolls the content to its end (a slot chosen, the crafting trail changed: the newest column shows);
   * on opening, only for a slot to be found whose item has a recipe (opensAtEnd), else the row starts at its start
   */
  let toEnd: boolean | null = null;
  let disposed = false;
  /** shows why something failed (a screen that left shows nothing) */
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  /** a find row's store pack purchase: the store's refusals, its details, its pack opening */
  const storeHost: StoreRowHost = {
    refuse: (key) => refuse(session.assets, view, session.loc.t(key)),
    openStore: (item) => void import("./store").then(({ storeScreen }) => nav.push((n) => storeScreen(n, { item }))),
    opened: (got, item) => void import("./pack-opening").then(({ packOf, packOpeningScreen }) => nav.push((n) => packOpeningScreen(n, packOf(got, item)))),
    costs: costCheck(nav, view),
  };
  /** the find rows' campaign battles: BATTLE, AUTO-WIN and its popup over the gear view */
  const battles = new FindBattles(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    notice: (t) => refuse(nav.session.assets, view, t, "default"),
    log: (e) => nav.log(e),
    refuse: (t) => refuse(session.assets, view, t),
    refuseDefault: (t) => refuse(session.assets, view, t, "default"),
    openClubs: () => void import("./club-hub").then(({ clubScreen }) => nav.push((n) => clubScreen(n))),
    push: (f) => nav.push(f),
    energyShort: (cost) => energyShort(nav, view, cost),
    vipStore: () => void Promise.all([session.gamedata("vipPerks"), import("./store"), import("./saved-squads")]).then(([gd, { storeScreen }, { vipStoreItem }]) => nav.push((n) => storeScreen(n, { item: vipStoreItem(gd) }))),
    levelUp: (up, from) => void import("./level-up").then(({ levelUpScreen }) => nav.push((n) => levelUpScreen(n, up, from))),
    changed: () => {
      if (exposeForTests()) window.__arcaneInstant = battles.instantTexts() ?? undefined;
    },
    reload: () => {
      found.clear();
      if (view.scene && !disposed) void rebind(view.scene).catch(failed);
    },
  });
  /** the find rows' price buttons: CONFIRM, then the purchase; the rows are asked for again after one */
  const buyer = new RowBuyer(
    session,
    () => {
      if (view.scene && !disposed) void rebind(view.scene).catch(failed);
    },
    () => {
      found.clear();
      if (view.scene && !disposed) void rebind(view.scene).catch(failed);
    },
    () => view.scene?.view.root.find(GEAR_PATHS.findContent),
  );
  const requests = new UnitRequests(session, definitionId, {
    changed: () => expose(),
    redraw: async () => {
      if (view.scene && !disposed) await rebind(view.scene);
    },
    failed,
  });
  /** the picked ingredients' REQUEST: shown with the clubs feature unlocked for a donatable item; its timer to the
   *  player's next request */
  const requestOf = (s: GearScene) => {
    const unlocked = featureUnlocked(s.player, featureId("CLUBS"));
    const items = s.gd.byId("inventoryItem");
    return { look: (item: number) => requestLook(unlocked, !!items.get(item)?.canBeDonated, s.player, now()), loc: session.loc };
  };
  /** a REQUEST timer counting: its label each second, until none counts */
  let requestTimer = 0;
  const watchRequests = () => {
    if (requestTimer) return;
    requestTimer = window.setInterval(() => {
      const s = view.scene;
      if (!s || disposed || !tree || !refreshRequests(s.view, tree, requestOf(s))) {
        window.clearInterval(requestTimer);
        requestTimer = 0;
      }
      view.invalidate();
    }, 1000);
  };
  /** the request flow's dialogs (no club; a refused request) */
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      expose();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const requestHost = {
    owner: session,
    loc: session.loc,
    player: () => session.player(),
    now,
    ask: (text: string, button: string, then: () => void) => void dialog.ask({ text, button }, then).catch(failed),
    alert: (text: string) => void dialog.alert(text).catch(failed),
    openClubs: () => void import("./club-list").then(({ clubListScreen }) => nav.push((n) => clubListScreen(n))),
    openRequests: () => void import("./club-requests").then(({ clubRequestsScreen }) => nav.push((n) => clubRequestsScreen(n))),
    changed: async (p: Player) => {
      await session.applyPlayer({ whole: p });
      if (view.scene && !disposed) await rebind(view.scene);
    },
  };
  const expose = () => {
    if (exposeForTests() && view.scene)
      window.__arcaneUnitGear = { ...gearTexts(view.scene.view), find: gearFindTexts(view.scene.view), busy: requests.busy, model: stage.model, info: view.scene.view.root.find(GEAR_PATHS.infoWindow).active, crafting: craftingTexts(view.scene.view), conversion: popup ? conversionTexts(popup.tree) : null, confirming, dialog: dialog.texts()?.text ?? null };
  };

  // the request flow's dialog stays on top when the list is built again (a rebind while it shows)
  // the world canvas is drawn under the 3D stage, on its own canvas (gearStage)
  const trees = (s: GearScene): UiTree[] => [NOTHING(s.view), treeOf(s.view, "Overlay Canvas"), s.hud, ...(popup ? [popup.tree] : []), ...dialog.shown()];

  const rebind = async (s: GearScene) => {
    s.player = await session.player();
    const unit = s.player.unitInventory.find((u) => u.definitionId === definitionId);
    if (!unit) throw new Error(`the player has no unit ${definitionId}`);
    const owned = ownedBy(s.player);
    const gearItem = gearSlots(s.def, unit)[selected]?.gearItem ?? 0;
    if (trail[0]?.item !== gearItem) trail = gearItem ? trailOf(gearItem) : [];
    const usedBy = gearItem ? unitsUsingGear(s.player, s.gd, gearItem, definitionId) : 0;
    const m = gearModel(s.def, unit, selected, s.gd, session.loc, owned, { vip: isVip(s.player, now()), usedBy });
    model = m;
    toEnd ??= opensAtEnd(m.states[selected]!, gearItem, s.gd.byId("inventoryItem"));
    tree = craftingTree(trail, s.gd, owned);
    const currencyIcon = String(s.gd.byId("inventoryItem").get(craftCurrency(s.gd))?.icon ?? "");
    const findItemId = tree.findItem;
    const rows = findItemId !== null ? found.get(findItemId) : undefined;
    const icons = await locateIcons(session.assets, [...gearIcons(m), ...craftingIcons(tree, currencyIcon), ...findIcons(rows ?? [])]);
    bindGear(s.view, m, session.loc, icons, s.slotBackgrounds);
    bindCrafting(s.view, tree, { icons, currencyIcon, request: requestOf(s) });
    watchRequests();
    bindGearFind(
      s.view,
      findItemId === null ? { kind: "none" } : !featureUnlocked(s.player, ITEM_FIND_FEATURE) ? { kind: "locked" } : rows ? { kind: "rows", rows } : { kind: "loading" },
      session.loc,
      icons,
      serverNow(),
      buyer.confirming,
    );
    if (rows) battles.bindSupport(s.view.root.find(GEAR_PATHS.findContent), rows);
    // a guide step points at where the piece is found (the list scrolled to its row) or at a column's craft button
    answerPointAt(s.view, "UnitGearView", (t) => {
      const got = gearTarget(s.view, t, rows ?? []);
      const offset = got?.findRow !== undefined ? findScroll?.indexOffset(view.laid[1] ?? [], got.findRow) : null;
      if (offset != null && findScroll!.to(offset)) view.invalidate();
      return got?.node;
    });
    if (findItemId !== null && !rows && featureUnlocked(s.player, ITEM_FIND_FEATURE) && !finding.has(findItemId)) {
      finding.add(findItemId);
      void session
        .gamedata(...FIND_TABLES)
        .then((g) => findItem(session, g, findItemId))
        .then((r) => {
          found.set(findItemId, r);
          if (!disposed && view.scene) return rebind(view.scene);
        })
        .catch(failed)
        .finally(() => finding.delete(findItemId));
    }
    if (confirming) setConfirming(s.view, confirming, true);
    setActive(s.view.root.find(GEAR_PATHS.spinner), stage.model === "loading");
    await fetchMissingImages(session.assets, s, [s.view]);
    if (disposed) return;
    s.trees = trees(s);
    view.draw(); // measures the scroll range
    if (toEnd) {
      toEnd = false;
      if (scroll?.to(scroll.range)) view.draw();
    }
    expose();
  };

  /** a cost the player cannot pay: the conversion popup, or what is missing */
  const short = async (s: GearScene, item: number, cost: number): Promise<boolean> => {
    const lack = shortOf(s.gd, ownedBy(s.player), item, cost);
    if (!lack) return false;
    if (lack.kind === "alert") {
      void askShortfall(dialog, nav, session.loc, session.loc.t(lack.key), lack.getMore).catch((e: unknown) => nav.log(e));
      return true;
    }
    if (lack.kind === "unpriced") {
      nav.log(new Error(`no gem price for item ${lack.item}`)); // the original logs it and shows nothing
      return true;
    }
    popup = await loadConversion(session.assets, s.gd, session.loc, ownedBy(s.player), lack);
    await fetchMissingImages(session.assets, s, [popup.tree]);
    if (disposed) return true;
    s.trees = trees(s);
    view.draw();
    expose();
    return true;
  };

  const closePopup = (s: GearScene) => {
    popup = null;
    s.trees = trees(s);
    view.draw(); // measures the scroll range
    if (toEnd) {
      toEnd = false;
      if (scroll?.to(scroll.range)) view.draw();
    }
    expose();
  };

  const upgrade = async (send: () => Promise<Outcome>): Promise<Outcome | undefined> => {
    const s = view.scene;
    if (!s || requests.busy) return;
    try {
      return await send();
    } catch (e) {
      failed(e);
    }
  };

  /** a confirming cost button: the first tap asks (its confirm text), the second pays (or opens what is missing) */
  const buy = async (button: "buyAndEquip" | "buyAll", was: typeof confirming, cost: { item: number; count: number }, send: () => Promise<Outcome>) => {
    const s = view.scene;
    if (!s) return;
    if (was !== button) {
      confirming = button;
      setConfirming(s.view, button, true);
      view.draw();
      expose();
      return;
    }
    if (await short(s, cost.item, cost.count)) return;
    await upgrade(send);
  };

  view.afterDraw = (laid) => {
    scroll?.measure(laid[1]!);
    findScroll?.measure(laid[1]!);
    if (view.scene) stage.drawn(view.scene, scroll?.offset ?? 0, scroll?.pixelsPerUnit ?? 1, scroll?.range ?? 0);
  };
  view.run(
    async () => {
      const [gd, player, tree, hud] = await Promise.all([session.gamedata(...UPGRADE_TABLES), session.player(), session.assets.prefab(GEAR_VIEW), session.assets.prefab(HUD_VIEW)]);
      const def = gd.byId("unit").get(Number(definitionId));
      if (!def) throw new Error(`no unit ${definitionId} in the gamedata`);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "unitGear"));
      const scene: GearScene = { gd, player, def, view: tree, hud, images: new Map(), slotBackgrounds: slotBackgrounds(tree, GEAR_PATHS.slots), trees: [] };
      scene.trees = trees(scene);
      await fetchMissingImages(session.assets, scene, [tree, hud]);
      return scene;
    },
    "the gear",
    (e) => nav.log(e),
    (s) => {
      scroll = new HorizontalScroll(s.view.root.find(GEAR_PATHS.viewport), s.view.root.find(GEAR_PATHS.content));
      findScroll = new VerticalScroll(s.view.root.find(`${GEAR_PATHS.findScrollView}/Viewport`), s.view.root.find(GEAR_PATHS.findContent));
      // the unit's model loads once the view is bound (its spinner shows meanwhile)
      void rebind(s)
        .then(() => stage.load(s, () => void (view.scene && !disposed && rebind(view.scene).catch(failed))))
        .catch(failed);
    },
  );

  view.onPointer({
    press: (x, y) => {
      const s = view.scene;
      onFind = !!s && within(s.view.root.find(GEAR_PATHS.findScrollView), view.hitsIn(1, x, y));
    },
    drag: (dy, dx) => {
      if (onFind && findScroll?.byPixels(-dy)) return view.invalidate();
      if (scroll?.byPixels(-dx)) view.invalidate();
    },
    wheel: (dy) => {
      if (findScroll?.byPixels(dy)) view.invalidate();
    },
    tap(x, y) {
      const s = view.scene;
      const m = model;
      if (!s || !m) return;
      if (dialog.tap(x, y)) return;
      if (battles.tap(x, y)) return;
      if (popup) {
        const p = popup;
        const tap = conversionTap(p.tree, p.model, view.hitsIn(3, x, y));
        if (tap === "close") closePopup(s);
        if (tap === "convert" && !requests.busy) {
          closePopup(s);
          void upgrade(() => requests.convertGems(p.short.item, p.short.cost));
        }
        return;
      }
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(s.hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(s.hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(1, x, y);
      const hit = (p: string) => on.includes(s.view.root.find(p));
      // the how-it-works window: its OK closes it, its scrim takes every other tap; the info button opens it
      const info = s.view.root.find(GEAR_PATHS.infoWindow);
      if (info.active) {
        if (hit(GEAR_PATHS.infoOk)) {
          setActive(info, false);
          view.draw();
          expose();
        }
        return;
      }
      if (hit(GEAR_PATHS.info)) {
        setActive(info, true);
        return void fetchMissingImages(session.assets, s, [s.view]).then(() => {
          if (disposed) return;
          view.draw();
          expose();
        }, failed);
      }
      const wasConfirming = confirming;
      if (confirming) {
        confirming = null;
        setConfirming(s.view, wasConfirming!, false);
        view.draw();
        expose();
      }
      const slots = s.view.root.find(GEAR_PATHS.slots).children.filter((c) => c.name === "Gear Slot");
      const i = slots.findIndex((n) => on.includes(n));
      if (i >= 0 && i < m.states.length) {
        selected = i;
        toEnd = true;
        return void rebind(s).catch(failed);
      }
      if (tree?.findItem != null && battles.tapSupport(on)) return;
      const findRows = tree?.findItem != null ? (found.get(tree.findItem) ?? []) : [];
      const tapped = tree?.findItem != null ? findTap(s.view.root.find(GEAR_PATHS.findContent), on) : null;
      if (tapped?.button === "buy") {
        const row = findRows[tapped.row];
        if (row) void buyer.press(row, storeHost.costs).catch(failed);
        return;
      }
      if (tapped?.button === "store") {
        const row = findRows[tapped.row];
        if (row) void buyer.pressStore(row, storeHost).catch(failed);
        return;
      }
      if (tapped?.button === "battle" || tapped?.button === "instant") {
        const row = findRows[tapped.row];
        if (row?.campaign) return battles.press(s.gd, row, tapped.button);
      }
      const target = findTapTarget(findRows, tapped);
      if (target) return void findTargetScreen(target).then((f) => nav.push(f), failed);
      const t = tree ? craftingTap(s.view, tree, on) : null;
      if (t?.kind === "find") return void import("./item-find-screen").then(({ itemFindScreen }) => nav.push((n) => itemFindScreen(n, t.item)));
      if (t?.kind === "request") return void pressRequest(requestHost, t.item).catch(failed);
      if (t?.kind === "ingredient") {
        trail = tapIngredient(trail, t.column, t.item, s.gd.byId("inventoryItem"));
        toEnd = true;
        return void rebind(s).catch(failed);
      }
      if (requests.busy) return;
      if (t?.kind === "combine") {
        const column = tree!.columns.find((c) => c.item === t.item);
        if (!column || combineTap(column) === "none") return; // not interactable: the tap does nothing
        if (!canCraft(t.item, ownedBy(s.player), s.gd.byId("inventoryItem"))) return refuse(session.assets, view, session.loc.t("UNIT_GEAR_CRAFT_MISSING_INGREDIENTS"));
        return void upgrade(() => requests.craft(t.item));
      }
      if (hit(GEAR_PATHS.equip) && !m.buyAndEquip) {
        const refused = equipRefusal(m.states[selected] ?? "undefined");
        if (refused) return refuse(session.assets, view, session.loc.t(refused.key));
        return void upgrade(() => requests.equip(selected));
      }
      if (hit(GEAR_PATHS.buyAndEquip) && m.buyAndEquip) {
        if (!m.buyAndEquip.meets) return refuse(session.assets, view, session.loc.t("UNIT_GEAR_FAILS_REQUIREMENTS"));
        return void buy("buyAndEquip", wasConfirming, m.buyAndEquip, () => requests.buyAndEquip(selected));
      }
      if (hit(GEAR_PATHS.buyAll) && m.buyAll) return void buy("buyAll", wasConfirming, m.buyAll, () => requests.buyAndEquipAll());
      if (hit(GEAR_PATHS.equipAll) && m.canEquipAny) return void upgrade(() => requests.equipAll());
      // the tier up plays the gear view's own tier-up sound for the unit's side as its animation starts
      if (hit(GEAR_PATHS.tierUp) && m.canTierUp)
        return void upgrade(() => requests.tierUp()).then((out) => out && out !== "busy" && playCelebrationSound(session.assets, s.gd, s.def, "gearTierUp", GEAR_VIEW));
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      window.clearInterval(requestTimer);
      dialog.close();
      buyer.dispose();
      battles.dispose();
      requests.dispose();
      stopHud();
      stage.dispose();
      view.dispose();
      if (exposeForTests()) {
        delete window.__arcaneUnitGear;
        delete window.__arcaneInstant;
      }
    },
  };
}
