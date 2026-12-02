// The squad select of a battle (a campaign node, an event tier: its SquadTarget), under the currency header: the squad
// (prefilled from the squad saved in the target's slot), its spells, the battle's requirements and BATTLE. A tap on a spell slot opens the
// spell list (spell-picker.ts; the spells the battle lets in, then the others marked ineligible), a slot past the spells
// that can be used says so. A tap on an empty unit slot opens the unit picker (the
// unit list view over the squad, as the original's: the eligible units, the squad's marked); a tap on a card there
// adds or removes that unit, a tap outside its panel closes it. A tap on a unit in the squad makes it the leader;
// CLEAR empties the squad. BATTLE starts the battle once (BattleStarter) and opens the battle screen (nav.battle);
// while it starts, taps (the header's back / home included) are ignored.
import { fetchMissingImages } from "./view-parts";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player, Spell, Unit } from "../gen/serverproto_pb";
import { imageKey, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { locateIcons } from "./bind";
import { BattleStarter } from "./battle-start";
import { CAMPAIGN_TABLES, campaignTarget, eligibleUnit, MAX_SPELLS, MAX_SQUAD, prefillSquad, type Ident, type Squad } from "./campaign-data";
import { StartCancelled, type SquadTapContext, type SquadTarget } from "./squad-target";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { isEnergyItem } from "./energy-refresh";
import { headerEnergy } from "./header-energy";
import { abilityLevel, ownedBy } from "./unit-upgrades";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { serverNow } from "../net/server-clock";
import { applyRosterBindings, bindCooldowns, CONTENT, LIST_VIEW, PANEL, rosterCards, rosterLook, SCRIM, type RosterCard, type RosterLook } from "./roster-bindings";
import { applySquadBindings, SLOT, spellSlots, SQUAD, SQUAD_BOLSTER_FIELDS, SQUAD_VIEW, squadTexts, type LeaderMark, type SpellCard, type SquadData } from "./squad-bindings";
import { viewNodeEffectKey } from "../content/plain";
import { SavedSquadsPopup } from "./saved-squads-popup";
import { storeScreen } from "./store";
import { placeSlots, SquadStage } from "./squad-stage";
import { rafTicker } from "./unit-details";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { refuse } from "./refusal";
import { ConfirmDialog } from "./confirm-dialog";
import { RpcFailed } from "../net/connection";
import { ResponseCode } from "../gen/serverproto_pb";
import { noUnitKey, restrictionFailText, squadProblem, squadRequirementsText, unitNoLongerEligible, unitSlotLimit } from "./squad-eligibility";
import { LIGHT_SCRIM, NO_SCRIM } from "../server-requests";
import { noSpellKey, pickSpell, spellAllowed, spellNoLongerEligible, spellSlotLimit } from "./squad-spells";
import { SpellPicker, type SpellListEntry } from "./spell-picker";
import { applySpellDetails, MINI_DETAILS_VIEW, SpellDetailsPopup, spellDetails as spellDetails_, spellDetailsTexts } from "./spell-mini-details";

declare global {
  interface Window {
    /** what the squad select shows, on pages opened with ?e2e */
    __arcaneSquad?: ReturnType<typeof squadTexts> & {
      picker: boolean;
      saved: ReturnType<SavedSquadsPopup["texts"]>;
      spellList: ReturnType<SpellPicker["texts"]>;
      /** a squad spell's details popup while open */
      spellDetails: ReturnType<typeof spellDetailsTexts> | null;
      /** a mode's dialog over the squad select (its tree's index among the shown trees), null: none */
      dialog: (NonNullable<ReturnType<ConfirmDialog["texts"]>> & { tree: number }) | null;
      /** the effect objects standing on the stage's slot markers (a squad raised to its best: its bolster effects) */
      stageEffects: number;
    };
  }
}

/** Everything the squad select binds from, kept to bind again after each change. */
export interface SquadModel {
  gd: Gamedata;
  loc: Loc;
  look: RosterLook;
  icons: ReadonlyMap<string, ImageRef>;
  target: SquadTarget;
  restriction: number;
  /** the units the node lets in, as picker cards, strongest first */
  eligible: RosterCard[];
  units: ReadonlyMap<bigint, Unit>;
  /** the spells the battle lets in, strongest first (the spell list's first rows) */
  spells: SpellCard[];
  /** the player's spells the battle does not let in (listed after the others, refused when tapped) */
  ineligibleSpells?: SpellCard[];
  /** how many spell slots can be filled: a slot past it refuses a tap (none: every slot) */
  spellLimit?: number;
  spellPower: ReadonlyMap<bigint, bigint>;
  /** the player's spells by definition id (their levels for the battle's spell rules) */
  ownedSpells?: ReadonlyMap<bigint, Spell>;
  energy: SquadData["energy"];
  squad: Squad;
  /** how many unit slots can be filled (the units that can join the squad it opened with): a slot past it refuses a tap */
  slotLimit?: number;
}

export interface SquadScene extends Scene {
  /**
   * drawn in order: the squad select, the mode's extra views (SquadExtras.load; `extras` of them), the unit picker
   * (shown while open), the header, the waiting popup (shown while a start that has one is out)
   */
  trees: UiTree[];
  /** how many extra views follow the squad view */
  extras: number;
  /** the squad view as extracted: bound again from a copy after each change */
  template: UiNode;
  model: SquadModel;
}

/** gamedata's game modes by number (a squad save's game mode), as the gamedata names them in ability exclusions */
const GAME_MODE_NAMES = ["INVALID", "CAMPAIGN", "BATTLE", "COOP", "PVP", "EVENT", "TOWER", "CLUB_DUNGEON", "KOTH", "KOTH_DEFENSE", "CLUB_WAR", "SAVED_SQUADS", "CLUB_WAR_DEFENSE", "RAID", "LIMITED_TIME_ARENA", "EXPEDITION", "SOCIAL_PVP"].map((n) => `GAME_MODE_${n}`);

/**
 * A squad slot's leader mark for a unit: "none" (the slot shows no leader mark) unless the unit has a leader ability
 * it has unlocked (level above 0); "excluded" when that ability does not work in the squad's game mode (the mark with
 * its disabled icon), else "active". As the game marks its squad slots.
 */
export function leaderMark(gd: Gamedata, unit: Unit | undefined, gameMode: number): LeaderMark {
  if (!unit) return "none";
  const def = gd.byId("unit").get(Number(unit.definitionId));
  const abilities = (def?.abilities as Row[] | undefined) ?? [];
  let mark: LeaderMark = "none";
  abilities.forEach((a, i) => {
    if (a.abilityType !== "LEADER" || abilityLevel(unit, def!, i) <= 0) return;
    mark = ((a.exclusionGameMode as string[] | undefined) ?? []).includes(GAME_MODE_NAMES[gameMode] ?? "") ? "excluded" : "active";
  });
  return mark;
}

/** The view's data for the model's squad. */
export function squadData(m: SquadModel): SquadData {
  const cards = new Map(m.eligible.map((c) => [c.definitionId, c]));
  const spells = new Map(m.spells.map((s) => [s.definitionId, s]));
  const pad = <T>(xs: T[], n: number) => [...xs, ...Array<null>(Math.max(0, n - xs.length)).fill(null)];
  const power = m.squad.units.reduce((p, id) => p + (m.units.get(id)?.powerRating ?? 0n), 0n) + m.squad.spells.reduce((p, id) => p + (m.spellPower.get(id) ?? 0n), 0n);
  return {
    units: pad(m.squad.units.map((id) => cards.get(id) ?? null), MAX_SQUAD),
    leader: m.squad.leader,
    leaderMarks: pad(m.squad.units.map((id) => leaderMark(m.gd, m.units.get(id), m.target.save.gameMode)), MAX_SQUAD).map((x) => x ?? "none"),
    spells: pad(m.squad.spells.map((id) => spells.get(id) ?? null), MAX_SPELLS),
    requirements: squadRequirementsText(m.gd, m.restriction, m.squad, m.units, m.loc, MAX_SPELLS),
    power,
    energy: m.energy,
    ...(m.target.extras?.set ? { setting: true as const } : {}),
  };
}

/** where each view of a squad scene is drawn */
export const squadAt = (scene: Pick<SquadScene, "extras">) => ({ squad: 0, picker: 1 + scene.extras, hud: 2 + scene.extras, popup: 3 + scene.extras });

/** Binds the squad view (from a fresh copy of its template) and the picker to the model. */
export function bindSquadScene(scene: SquadScene, pickerOpen: boolean): void {
  const m = scene.model;
  const at = squadAt(scene);
  const squad = scene.trees[at.squad]!;
  squad.root = scene.template.clone();
  const own = m.target.view;
  applySquadBindings(squad, squadData(m), m.loc, m.look, m.icons, own?.paths, own?.hidden);
  m.target.extras?.bindSquad?.(squad, m.squad);
  const picker = scene.trees[at.picker]!;
  applyRosterBindings(picker, m.eligible, m.loc, m.look, m.icons, new Set(m.squad.units));
  bindCooldowns(picker, m.eligible, serverNow(), m.loc);
  picker.root.active = pickerOpen;
}

/** The player's units and spells as the squad select offers them for `target`: picker cards, spell cards, icons. */
export interface SquadCollection {
  eligibleUnits: Unit[];
  eligible: RosterCard[];
  units: ReadonlyMap<bigint, Unit>;
  allowedSpells: Spell[];
  spells: SpellCard[];
  ineligibleSpells: SpellCard[];
  ownedSpells: ReadonlyMap<bigint, Spell>;
  spellPower: ReadonlyMap<bigint, bigint>;
}

export function squadCollection(gd: Gamedata, player: Pick<Player, "unitInventory" | "spellInventory">, target: SquadTarget): SquadCollection {
  const restriction = target.restriction;
  const allowed = target.whitelist;
  const eligibleUnits = player.unitInventory.filter((u) => (!allowed || allowed.units.has(u.definitionId)) && eligibleUnit(gd, restriction, u));
  const states = target.unitStates;
  // with kept health (towers): each card shows it (a unit not in the tower's states yet at full health), the fallen last;
  // a spent unit (an expedition's heroes used today) shows its cooldown instead, after the available ones
  const eligible = pickerOrder(
    rosterCards(eligibleUnits, gd).map((c) => {
      const until = target.cooldowns?.get(c.definitionId);
      if (until !== undefined) return { ...c, cooldownUntil: until };
      if (!states) return c;
      const st = states.get(c.definitionId);
      return { ...c, health: !st ? 1 : st.alive ? st.health : 0 };
    }),
    target.squad?.units ?? [],
  );
  const spellRows = gd.byId("spell");
  const ownSpells = [...player.spellInventory]
    .filter((s) => spellRows.has(Number(s.definitionId)) && !target.usedSpells?.has(s.definitionId) && (!allowed || allowed.spells.has(s.definitionId)))
    .sort((a, b) => (b.powerRating > a.powerRating ? 1 : b.powerRating < a.powerRating ? -1 : 0));
  const spellCard = (s: Spell): SpellCard => ({ definitionId: s.definitionId, level: Number(s.level), icon: String(spellRows.get(Number(s.definitionId))?.icon ?? "") });
  const allowedSpells = ownSpells.filter((s) => spellAllowed(gd, restriction, s));
  return {
    eligibleUnits,
    eligible,
    units: new Map(player.unitInventory.map((u) => [u.definitionId, u])),
    allowedSpells,
    spells: allowedSpells.map(spellCard),
    ineligibleSpells: ownSpells.filter((s) => !spellAllowed(gd, restriction, s)).map(spellCard),
    ownedSpells: new Map(player.spellInventory.map((s) => [s.definitionId, s])),
    spellPower: new Map(player.spellInventory.map((s) => [s.definitionId, s.powerRating])),
  };
}

/** the icons a collection's cards show */
export const collectionIcons = (c: Pick<SquadCollection, "eligible" | "spells" | "ineligibleSpells">): string[] => [
  ...c.eligible.flatMap((u) => (u.stone ? [u.portrait, u.stone] : [u.portrait])),
  ...c.spells.map((s) => s.icon),
  ...c.ineligibleSpells.map((s) => s.icon),
];

export async function loadSquadSelect(
  assets: Pick<Assets, "prefab" | "image" | "named">,
  loc: Loc,
  gd: Gamedata,
  player: Player,
  target: SquadTarget,
  /** the mode's extra views, loaded and bound (SquadExtras.load) */
  extraViews: UiTree[] = [],
): Promise<SquadScene> {
  const restriction = target.restriction;
  const allowed = target.whitelist;
  const { eligibleUnits, eligible, units, allowedSpells, spells, ineligibleSpells, ownedSpells, spellPower } = squadCollection(gd, player, target);
  const energyIcon = target.entryCost ? String(gd.byId("inventoryItem").get(target.entryCost.itemId)?.icon ?? "") : "";
  const waiting = target.extras?.waiting;
  const [view, picker, hud, popup] = await Promise.all([
    assets.prefab(target.view?.prefab ?? SQUAD_VIEW),
    assets.prefab(target.view?.lists?.units.prefab ?? LIST_VIEW),
    assets.prefab(HUD_VIEW),
    waiting ? assets.prefab(waiting.view) : Promise.resolve(null),
  ]);
  if (popup && waiting) {
    waiting.bind(popup);
    popup.root.active = false;
  }
  const [icons, header] = await Promise.all([
    locateIcons(assets, [...collectionIcons({ eligible, spells, ineligibleSpells }), energyIcon]),
    hudFor(assets, gd, player, "squad", { energies: target.entryCost ? [target.entryCost.itemId] : [] }),
  ]);
  applyHudBindings(hud, player, header);
  const model: SquadModel = {
    gd,
    loc,
    look: rosterLook(gd),
    icons,
    target,
    restriction,
    eligible,
    units,
    spells,
    ineligibleSpells,
    ownedSpells,
    spellPower,
    energy: target.entryCost ? { count: target.entryCost.count, icon: energyIcon } : null,
    squad: withoutUsedSpells(withoutFallen(target.squad ?? prefillSquad(gd, allowedOf(player, allowed), target.save, restriction), target), target.usedSpells),
  };
  const opening = model.squad.units.flatMap((id) => model.units.get(id) ?? []);
  // the saved spells the battle lets in, as the original keeps them
  model.squad.spells = model.squad.spells.filter((id) => spells.some((c) => c.definitionId === id));
  const openingSpells = model.squad.spells.flatMap((id) => player.spellInventory.find((s) => s.definitionId === id) ?? []);
  model.spellLimit = spellSlotLimit(player.spellInventory.length, allowedSpells.filter((s) => !spellNoLongerEligible(gd, restriction, s, undefined, openingSpells)).length);
  model.slotLimit = unitSlotLimit(eligibleUnits.filter((u) => !isDown(target, u.definitionId) && !unitNoLongerEligible(gd, restriction, u, undefined, opening)).length);
  const trees = [view, ...extraViews, picker, hud, ...(popup ? [popup] : [])];
  const scene: SquadScene = { trees, extras: extraViews.length, template: view.root.clone(), model, images: new Map() };
  bindSquadScene(scene, false);
  // what the screen draws now, and what it can come to draw: the picker holds every eligible unit; every spell
  scene.images = await sceneImages(assets, scene.trees);
  for (const sp of [...spells, ...ineligibleSpells]) {
    const ref = icons.get(sp.icon);
    if (!ref || scene.images.has(imageKey(ref))) continue;
    try {
      scene.images.set(imageKey(ref), await assets.image(ref.bundle, ref.pathId));
    } catch (e) {
      console.warn(`spell icon ${sp.icon}:`, e);
    }
  }
  return scene;
}

/** a unit that fell earlier in the mode (its kept health says so): it cannot join */
/**
 * The picker's order, as the game sorts the available units each time the picker opens: the squad's units first, in
 * their squad order; then units with health left before the fallen (kept health, e.g. towers) and the spent (their
 * cooldown: the game's ineligible units, listed after the available ones); then as given
 * (rosterCards: power, then name key).
 */
export function pickerOrder<C extends Pick<RosterCard, "definitionId" | "health" | "cooldownUntil">>(cards: readonly C[], squad: readonly bigint[]): C[] {
  const inSquad = (c: C) => {
    const i = squad.indexOf(c.definitionId);
    return i < 0 ? Infinity : i;
  };
  const left = (c: C) => (c.cooldownUntil === undefined && (c.health === undefined || c.health > 0) ? 0 : 1);
  return [...cards].sort((a, b) => {
    const sa = inSquad(a);
    const sb = inSquad(b);
    if (sa !== sb) return sa < sb ? -1 : 1;
    return left(a) - left(b);
  });
}

/** a unit that cannot join: fallen earlier in the mode, or spent (its cooldown) */
export const isDown = (target: Pick<SquadTarget, "unitStates" | "cooldowns">, id: bigint): boolean => target.unitStates?.get(id)?.alive === false || !!target.cooldowns?.has(id);

function withoutFallen(squad: Squad, target: Pick<SquadTarget, "unitStates" | "cooldowns">): Squad {
  if (!target.unitStates && !target.cooldowns) return squad;
  const units = squad.units.filter((id) => !isDown(target, id));
  return { ...squad, units, leader: units.includes(squad.leader) ? squad.leader : (units[0] ?? 0n) };
}

/** the player as the mode's whitelist sees it: only the units and spells it lets in (the prefill picks among them) */
function allowedOf(player: Player, allowed: SquadTarget["whitelist"]): Player {
  if (!allowed) return player;
  return { ...player, unitInventory: player.unitInventory.filter((u) => allowed.units.has(u.definitionId)), spellInventory: player.spellInventory.filter((s) => allowed.spells.has(s.definitionId)) };
}

function withoutUsedSpells(squad: Squad, used: SquadTarget["usedSpells"]): Squad {
  return used ? { ...squad, spells: squad.spells.filter((id) => !used.has(id)) } : squad;
}

export interface SquadOptions {
  load?: (session: Session) => Promise<SquadScene>;
}

/** what a squad select is for, once the gamedata is at hand */
export type TargetOf = (gd: Gamedata) => SquadTarget;

async function squadForSession(session: Session, targetOf: TargetOf): Promise<SquadScene> {
  const [gd, player] = await Promise.all([session.gamedata(...CAMPAIGN_TABLES), session.player()]);
  const target = targetOf(gd);
  const extraViews = (await target.extras?.load?.(session)) ?? [];
  return loadSquadSelect(session.assets, session.loc, gd, player, target, extraViews);
}

const PROBLEM_KEYS = { empty: "SQUAD_SELECT_EMPTY_SQUAD", full: "SQUAD_SELECT_INCOMPLETE_SQUAD" } as const;

/** A campaign node's squad select. */
export function squadSelectScreen(nav: Nav, ident: Ident, options: SquadOptions = {}): Screen {
  return squadScreen(nav, (gd) => campaignTarget(gd, ident), options);
}

/** The squad select of any battle mode's target. */
export function squadScreen(nav: Nav, targetOf: TargetOf, options: SquadOptions = {}): Screen {
  const load = options.load ?? ((session: Session) => squadForSession(session, targetOf));
  const view = new ViewCanvas<SquadScene>("squad", "squad select", true);
  // the hall with the squad's units under the view
  const stageCanvas = document.createElement("canvas");
  stageCanvas.className = "world";
  stageCanvas.setAttribute("aria-label", "squad stage");
  view.underlay(stageCanvas);
  const stage = new SquadStage(nav.session, stageCanvas);
  const slotContainer = (scene: SquadScene) => scene.trees[0]!.root.find(scene.model.target.view?.paths.units ?? SQUAD.units);
  /** the stage shows the squad as bound (the slots' cards make way for the models) */
  const syncStage = (scene: SquadScene) => {
    const units = Array.from({ length: MAX_SQUAD }, (_, i) => scene.model.squad.units[i] ?? null);
    void stage
      .setSquad(scene.model.gd, units)
      .then(() => view.invalidate())
      .catch((e: unknown) => console.warn("squad stage:", e));
  };
  const stopStage = rafTicker((t) => stage.world.render(t));
  // the picker's cooldowns count down while it is open
  const cooldownTicker = window.setInterval(() => {
    const scene = view.scene;
    if (!picker || !scene || !scene.model.eligible.some((c) => c.cooldownUntil !== undefined)) return;
    bindCooldowns(scene.trees[squadAt(scene).picker]!, scene.model.eligible, serverNow(), scene.model.loc);
    view.invalidate();
  }, 1000);
  const stopHud = followHeader(nav, view);
  let picker = false;
  /** the target of the scene shown (set once it loaded) */
  let target: SquadTarget | undefined;
  const starter = new BattleStarter<Parameters<SquadTarget["send"]>[1]>(
    nav.session,
    (req, send) => target!.send(nav.session, req, send),
    (change) => nav.session.applyPlayer(change),
    // leaving the battle goes back to where the target's mode shows its progress (the campaign map, the event's tiers)
    (start) => nav.push(nav.battle({ ...start, back: target!.back, ...(target!.mode ? { mode: target!.mode } : {}), ...(target!.campaign ? { campaign: target!.campaign } : {}) })),
  );
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    const asked = dialog.texts();
    window.__arcaneSquad = {
      ...squadTexts(scene.trees[0]!, scene.model.target.view?.paths),
      picker,
      saved: saved.texts(),
      spellList: spellPicker.texts(),
      spellDetails: spellDetails.tree ? spellDetailsTexts(spellDetails.tree) : null,
      dialog: asked && { ...asked, tree: scene.trees.length - 1 },
      stageEffects: stage.world.effectCount,
    };
  };
  // SAVED TEAMS: the popup over the squad select
  const saved = new SavedSquadsPopup(nav.session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    notice: (t) => refuse(nav.session.assets, view, t, "default"),
    squad: () => view.scene!.model.squad,
    allowed: () => {
      const m = view.scene!.model;
      const health = m.target.unitStates ? new Map([...m.target.unitStates].map(([id, st]) => [id, st.alive ? st.health : 0])) : undefined;
      return {
        units: new Set(m.eligible.filter((c) => !isDown(m.target, c.definitionId)).map((c) => c.definitionId)),
        spells: new Set(m.spells.map((s) => s.definitionId)),
        maxUnits: MAX_SQUAD,
        maxSpells: MAX_SPELLS,
        ...(m.target.usedSpells ? { excludedSpells: m.target.usedSpells } : {}),
        ...(health ? { health } : {}),
      };
    },
    look: () => view.scene!.model.look,
    select: (squad) => {
      view.scene!.model.squad = squad;
      changed();
    },
    store: (item) => nav.push((n) => storeScreen(n, { item })),
    log: (e) => nav.log(e),
  });
  // a spell slot's spell list
  /** a squad spell's details (the spell slot's info button) */
  const spellDetails = new SpellDetailsPopup({
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const openSpellDetails = async (spellId: bigint) => {
    const session = nav.session;
    const [gd, player, tree] = await Promise.all([session.gamedata("spell"), session.player(), session.assets.prefab(MINI_DETAILS_VIEW)]);
    const owned = player.spellInventory.find((sp) => sp.definitionId === spellId);
    const d = spellDetails_(gd, session.loc, spellId, Number(owned?.level ?? 0n));
    if (!d) return;
    const icons = await locateIcons(session.assets, [d.icon]);
    applySpellDetails(tree, d, icons);
    const images = await sceneImages(session.assets, [tree]);
    for (const ref of icons.values()) if (!images.has(imageKey(ref))) images.set(imageKey(ref), await session.assets.image(ref.bundle, ref.pathId));
    spellDetails.open(tree, images);
    publish();
  };
  const spellPicker = new SpellPicker(nav.session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
  });
  /** the spell list's rows for the squad now and the slot it opens for */
  const spellEntries = (m: SquadModel, slot: number): SpellListEntry[] => {
    const owned = (id: bigint) => m.ownedSpells?.get(id);
    const members = m.squad.spells.flatMap((id) => owned(id) ?? []);
    const replaced = m.squad.spells[slot];
    return [
      ...m.spells.map((card) => ({
        card,
        eligible: true,
        selected: m.squad.spells.includes(card.definitionId),
        noLongerEligible: !!owned(card.definitionId) && spellNoLongerEligible(m.gd, m.restriction, owned(card.definitionId)!, replaced === undefined ? undefined : owned(replaced), members),
      })),
      ...(m.ineligibleSpells ?? []).map((card) => ({ card, eligible: false, selected: false, noLongerEligible: false })),
    ];
  };
  view.afterDraw = (laid) => {
    saved.measure(laid);
    spellPicker.measure(laid);
    stage.world.resize(view.canvas.width, view.canvas.height);
    const scene = view.scene;
    if (!scene || !stage.ready) return;
    // each slot stands where its marker shows
    const container = slotContainer(scene);
    const at = laid[0]?.find((l) => l.node === container);
    const hid = SquadStage.hideCards(container.children);
    if ((at && placeSlots(container.children, at.matrix, (i) => stage.world.project(i))) || hid) view.draw();
  };
  const changed = () => {
    const scene = view.scene!;
    bindSquadScene(scene, picker);
    syncStage(scene);
    view.draw(); // now: the next tap is hit-tested against the views just bound, not the ones they replaced
    publish();
  };
  let detach: (() => void) | undefined;
  view.run(() => load(nav.session), "the squad", (e) => nav.log(e), (scene) => {
    target = scene.model.target;
    syncStage(scene);
    publish();
    detach = scene.model.target.extras?.attach?.(tapContext([]));
  });

  /** the waiting popup (a start that has one is out) shows */
  const showWaiting = (shown: boolean) => {
    const scene = view.scene;
    if (!scene || !scene.model.target.extras?.waiting) return;
    scene.trees[squadAt(scene).popup]!.root.active = shown;
    view.draw();
  };
  let cancelSent = false;
  /** the extras' SET (the tournament defense) is out */
  let setting = false;
  /** a mode's own step before the start (SquadExtras.beforeStart) is under way */
  let preparing = false;
  /** a mode's question over the squad select (the friendly brawl's UNLEASH) */
  const dialog = new ConfirmDialog(nav.session.assets, nav.session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  // the energy refresh popup: BATTLE with the battle's energy short, or an energy tapped in the header
  const energy = headerEnergy(nav, view, dialog).popup;
  const tapContext = (onSquad: UiNode[], pressedExtra: number | null = null): SquadTapContext => ({
    confirm: (text, button, then, otherwise) => void dialog.ask({ text, button }, then, otherwise).catch((e: unknown) => nav.log(e)),
    alert: (text, then) => void dialog.ask({ text, alert: true }, then, then).catch((e: unknown) => nav.log(e)),
    play: (t) => void view.play(t),
    useCollection: async (units, spells, bolstered = false) => {
      const scene = view.scene;
      if (!scene) return;
      const m = scene.model;
      const c = squadCollection(m.gd, { unitInventory: units, spellInventory: spells }, m.target);
      const icons = await locateIcons(nav.session.assets, collectionIcons(c));
      for (const ref of icons.values()) {
        if (scene.images.has(imageKey(ref))) continue;
        try {
          scene.images.set(imageKey(ref), await nav.session.assets.image(ref.bundle, ref.pathId));
        } catch (e) {
          console.warn("collection icon:", e);
        }
      }
      if (view.scene !== scene) return;
      Object.assign(m, { eligible: c.eligible, units: c.units, spells: c.spells, ineligibleSpells: c.ineligibleSpells, ownedSpells: c.ownedSpells, spellPower: c.spellPower, icons: new Map([...m.icons, ...icons]) });
      changed();
      if (bolstered) {
        // each slot with a unit gets the view's bolster effects (the view's own nodes, copied onto the slot's marker)
        const fields = scene.trees[0]!.root.components.find((x) => x.nodeRefs?.[SQUAD_BOLSTER_FIELDS[0]])?.nodeRefs ?? {};
        const keys = SQUAD_BOLSTER_FIELDS.flatMap((f) => (fields[f] ? [viewNodeEffectKey(m.target.view?.prefab ?? SQUAD_VIEW, fields[f])] : []));
        const slots = m.squad.units.flatMap((u, i) => (u === null || u === undefined ? [] : [i]));
        await stage.bolster(keys, slots).catch((e: unknown) => console.warn("bolster effects:", e));
        publish();
      }
    },
    nav,
    notice: (t) => refuse(nav.session.assets, view, t, "default"),
    refuse: (t) => refuse(nav.session.assets, view, t),
    redraw: () => view.draw(),
    rebind: () => {
      if (view.scene) changed();
    },
    battle: () => void battle(),
    onSquad,
    pressedExtra,
    showImages: async () => {
      const scene = view.scene;
      if (!scene) return;
      await fetchMissingImages(nav.session.assets, scene, scene.trees);
      if (view.scene === scene) view.draw();
    },
  });
  const battle = async () => {
    const m = view.scene!.model;
    // the battle's energy short: its refresh popup (the cost is checked before anything else)
    const cost = m.target.entryCost;
    if (cost && isEnergyItem(m.gd, cost.itemId) && ownedBy(await nav.session.player())(cost.itemId) < cost.count) {
      return void energy.show(cost.itemId).catch((e: unknown) => nav.log(e));
    }
    const refusal = m.target.extras?.battleRefusal?.();
    if (refusal) return refuse(nav.session.assets, view, refusal);
    const problem = squadProblem(m.gd, m.restriction, m.squad, m.units);
    // a squad the restriction does not let in: the dialog says what the restriction asks for
    if (problem === "restriction") return void dialog.ask({ text: restrictionFailText(m.gd, m.restriction, m.loc), alert: true }, () => {}).catch((e: unknown) => nav.log(e));
    if (problem) return refuse(nav.session.assets, view, m.loc.t(PROBLEM_KEYS[problem]));
    const before = m.target.extras?.beforeStart;
    if (before) {
      if (preparing || starter.busy) return;
      preparing = true;
      try {
        if (!(await before(nav.session, m.squad, tapContext([])))) return;
      } catch (e) {
        nav.log(e);
        return;
      } finally {
        preparing = false;
      }
    }
    const set = m.target.extras?.set;
    if (set) {
      if (setting) return;
      setting = true;
      try {
        await set(nav.session, m.squad);
      } catch (e) {
        nav.log(e);
      } finally {
        setting = false;
      }
      return;
    }
    cancelSent = false;
    showWaiting(true);
    try {
      // the original starts a battle under its request scrim; a match search shows its matchmaking view (CANCEL on it) instead
      await starter.start(m.target.request(m.squad), m.target.extras?.waiting ? NO_SCRIM : LIGHT_SCRIM);
    } catch (e) {
      if (e instanceof StartCancelled) {
        if (e.afterDialog) void dialog.ask({ text: e.message, alert: true }, e.afterDialog).catch((err: unknown) => nav.log(err));
        else refuse(nav.session.assets, view, e.message, "default");
      }
      else if (e instanceof RpcFailed && e.code === ResponseCode.CLUB_WAR_NODE_DEFENSE_ALREADY_UNDER_ATTACK) {
        // another member of the club is already attacking this defense
        refuse(nav.session.assets, view, m.loc.t("RPC_ERROR_CLUB_WAR_DEFENSE_ALREADY_UNDER_ATTACK"), "default");
      } else {
        nav.log(e);
      }
    } finally {
      showWaiting(false);
    }
  };

  const scrollSaved = (pixels: number) => {
    if (spellPicker.open ? spellPicker.scrollBy(pixels) : saved.scrollBy(pixels)) view.invalidate();
  };
  view.onPointer({
    drag: (dy) => scrollSaved(-dy),
    wheel: (dy) => scrollSaved(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      if (energy.tap(x, y)) return;
      if (spellDetails.tap(x, y)) return publish();
      if (saved.open) {
        if (!starter.busy) saved.tap((i) => view.hitsIn(i, x, y));
        return;
      }
      if (spellPicker.open) {
        const hit = spellPicker.tap((i) => view.hitsIn(i, x, y));
        if (hit === "outside") return spellPicker.close();
        if (hit === null) return;
        const m = scene.model;
        const did = pickSpell(
          { gd: m.gd, restriction: m.restriction, owned: m.ownedSpells ?? new Map(), ineligible: new Set((m.ineligibleSpells ?? []).map((s) => s.definitionId)), squad: m.squad.spells, slot: spellPicker.slot },
          hit,
        );
        if (did.kind === "refuse") return refuse(nav.session.assets, view, m.loc.t(did.key), "default");
        spellPicker.close();
        if (did.kind === "pick") {
          m.squad.spells = did.spells;
          m.target.extras?.listPicked?.(m.squad);
          changed();
        }
        return;
      }
      const at = squadAt(scene);
      const m = scene.model;
      const waiting = m.target.extras?.waiting;
      if (starter.busy) {
        // while the battle starts nothing else goes (leaving now would let the battle open over another screen), but
        // a waiting popup's cancel calls the start off (once)
        if (waiting && !cancelSent && view.hitsIn(at.popup, x, y).includes(scene.trees[at.popup]!.root.find(waiting.cancel))) {
          cancelSent = true;
          waiting.onCancel(nav.session).catch((e: unknown) => nav.log(e));
        }
        return;
      }
      if (setting || preparing) return;
      const squadTree = scene.trees[at.squad]!;
      const list = scene.trees[at.picker]!;
      const hud = scene.trees[at.hud]!;
      const onHud = view.hitsIn(at.hud, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      if (picker) {
        const on = view.hitsIn(at.picker, x, y);
        const i = list.root.find(CONTENT).children.findIndex((item) => on.includes(item));
        const card = m.eligible[i];
        if (card && isDown(m.target, card.definitionId)) {
          refuse(nav.session.assets, view, m.loc.t("SQUAD_SELECT_UNIT_DEAD_ALERT"));
          return;
        }
        const picked = card && m.units.get(card.definitionId);
        if (picked && !m.squad.units.includes(card.definitionId) && unitNoLongerEligible(m.gd, m.restriction, picked, undefined, m.squad.units.flatMap((id) => m.units.get(id) ?? []))) {
          refuse(nav.session.assets, view, m.loc.t("SQUAD_SELECT_UNIT_NO_LONGER_ELIGIBLE"), "default");
          return;
        }
        if (card) {
          const at = m.squad.units.indexOf(card.definitionId);
          if (at >= 0) m.squad.units.splice(at, 1);
          else if (m.squad.units.length < MAX_SQUAD) m.squad.units.push(card.definitionId);
          if (!m.squad.units.includes(m.squad.leader)) m.squad.leader = m.squad.units[0] ?? 0n;
          if (m.squad.units.length >= MAX_SQUAD) picker = false; // full: back to the squad
          m.target.extras?.listPicked?.(m.squad);
        } else if (tappedOutside(on, list.root.find(SCRIM), ...(m.target.view?.lists?.units.panel ?? PANEL).map((p) => list.root.find(p)))) picker = false;
        return changed();
      }
      const extras = m.target.extras;
      const paths = m.target.view?.paths ?? SQUAD;
      const on = view.hitsIn(at.squad, x, y);
      if (extras?.tap && scene.extras) {
        const onExtras = Array.from({ length: scene.extras }, (_, i) => view.hitsIn(1 + i, x, y));
        const pressed = view.raycastAt(x, y)?.tree;
        const pressedExtra = pressed !== undefined && pressed >= 1 && pressed <= scene.extras ? pressed - 1 : null;
        if (extras.tap(onExtras, tapContext(on, pressedExtra))) return;
      }
      const root = squadTree.root;
      if (on.includes(root.find(paths.battle)) || (paths.setSquad && on.includes(root.find(paths.setSquad)))) return void battle();
      if (on.includes(root.find(paths.saved))) return void saved.show().catch((e: unknown) => nav.log(e));
      if (on.includes(root.find(paths.clear))) {
        m.squad = { units: [], spells: [], leader: 0n };
        return changed();
      }
      const spellSlot = spellSlots(squadTree, paths).find((slot) => on.includes(slot));
      if (spellSlot) {
        const s = spellSlots(squadTree, paths).indexOf(spellSlot);
        // the slot's info button: the spell's details
        if (spellSlot.children.some((c) => c.name.startsWith("Info Button") && c.active && on.includes(c))) {
          const spell = m.squad.spells[s];
          if (spell !== undefined) void openSpellDetails(spell).catch((e: unknown) => nav.log(e));
          return;
        }
        if (s >= (m.spellLimit ?? MAX_SPELLS)) return refuse(nav.session.assets, view, m.loc.t(noSpellKey(m.gd, m.restriction)));
        if (!m.spells.length && !m.ineligibleSpells?.length) return;
        return void spellPicker.show(s, spellEntries(m, s), m.icons, m.target.view?.lists?.spells).catch((e: unknown) => nav.log(e));
      }
      const slot = root.find(paths.units).children.findIndex((sl) => on.includes(sl));
      if (slot < 0) return;
      const unit = m.squad.units[slot];
      // the slot's stats button: that unit's details (no other units to step through), as the game opens them
      const info = root.find(paths.units).children[slot]!.find(SLOT.info);
      if (unit !== undefined && info.active && on.includes(info)) return void nav.push(nav.unit([unit], 0));
      if (unit !== undefined && on.includes(root.find(paths.units).children[slot]!.children.find((c) => c.name === SLOT.card)!)) m.squad.leader = unit;
      else if (slot >= (m.slotLimit ?? MAX_SQUAD)) return refuse(nav.session.assets, view, m.loc.t(noUnitKey(m.gd, m.restriction)));
      else {
        picker = true;
        m.eligible = pickerOrder(m.eligible, m.squad.units);
      }
      changed();
    },
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    keepsContent: true, // the content update does not run on the way into it
    el: view.el,
    dispose() {
      energy.close();
      starter.cancel(); // left some other way (the page closes): a start still under way opens nothing
      detach?.();
      stopStage();
      window.clearInterval(cooldownTicker);
      stage.dispose();
      stopHud();
      view.dispose();
      delete window.__arcaneSquad;
    },
  };
}
