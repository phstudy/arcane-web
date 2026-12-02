// The ability upgrade view (ability-upgrade-bindings.ts) over the view's own 2D background (for a unit, the unit's
// detail model stands on the view's 3D stage between them), with the currency header,
// for one of a unit's abilities or for a spell (spell-upgrade.ts): a level row selects that level; UNLOCK / UPGRADE
// buys the next level when nothing keeps it (else says the first reason why); the cycle buttons move through the
// unit's abilities in the details order, or through the spells as the collection listed them. One request at a time
// per unit or spell (unit-requests.ts).
import { nameView } from "./guide-targets";
import { globalBackdrop } from "./backdrop";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { PrefabPart } from "../content/prefab-part";
import type { Player } from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { UiNode, type UiTree } from "../ui/tree";
import { ABILITY_UPGRADE_SCENE_BUNDLE, detailPrefab, STAGE_PARTS, unitBundleOf } from "../content/plain";
import { buildUnit } from "../three/unit";
import { ABILITY_LENS, ABILITY_LIGHTS_EULER, UnitDetailsStage, viewRoot } from "../three/unit-details-stage";
import { postPrograms } from "../three/unity-post";
import { behindStage, filmScreenCanvas, rafTicker, stageEffect, tintStageBackground } from "./unit-details";
import { locateIcons } from "./bind";
import { ABILITY, ABILITY_VIEW, LEVEL_ITEM, stackLevelRows, abilityIcons, abilityLook, abilityModel, abilityTexts, bindAbility, type AbilityLook, type AbilityModel } from "./ability-upgrade-bindings";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { DETAILS_TABLES } from "./unit-details-bindings";
import { UnitRequests, type Outcome } from "./unit-requests";
import { ABILITY_PREVENT_KEYS, ownedBy, type Owned } from "./unit-upgrades";
import { spellModel } from "./spell-upgrade";
import { itemFindScreen } from "./item-find-screen";
import { canConvert, conversionTap, conversionTexts, loadConversion, shortOf, type ConversionModel, type ShortOf } from "./gem-conversion";
import { exposeForTests, ViewCanvas, type BehindStageHandle, type Scene } from "./view-canvas";
import { fetchMissingImages, treeOf } from "./view-parts";
import { refuse } from "./refusal";
import { bindBuffPopup, buffPopupTexts, loadBuffPopup, type BuffPopup } from "./buff-popup";
import { linkAt } from "../ui/text-links";

declare global {
  interface Window {
    /** what the ability upgrade view shows, on pages opened with ?e2e */
    __arcaneAbilityUpgrade?: ReturnType<typeof abilityTexts> & { busy: boolean; conversion: ReturnType<typeof conversionTexts> | null; buffPopup: ReturnType<typeof buffPopupTexts> | null };
  }
}

/** the stage part without the spell effect it carries for a spell's stage (its meshes and particle systems) */
export function withoutSpellVfx(part: PrefabPart): PrefabPart {
  const meshes = new Set(part.spellVfx.meshes);
  const particles = new Set(part.spellVfx.particles);
  if (!meshes.size && !particles.size) return part;
  return { ...part, meshes: part.meshes.filter((_, i) => !meshes.has(i)), particles: part.particles.filter((_, i) => !particles.has(i)), spellVfx: { meshes: [], particles: [] } };
}

/** a tree that draws nothing (the background's place when the stage draws it) */
const NOTHING = (view: UiTree): UiTree => ({ ...view, root: new UiNode({ name: view.root.name, active: false, rect: null, components: [], children: [] }) });

/**
 * The view's 3D stage for a unit: its world canvas behind the unit's detail model on the view's marker (with the
 * view's pedestal and card, and the unit's tier effect), filmed by the view's camera at the model's store target pose.
 */
