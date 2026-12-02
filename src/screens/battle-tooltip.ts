// The ability tooltip (ui_view_battleabilitytooltipview): holding a card in the hand for 0.15 s shows the ability's
// card face (a unit ability with its charge pips), its name and its description filled with the battle's balance values,
// above the card; it goes when the press ends, and that release casts nothing. Paths start below the view's root and
// were read from the v29 prefab; the hold time and the outer padding are the prefab's values.
import type { Card } from "../battle/state";
import { SOURCE_UNIT } from "../battle/input";
import type { Loc } from "../content/loc";
import type { BattleLib_Bootstrap_Ability } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { formatText } from "./ability-upgrade-bindings";
import { setTexture } from "./bind";
import type { At } from "./battle-hud";

export const TOOLTIP_VIEW = "ui_view_battleabilitytooltipview";

const O = "Overlay Canvas";
export const TIP = {
  root: `${O}/Ability Tooltip Root`,
  card: `${O}/Ability Tooltip Root/AbilityCardWidget`,
  name: `${O}/Ability Tooltip Root/Ability Name`,
  description: `${O}/Ability Tooltip Root/Text`,
  /** below the card */
  image: "Ability Content Container/Ability Image",
  pipBg: "Ability Content Container/Pip Bg",
  scrim: "Ability Content Container/Scrim",
  pips: "Ability Content Container/Charge Root",
  special: "Ability Content Container/Special Image",
} as const;

/** how long a card is held before its tooltip shows (the cards' press handlers) */
export const LONG_PRESS_S = 0.15;
/** the tooltip view's serialized field: its distance from the card (canvas units) */
export const TOOLTIP_PADDING_FIELD = "_serializedFields.OuterPadding";

/** The tooltip's distance from the card, as its view's prefab sets it (0 without the field). */
export function tooltipPadding(tree: UiTree): number {
  for (const c of tree.root.components) {
    const v = c.numberRefs?.[TOOLTIP_PADDING_FIELD];
    if (v !== undefined) return v;
  }
  return 0;
}

export interface TooltipData {
  name: string;
  description: string;
  icon: string;
  /** a unit ability's charge out of its cost; null for a spell */
  pips: { charge: number; cost: number } | null;
}

export function tooltipData(card: Card, ability: BattleLib_Bootstrap_Ability | undefined, loc: Pick<Loc, "t">): TooltipData {
  return {
    name: ability ? loc.t(ability.nameKey) : "",
    description: ability ? formatText(loc.t(ability.descKey), ability.balanceVars) : "",
    icon: ability?.icon ?? "",
    pips: card.sourceType === SOURCE_UNIT ? { charge: card.charge, cost: card.cost } : null,
  };
}

export function applyTooltip(view: UiTree, d: TooltipData, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const card = root.find(TIP.card);
  const img = card.find(TIP.image);
  setActive(img, setTexture(img, icons.get(d.icon)));
  setActive(card.find(TIP.scrim), false);
  setActive(card.find(TIP.special), false);
  setActive(card.find(TIP.pipBg), !!d.pips && d.pips.cost > 0);
  const pips = card.find(TIP.pips);
  setActive(pips, !!d.pips);
  pips.children.forEach((pip, i) => {
    setActive(pip, !!d.pips && i < d.pips.cost);
    const c = pip.component("Image");
    if (c && d.pips) c.color = [c.color[0], c.color[1], c.color[2], i < d.pips.charge ? 1 : 0.3];
  });
  setText(root.find(TIP.name), d.name);
  setText(root.find(TIP.description), d.description);
}

/**
 * Where the tooltip's centre goes (canvas pixels, y down): above the card, its right edge at the card's middle and its
 * bottom `padding` (canvas units × `scale` pixels) above the card's middle, kept inside the screen.
 */
export function tooltipAt(cardMiddle: At, size: { w: number; h: number }, padding: number, scale: number, screen: { w: number; h: number }): At {
  const x = cardMiddle.x - size.w / 2;
  const y = cardMiddle.y - size.h / 2 - padding * scale;
  const clamp = (v: number, half: number, max: number) => Math.min(Math.max(v, half), Math.max(half, max - half));
  return { x: clamp(x, size.w / 2, screen.w), y: clamp(y, size.h / 2, screen.h) };
}

/** A press on the hand: which card it holds (null: none), whether its tooltip shows, and what its release does. The
 *  hold counts from the first frame after the press; a long press is `longPressS` (the cards' by default). */
export class CardPress<K = string> {
  constructor(private readonly longPressS = LONG_PRESS_S) {}

  private held: K | null = null;
  private heldFor = 0;
  private fired = false;
  /** the next advance is the frame the press landed in: its time began before the press */
  private landing = false;

  /** the card whose tooltip shows */
  get showing(): K | null {
    return this.fired ? this.held : null;
  }

  press(card: K | null): void {
    this.held = card;
    this.heldFor = 0;
    this.fired = false;
    this.landing = true;
  }

  advance(dt: number): void {
    if (this.held === null || this.fired) return;
    if (this.landing) {
      this.landing = false;
      return;
    }
    this.heldFor += dt;
    if (this.heldFor >= this.longPressS) this.fired = true;
  }

  /** the press ended: "swallow" when it showed a tooltip (its tap does nothing), else "tap" */
  release(): "tap" | "swallow" {
    const was = this.fired;
    this.held = null;
    this.fired = false;
    return was ? "swallow" : "tap";
  }
}

/** What the tooltip shows (tests and the end-to-end hook). */
export function tooltipTexts(view: UiTree): { name: string; description: string; pips: boolean[]; charged: number } {
  const pips = view.root.find(TIP.card).find(TIP.pips);
  const shown = pips.active ? pips.children.map((p) => p.active) : [];
  return {
    name: textOf(view.root.find(TIP.name)),
    description: textOf(view.root.find(TIP.description)),
    pips: shown,
    charged: pips.children.filter((p) => p.active && (p.component("Image")?.color[3] ?? 0) === 1).length,
  };
}
