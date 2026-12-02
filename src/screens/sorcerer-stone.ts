// The sorcerer stone screen, opened from a unit's details: the stone view (sorcerer-stone-bindings.ts) over the unit's
// detail model on the 3D stage over the view's own world-space background, with the currency header. A tab shows one
// stone collection; tapping a stone selects it (again: deselects): the stat rows show what it would make of the unit's
// stats, and its buttons show over it: EQUIP (owned, requirements met, no stone worn), CRAFT (it has a recipe: the
// crafting popup) or FIND. A stone that gives the unit nothing says so and is deselected. REMOVE takes the worn stone off
// for its cost, SWAP puts the selected one on in its place. The cycle buttons step through the owned units of the list
// the details were opened with. The banner's info button opens the info popup.
import { cancelFrame, nextFrame } from "../frame-rate";
import { refuse } from "./refusal";
import type { Screen } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import { detailPrefab, unitBundleOf, SORCERER_STONE_SCENE_BUNDLE } from "../content/plain";
import type { Player } from "../gen/serverproto_pb";
import { buildUnit, placeholderUnit } from "../three/unit";
import { SIDE_STAGE_LENS, turnFields, UnitDetailsStage, viewCamera, viewRoot, type TurnFields } from "../three/unit-details-stage";
import type { CamSetup } from "../content/unit-stage";
import { viewFields } from "./unit-details-bindings";

/** the view's camera (and lights) move to a model's setup over this long (its serialized field) */
const CAMERA_TWEEN = "_serializedFields.CamAndLightTweenDuration";
import { tappedOutside } from "../ui/hit";
import { setActive, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { itemFindScreen } from "./item-find-screen";
import type { Nav } from "./nav";
import {
  bindStoneCrafting,
  bindStones,
  placeContext,
  STONE,
  STONE_CRAFTING,
  STONE_CRAFTING_VIEW,
  STONE_INFO,
  STONE_INFO_VIEW,
  STONE_TABLES,
  STONE_VIEW,
  STONE_VIEW_PREFAB,
  stoneCollections,
  stoneCrafting,
  stoneCraftingIcons,
  stoneCraftingTap,
  stoneCraftingTexts,
  stoneIcons,
  stoneModel,
  stoneTap,
  stoneTexts,
  type StoneCrafting,
  type StoneModel,
} from "./sorcerer-stone-bindings";
import { behindStage, filmScreenCanvas, type Stage, type Ticker } from "./unit-details";
import { UnitRequests, type Outcome } from "./unit-requests";
import { ownedBy } from "./unit-upgrades";
import { exposeForTests, ViewCanvas, type BehindStageHandle, type Scene } from "./view-canvas";
import { fetchMissingImages, treeOf } from "./view-parts";

declare global {
  interface Window {
    /** what the sorcerer stone screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneStones?: ReturnType<typeof stoneTexts> & {
      busy: boolean;
      model: "loading" | "shown" | "placeholder";
      popup: "crafting" | "info" | null;
      craftingPopup: ReturnType<typeof stoneCraftingTexts> | null;
      /** the screen's state is bound (the last change drawn) */
      bound: boolean;
    };
  }
}

const rafTicker: Ticker = (frame) => {
  let id = nextFrame(function loop(t) {
    frame(t / 1000);
    id = nextFrame(loop);
  });
  return () => cancelFrame(id);
};

export interface SorcererStoneOptions {
  ticker?: Ticker;
  stage?: (canvas: HTMLCanvasElement) => Stage;
}

interface StoneScene extends Scene {
  gd: Gamedata;
  player: Player;
  def: Row;
  view: UiTree;
  hud: UiTree;
}

type Popup = { kind: "crafting"; tree: UiTree; model: StoneCrafting } | { kind: "info"; tree: UiTree };

/**
 * `cycle`: the unit list the details were opened with (its owned units are stepped through), `index` the unit's place
 * in it; `tab` the collection shown first.
 */
