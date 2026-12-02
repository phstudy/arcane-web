// The battle's HUD, bound onto the original battle views: health bars over the units (ui_view_battlehealthbarsview's
// bar archetype, one copy per unit, placed at the unit's screen position), the turn order (the next units' portraits),
// the player's hand (the active unit's ability cards with their charge, a spell card with its charge), the auto
// battle / speed / menu buttons with the round and turn limit (each as the mode's rules allow), the auras of both sides
// (each aura the battle announced, as an icon; a mode's own mutator view may leave some out) with the player's running
// battle choices, a crowd-control immune unit's marker on its bar, the battle menu
// (battle-menu.ts) and the flying texts' layer (screens/battle-flying.ts places them). `hudData` reads what to show from the battle state; `BattleHud.apply` writes it into the views, once per
// frame. Paths start below each view's root and were read from the v29 prefabs (the opt-in real render applies them).
import type { AcceptedChoice, BattleAura, BattleState, Card, UnitEffect } from "../battle/state";
import type { Loc } from "../content/loc";
import type { LaidOut } from "../ui/layout";
import { raycast, takesPointer } from "../ui/hit";
import { setActive, setText, textOf, type Rgba, type UiComponent, type UiNode, type UiTree } from "../ui/tree";
import { DEFAULT_EASE, Ease, evaluate } from "../motion/ease";
import { healthColor, HealthBarReact, type HealthColors } from "../battle/health-bar";
import { hide, setTexture, type Hidden } from "./bind";
import { applyMenu, MENU, type MenuData } from "./battle-menu";
import type { BattleRules } from "./battle-rules";
import { BUFF_CONTAINER, BUFF_MORE, BuffIcons, type BuffTable } from "./battle-buffs";

export const HEALTH_VIEW = "ui_view_battlehealthbarsview";
export const TURN_VIEW = "ui_view_battleturnorderview";
export const HAND_VIEW = "ui_view_battleplayerhandview";
export const AUTO_VIEW = "ui_view_battleautobattleview";
export const FLYING_VIEW = "ui_view_battleflyingtextview";

const O = "Overlay Canvas";

export const HEALTH = {
  container: `${O}/Unit Health Bars`,
  archetype: `${O}/Unit Health Bars/HealthBarArchetype`,
} as const;
/** below each health bar */
export const BAR = {
  health: "Bars Container/Health Fills/Health",
  damage: "Bars Container/Health Fills/Damage Indicator",
  heal: "Bars Container/Health Fills/Heal Fill",
  speed: "Bars Container/Speed/Speed Fill",
  shield: "Bars Container/Shield Fills",
  shieldFill: "Bars Container/Shield Fills/Shield",
  /** shown while the unit is immune to crowd control */
  ccImmune: "Bars Container/CC Immune Background",
} as const;
/** the bar's reaction component and its flash colour field */
const DAMAGE_REACT = "BattleHealthBarDamageReactComponent";
const DAMAGE_FLASH_FIELD = "_damageFlashColor";


export const TURN = {
  container: `${O}/Units Root/Units Collapsing Root/Stencil/Turn Order Container`,
  widget: "UnitTurnOrderWidget",
  next: `${O}/Units Root/Units Collapsing Root/Next Label`,
} as const;
/** below each turn order widget */
export const TURN_ITEM = {
  icon: "Tween Root/Button/Char Icon",
  level: "Tween Root/Button/Extra Details Root/Level Label",
  /** the border, in the colour of the unit's side */
  border: "Tween Root/Button/OUTLINE",
  /** the unit's gear tier in its tier's colour (hidden at tier 0) and its stars */
  gearTier: "Tween Root/Button/Extra Details Root/Gear Tier Label",
  stars: "Tween Root/Button/Extra Details Root/Stars Label",
  /** level, gear tier and stars: shown on the acting unit's widget only */
  details: "Tween Root/Button/Extra Details Root",
  /** what the acting unit's widget turns and grows (its widget's tween fields) */
  tweenRoot: "Tween Root",
} as const;
/** the turn-order widget's fields of its acting-unit tween: how long, the turn (degrees about z) and the scale it ends at */
export const TURN_TWEEN = { duration: "_tweenDuration", rotation: "_tweenRotation", scale: "_tweenScale" } as const;
/** the widget of the unit the player's abilities go to (shown while there is one; its button stays as the prefab has it) */
export const TARGET_UNIT = `${O}/Target Unit/UnitTurnOrderWidget`;
/** the turn order view's serialized fields: how many units it shows, the border colours of either side's units */
export const TURN_FIELDS = { max: "_serializedFields.MaxUnitsToShow", friendly: "_serializedFields.FriendlyBorderColor", enemy: "_serializedFields.EnemyBorderColor" } as const;

