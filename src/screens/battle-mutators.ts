// The battle's important mutators: a strip of icons over the battle naming the rules that matter. A raid battle's boss
// HUD shows the raid's important effects from the gamedata (raid constants, the entry for the raid): each lights up
// once a unit in the battle has carried a status effect of its type, and stays lit. An expedition battle's own view
// (ui_view_expeditionbattleview) shows the auras its start named: the active ones lit, then the inactive ones dimmed;
// the hand leaves the active ones out of its aura lists. The strip's button opens the important effects popup
// (ui_view_importanteffectsview): one icon per effect as the strip shows it, the first one's title (with whether it is
// active) and description; its Highlight stays where the prefab has it (nothing moves it);
// another icon's tap shows its own; the exit button or the scrim closes it. Paths start below each view's root and
// were read from the v29 prefabs; the widgets are the components' own lists.
import type { BattleUnit } from "../battle/state";
import type { Loc } from "../content/loc";
import { tappedOutside } from "../ui/hit";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";

export const EXPEDITION_BATTLE_VIEW = "ui_view_expeditionbattleview";
export const IMPORTANT_EFFECTS_VIEW = "ui_view_importanteffectsview";

const O = "Overlay Canvas";
/** the strip (in the boss HUD and in the expedition battle view) */
export const STRIP = {
  root: `${O}/Important Mutators Widget`,
  button: `${O}/Important Mutators Widget/Button`,
  /** the strip component's list of icon widgets */
  list: "_mutators",
} as const;
export const EFFECTS = {
  scrim: `${O}/Scrim`,
  exit: `${O}/Area/Exit`,
  window: `${O}/Area`,
  title: `${O}/Area/Effect Title`,
  description: `${O}/Area/Description`,
  /** the view's list of icon widgets */
  list: "_serializedFields.EffectWidgets",
} as const;

/** One effect the strip names. */
export interface ImportantEffect {
  icon: string;
  titleKey: string;
  descKey: string;
  active: boolean;
}

/** A raid's important effect: lit once a unit had a status effect of `effectType`. */
export interface RaidEffect {
  icon: string;
  titleKey: string;
  descKey: string;
  effectType: number;
}

/** The raid's important effects (gamedata raid constants' entry for the raid); null when the raid has none. */
export function raidEffects(raidConstants: Record<string, unknown> | undefined, raidId: bigint): RaidEffect[] | null {
  const lists = (raidConstants?.importantEffects ?? []) as { raid?: number | string; effects?: { effectType?: number; iconPath?: string; title?: string; description?: string }[] }[];
  const entry = lists.find((e) => e.raid !== undefined && BigInt(e.raid) === raidId);
  if (!entry) return null;
  return (entry.effects ?? []).map((e) => ({ icon: e.iconPath ?? "", titleKey: e.title ?? "", descKey: e.description ?? "", effectType: e.effectType ?? 0 }));
}

/** The raid effects lit so far: once any unit carries an effect of the type, it stays lit. */
export class RaidEffectsLit {
  private readonly lit: boolean[];
  private seen = new WeakSet<readonly unknown[]>();

  constructor(readonly effects: readonly RaidEffect[]) {
    this.lit = effects.map(() => false);
  }

  /** looks at the units' effects (a unit's array is looked at once); the effects as the strip shows them */
  update(units: Iterable<BattleUnit>): ImportantEffect[] {
    for (const u of units) {
      if (this.seen.has(u.effects)) continue;
      this.seen.add(u.effects);
      this.effects.forEach((e, i) => {
        if (!this.lit[i] && u.effects.some((x) => x.iconType === e.effectType)) this.lit[i] = true;
      });
    }
    return this.effects.map((e, i) => ({ icon: e.icon, titleKey: e.titleKey, descKey: e.descKey, active: this.lit[i]! }));
  }
}

/** A gamedata aura as the strip names it. */
export interface AuraRow {
  assetId?: string;
  auraNameLocKey?: string;
  auraDescriptionLocKey?: string;
}

/** An expedition battle's effects: its active auras lit, then its inactive ones. */
export function expeditionEffects(active: readonly bigint[], inactive: readonly bigint[], auras: ReadonlyMap<number, AuraRow>): ImportantEffect[] {
  const of = (id: bigint, lit: boolean): ImportantEffect => {
    const a = auras.get(Number(id));
    return { icon: a?.assetId ?? "", titleKey: a?.auraNameLocKey ?? "", descKey: a?.auraDescriptionLocKey ?? "", active: lit };
  };
  return [...active.map((id) => of(id, true)), ...inactive.map((id) => of(id, false))];
}

/** The icon widgets a component lists under `field` (`<field>.<i>` node refs), in the list's order. */
export function listedWidgets(root: UiNode, holder: UiNode, field: string): UiNode[] {
  const out: UiNode[] = [];
  for (let i = 0; ; i++) {
    const n = refNode(root, holder, `${field}.${i}`);
    if (!n) return out;
    out.push(n);
  }
}