export function sorcererStoneScreen(nav: Nav, cycle: readonly bigint[], index: number, options: SorcererStoneOptions = {}, tab = 0): Screen {
  const session = nav.session;
  const definitionId = cycle[index] ?? 0n;
  const ticker = options.ticker ?? rafTicker;
  const view = new ViewCanvas<StoneScene>("sorcerer-stone", "sorcerer stones", true);
  const stopHud = followHeader(nav, view, () => {
    if (view.scene && !disposed && !requests.busy) void rebind(view.scene).catch(failed);
  });
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "unit model");
  view.underlay(world);
  const stage: Stage = (options.stage ?? ((c) => new UnitDetailsStage(c, SIDE_STAGE_LENS)))(world);
  /** the view's world canvas, filmed by its camera behind the model (once the view is loaded) */
  let behind: BehindStageHandle | null = null;
  let disposed = false;
  let now = 0;
  let model: "loading" | "shown" | "placeholder" = "loading";
  let selected = 0;
  let current: StoneModel | null = null;
  let popup: Popup | null = null;
  let bound = false;
  /** a drag on the model turns it as the view's fields say (null: not dragging the model) */
  let dragging: TurnFields | null = null;

  /** the selected stone's buttons pop over it (their prefab's punch, which the view plays on each selection) */
  const popContext = (s: StoneScene) => {
    if (selected && !disposed) view.restartTweens(s.view, s.view.root.find(STONE.context));
  };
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
  const unitOf = (s: StoneScene) => s.player.unitInventory.find((u) => u.definitionId === definitionId);

  const expose = () => {
    if (!exposeForTests() || !view.scene) return;
    window.__arcaneStones = {
      ...stoneTexts(view.scene.view),
      busy: requests.busy,
      model,
      popup: popup?.kind ?? null,
      craftingPopup: popup?.kind === "crafting" ? stoneCraftingTexts(popup.tree) : null,
      bound,
    };
  };

  const trees = (s: StoneScene): UiTree[] => [treeOf(s.view, "Overlay Canvas"), s.hud, ...(popup ? [popup.tree] : [])];

  const rebind = async (s: StoneScene) => {
    bound = false;
    s.player = await session.player();
    const unit = unitOf(s);
    if (!unit) return nav.back(); // no longer the player's (the original leaves too)
    const owned = ownedBy(s.player);
    current = stoneModel(s.def, unit, { gd: s.gd, loc: session.loc, owned, tab, selected });
    if (popup?.kind === "crafting") {
      const c = stoneCrafting(popup.model.stone, s.gd, session.loc, owned);
      if (c) {
        popup.model = c;
        bindStoneCrafting(popup.tree, c, await locateIcons(session.assets, stoneCraftingIcons(c)));
      }
    }
    const icons = await locateIcons(session.assets, stoneIcons(current));
    bindStones(s.view, current, icons);
    setActive(s.view.root.find(STONE.spinner), model === "loading");
    const others = owners(s).length > 1;
    setActive(s.view.root.find(STONE.cycleLeft), others);
    setActive(s.view.root.find(STONE.cycleRight), others);
    await fetchMissingImages(session.assets, s, [s.view, ...(popup ? [popup.tree] : [])]);
    if (disposed) return;
    s.trees = trees(s);
    view.draw();
    bound = true;
    expose();
  };

  /** the owned units of the cycle list (the ones the cycle buttons step through) */
  const owners = (s: StoneScene) => cycle.filter((id) => s.player.unitInventory.some((u) => u.definitionId === id));

  // the stone view has no virtual cameras: its own camera films the model where it stands
  const cinematic = session.assets
    .cinematic(STONE_VIEW, STONE_VIEW_PREFAB)
    .then((d) => {
      const pose = viewCamera(d, SIDE_STAGE_LENS);
      if (!disposed && pose) stage.setViewCamera?.(pose);
      return d;
    })
    .catch((e: unknown) => {
      console.warn("stone view camera:", e);
      return null;
    });
  // the scene the view loads under it: its RenderSettings light the stage (the models' reflections), its light probes
  // the renderers where the view stands
  Promise.all([session.assets.arena(SORCERER_STONE_SCENE_BUNDLE), cinematic]).then(
    ([d, v]) => !disposed && stage.setScene?.(d, v && viewRoot(v)),
    (e: unknown) => console.warn("sorcerer stone scene:", e),
  );

  const loadModel = async (s: StoneScene) => {
    const unit = unitOf(s);
    const prefab = detailPrefab(s.def as { prefab?: string }, Number(unit?.skinItemId ?? 0n));
    let own: CamSetup | undefined;
    try {
      const values = await session.assets.unitStage(unitBundleOf(prefab), prefab.slice(prefab.indexOf("/") + 1));
      const data = await session.assets.unit(prefab);
      if (disposed) return;
      stage.show(buildUnit(data, stage.light(values)), values);
      own = values.viewCameras?.sorcerer;
      model = "shown";
    } catch (e) {
      if (disposed) return;
      console.warn(`unit model ${prefab}:`, e);
      stage.show(placeholderUnit(String(e)), { offset: { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] }, camera: { startPos: [0, 0, 0], startFov: 60, targetPos: [0, 0.25, 0.63], targetFov: 50, targetEuler: [0, 0, 0] }, lights: null });
      model = "placeholder";
    }
    const d = await cinematic;
    if (disposed) return;
    // the model's sorcerer view camera setup: the view's camera moves there (as the original's view does)
    const pose = d && own ? viewCamera(d, SIDE_STAGE_LENS, "World Space/Camera", own) : null;
    if (pose) stage.setViewCamera?.(pose, viewFields(s.view).numbers?.[CAMERA_TWEEN] ?? 0);
    stage.idle(now);
    await rebind(s);
  };

  view.afterDraw = (laid) => {
    const s = view.scene;
    if (!s) return;
    // the selected stone's buttons go over its list item once the grid has placed it
    if (current && laid[0] && placeContext(s.view, current, laid[0])) return view.draw();
    behind ??= behindStage(view, stage, s.view.root.find(STONE.background));
    stage.resize(view.canvas.width, view.canvas.height);
  };

  view.run(
    async () => {
      const [gd, player, stones, hud] = await Promise.all([session.gamedata(...STONE_TABLES), session.player(), session.assets.prefab(STONE_VIEW), session.assets.prefab(HUD_VIEW)]);
      const def = gd.byId("unit").get(Number(definitionId));
      if (!def) throw new Error(`no unit ${definitionId} in the gamedata`);
      if (!player.unitInventory.some((u) => u.definitionId === definitionId)) throw new Error(`unit ${definitionId} is not the player's`);
      tab = Math.min(Math.max(tab, 0), Math.max(stoneCollections(gd, session.loc).length - 1, 0));
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "sorcererStone"));
      const scene: StoneScene = { gd, player, def, view: stones, hud, trees: [], images: new Map() };
      await fetchMissingImages(session.assets, scene, [stones, hud]);
      return scene;
    },
    "the sorcerer stones",
    (e) => nav.log(e),
    // ready once the view is bound; the unit's model loads after it
    (s) =>
      rebind(s)
        .then(() => {
          if (!disposed) void loadModel(s).catch(failed);
        })
        .catch(failed),
  );

  const stopTicker = ticker((t) => {
    now = t;
    stage.update(t);
    const s = view.scene;
    if (s && !disposed) filmScreenCanvas(behind, stage, s.view.root.find(STONE.background));
  });

  /** a stone request: the selection clears once it went through (the view shows the unit as it is now) */
  const send = (s: StoneScene, go: () => Promise<Outcome>) => {
    if (requests.busy) return;
    void go()
      .then((out) => {
        if (out === "busy" || disposed) return;
        selected = 0;
        return rebind(s);
      })
      .catch(failed);
  };

  const openPopup = async (s: StoneScene, kind: Popup["kind"]) => {
    if (kind === "info") {
      const tree = await session.assets.prefab(STONE_INFO_VIEW);
      await fetchMissingImages(session.assets, s, [tree]);
      if (disposed) return;
      popup = { kind, tree };
    } else {
      const c = stoneCrafting(selected, s.gd, session.loc, ownedBy(s.player));
      if (!c) return;
      const tree = await session.assets.prefab(STONE_CRAFTING_VIEW);
      bindStoneCrafting(tree, c, await locateIcons(session.assets, stoneCraftingIcons(c)));
      await fetchMissingImages(session.assets, s, [tree]);
      if (disposed) return;
      popup = { kind, tree, model: c };
    }
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const closePopup = (s: StoneScene) => {
    popup = null;
    s.trees = trees(s);
    view.draw();
    expose();
  };

  const tapPopup = (s: StoneScene, x: number, y: number) => {
    const p = popup!;
    const on = view.hitsIn(2, x, y);
    if (p.kind === "info") {
      const r = p.tree.root;
      if (on.includes(r.find(STONE_INFO.ok)) || tappedOutside(on, r.find(STONE_INFO.scrim), r.find(STONE_INFO.window))) closePopup(s);
      return;
    }
    const r = p.tree.root;
    const tap = stoneCraftingTap(p.tree, on, tappedOutside(on, r.find(STONE_CRAFTING.scrim), r.find(STONE_CRAFTING.window)));
    if (!tap) return;
    if (tap.kind === "close") return closePopup(s);
    if (tap.kind === "find") return nav.push((n) => itemFindScreen(n, p.model.stone));
    if (tap.kind === "ingredient") {
      const item = p.model.ingredients[tap.index];
      if (item) nav.push((n) => itemFindScreen(n, item.item));
      return;
    }
    // CRAFT: only with every ingredient owned (else the original says what is missing)
    if (!p.model.canCraft) return refuse(session.assets, view, session.loc.t("SORCERER_STONE_CRAFTING_MISSING_INGREDIENTS"), "default");
    if (requests.busy) return;
    void requests
      .craft(p.model.stone)
      .then((out) => {
        if (out === "busy" || disposed) return;
        popup = null; // crafted: the popup closes, the list shows the new count
        return rebind(s);
      })
      .catch(failed);
  };

  const tapView = (s: StoneScene, x: number, y: number) => {
    const m = current;
    if (!m) return;
    const tap = stoneTap(s.view, view.hitsIn(0, x, y));
    if (!tap) return;
    switch (tap.kind) {
      case "tab":
        if (tap.index === tab) return;
        tab = tap.index;
        selected = 0;
        return void rebind(s).catch(failed);
      case "stone": {
        const id = m.items[tap.index]?.id ?? 0;
        selected = selected === id ? 0 : id;
        const unit = unitOf(s);
        if (selected && unit) {
          const next = stoneModel(s.def, unit, { gd: s.gd, loc: session.loc, owned: ownedBy(s.player), tab, selected });
          if (!next.benefits) {
            refuse(nav.session.assets, view, session.loc.t("SORCERER_STONE_NO_STAT_AFFECTED"), "default");
            selected = 0;
          }
        }
        return void rebind(s)
          .then(() => popContext(s))
          .catch(failed);
      }
      case "equip":
        return send(s, () => requests.equipStone(selected));
      case "swap":
        return send(s, () => requests.swapStone(selected));
      case "unequip":
        return send(s, () => requests.unequipStone());
      case "find":
        return nav.push((n) => itemFindScreen(n, selected));
      case "crafting":
        return void openPopup(s, "crafting").catch(failed);
      case "info":
        return void openPopup(s, "info").catch(failed);
      case "left":
      case "right": {
        const list = owners(s);
        const at = list.indexOf(definitionId);
        if (list.length < 2 || at < 0) return;
        const next = list[(at + (tap.kind === "left" ? -1 : 1) + list.length) % list.length]!;
        return nav.replace((n) => sorcererStoneScreen(n, cycle, cycle.indexOf(next), options, tab));
      }
    }
  };

  view.onPointer({
    press(x, y) {
      const s = view.scene;
      dragging = null;
      if (!s || popup) return;
      // the model turns when dragged where no part of the view is
      if (view.hitsIn(0, x, y).every((n) => n === s.view.root.find("Overlay Canvas") || n.name === "Left Area" || n.name === "Right Area")) dragging = turnFields(s.view.root);
    },
    drag(_dy, dx) {
      if (dragging) stage.drag(dx, now, dragging);
    },
    release() {
      if (dragging) stage.release(now, dragging);
      dragging = null;
    },
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(s.hud.root.find(HUD_BACK))) return popup ? closePopup(s) : nav.back();
      if (onHud.includes(s.hud.root.find(HUD_HOME))) return nav.home();
      if (popup) return tapPopup(s, x, y);
      tapView(s, x, y);
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      requests.dispose();
      stopTicker();
      stage.dispose();
      stopHud();
      view.dispose();
      if (exposeForTests()) delete window.__arcaneStones;
    },
  };
}