export const HAND = {
  cards: `${O}/Card Tray/Abilities Layout Group`,
  /** passive cards, drawn from their own card template */
  passives: `${O}/Card Tray/Passive Abilities Layout Group`,
  /** abilities the battle granted: unit cards in their own row */
  granted: `${O}/Card Tray/Battle Granted Abilities Layout`,
  card: "BattleAbilityCardWidget",
  /** the auras on the player's side and on the other side (each list's own widget is the template) */
  playerAuras: `${O}/PlayerAuras`,
  opponentAuras: `${O}/OpponentAuras`,
  aura: "AuraWidget",
  /** a running battle choice's icon (under the list whose widget has one) */
  choice: "BattleChoiceIconWidget",
  /** the battlefield's press area under the cards: a press that lands on it (no view above takes it) is on the field */
  field: `${O}/Full Screen Input Handler`,
  spellTray: `${O}/Spell Tray`,
  spell: `${O}/Spell Tray/Spell Layout Group/Spell Card`,
} as const;
/** The battlefield's press area takes presses once the battle sets the hand view up (its prefab group lets them through). */
export function openFieldPress(hand: UiTree): void {
  for (const c of hand.root.find(HAND.field).components) if (c.kind === "CanvasGroup") delete c.blocksRaycasts;
}

/**
 * Whether a press at canvas pixel (x, y) is on the battlefield (`trees` drawn as `laid`, one list per tree): it lands on
 * the hand view's full-screen press area, which lies under every other view that takes the pointer (the auto buttons,
 * the turn order, a boss panel each keep the presses on their graphics), and not on a card above it in the hand view.
 */
export function onBattlefield(trees: readonly UiTree[], laid: readonly (readonly LaidOut[])[], hand: UiTree, x: number, y: number): boolean {
  let handAt = -1;
  for (let i = Math.min(trees.length, laid.length) - 1; i >= 0; i--) {
    const t = trees[i]!;
    if (t === hand) handAt = i;
    else if (takesPointer(t.root) && raycast(laid[i]!, x, y).length) return false;
  }
  return handAt >= 0 && raycast(laid[handAt]!, x, y).includes(hand.root.find(HAND.field));
}

/** below each ability card */
export const CARD = {
  image: "AbilityCardWidget/Ability Content Container/Ability Image",
  scrim: "AbilityCardWidget/Ability Content Container/Scrim",
  pips: "AbilityCardWidget/Ability Content Container/Charge Root",
  pipBg: "AbilityCardWidget/Ability Content Container/Pip Bg",
  /** shown on the card being aimed: tapping it again cancels */
  cancel: "Cancel Root",
  /** the card's caster marks: the container shows while either shows */
  status: "Unit Status Container",
  stunned: "Unit Status Container/Stunned Icon",
  busy: "Unit Status Container/Busy Icon",
  /** the ability's special mark (its bootstrap special icon path; none: hidden) */
  special: "AbilityCardWidget/Ability Content Container/Special Image",
  buffs: "Buff Status Container",
} as const;
/** the card's stat change marks below its buff status container, by the card's buff status flag */
export const CARD_BUFF: readonly (readonly [flag: number, name: string])[] = [
  [1, "Crit Chance Up"],
  [2, "Crit Chance Down"],
  [4, "Crit Power Up"],
  [8, "Crit Power Down"],
  [16, "Offense Up"],
  [32, "Offense Down"],
  [64, "Tactics"],
];
/** below the spell card */
export const SPELL = {
  image: "AbilityCardWidget/Ability Content Container/Ability Image",
  scrim: "AbilityCardWidget/Ability Content Container/Scrim",
  cancel: "AbilityCardWidget/Cancel Root",
  charge: "Spell Charge/Spell Charge Fill",
  /** the card's widget, whose canvas group fades it */
  widget: "AbilityCardWidget",
  buffs: "AbilityCardWidget/Buff Status Container",
} as const;

export const AUTO = {
  turnLimit: `${O}/Turn Limit Container`,
  turnLimitLabel: `${O}/Turn Limit Container/Turn Limit Label`,
  badConnection: `${O}/Bad Connection Canvas`,
  round: `${O}/Button Container/Round Container/Round Label`,
  speed: `${O}/Button Container/Speed Button`,
  speedLabel: `${O}/Button Container/Speed Button/Speed`,
  toggle: `${O}/Button Container/Play Toggle`,
  on: `${O}/Button Container/Play Toggle/BG/On Icon`,
  off: `${O}/Button Container/Play Toggle/BG/Off Icon`,
  autoLabel: `${O}/Button Container/Play Toggle/BG/Auto Label`,
  menu: `${O}/Button Container/Menu Button`,
  catchUp: `${O}/Battle Catchup Indicator`,
  catchUpLabel: `${O}/Battle Catchup Indicator/Label`,
} as const;
export const AUTO_HIDDEN: readonly Hidden[] = [{ path: `${O}/Button Container/ChatPreviewIconWidget`, why: "club chat is not wired" }];

/** the flying numbers' container */
export const FLYING_PARENT = O;
export const FLYING = {
  template: `${O}/FlyingText`,
  group: "Tween Root",
  label: "Tween Root/Label",
  header: "Tween Root/Label/Header Label",
} as const;

/** a canvas pixel position (y down) */
export interface At {
  x: number;
  y: number;
}