function abilityStage(session: Nav["session"], view: ViewCanvas<AbilityScene>, definitionId: bigint) {
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "unit model");
  view.underlay(world);
  const stage = new UnitDetailsStage(world, ABILITY_LENS, true);
  /** the view's world canvas, filmed by its camera behind the model (once the view is loaded) */
  let behind: BehindStageHandle | null = null;
  let disposed = false;
  // the scene the view loads under it: its RenderSettings light the stage (the models' reflections), its light probes
  // the renderers where the view stands (its prefab's root)
  Promise.all([session.assets.arena(ABILITY_UPGRADE_SCENE_BUNDLE), session.assets.cinematic(ABILITY_VIEW, STAGE_PARTS[ABILITY_VIEW]!.prefab)]).then(
    ([d, v]) => !disposed && stage.setScene(d, viewRoot(v)),
    (e: unknown) => console.warn("ability upgrade scene:", e),
  );
  view.afterDraw = () => {
    const s = view.scene;
    if (!s) return;
    behind ??= behindStage(view, stage, s.view.root.find(ABILITY.background));
    stage.resize(view.canvas.width, view.canvas.height);
  };
  const stop = rafTicker((t) => {
    stage.update(t);
    // the view's arcane circle and background follow the stage's tier colours
    const s = view.scene;
    if (s && tintStageBackground(s.view.root, ABILITY.tierTint, stage.tierState())) view.draw();
    if (s) filmScreenCanvas(behind, stage, s.view.root.find(ABILITY.background));
  });
  return {
    load(gd: Gamedata) {
      const def = gd.byId("unit").get(Number(definitionId));
      if (!def) return;
      const prefab = detailPrefab(def as { prefab?: string });
      const part = STAGE_PARTS[ABILITY_VIEW];
      void (async () => {
        const values = await session.assets.unitStage(unitBundleOf(prefab), prefab.slice(prefab.indexOf("/") + 1));
        const data = await session.assets.unit(prefab);
        if (disposed) return;
        stage.show(buildUnit(data, stage.light(values, ABILITY_LIGHTS_EULER)), values);
        const effect = stageEffect(def, gd);
        const [marker, fx, post] = await Promise.all([
          part ? session.assets.prefabPart(ABILITY_VIEW, part.prefab, part.path) : null,
          effect ? session.assets.prefabPart(effect.slice(0, effect.indexOf("/")), effect.slice(effect.indexOf("/") + 1), "") : null,
          postPrograms(session.assets),
        ]);
        if (disposed) return;
        // a unit's stage switches the view's own spell effect off: the unit's tier effect shows instead (as the game does)
        stage.setPart("marker", marker && withoutSpellVfx(marker), post);
        stage.setPart("effect", fx);
      })().catch((e: unknown) => console.warn(`ability stage ${prefab}:`, e));
    },
    dispose() {
      disposed = true;
      stop();
      stage.dispose();
    },
  };
}

interface AbilityScene extends Scene {
  gd: Gamedata;
  player: Player;
  view: UiTree;
  hud: UiTree;
  look: AbilityLook;
}

/** What the view upgrades: a unit's abilities, or the spells. */
interface UpgradeSource {
  tables: readonly string[];
  /** whose request the upgrade is (the unit's or the shown spell's) */
  owner(at: number): { kind: "unit" | "spell"; id: bigint };
  model(gd: Gamedata, player: Player, at: number, loc: Loc, owned: Owned, selected: number | undefined): AbilityModel;
  upgrade(requests: UnitRequests, m: AbilityModel): Promise<Outcome>;
}

const unitAbilities = (definitionId: bigint): UpgradeSource => ({
  tables: DETAILS_TABLES,
  owner: () => ({ kind: "unit", id: definitionId }),
  model(gd, player, at, loc, owned, selected) {
    const def = gd.byId("unit").get(Number(definitionId));
    if (!def) throw new Error(`no unit ${definitionId} in the gamedata`);
    const unit = player.unitInventory.find((u) => u.definitionId === definitionId);
    if (!unit) throw new Error(`the player has no unit ${definitionId}`);
    return abilityModel(def, unit, at, gd, loc, owned, selected);
  },
  upgrade: (requests, m) => requests.upgradeAbility(m.ability.id),
});

const spells = (cycle: readonly bigint[]): UpgradeSource => ({
  tables: ["spell", "spellCategory", "inventoryItem"],
  owner: (at) => ({ kind: "spell", id: cycle[at]! }),
  model: (gd, player, at, loc, owned, selected) => spellModel(gd, player, cycle, at, loc, owned, selected),
  upgrade: (requests) => requests.upgradeSpell(),
});

/** The view for one of a unit's abilities (`start`: its place in the details order). */
export function abilityUpgradeScreen(nav: Nav, definitionId: bigint, start: number): Screen {
  return upgradeScreen(nav, unitAbilities(definitionId), start, definitionId);
}

/** The view for a spell: `cycle` the spells as the collection listed them, `start` the tapped one's place. */
export function spellUpgradeScreen(nav: Nav, cycle: readonly bigint[], start: number): Screen {
  return upgradeScreen(nav, spells(cycle), start);
}

