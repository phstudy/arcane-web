// What the unit list view (the squad picker's list; its list item also shows a node's enemies) shows from units: one copy of the view's list item prefab per
// unit, filled as the original list item fills itself from a unit and its gamedata row (portrait, level, stars, gear
// tier with its colour, sorcerer stone, health where a battle context gives one). Paths start below the view's / the
// item prefab's root and were read from the v29 prefabs (the opt-in real roster render applies them, so a path that
// does not exist fails there).
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { imageKey, setActive, setText, textOf, type ImageRef, type Rgba, type SpriteRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, setTexture, type Hidden } from "./bind";
import { compareNameKeys } from "./collection-data";
import { formatTimeLeft } from "../ui/time-format";

export const LIST_VIEW = "ui_view_unitlistview";
/** the gamedata tables the roster reads */
export const ROSTER_TABLES = ["unit", "constants", "inventoryItem"];

export const HEADER = "Overlay Canvas/Header Label";
/** the panel's outside: the original closes the view when it is tapped (the view's close handler) */
export const SCRIM = "Overlay Canvas/Scrim";
/** the panel (and its corner button): a tap on them is not outside */
export const PANEL = ["Overlay Canvas/BG", "Overlay Canvas/Button", "Overlay Canvas/button_bg"] as const;
/** the scroll view: its WrappedScrollRect names the list item prefab and scrolls the content vertically */
export const SCROLL_VIEW = "Overlay Canvas/Scroll View Canvas/Scroll View";
export const VIEWPORT = `${SCROLL_VIEW}/Viewport`;
/** the grid the list items go in */
export const CONTENT = `${VIEWPORT}/Content`;

/** below each list item */
export const ITEM = {
  portrait: "Unit Icon",
  level: "Level Label Number",
  /** the card frame (the item's gear colour image), tinted with the gear tier's colour */
  gearColor: "BG",
  /** the badge behind the gear tier (the item's gear label background), tinted the same */
  gearBadge: "Card Color",
  gearTierLabel: "Card Color/Color Level Label",
  /** the rarity widget: one star per rarity step, filled up to the unit's rarity */
  stars: "Rarity Widget",
  stone: "Stone Container",
  stoneImage: "Stone Container/Stone Image",
  health: "Health Bar",
  healthFill: "Health Bar/Fill",
} as const;

/** list item parts the original turns on only in other contexts (the squad select's picks, event bonuses) */
export const ITEM_HIDDEN: readonly Hidden[] = [
  { path: "Selected", why: "the check mark marks a unit picked for a squad: shown only in the squad picker (applyRosterBindings' selected)" },
  { path: "Active Bonus", why: "the bonus icon shows only for units with an event bonus in an event's squad select" },
];

/** One card: what a list item shows for a unit. */
export interface RosterCard {
  definitionId: bigint;
  level: number;
  /** stars */
  rarity: number;
  gearTier: number;
  /** gamedata icon "<bundle>/<asset>": the unit's, or the worn skin's */
  portrait: string;
  /** the equipped sorcerer stone's icon, if any */
  stone: string | null;
  /** 0..1, only where a battle context tracks health (raid squads); the collection shows none */
  health?: number;
  /** epoch seconds: the unit is spent until then (an expedition's heroes used today): ineligible, with a timer */
  cooldownUntil?: bigint;
}

/** a list item's cooldown (the expedition's own list item only): its root and the time left */
export const ITEM_COOLDOWN = { root: "ExpCooldownNode", time: "ExpCooldownNode/CooldownTimeLabel" } as const;
export const ITEM_INELIGIBLE = "Ineligible Container";

/**
 * The picker's spent units: the cooldown (on a list item that has one: off for the others, as its prefab has it on)
 * with the time left to `cooldownUntil`, and the ineligible mark.
 */
export function bindCooldowns(view: UiTree, cards: readonly RosterCard[], now: number, loc: Pick<Loc, "t">): void {
  view.root.find(CONTENT).children.forEach((item, i) => {
    const until = cards[i]?.cooldownUntil;
    if (until !== undefined) setActive(item.find(ITEM_INELIGIBLE), true);
    if (!item.children.some((c) => c.name === ITEM_COOLDOWN.root)) return;
    setActive(item.find(ITEM_COOLDOWN.root), until !== undefined);
    if (until !== undefined) setText(item.find(ITEM_COOLDOWN.time), formatTimeLeft(Number(until) - now, loc));
  });
}

/** Colours the cards take from gamedata constants. */
export interface RosterLook {
  /** by gear tier - 1 */
  gearTierColors: Rgba[];
  healthColor(fraction: number): Rgba;
}

/** gamedata colours hold r, g, b in 0..255 and alpha in 0..1 */
function rgba(c: unknown): Rgba {
  const { r, g, b, a } = (c ?? {}) as { r?: number; g?: number; b?: number; a?: number };
  return [(r ?? 255) / 255, (g ?? 255) / 255, (b ?? 255) / 255, a ?? 1];
}

export function rosterLook(gd: Gamedata): RosterLook {
  const c = gd.single("constants");
  const high = rgba(c.unitHealthColorHigh);
  const medium = rgba(c.unitHealthColorMedium);
  const low = rgba(c.unitHealthColorLow);
  const highAt = Number(c.unitHealthHigh ?? 0.6);
  const mediumAt = Number(c.unitHealthMedium ?? 0.3);
  return {
    gearTierColors: ((c.gearTierColors as unknown[] | undefined) ?? []).map(rgba),
    healthColor: (f) => (f >= highAt ? high : f >= mediumAt ? medium : low),
  };
}