export interface HudBar {
  unit: number;
  /** the unit's status effects (the state's array: a new one only when they change) */
  effects: readonly UnitEffect[];
  health: number;
  shield: number;
  speed: number;
  ccImmune: boolean;
  at: At;
}

/** a unit as a turn order widget shows it */
export interface HudTurnUnit {
  unit: number;
  portrait: string;
  level: number;
  gearTier: number;
  stars: number;
  /** its gear tier's colour, null: unknown or tier 0 */
  gearColor: Rgba | null;
  /** on the player's side (the friendly border), else the enemy border */
  friendly: boolean;
}

export interface HudCard {
  card: Card;
  /** gamedata icon of the ability ("<bundle>/<asset>") */
  icon: string;
  /** its special mark's icon (the bootstrap ability's special icon path; empty: none) */
  specialIcon?: string;
  aimed: boolean;
}

/** An aura's icon as the hand shows it; `at` is its place in the state's auras (the tooltip finds it by that). */
export interface HudAura {
  at: number;
  icon: string;
}

export interface HudData {
  bars: HudBar[];
  /** the units in turn order, the acting one first (the view shows as many as its prefab says) */
  turnOrder: HudTurnUnit[];
  /** the unit the player's abilities go to, null: none */
  target: HudTurnUnit | null;
  cards: HudCard[];
  spell: { card: Card; icon: string; charge: number; max: number; aimed: boolean } | null;
  /** the auras on the player's side and on the other side */
  auras: { mine: HudAura[]; theirs: HudAura[] };
  /** the battle choices running (their icons) */
  choices: string[];
  auto: boolean;
  speed: number;
  round: { current: number; total: number };
  turnsLeft: number | null;
  reconnecting: boolean;
  /** the catch-up after the app was away runs (its indicator shows) */
  catchingUp: boolean;
  /** the open menu's data; null while it is closed */
  menu: MenuData | null;
  rules: Pick<BattleRules, "showRounds" | "speedToggle" | "allowMenu">;
}

/** What the HUD needs from outside the state: the scene's unit positions and the units' looks. */
export interface HudLook {
  /** where a unit's health bar goes (canvas pixels), null while it is off screen */
  barAt(unit: number): At | null;
  portrait(unit: number): string;
  level(unit: number): number;
  /** the unit's gear tier and stars (its bootstrap's gear tier and rarity), and a gear tier's colour (null: unknown) */
  details?(unit: number): { gearTier: number; stars: number };
  gearTierColor?(tier: number): Rgba | null;
  abilityIcon(card: Card): string;
  /** the ability's special mark icon (empty: none) */
  specialIcon?(card: Card): string;
  encounters: number;
  /** a unit shows no bar over its head (a boss the boss HUD shows) */
  noBar?(unit: number): boolean;
  /** an aura's gamedata icon; absent: auras show no icon */
  auraIcon?(aura: BattleAura): string;
  /** auras the hand leaves out (a mode's mutator view shows them) */
  hiddenAuras?: ReadonlySet<bigint>;
}