/** The view; `unit`: the unit whose abilities it shows, standing on the view's 3D stage behind it. */
function upgradeScreen(nav: Nav, source: UpgradeSource, start: number, unit?: bigint): Screen {
  const session = nav.session;
  const view = new ViewCanvas<AbilityScene>("ability-upgrade", "ability upgrade", unit !== undefined);
  const stage = unit !== undefined ? abilityStage(session, view, unit) : null;
  // the header follows the player; the screen's own state too (a push, a conversion, a request of another screen)
  const stopHud = followHeader(nav, view, () => {
    if (view.scene && !disposed && !requests.busy) void rebind(view.scene).catch(failed);
  });
  let at = start;
  let selected: number | undefined;
  let model: AbilityModel | null = null;
  let disposed = false;
  /** the gem conversion popup over the view (a missing ingredient the player may buy with gems) */
  let conversion: { tree: UiTree; model: ConversionModel; short: Extract<ShortOf, { kind: "convert" }> } | null = null;
  // with the 3D stage the background is drawn by the stage, behind its model (behindStage)
  /** the status effect popup while a press on a status effect in the description holds it open */
  let buffPopup: BuffPopup | null = null;
  let buffShown = false;
  /** a press is held (the popup shows only while it is) */
  let pressing = false;
  const trees = (s: AbilityScene): UiTree[] => [
    stage ? NOTHING(s.view) : treeOf(s.view, ABILITY.background),
    treeOf(s.view, "Overlay Canvas"),
    s.hud,
    ...(conversion ? [conversion.tree] : []),
    ...(buffShown && buffPopup ? [buffPopup.tree] : []),
  ];
  /** a press on a status effect link in the current level's description: its popup, while the press holds */
  const pressDescription = async (s: AbilityScene, x: number, y: number) => {
    const link = linkAt(view.laid[1] ?? [], x, y);
    if (!link || link.node !== s.view.root.find(ABILITY.currentDescription)) return;
    if (!buffPopup) {
      const p = await loadBuffPopup(session.assets);
      await fetchMissingImages(session.assets, s, [p.tree]);
      buffPopup = p;
    }
    if (disposed || !pressing || !bindBuffPopup(buffPopup, link.id, session.loc)) return;
    await fetchMissingImages(session.assets, s, [buffPopup.tree]);
    if (disposed || !pressing) return;
    buffShown = true;
    s.trees = trees(s);
    view.draw();
    expose();
  };
  const setConversion = (s: AbilityScene, c: typeof conversion) => {
    conversion = c;
    s.trees = trees(s);
    view.draw();
    expose();
  };
  /** shows why something failed (a screen that left shows nothing) */
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const hooks = {
    changed: () => expose(),
    redraw: async () => {
      if (view.scene && !disposed) await rebind(view.scene);
    },
    failed,
  };
  const requestsFor = (i: number) => {
    const o = source.owner(i);
    return { key: `${o.kind} ${o.id}`, requests: new UnitRequests(session, o.id, hooks, o.kind) };
  };
  let { key: requestsKey, requests } = requestsFor(start);
  const expose = () => {
    if (exposeForTests() && view.scene) window.__arcaneAbilityUpgrade = { ...abilityTexts(view.scene.view), busy: requests.busy, conversion: conversion ? conversionTexts(conversion.tree) : null, buffPopup: buffShown && buffPopup ? buffPopupTexts(buffPopup.tree) : null };
  };

  const rebind = async (s: AbilityScene) => {
    const o = source.owner(at);
    if (`${o.kind} ${o.id}` !== requestsKey) {
      // the cycle moved to another spell: its requests are its own
      requests.dispose();
      ({ key: requestsKey, requests } = requestsFor(at));
    }
    const m = source.model(s.gd, s.player, at, session.loc, ownedBy(s.player), selected);
    model = m;
    bindAbility(s.view, m, s.look, await locateIcons(session.assets, abilityIcons(m)));
    await fetchMissingImages(session.assets, s, [s.view]);
    if (disposed) return;
    view.draw(); // measures the level rows' texts
    const laid = view.laid[1] ?? [];
    const size = (n: UiNode) => laid.find((l) => l.node === n)?.size;
    const list = s.view.root.find(ABILITY.levels);
    stackLevelRows(
      list,
      size(list)?.w ?? 0,
      list.children.map((row) => ({ description: size(row.find(LEVEL_ITEM.description))?.h ?? 0, prefix: size(row.find(LEVEL_ITEM.prefix))?.h ?? 0 })),
    );
    view.draw();
    expose();
  };

  view.run(
    async () => {
      const [gd, player, tree, hud] = await Promise.all([session.gamedata(...source.tables), session.player(), session.assets.prefab(ABILITY_VIEW), session.assets.prefab(HUD_VIEW)]);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "abilityUpgrade"));
      nameView(tree, source.owner(0).kind === "spell" ? "SpellUpgradeView" : "UnitAbilityUpgradeView"); // as the guide names it
      const scene: AbilityScene = { gd, player, view: tree, hud, look: abilityLook(tree), images: new Map(), trees: [] };
      scene.trees = trees(scene);
      await fetchMissingImages(session.assets, scene, [tree, hud]);
      stage?.load(gd);
      return scene;
    },
    "the ability",
    (e) => nav.log(e),
    // ready once the view is bound (rebind publishes it)
    (s) => rebind(s).catch(failed),
  );

  const upgrade = async (s: AbilityScene, m: AbilityModel) => {
    const reason = m.prevent[0];
    if (reason === "missing-ingredients" && m.prevent.length === 1) {
      // the first short ingredient: bought with gems when it can be, else the reason
      const owned = ownedBy(s.player);
      const lacking = (m.ability.levels[m.selected]?.ingredients ?? []).find((i) => owned(i.itemId) < i.count);
      const lack = lacking && canConvert(s.gd, lacking.itemId) ? shortOf(s.gd, owned, lacking.itemId, lacking.count) : null;
      if (lack?.kind === "unpriced") return nav.log(new Error(`no gem price for item ${lack.item}`)); // shows nothing
      if (lack?.kind === "convert") {
        const opened = await loadConversion(session.assets, s.gd, session.loc, owned, lack);
        await fetchMissingImages(session.assets, s, [opened.tree]);
        if (!disposed) setConversion(s, opened);
        return;
      }
    }
    if (reason) return refuse(session.assets, view, session.loc.t(ABILITY_PREVENT_KEYS[reason]));
    try {
      selected = undefined; // after the upgrade, the new current level is selected
      await source.upgrade(requests, m);
    } catch (e) {
      failed(e);
    }
  };

  view.onPointer({
    press(x, y) {
      pressing = true;
      const s = view.scene;
      if (s && !conversion) void pressDescription(s, x, y).catch(failed);
    },
    release() {
      pressing = false;
      const s = view.scene;
      if (!buffShown || !s) return;
      buffShown = false;
      s.trees = trees(s);
      view.draw();
      expose();
    },
    tap(x, y) {
      const s = view.scene;
      const m = model;
      if (!s || !m) return;
      if (conversion) {
        const c = conversion;
        const tap = conversionTap(c.tree, c.model, view.hitsIn(3, x, y));
        if (tap === "close") setConversion(s, null);
        if (tap === "convert" && !requests.busy) {
          setConversion(s, null);
          void requests.convertGems(c.short.item, c.short.cost).catch(failed);
        }
        return;
      }
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(s.hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(s.hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(1, x, y);
      const hit = (p: string) => on.includes(s.view.root.find(p));
      if (hit(ABILITY.cycleLeft) || hit(ABILITY.cycleRight)) {
        at = (at + (hit(ABILITY.cycleLeft) ? -1 : 1) + m.rows.length) % m.rows.length;
        selected = undefined;
        return void rebind(s).catch(failed);
      }
      const level = s.view.root.find(ABILITY.levels).children.findIndex((n) => on.includes(n));
      if (level >= 0) {
        selected = level;
        return void rebind(s).catch(failed);
      }
      if (hit(ABILITY.find) && m.findItem !== null) return nav.push((n) => itemFindScreen(n, m.findItem!));
      if (hit(ABILITY.upgrade) && !requests.busy) void upgrade(s, m);
    },
  });

  // the backdrop's animated stars stay hidden while the view is there (the pattern it shows besides, 2, is none the view has)
  globalBackdrop.setPattern(0, false);
  return {
    el: view.el,
    dispose() {
      disposed = true;
      globalBackdrop.setPattern(0, true);
      stage?.dispose();
      requests.dispose();
      stopHud();
      view.dispose();
      if (exposeForTests()) delete window.__arcaneAbilityUpgrade;
    },
  };
}