/** A unit's portrait: the worn skin's, else the unit's own (gamedata icon "<bundle>/<asset>"). */
export function portraitOf(row: Row, skinItemId: bigint): string {
  if (skinItemId) {
    const skin = ((row.skins as Row[] | undefined) ?? []).find((s) => Number(s.skinItemId) === Number(skinItemId));
    if (skin?.unitIcon) return String(skin.unitIcon);
  }
  return String(row.icon ?? "");
}

/**
 * The player's units as cards, strongest (power rating) first and then by name key, as the game compares two owned
 * units, or in the order given (`order` "given"); a unit the content set's gamedata lacks is left out. (The squad
 * picker puts the squad and the fallen in their places on top of this: pickerOrder in squad-select.ts.)
 */
export function rosterCards(units: readonly Unit[], gd: Gamedata, order: "power" | "given" = "power"): RosterCard[] {
  const rows = gd.byId("unit");
  const items = gd.byId("inventoryItem");
  const known = units.filter((u) => rows.has(Number(u.definitionId)));
  const nameKey = (u: Unit) => String(rows.get(Number(u.definitionId))!.nameKey ?? "");
  if (order === "power") known.sort((a, b) => (b.powerRating > a.powerRating ? 1 : b.powerRating < a.powerRating ? -1 : compareNameKeys(nameKey(a), nameKey(b))));
  return known
    .map((u) => {
      const row = rows.get(Number(u.definitionId))!;
      const stone = u.sorcererStoneId ? items.get(Number(u.sorcererStoneId))?.icon : undefined;
      return {
        definitionId: u.definitionId,
        level: Number(u.level),
        rarity: Number(u.rarity),
        gearTier: Number(u.gearTier),
        portrait: portraitOf(row, u.skinItemId),
        stone: stone ? String(stone) : null,
      };
    });
}

/** A rarity widget: one star per rarity step, the widget's filled sprite up to `rarity`, its empty one after. */
export function setRarity(widget: UiNode, rarity: number): void {
  const refs = widget.components.find((c) => c.spriteRefs)?.spriteRefs ?? {};
  const filled: SpriteRef | undefined = refs._filledSprite;
  const empty: SpriteRef | undefined = refs._emptySprite;
  widget.children.forEach((star, i) => {
    const img = star.component("Image");
    const on = i < rarity;
    const s = on ? filled : empty;
    if (img) {
      if (s) img.sprite = s;
      // a filled star is white, an empty one black; a filled star's effect plays
      img.color = on ? [1, 1, 1, 1] : [0, 0, 0, 1];
    }
    for (const vfx of star.children) setActive(vfx, on);
  });
}

/** How many of a rarity widget's stars show the filled sprite. */
export function filledStars(widget: UiNode): number {
  const filled = widget.components.find((c) => c.spriteRefs)?.spriteRefs?._filledSprite;
  return widget.children.filter((s) => {
    const sprite = s.component("Image")?.sprite;
    return filled && sprite && imageKey(sprite) === imageKey(filled);
  }).length;
}

/** Fills one unit list item (the collection's, the squad picker's, a node's enemies) from a card. */
export function bindCard(item: UiNode, card: RosterCard, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  // an image the worker could not locate stays hidden: an empty RawImage would draw as a white box
  setActive(item.find(ITEM.portrait), setTexture(item.find(ITEM.portrait), icons.get(card.portrait)));
  setText(item.find(ITEM.level), String(card.level));
  setText(item.find(ITEM.gearTierLabel), String(card.gearTier));
  const color = look.gearTierColors[card.gearTier - 1];
  for (const path of [ITEM.gearColor, ITEM.gearBadge]) {
    const img = item.find(path).component("Image");
    if (img && color) img.color = color;
  }
  // the gear tier badge shows from gear tier 2 on
  setActive(item.find(ITEM.gearBadge), card.gearTier > 1);

  setRarity(item.find(ITEM.stars), card.rarity);

  const stoneShown = card.stone !== null && setTexture(item.find(ITEM.stoneImage), icons.get(card.stone));
  setActive(item.find(ITEM.stone), stoneShown);

  setActive(item.find(ITEM.health), card.health !== undefined);
  if (card.health !== undefined) {
    const fill = item.find(ITEM.healthFill).component("Image");
    if (fill) {
      fill.fillAmount = card.health;
      fill.color = look.healthColor(card.health);
    }
  }
  for (const h of ITEM_HIDDEN) setActive(item.find(h.path), false);
}

/**
 * Fills the unit list view: the title by its Loc key, then one copy of the list item prefab per card in the content
 * grid. `icons`: the portraits and stone icons by gamedata icon name, as the worker located them.
 */
export function applyRosterBindings(
  view: UiTree,
  cards: readonly RosterCard[],
  loc: Loc,
  look: RosterLook,
  icons: ReadonlyMap<string, ImageRef>,
  /** the squad picker: the units already in the squad, marked with the check mark */
  selected?: ReadonlySet<bigint>,
): void {
  const template = listItemIn(view, SCROLL_VIEW);
  setText(view.root.find(HEADER), loc.t("UNIT_LIST_VIEW_TITLE"));
  view.root.find(CONTENT).children = cards.map((card) => {
    const item = template.clone();
    setActive(item, true);
    bindCard(item, card, look, icons);
    if (selected) setActive(item.find("Selected"), selected.has(card.definitionId));
    return item;
  });
}

/** What each card shows (level, gear tier, filled stars): read back for the test hook. */
export interface CardTexts {
  level: string;
  gearTier: string;
  stars: number;
}

export function rosterTexts(view: UiTree): CardTexts[] {
  return view.root.find(CONTENT).children.map((item) => ({
    level: textOf(item.find(ITEM.level)),
    gearTier: textOf(item.find(ITEM.gearTierLabel)),
    stars: filledStars(item.find(ITEM.stars)),
  }));
}
