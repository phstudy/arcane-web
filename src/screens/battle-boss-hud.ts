// The boss HUD of raid and club adventure battles (ui_view_battlebosshudview): the battle's boss units (bootstrap
// unit slot type "boss", unless they have no health bar) show at the top of the screen instead of a bar over their
// heads: one boss in the wide widget, two in the left and right widgets (the first two that spawned). Each widget shows
// the boss's name, portrait (blacked out once it died), health / shield / speed bars, status effect icons and its hand:
// a card per ability of the boss (in the abilities' sort order), grey until the boss's last hand charged it. A boss
// stays until the next encounter starts after it died. The raid's important effects strip (battle-mutators.ts) sits
// on this view.
import type { BattleState, BattleUnit, Card, UnitEffect } from "../battle/state";
import type { Loc } from "../content/loc";
import type { BattleLib_Bootstrap_Ability, BattleLib_Bootstrap_Unit } from "../gen/serverproto_pb";
import { setActive, setText, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { bindCardStatus } from "./battle-hud";
import { BuffIcons, type BuffTable } from "./battle-buffs";

export const BOSS_VIEW = "ui_view_battlebosshudview";
/** the bootstrap unit slot type of a boss */
export const BOSS_SLOT = 1;

const O = "Overlay Canvas";
export const BOSS = {
  wide: `${O}/Boss Health Widget Wide`,
  left: `${O}/Boss Health Widget Left`,
  right: `${O}/Boss Health Widget Right`,
} as const;
/** below each widget */
export const BOSS_WIDGET = {
  bar: "HealthBar",
  health: "HealthBar/Health Fills/Health",
  damage: "HealthBar/Health Fills/Damage Indicator",
  heal: "HealthBar/Health Fills/Heal Fill",
  shield: "HealthBar/Shield Fills",
  shieldFill: "HealthBar/Shield Fills/Shield",
  speed: "HealthBar/Speed/Speed Fill",
  portrait: "Character Icon/Char Icon",
  buffs: "Buff Icon Container",
  /** the boss's ability cards */
  cards: "Ability Layout Group",
  card: "BattleAbilityCardWidget",
  cardImage: "AbilityCardWidget/Ability Content Container/Ability Image",
  /** the card's own dimming cover (a battle hand's alone shows it) */
  cardCover: "AbilityCardWidget/Ability Content Container/Scrim",
} as const;
/** the boss name label of each widget (the wide one names it differently) */
export const BOSS_NAME = { wide: "Boss Name/Level Label", left: "Boss Name/Label", right: "Boss Name/Label" } as const;

/** the raid's total health bar */
export const RAID_BAR = {
  root: `${O}/RaidHealthBarWidget`,
  fill: `${O}/RaidHealthBarWidget/Health Fill Mask/Health Fill`,
  segments: `${O}/RaidHealthBarWidget/Health Fill Mask/Segment Container`,
  divider: "Segment Bar",
} as const;

/** What the raid's total health needs: the raid battle's start (bosses per encounter) and the raid's other battles. */
export interface RaidHealthSetup {
  /** the persistent units of each encounter (sequential raids) or of each battle (raids of separate battles) */
  unitsPerEncounter: readonly number[];
  /** this battle's index among the raid's battles */
  battleIndex: number;
  /** the raid's enemies in its other battles (raids of separate battles; empty for sequential raids) */
  others: readonly { battleIndex: number; health: number }[];
}

/**
 * The raid's health left, 0…1: the shown bosses' summed health (the persistent ones) over the persistent units of
 * this encounter. A sequential raid counts the encounters still ahead as full and the ones behind as gone; a raid of
 * separate battles adds the other battles' enemies, each over its own battle's units; both over the number of
 * encounters (battles).
 */
export function raidHealth(bossHealth: number, encounter: number, s: RaidHealthSetup): number {
  const n = s.unitsPerEncounter.length;
  if (!n) return 0;
  if (!s.others.length) {
    const per = s.unitsPerEncounter[encounter] ?? 0;
    return ((per ? bossHealth / per : 0) + n - (encounter + 1)) / n;
  }
  const per = s.unitsPerEncounter[s.battleIndex] ?? 0;
  let sum = per ? bossHealth / per : 0;
  for (const o of s.others) {
    if (o.battleIndex === s.battleIndex) continue;
    const p = s.unitsPerEncounter[o.battleIndex] ?? 0;
    if (p) sum += o.health / p;
  }
  return sum / n;
}

const ALIVE: Rgba = [1, 1, 1, 1];
const DEAD: Rgba = [0, 0, 0, 1];

export interface BossShown {
  unit: number;
  name: string;
  portrait: string;
  health: number;
  shield: number;
  speed: number;
  dead: boolean;
  effects: readonly UnitEffect[];
  /** its ability cards, in order: the icon, and whether its last hand charged it */
  cards: readonly BossCard[];
}

export interface BossCard {
  icon: string;
  charged: boolean;
  /** 1: it cannot be used now (its marks show the stunned mark), 0: it can */
  impairment: number;
}

/** the status effect types that keep a unit from every ability, and the one that leaves it its basic ability alone */
const NO_ABILITIES = new Set([28, 30, 40]);
const BASIC_ONLY = 39;

/** what a unit's status effects let it use: "none", "basic" (its ability 0 only), "all" */
export function abilityUsage(effects: readonly Pick<UnitEffect, "iconType">[]): "none" | "basic" | "all" {
  if (effects.some((e) => NO_ABILITIES.has(e.iconType))) return "none";
  return effects.some((e) => e.iconType === BASIC_ONLY) ? "basic" : "all";
}

/**
 * The boss's cards: one per bootstrap ability sorted by its sort order; a card is charged when the boss player's last
 * hand holds it with its charge at the ability's cost (until a hand holds it, its charge is the ability's initial
 * mana; a cast empties it until the next hand); a card is impaired while the boss's status effects keep it from that
 * ability.
 */
export function bossCards(unit: BattleUnit, abilities: readonly Pick<BattleLib_Bootstrap_Ability, "id" | "icon" | "manaCost" | "initialMana" | "sortOrder">[], hand: readonly Card[] | undefined): BossCard[] {
  const usage = abilityUsage(unit.effects);
  return [...abilities]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((a) => {
      const c = hand?.find((x) => x.sourceId === unit.id && x.abilityId === a.id);
      const impairment = usage === "none" || (usage === "basic" && a.id !== 0) ? 1 : 0;
      return { icon: a.icon, charged: (c?.charge ?? a.initialMana) >= a.manaCost, impairment };
    });
}

/** the boss units' bootstrap data, looked up by the battle screen */
export type BootstrapOf = (u: BattleUnit) => Pick<BattleLib_Bootstrap_Unit, "unitSlotType" | "noHealthBar" | "nameKey" | "icon" | "persistentId" | "abilities"> | undefined;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Which bosses show; keeps the registration order between frames. */
export class BossRoster {
  /** unit id → the encounter it was last seen alive in */
  private readonly registered = new Map<number, number | null>();
  private readonly ids: number[] = [];

  /** the bosses to show, in the order they spawned (the same array while it does not change) */
  update(state: BattleState, of: BootstrapOf): readonly number[] {
    let changed = false;
    for (const [id, enc] of this.registered) {
      const u = state.units.get(id);
      if (u?.alive) this.registered.set(id, state.encounter.current);
      else if (!u || enc !== state.encounter.current) {
        this.registered.delete(id);
        changed = true;
      }
    }
    for (const u of state.units.values()) {
      if (!u.alive || this.registered.has(u.id)) continue;
      const b = of(u);
      if (b && b.unitSlotType === BOSS_SLOT && !b.noHealthBar) {
        this.registered.set(u.id, state.encounter.current);
        changed = true;
      }
    }
    if (changed) this.ids.splice(0, this.ids.length, ...this.registered.keys());
    return this.ids;
  }

  has(unit: number): boolean {
    return this.registered.has(unit);
  }
}

export function bossShown(state: BattleState, ids: readonly number[], of: BootstrapOf, loc: Pick<Loc, "t">): BossShown[] {
  return ids.flatMap((id) => {
    const u = state.units.get(id);
    const b = u && of(u);
    if (!u || !b) return [];
    return [{ unit: id, name: loc.t(b.nameKey), portrait: b.icon, health: clamp01(u.healthPercent), shield: clamp01(u.shieldPercent), speed: clamp01(u.speedBar), dead: !u.alive, effects: u.effects, cards: bossCards(u, b.abilities, state.otherHands.get(u.player)) }];
  });
}

function fill(node: UiNode, v: number): void {
  const img = node.component("Image");
  if (img) img.fillAmount = v;
}

/** The status effect icons of the boss widgets: the view's own icon templates, as many as the widget allows. */
export function bossBuffIcons(view: UiTree, table: BuffTable, loc: Pick<Loc, "t">): BuffIcons {
  const wide = view.root.find(BOSS.wide);
  const max = wide.components.find((c) => c.type === "BattleBossHudWidget")?.numberRefs?._maxBuffIconCount ?? 0;
  return new BuffIcons(view, wide.find(BOSS_WIDGET.bar), table, max, loc);
}

interface Widget {
  root: UiNode;
  name: UiNode;
  health: UiNode;
  damage: UiNode;
  heal: UiNode;
  speed: UiNode;
  shield: UiNode;
  shieldFill: UiNode;
  portrait: UiNode;
  buffs: UiNode;
  effects: readonly UnitEffect[] | null;
  cards: UiNode;
  card: UiNode;
  /** the cards last bound (their key), so a frame that changes nothing makes none */
  cardsKey: string;
}

const blank = (): BossShown => ({ unit: 0, name: "", portrait: "", health: 0, shield: 0, speed: 0, dead: false, effects: [], cards: [] });

/** the grayscale UI material's switch in a graphic's colour (red 0: grey, 1: its own colours) */
const SHADER_GRAY: Rgba = [0, 1, 1, 1];
const SHADER_NON_GRAY: Rgba = [1, 1, 1, 1];

/** The boss HUD view bound from the bosses shown (its nodes looked up once; a frame allocates nothing). */
export class BossHud {
  private readonly wide: Widget;
  private readonly left: Widget;
  private readonly right: Widget;
  /** the first two bosses of a frame, written in place */
  private readonly scratch: [BossShown, BossShown] = [blank(), blank()];
  private readonly raidRoot: UiNode;
  private readonly raidFill: UiNode;
  private readonly segments: UiNode;
  private readonly divider: UiNode;

  constructor(
    readonly tree: UiTree,
    private readonly icons: ReadonlyMap<string, { bundle: string; pathId: bigint }>,
    private readonly buffs: BuffIcons | null,
    /** the raid's total health bar's inputs; absent: the bar stays hidden */
    private readonly raid: RaidHealthSetup | null = null,
  ) {
    this.raidRoot = tree.root.find(RAID_BAR.root);
    this.raidFill = tree.root.find(RAID_BAR.fill);
    this.segments = tree.root.find(RAID_BAR.segments);
    this.divider = this.segments.find(RAID_BAR.divider);
    const n = raid?.unitsPerEncounter.length ?? 0;
    setActive(this.raidRoot, n > 0);
    // a divider between the encounters' segments
    this.segments.children = Array.from({ length: Math.max(0, n - 1) }, (_, i) => {
      const d = this.divider.clone();
      if (d.rect) {
        const x = (i + 1) / n;
        d.rect.anchorMin = { x, y: d.rect.anchorMin.y };
        d.rect.anchorMax = { x, y: d.rect.anchorMax.y };
      }
      return d;
    });
    const widget = (path: string, name: string): Widget => {
      const w = tree.root.find(path);
      const cards = w.find(BOSS_WIDGET.cards);
      const card = cards.find(BOSS_WIDGET.card);
      cards.children = [];
      const c = w.find(BOSS_WIDGET.buffs);
      c.children = c.children.filter((n) => n.name === "More Buffs");
      for (const n of c.children) setActive(n, false);
      return {
        root: w,
        name: w.find(name),
        health: w.find(BOSS_WIDGET.health),
        damage: w.find(BOSS_WIDGET.damage),
        heal: w.find(BOSS_WIDGET.heal),
        speed: w.find(BOSS_WIDGET.speed),
        shield: w.find(BOSS_WIDGET.shield),
        shieldFill: w.find(BOSS_WIDGET.shieldFill),
        portrait: w.find(BOSS_WIDGET.portrait),
        buffs: c,
        effects: null,
        cards,
        card,
        cardsKey: "",
      };
    };
    this.wide = widget(BOSS.wide, BOSS_NAME.wide);
    this.left = widget(BOSS.left, BOSS_NAME.left);
    this.right = widget(BOSS.right, BOSS_NAME.right);
  }

  /** the raid's total health bar's fill while it shows, else null */
  get raidShown(): number | null {
    return this.raidRoot.active ? (this.raidFill.component("Image")?.fillAmount ?? null) : null;
  }

  /** Binds the bosses `ids` names straight from the state; false when there is none to show. */
  applyState(state: BattleState, ids: readonly number[], of: BootstrapOf, loc: Pick<Loc, "t">): boolean {
    let n = 0;
    let health = 0;
    for (const id of ids) {
      const u = state.units.get(id);
      const b = u && of(u);
      if (!u || !b) continue;
      // the raid's total: the persistent bosses of the other side
      if (b.persistentId && u.team !== state.team && u.alive) health += clamp01(u.healthPercent);
      if (n === 2) continue;
      const s = this.scratch[n++]!;
      s.unit = id;
      s.name = loc.t(b.nameKey);
      s.portrait = b.icon;
      s.health = clamp01(u.healthPercent);
      s.shield = clamp01(u.shieldPercent);
      s.speed = clamp01(u.speedBar);
      s.dead = !u.alive;
      s.effects = u.effects;
      s.cards = bossCards(u, b.abilities, state.otherHands.get(u.player));
    }
    if (this.raid) fill(this.raidFill, raidHealth(health, state.encounter.current ?? 0, this.raid));
    return this.show(n === 0 ? null : this.scratch[0], n > 1 ? this.scratch[1] : null, ids.length);
  }

  /** Binds the bosses given; false when there is none. */
  apply(bosses: readonly BossShown[]): boolean {
    return this.show(bosses[0] ?? null, bosses[1] ?? null, bosses.length);
  }

  /** one boss: the wide widget; more: the first two left and right */
  private show(first: BossShown | null, second: BossShown | null, count: number): boolean {
    const one = count === 1;
    this.slot(this.wide, one ? first : null);
    this.slot(this.left, one ? null : first);
    this.slot(this.right, one ? null : second);
    return count > 0 && first !== null;
  }

  private slot(w: Widget, b: BossShown | null): void {
    setActive(w.root, !!b);
    if (!b) return;
    fill(w.health, b.health);
    fill(w.damage, b.health);
    fill(w.heal, b.health);
    fill(w.speed, b.speed);
    setActive(w.shield, b.shield > 0);
    fill(w.shieldFill, b.shield);
    setText(w.name, b.name);
    const ref = this.icons.get(b.portrait);
    const raw = w.portrait.component("RawImage");
    if (raw && ref && raw.texture?.pathId !== ref.pathId) setTexture(w.portrait, ref);
    if (raw) raw.color = b.dead ? DEAD : ALIVE;
    if (this.buffs && w.effects !== b.effects) {
      this.buffs.bind(w.buffs, b.effects);
      w.effects = b.effects;
    }
    const key = `${b.unit}|${b.cards.map((c) => `${c.icon}:${c.charged}:${c.impairment}`).join(",")}`;
    if (key !== w.cardsKey) {
      w.cardsKey = key;
      w.cards.children = b.cards.map((c) => {
        const n = w.card.clone();
        setActive(n, true);
        const img = n.find(BOSS_WIDGET.cardImage);
        setActive(img, setTexture(img, this.icons.get(c.icon)));
        const raw = img.component("RawImage");
        if (raw) raw.color = [...(c.charged ? SHADER_NON_GRAY : SHADER_GRAY)];
        // as a card binds its ability: no scrim, the caster marks by its impairment
        setActive(n.find(BOSS_WIDGET.cardCover), false);
        bindCardStatus(n, c.impairment);
        return n;
      });
    }
  }
}