export function hudData(
  state: BattleState,
  look: HudLook,
  ui: {
    auto: boolean;
    speed: number;
    reconnecting: boolean;
    catchingUp: boolean;
    menu: MenuData | null;
    rules: Pick<BattleRules, "showRounds" | "speedToggle" | "allowMenu">;
    aimed: Card | null;
    handShown: boolean;
    /** the unit the player's abilities go to */
    target?: number | null;
  },
): HudData {
  const bars: HudBar[] = [];
  for (const u of state.units.values()) {
    if (!u.alive || !u.visible || look.noBar?.(u.id)) continue;
    const at = look.barAt(u.id);
    if (at) bars.push({ unit: u.id, effects: u.effects, health: clamp01(u.healthPercent), shield: clamp01(u.shieldPercent), speed: clamp01(u.speedBar), ccImmune: u.ccImmune, at });
  }
  const same = (a: Card, b: Card | null) => !!b && a.sourceType === b.sourceType && a.sourceId === b.sourceId && a.abilityId === b.abilityId;
  const spellCard = state.spells[0];
  const alive = state.turnOrder.filter((id) => state.units.get(id)?.alive);
  const turnUnit = (id: number): HudTurnUnit => {
    const d = look.details?.(id) ?? { gearTier: 0, stars: 0 };
    const friendly = state.units.get(id)?.team === state.team;
    return { unit: id, portrait: look.portrait(id), level: look.level(id), ...d, gearColor: d.gearTier ? (look.gearTierColor?.(d.gearTier) ?? null) : null, friendly };
  };
  return {
    bars,
    turnOrder: alive.map(turnUnit),
    target: ui.target !== undefined && ui.target !== null && state.units.has(ui.target) ? turnUnit(ui.target) : null,
    // the hand shows only while the player may cast (their unit's turn, no auto battle, not busy); the spell tray comes
    // and goes by itself (battle-hud-opening.ts: up once the spell is charged, down with the hand)
    cards: !ui.handShown || state.ended || state.activeUnit === null ? [] : state.hand.map((card) => ({ card, icon: look.abilityIcon(card), specialIcon: look.specialIcon?.(card) ?? "", aimed: same(card, ui.aimed) })),
    spell: spellCard ? { card: spellCard, icon: look.abilityIcon(spellCard), charge: state.spellCharge.current, max: state.spellCharge.max, aimed: same(spellCard, ui.aimed) } : null,
    auras: auraSides(state, look),
    choices: state.choices.map((c: AcceptedChoice) => c.icon),
    auto: ui.auto,
    speed: ui.speed,
    round: { current: Math.min(state.encounter.started.length, look.encounters) || 1, total: Math.max(look.encounters, 1) },
    turnsLeft: state.turnsLeft,
    reconnecting: ui.reconnecting,
    catchingUp: ui.catchingUp,
    menu: ui.menu,
    rules: ui.rules,
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The auras each side shows: an aura is the player's when its player is on the player's team. */
export function auraSides(state: BattleState, look: Pick<HudLook, "auraIcon" | "hiddenAuras">): HudData["auras"] {
  const mine: HudAura[] = [];
  const theirs: HudAura[] = [];
  const teamOf = new Map(state.init.bootstrap?.players.map((p) => [p.playerId, p.teamId]) ?? []);
  state.auras.forEach((a, at) => {
    if (look.hiddenAuras?.has(a.auraId)) return;
    const shown = { at, icon: look.auraIcon?.(a) ?? "" };
    if ((teamOf.get(a.player) ?? (a.player === state.playerId ? state.team : -1)) === state.team) mine.push(shown);
    else theirs.push(shown);
  });
  return { mine, theirs };
}

/** Where canvas pixel `at` falls for a centre-anchored child of `container`: its anchored position (container units,
 *  y up from the container's centre); null when the container was not laid out. */
export type Place = (container: UiNode, at: At) => { x: number; y: number } | null;

/** Place from the last layout: the container's rect space through the inverse of its screen matrix. */
export function placeFrom(laid: readonly (readonly LaidOut[])[]): Place {
  return (container, at) => {
    for (const tree of laid)
      for (const l of tree) {
        if (l.node !== container) continue;
        const [a, b, c, d, e, f] = l.matrix;
        const det = a * d - b * c;
        if (!det) return null;
        const px = at.x - e;
        const py = at.y - f;
        const lx = (d * px - c * py) / det;
        const ly = (-b * px + a * py) / det;
        return { x: lx - l.size.w / 2, y: l.size.h / 2 - ly };
      }
    return null;
  };
}

function findComponent(root: UiNode, type: string): UiComponent | undefined {
  const own = root.components.find((c) => c.type === type);
  if (own) return own;
  for (const c of root.children) {
    const found = findComponent(c, type);
    if (found) return found;
  }
  return undefined;
}

function setFill(node: UiNode, v: number): void {
  const img = node.component("Image");
  if (img) img.fillAmount = v;
}

export interface HudTrees {
  health: UiTree;
  turn: UiTree;
  hand: UiTree;
  auto: UiTree;
  menu: UiTree;
  flying: UiTree;
}

/** The battle HUD's views with their templates taken out; `apply` binds a frame's data. */
export class BattleHud {
  private readonly bar: UiNode;
  private readonly turnWidget: UiNode;
  /** the turn-order widgets made so far, reused by position (a frame clones none) */
  private readonly turnWidgets: UiNode[] = [];
  private readonly card: UiNode;
  private readonly passiveCard: UiNode;
  /** the aura lists' widgets (each list's own) and the running choice's icon (null: the list has none) */
  private readonly auraWidget: { mine: UiNode; theirs: UiNode };
  private readonly choiceWidget: UiNode | null;
  /** the choices' icons go to the player's list (the list whose widget has one), else to the other side's */
  private readonly choicesOnMine: boolean;
  /** the hand's card nodes of the last apply, in the hand's order (each in its row) */
  private handNodes: UiNode[] = [];
  /** the card nodes made so far (an ability card's, a passive's), reused by position: a card stays the same node from
   * frame to frame, so what follows it (a guide's pointer) finds it where the last frame drew it */
  private readonly cardPool = { card: [] as UiNode[], passive: [] as UiNode[] };
  /** the flying text widget (screens/battle-flying.ts places its copies) */
  readonly flyingTemplate: UiNode;
  private readonly bars = new Map<number, UiNode>();
  /** the effects each bar's icons show */
  private readonly barEffects = new Map<number, readonly UnitEffect[]>();
  private readonly buffIcons: BuffIcons | null;
  /** each bar's reaction to its unit's health changes (drain, heal fill, flash), on the real clock */
  private readonly reacts = new Map<number, { react: HealthBarReact; shown: number }>();
  /** the bar's damage flash colour (its prefab's) */
  private readonly flashColor: Rgba | null;
  /** how many units the turn order shows, and its border colours (the view's serialized fields) */
  private readonly turnShown: number;
  private readonly borders: { friendly: Rgba | null; enemy: Rgba | null };
  private readonly targetWidget: UiNode;
  /** the acting unit's widget tween (the widget's fields): it turns and grows over `duration` of real time */
  private readonly turnTween: { duration: number; rotation: number; scale: number };
  /** the acting unit of the last apply and how far its widget's tween has run (seconds) */
  private current: { unit: number; t: number } | null = null;

  constructor(
    readonly trees: HudTrees,
    private readonly loc: Loc,
    /** image refs of gamedata icons (portraits, ability icons) located so far */
    private readonly icons: ReadonlyMap<string, { bundle: string; pathId: bigint }>,
    /** the status effect icons' table and how many show over a bar; absent: no icons */
    buffs?: { table: BuffTable; max: number },
    /** the gamedata's health colours; absent: the bar keeps its prefab colour */
    private readonly colors: HealthColors | null = null,
  ) {
    const h = trees.health.root;
    this.bar = h.find(HEALTH.archetype);
    this.flashColor = findComponent(this.bar, DAMAGE_REACT)?.colorRefs?.[DAMAGE_FLASH_FIELD] ?? null;
    this.buffIcons = buffs ? new BuffIcons(trees.health, this.bar, buffs.table, buffs.max, loc) : null;
    const buffContainer = this.bar.find(BUFF_CONTAINER);
    if (this.buffIcons) buffContainer.children = buffContainer.children.filter((c) => c.name === BUFF_MORE);
    else setActive(buffContainer, false);
    h.find(HEALTH.container).children = [];

    const t = trees.turn.root;
    this.turnWidget = t.find(TURN.container).find(TURN.widget);
    t.find(TURN.container).children = [];
    const fields = t.components.find((c) => c.numberRefs?.[TURN_FIELDS.max] !== undefined || c.colorRefs?.[TURN_FIELDS.friendly] !== undefined);
    // a view without the field shows none, as the view's own minimum with its default would
    this.turnShown = fields?.numberRefs?.[TURN_FIELDS.max] ?? 0;
    this.borders = { friendly: fields?.colorRefs?.[TURN_FIELDS.friendly] ?? null, enemy: fields?.colorRefs?.[TURN_FIELDS.enemy] ?? null };
    const tw = this.turnWidget.components.find((c) => c.numberRefs?.[TURN_TWEEN.scale] !== undefined)?.numberRefs;
    this.turnTween = { duration: tw?.[TURN_TWEEN.duration] ?? 0, rotation: tw?.[TURN_TWEEN.rotation] ?? 0, scale: tw?.[TURN_TWEEN.scale] ?? 1 };
    this.targetWidget = t.find(TARGET_UNIT);
    setActive(this.targetWidget, false);
    setText(t.find(TURN.next), loc.t("BATTLE_NEXT_CARD"));

    const hand = trees.hand.root;
    openFieldPress(trees.hand);
    this.card = hand.find(HAND.cards).find(HAND.card);
    hand.find(HAND.cards).children = [];
    this.passiveCard = hand.find(HAND.passives).find(HAND.card);
    hand.find(HAND.passives).children = [];
    hand.find(HAND.granted).children = [];
    const mine = hand.find(HAND.playerAuras);
    const theirs = hand.find(HAND.opponentAuras);
    this.auraWidget = { mine: mine.find(HAND.aura), theirs: theirs.find(HAND.aura) };
    const theirChoice = theirs.children.find((c) => c.name === HAND.choice);
    this.choiceWidget = theirChoice ?? mine.children.find((c) => c.name === HAND.choice) ?? null;
    this.choicesOnMine = !theirChoice && !!this.choiceWidget;
    mine.children = [];
    theirs.children = [];

    const a = trees.auto.root;
    hide(a, AUTO_HIDDEN);
    setText(a.find(AUTO.autoLabel), loc.t("BATTLE_AUTOBATTLE_TITLE"));
    setText(a.find(AUTO.catchUpLabel), loc.t("BATTLE_CATCHUP"));

    const m = trees.menu.root;
    setText(m.find(MENU.title), loc.t("SETTINGS_HEADER"));
    setText(m.find(MENU.forfeitText), loc.t("BATTLE_MENU_QUIT"));
    setText(m.find(MENU.resumeText), loc.t("BATTLE_MENU_RESUME"));

    const f = trees.flying.root;
    this.flyingTemplate = f.find(FLYING.template);
    f.find(FLYING_PARENT).children = [];
  }

  /**
   * the trees drawn this frame, back to front: the bars and numbers, the players of a battle against another player,
   * the turn order, the hand and the buttons, what shows over them (alert, tooltip), then the menu while it is open
   */
  shown(data: HudData, layers: { players?: UiTree | undefined; boss?: UiTree | undefined; emotes?: UiTree | undefined; over?: readonly UiTree[]; hand?: boolean } = {}): UiTree[] {
    const t = this.trees;
    return [t.health, t.flying, ...(layers.boss ? [layers.boss] : []), ...(layers.players ? [layers.players] : []), t.turn, ...(layers.hand === false ? [] : [t.hand]), t.auto, ...(layers.emotes ? [layers.emotes] : []), ...(layers.over ?? []), ...(data.menu ? [t.menu] : [])];
  }

  /** Lets `dt` seconds of real time pass for the bars' reactions (drain, heal fill, flash). */
  tick(dt: number): void {
    for (const r of this.reacts.values()) r.react.tick(dt);
    if (this.current && this.current.t < this.turnTween.duration) {
      this.current.t = Math.min(this.turnTween.duration, this.current.t + dt);
      const w = this.turnWidgets[0];
      if (w) this.poseCurrent(w.find(TURN_ITEM.tweenRoot), this.current.t);
    }
  }

  /** the acting unit's widget `t` seconds into its tween: turned (default ease) and grown (out-back) from rest */
  private poseCurrent(root: UiNode, t: number): void {
    const { duration, rotation, scale } = this.turnTween;
    const turn = duration > 0 ? evaluate(DEFAULT_EASE, t, duration) : 1;
    const grow = duration > 0 ? evaluate(Ease.OutBack, t, duration) : 1;
    root.rotZ = rotation * turn;
    const k = 1 + (scale - 1) * grow;
    root.scale = { x: k, y: k };
  }

  /** the hand's card nodes of the last apply in the hand's order (a passive or granted card in its own row) */
  cardNodes(): readonly UiNode[] {
    return this.handNodes;
  }

  /** the aura widget nodes of the last apply with their place in the state's auras, for presses on them */
  auraNodes(data: HudData): { node: UiNode; at: number }[] {
    const hand = this.trees.hand.root;
    const pick = (path: string, auras: readonly HudAura[]) => hand.find(path).children.slice(0, auras.length).map((node, i) => ({ node, at: auras[i]!.at }));
    return [...pick(HAND.playerAuras, data.auras.mine), ...pick(HAND.opponentAuras, data.auras.theirs)];
  }

  /** the running battle choices' icon widgets of the last apply (`at`: the choice's place in the state's choices) */
  choiceNodes(data: HudData): { node: UiNode; at: number }[] {
    if (!this.choiceWidget || !data.choices.length) return [];
    const mine = this.choicesOnMine;
    const list = this.trees.hand.root.find(mine ? HAND.playerAuras : HAND.opponentAuras).children;
    const from = mine ? data.auras.mine.length : data.auras.theirs.length;
    return list.slice(from, from + data.choices.length).map((node, i) => ({ node, at: i }));
  }

  /** the health bar node of a unit (its last apply), for tests and hit testing */
  barOf(unit: number): UiNode | undefined {
    return this.bars.get(unit);
  }

  /** Binds a frame; `place` puts screen positions into the bars' and numbers' containers (the last layout). */
  apply(data: HudData, place: Place): void {
    const t = this.trees;
    const barsIn = t.health.root.find(HEALTH.container);
    // health bars: one copy per shown unit, kept between frames
    const shown = new Set(data.bars.map((b) => b.unit));
    for (const id of this.bars.keys())
      if (!shown.has(id)) {
        this.bars.delete(id);
        this.barEffects.delete(id);
        this.reacts.delete(id);
      }
    barsIn.children = data.bars.flatMap((b) => {
      const pos = place(barsIn, b.at);
      if (!pos) return [];
      let node = this.bars.get(b.unit);
      if (!node) {
        node = this.bar.clone();
        this.bars.set(b.unit, node);
      }
      if (node.rect) node.rect.anchoredPosition = pos;
      if (this.buffIcons && this.barEffects.get(b.unit) !== b.effects) {
        this.buffIcons.bind(node.find(BUFF_CONTAINER), b.effects);
        this.barEffects.set(b.unit, b.effects);
      }
      let r = this.reacts.get(b.unit);
      if (!r) {
        r = { react: new HealthBarReact(), shown: b.health };
        r.react.set(b.health, true);
        this.reacts.set(b.unit, r);
      } else if (r.shown !== b.health) {
        r.react.set(b.health);
        r.shown = b.health;
      }
      const react = r.react;
      const health = node.find(BAR.health);
      setFill(health, react.health);
      const img = health.component("Image");
      const color = react.flashing && this.flashColor ? this.flashColor : this.colors ? healthColor(this.colors, react.health) : null;
      if (img && color) img.color = [color[0], color[1], color[2], color[3]];
      setFill(node.find(BAR.damage), react.drain);
      const heal = node.find(BAR.heal);
      setActive(heal, react.healShown);
      setFill(heal, react.healTo);
      setFill(node.find(BAR.speed), b.speed);
      setActive(node.find(BAR.shield), b.shield > 0);
      setFill(node.find(BAR.shieldFill), b.shield);
      setActive(node.find(BAR.ccImmune), b.ccImmune);
      return node;
    });

    const shownTurns = data.turnOrder.slice(0, this.turnShown);
    const acting = shownTurns[0]?.unit ?? null;
    // a new acting unit plays its widget's tween from rest; the same one keeps where its tween is
    if (acting === null) this.current = null;
    else if (this.current?.unit !== acting) this.current = { unit: acting, t: 0 };
    // each later unit goes before the ones placed: the acting unit ends up last (by the NEXT label, the next unit
    // before it)
    t.turn.root.find(TURN.container).children = shownTurns.map((u, i) => {
      let w = this.turnWidgets[i];
      if (!w) {
        w = this.turnWidget.clone();
        this.turnWidgets.push(w);
      }
      this.bindTurnWidget(w, u);
      setActive(w.find(TURN_ITEM.details), i === 0);
      const root = w.find(TURN_ITEM.tweenRoot);
      if (i === 0) this.poseCurrent(root, this.current!.t);
      else {
        root.rotZ = 0;
        root.scale = { x: 1, y: 1 };
      }
      return w;
    }).reverse();
    setActive(this.targetWidget, data.target !== null);
    if (data.target) {
      this.bindTurnWidget(this.targetWidget, data.target);
      setActive(this.targetWidget.find(TURN_ITEM.details), true);
    }

    const hand = t.hand.root;
    const rows = { main: [] as UiNode[], passive: [] as UiNode[], granted: [] as UiNode[] };
    const used = { card: 0, passive: 0 };
    this.handNodes = data.cards.map((c) => {
      const kind = c.card.passive ? "passive" : "card";
      const pool = this.cardPool[kind];
      const i = used[kind]++;
      const w = (pool[i] ??= (c.card.passive ? this.passiveCard : this.card).clone());
      rows[c.card.passive ? "passive" : c.card.granted ? "granted" : "main"].push(w);
      setActive(w, true);
      bindCardFace(w, CARD, c.card, c.icon, c.aimed, this.icons);
      const special = w.find(CARD.special);
      setActive(special, !!c.specialIcon && setTexture(special, this.icons.get(c.specialIcon)));
      const pips = w.find(CARD.pips);
      const need = c.card.cost;
      setActive(w.find(CARD.pipBg), need > 0);
      pips.children.forEach((pip, i) => {
        setActive(pip, i < need);
        const img = pip.component("Image");
        if (img) img.color = [img.color[0], img.color[1], img.color[2], i < c.card.charge ? 1 : 0.3];
      });
      return w;
    });
    hand.find(HAND.cards).children = rows.main;
    hand.find(HAND.passives).children = rows.passive;
    hand.find(HAND.granted).children = rows.granted;
    const auraNodes = (template: UiNode, auras: readonly HudAura[]) =>
      auras.map((a) => {
        const w = template.clone();
        setActive(w, true);
        setTexture(w, this.icons.get(a.icon));
        return w;
      });
    const choices = this.choiceWidget
      ? data.choices.map((icon) => {
          const w = this.choiceWidget!.clone();
          setActive(w, true);
          setTexture(w, this.icons.get(icon));
          return w;
        })
      : [];
    const choicesOnMine = this.choicesOnMine;
    hand.find(HAND.playerAuras).children = [...auraNodes(this.auraWidget.mine, data.auras.mine), ...(choicesOnMine ? choices : [])];
    hand.find(HAND.opponentAuras).children = [...auraNodes(this.auraWidget.theirs, data.auras.theirs), ...(choicesOnMine ? [] : choices)];
    const spellTray = hand.find(HAND.spellTray);
    setActive(spellTray, !!data.spell);
    if (data.spell) {
      const s = hand.find(HAND.spell);
      bindCardFace(s, SPELL, data.spell.card, data.spell.icon, data.spell.aimed, this.icons);
      setFill(s.find(SPELL.charge), data.spell.card.cost > 0 ? clamp01(data.spell.charge / data.spell.card.cost) : 1);
      // a spell short of charge fades its whole card to the widget's not-enough-mana alpha
      const group = s.find(SPELL.widget).component("CanvasGroup");
      const low = s.components.find((c) => c.numberRefs?._notEnoughManaAlpha !== undefined)?.numberRefs?._notEnoughManaAlpha;
      if (group) group.alpha = low !== undefined && data.spell.card.charge < data.spell.card.cost ? low : 1;
    }

    const a = t.auto.root;
    setActive(a.find(AUTO.on), data.auto);
    setActive(a.find(AUTO.off), !data.auto);
    setText(a.find(AUTO.speedLabel), this.loc.t("BATTLE_AUTOBATTLE_ENABLED", data.speed));
    setText(a.find(AUTO.round), `${data.round.current} / ${data.round.total}`);
    setActive(a.find(AUTO.turnLimit), data.turnsLeft !== null);
    if (data.turnsLeft !== null) setText(a.find(AUTO.turnLimitLabel), String(data.turnsLeft));
    setActive(a.find(AUTO.round), data.rules.showRounds);
    setActive(a.find(AUTO.speed), data.rules.speedToggle);
    setActive(a.find(AUTO.menu), data.rules.allowMenu);
    if (data.menu) applyMenu(t.menu, data.menu, this.loc);
    setActive(a.find(AUTO.badConnection), data.reconnecting);
    setActive(a.find(AUTO.catchUp), data.catchingUp);

  }

  /** a turn order widget showing `u`: portrait, its side's border, level, gear tier (in its colour; none at 0), stars */
  private bindTurnWidget(w: UiNode, u: HudTurnUnit): void {
    setActive(w, true);
    const icon = w.find(TURN_ITEM.icon);
    setActive(icon, setTexture(icon, this.icons.get(u.portrait)));
    const border = w.find(TURN_ITEM.border).component("Image");
    const side = u.friendly ? this.borders.friendly : this.borders.enemy;
    if (border && side) border.color = [...side];
    setText(w.find(TURN_ITEM.level), this.loc.t("BATTLE_UNIT_CARD_LEVEL_ABBREVIATED_FORMAT", u.level));
    const gear = w.find(TURN_ITEM.gearTier);
    setActive(gear, u.gearTier !== 0);
    if (u.gearTier !== 0) {
      setText(gear, String(u.gearTier));
      const text = gear.component("Text");
      if (text && u.gearColor) text.color = [...u.gearColor];
    }
    setText(w.find(TURN_ITEM.stars), String(u.stars));
  }
}

/**
 * A card's caster marks, as a card binds its ability: the stunned mark while the ability is silenced (impairment 1),
 * the busy mark while its caster is busy, their container while the card is impaired or busy.
 */
export function bindCardStatus(w: UiNode, impairment: number, busy = false): void {
  const status = w.children.find((c) => c.name === CARD.status);
  if (!status) return;
  setActive(status, busy || impairment !== 0);
  const mark = (path: string) => status.children.find((c) => c.name === path.slice(CARD.status.length + 1));
  const b = mark(CARD.busy);
  const st = mark(CARD.stunned);
  if (b) setActive(b, busy);
  if (st) setActive(st, !busy && impairment === 1);
}

function bindCardFace(w: UiNode, paths: { image: string; scrim: string; cancel: string; buffs: string }, card: Card, icon: string, aimed: boolean, icons: ReadonlyMap<string, { bundle: string; pathId: bigint }>): void {
  const img = w.find(paths.image);
  setActive(img, setTexture(img, icons.get(icon)));
  // the ability image draws with the grayscale UI material, whose vertex colour's red is the saturation: grey while the
  // card lacks charge; the scrim covers a card that cannot be cast (its caster impaired)
  const raw = img.component("RawImage");
  if (raw) raw.color = [...(card.charge < card.cost ? SHADER_GRAY : SHADER_NON_GRAY)];
  setActive(w.find(paths.scrim), card.impairment !== 0);
  setActive(w.find(paths.cancel), aimed);
  if (paths === CARD) bindCardStatus(w, card.impairment);
  bindCardBuffs(w.find(paths.buffs), card.buffStatus ?? 0);
}

/** A card's stat change marks: each shows while its flag is in the card's buff status. */
export function bindCardBuffs(container: UiNode, status: number): void {
  for (const [flag, name] of CARD_BUFF) {
    const mark = container.children.find((c) => c.name === name);
    if (mark) setActive(mark, (status & flag) !== 0);
  }
}

/** the grayscale UI material's switch in a graphic's colour (red 0: grey, 1: its own colours) */
const SHADER_GRAY: Rgba = [0, 1, 1, 1];
const SHADER_NON_GRAY: Rgba = [1, 1, 1, 1];

/** What the HUD shows, read back from the views (tests and the end-to-end hook). */
export function hudTexts(trees: HudTrees): { bars: number; ccImmune: number; turnOrder: string[]; cards: number; passives: number; granted: number; auras: { mine: number; theirs: number }; ready: boolean[]; auto: boolean; reconnecting: boolean; catchingUp: boolean; speed: string; round: string; flying: string[] } {
  const hand = trees.hand.root.find(HAND.cards).children;
  const bars = trees.health.root.find(HEALTH.container).children;
  return {
    bars: bars.length,
    ccImmune: bars.filter((b) => b.find(BAR.ccImmune).active).length,
    passives: trees.hand.root.find(HAND.passives).children.length,
    granted: trees.hand.root.find(HAND.granted).children.length,
    auras: { mine: trees.hand.root.find(HAND.playerAuras).children.length, theirs: trees.hand.root.find(HAND.opponentAuras).children.length },
    // in turn order, the acting unit first (the container draws it last)
    turnOrder: trees.turn.root.find(TURN.container).children.map((w) => textOf(w.find(TURN_ITEM.level))).reverse(),
    cards: hand.length,
    ready: hand.map((w) => !w.find(CARD.scrim).active && w.find(CARD.image).component("RawImage")?.color[0] !== 0),
    auto: trees.auto.root.find(AUTO.on).active,
    reconnecting: trees.auto.root.find(AUTO.badConnection).active,
    catchingUp: trees.auto.root.find(AUTO.catchUp).active,
    speed: textOf(trees.auto.root.find(AUTO.speedLabel)),
    round: textOf(trees.auto.root.find(AUTO.round)),
    flying: trees.flying.root.find(FLYING_PARENT).children.map((w) => textOf(w.find(FLYING.label))),
  };
}