const WHITE: Rgba = [1, 1, 1, 1];

/** Binds one icon widget: its icon, lit (white icon, the active colour on its outline and glow, the arrow and glow
 *  effect on) or dimmed (the inactive icon tint and colour, arrow and glow effect off). */
export function bindEffectWidget(root: UiNode, w: UiNode, e: ImportantEffect, icons: ReadonlyMap<string, ImageRef>): void {
  const c = w.components.find((x) => x.type === "RaidImportantMutatorWidget");
  const colors = c?.colorRefs ?? {};
  const icon = refNode(root, w, "_image");
  if (icon) {
    setTexture(icon, icons.get(e.icon));
    const raw = icon.component("RawImage");
    if (raw) raw.color = [...(e.active ? WHITE : (colors._inactiveIconTint ?? WHITE))];
  }
  const tint = e.active ? colors._activeColor : colors._inactiveColor;
  for (const f of ["_outline", "_glow"]) {
    const img = refNode(root, w, f)?.component("Image");
    if (img && tint) img.color = [...tint];
  }
  const arrow = refNode(root, w, "_arrow");
  if (arrow) setActive(arrow, e.active);
  const vfx = refNode(root, w, "_glowVfx");
  if (vfx) setActive(vfx, e.active);
}

/** The strip of a view (the boss HUD's or the expedition battle view's). */
export class MutatorStrip {
  readonly root: UiNode;
  private readonly widgets: UiNode[];
  private shownKey = "";

  constructor(readonly tree: UiTree) {
    this.root = tree.root.find(STRIP.root);
    this.widgets = listedWidgets(tree.root, this.root, STRIP.list);
  }

  /**
   * Shows `effects` (null: the strip is off). A raid's strip binds its effects into the first widgets; an expedition's
   * also turns off the widgets it does not use.
   */
  apply(effects: readonly ImportantEffect[] | null, icons: ReadonlyMap<string, ImageRef>, hideUnused: boolean): void {
    setActive(this.root, !!effects);
    if (!effects) return;
    const key = effects.map((e) => `${e.icon}:${e.active}`).join(",");
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.widgets.forEach((w, i) => {
      const e = effects[i];
      if (e) {
        setActive(w, true);
        bindEffectWidget(this.tree.root, w, e, icons);
      } else if (hideUnused) setActive(w, false);
    });
  }

  /** whether a tap's hits fall on the strip's button */
  tapped(hits: readonly UiNode[]): boolean {
    return this.root.active && hits.includes(this.tree.root.find(STRIP.button));
  }
}

/** The important effects popup over the battle. */
export class ImportantEffectsPopup {
  private readonly widgets: UiNode[];
  private effects: readonly ImportantEffect[] = [];
  open = false;

  constructor(
    readonly tree: UiTree,
    private readonly loc: Pick<Loc, "t">,
    private readonly icons: ReadonlyMap<string, ImageRef>,
  ) {
    const root = tree.root;
    const holder = [root, ...root.children].find((n) => n.components.some((c) => c.nodeRefs?.[`${EFFECTS.list}.0`])) ?? root;
    this.widgets = listedWidgets(root, holder, EFFECTS.list);
  }

  /** Opens it with the strip's effects: one icon each (the others off), the first one's details. */
  show(effects: readonly ImportantEffect[]): void {
    this.effects = effects;
    this.widgets.forEach((w, i) => {
      const e = effects[i];
      setActive(w, !!e);
      if (e) bindEffectWidget(this.tree.root, w, e, this.icons);
    });
    if (effects[0]) this.details(effects[0]);
    this.open = true;
  }

  /** an effect's details: its title with whether it is active ("<title>: Active"), its description */
  private details(e: ImportantEffect): void {
    setText(this.tree.root.find(EFFECTS.title), this.loc.t(e.active ? "IMPORTANT_EFFECT_ACTIVE_TITLE" : "IMPORTANT_EFFECT_INACTIVE_TITLE", this.loc.t(e.titleKey)));
    setText(this.tree.root.find(EFFECTS.description), this.loc.t(e.descKey));
  }

  /** A tap while it is open: an icon shows its details, exit or the scrim closes it; true when the tap was its. */
  tap(hits: readonly UiNode[]): boolean {
    if (!this.open) return false;
    const root = this.tree.root;
    if (hits.includes(root.find(EFFECTS.exit)) || tappedOutside(hits, root.find(EFFECTS.scrim), root.find(EFFECTS.window))) {
      this.open = false;
      return true;
    }
    const i = this.widgets.findIndex((w) => w.active && hits.includes(w));
    const e = i >= 0 ? this.effects[i] : undefined;
    if (e) this.details(e);
    return true;
  }

  /** what it shows (tests and the end-to-end hook) */
  texts(): { title: string; description: string; icons: number } {
    return { title: textOf(this.tree.root.find(EFFECTS.title)), description: textOf(this.tree.root.find(EFFECTS.description)), icons: this.widgets.filter((w) => w.active).length };
  }
}
