// What the collection shows (collection-data.ts), bound onto the original prefabs: the unit inventory view (header
// "CHARACTERS (owned / obtainable)", the filter / sort button, the active filter and sort names, one card per unit)
// and the filter / sort popup (a filter column with ALL, a sort column with DEFAULT, a check mark on the chosen one).
// A card of a unit the player does not own shows the unit at its unlock rarity, level 1, with its shard progress
// towards unlocking and, unless the shards and coins to unlock it are on hand, the lock. Paths start below each
// prefab's root and were read from the v29 prefabs (the opt-in real render applies them, so a path that does not
// exist fails there).
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { hide, setTexture, type Hidden } from "./bind";
import { SORTS, statLabel, type CollectionUnit } from "./collection-data";
import { abbreviated } from "../ui/number-format";
import { filledStars, portraitOf, setRarity, type RosterLook } from "./roster-bindings";
import { gearSlotLook } from "./unit-details-bindings";
import { gearSlots, gearSlotState, type GearSlotState, type Owned } from "./unit-upgrades";
import { badgeLit } from "./badge";

export const INVENTORY_VIEW = "ui_view_unitinventoryview";
export const FILTER_SORT_VIEW = "ui_view_filtersortview";

export const INVENTORY = {
  /** the active tab's title: "CHARACTERS (owned / obtainable)" */
  header: "Overlay Canvas/Header Label",
  filterButton: "Overlay Canvas/Filter Sort Button",
  noUnits: "Overlay Canvas/No Units Label",
  noSpells: "Overlay Canvas/No Spells Label",
  filterName: "Overlay Canvas/Fitler Sort Container/Filter Name",
  sortName: "Overlay Canvas/Fitler Sort Container/Sort Name",
  unitCanvas: "Overlay Canvas/Unit Scroll View Canvas",
  spellCanvas: "Overlay Canvas/Spell Scroll View Canvas",
  /** the units' scroll view */
  scrollView: "Overlay Canvas/Unit Scroll View Canvas/Scroll View",
  viewport: "Overlay Canvas/Unit Scroll View Canvas/Scroll View/Viewport",
  content: "Overlay Canvas/Unit Scroll View Canvas/Scroll View/Viewport/Content",
} as const;

/** the card the units' scroll view repeats: a node of the view itself, inside the scroll content */
export const CARD_TEMPLATE = "UnitInventoryListItem";
/** the option the popup's two lists repeat, inside each list's content */
export const OPTION_TEMPLATE = "FilterListItem";

/**
 * The list item a scroll view repeats where it sits in the view itself (in its content): kept aside on first use, so
 * later bindings copy it as extracted, not a copy already filled.
 */
const templates = new WeakMap<UiNode, UiNode>();
export function templateOf(view: UiTree, content: string, name: string): UiNode {
  const node = view.root.find(content);
  let t = templates.get(node);
  if (!t) {
    const found = node.children.find((c) => c.name === name);
    if (!found) throw new Error(`${view.bundle}: ${content} holds no ${name} to repeat`);
    templates.set(node, (t = found.clone()));
  }
  return t;
}

/** below each card */
export const CARD = {
  portrait: "Unit Image",
  /** the card frame, tinted with the gear tier's colour */
  frame: "FRAME",
  /** the gear tier badge: shown from gear tier 2, tinted the same */
  gearBadge: "Card Color",
  gearTierLabel: "Card Color/Color Level Label",
  stars: "Rarity Widget",
  level: "Level Label Number",
  stone: "Stone Container",
  stoneImage: "Stone Container/Stone Image",
  progressFill: "Promotion Progress Fill (1)",
  progressLabel: "Promotion Progress Label",
  /** the stat a stat sort shows, in place of the shard progress */
  customLabel: "Custom Sort Label",
  locked: "Locked Container",
  favorite: "Favorite Icon",
  /** the red dot: something to level up, promote / unlock, upgrade or equip */
  badge: "Badge",
} as const;


/** the spells tab's parts, hidden while the characters tab shows (spell-collection.ts shows them) */
export const VIEW_HIDDEN: readonly Hidden[] = [
  { path: INVENTORY.spellCanvas, why: "the characters tab shows" },
  { path: INVENTORY.noSpells, why: "the characters tab shows" },
];

/** One card of the collection. */
export interface CollectionCard {
  definitionId: bigint;
  owned: boolean;
  level: number;
  rarity: number;
  gearTier: number;
  portrait: string;
  stone: string | null;
  /** the shard progress label ("12 / 30", "MAXED") and its bar's fill */
  progress: { text: string; fill: number };
  /** the lock over a unit not owned that cannot be unlocked yet */
  locked: boolean;
  favorite: boolean;
  /** what a stat sort shows on the card (null: the shard progress shows) */
  custom: string | null;
  /** each gear slot's state (an owned unit; none for one not owned) */
  gear: GearSlotState[];
}

/** The cards for a list, as the chosen sort shows them. */
export function collectionCards(list: readonly CollectionUnit[], sort: number, gd: Gamedata, loc: Loc, favorites: ReadonlySet<number>, owned: Owned = () => 0): CollectionCard[] {
  const items = gd.byId("inventoryItem");
  const stat = SORTS[sort]?.stat;
  const sep = loc.t("FRACTION_SEPARATOR");
  return list.map((u) => {
    const o = u.owned;
    const stone = o?.sorcererStoneId ? items.get(Number(o.sorcererStoneId))?.icon : undefined;
    return {
      definitionId: BigInt(u.id),
      owned: o !== undefined,
      level: o ? Number(o.level) : 1,
      rarity: o ? Number(o.rarity) : Number(u.row.unlockRarity ?? 0),
      gearTier: o ? Number(o.gearTier) : 1,
      portrait: portraitOf(u.row, o?.skinItemId ?? 0n),
      stone: stone ? String(stone) : null,
      progress: u.required
        ? { text: `${abbreviated(BigInt(u.shards))} ${sep} ${abbreviated(BigInt(u.required))}`, fill: Math.min(1, u.shards / u.required) }
        : { text: loc.t("UNIT_PROMO_MAT_COUNT_MAXED"), fill: 1 },
      locked: !o && !u.canPromote,
      favorite: favorites.has(u.id),
      custom: stat ? statLabel(u, stat) : null,
      gear: o ? gearSlots(u.row, o).map((_, i, slots) => gearSlotState(o, slots, i, owned, items)) : [],
    };
  });
}

export interface CollectionHeader {
  /** units owned, units obtainable */
  owned: number;
  obtainable: number;
  /** the chosen filter's / sort's Loc key; null: none chosen */
  filterKey: string | null;
  sortKey: string | null;
}

function tint(node: UiNode, color: Rgba | undefined): void {
  const img = node.component("Image");
  if (img && color) img.color = color;
}

/** Fills one card. */
export function bindCollectionCard(item: UiNode, card: CollectionCard, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  // an image the worker could not locate stays hidden: an empty RawImage draws as a white box
  setActive(item.find(CARD.portrait), setTexture(item.find(CARD.portrait), icons.get(card.portrait)));
  setText(item.find(CARD.level), String(card.level));
  setRarity(item.find(CARD.stars), card.rarity);
  const color = look.gearTierColors[card.gearTier - 1];
  tint(item.find(CARD.frame), color);
  tint(item.find(CARD.gearBadge), color);
  setText(item.find(CARD.gearTierLabel), String(card.gearTier));
  setActive(item.find(CARD.gearBadge), card.gearTier > 1);
  setActive(item.find(CARD.stone), card.stone !== null && setTexture(item.find(CARD.stoneImage), icons.get(card.stone)));
  setText(item.find(CARD.progressLabel), card.progress.text);
  const fill = item.find(CARD.progressFill).component("Image");
  if (fill) fill.fillAmount = card.progress.fill;
  setActive(item.find(CARD.customLabel), card.custom !== null);
  setActive(item.find(CARD.progressLabel), card.custom === null);
  if (card.custom !== null) setText(item.find(CARD.customLabel), card.custom);
  setActive(item.find(CARD.locked), card.locked);
  setActive(item.find(CARD.favorite), card.favorite);
  setBadgeContext(item.find(CARD.badge), { id: card.definitionId }); // its count: the badge model (badges/apply.ts)
  bindCardGear(item, card.gear);
}

/**
 * The card's gear slot icons: each slot of an owned unit in its state's colour and icon (the card's gear slot state
 * data), a slot the tier does not define hidden; the slots' background while any shows.
 */
function bindCardGear(item: UiNode, gear: readonly GearSlotState[]): void {
  const c = item.components.find((x) => x.type === "UnitInventoryListItem");
  if (!c) return;
  const fields = { sprites: c.spriteRefs ?? {}, colors: c.colorRefs ?? {} };
  let any = false;
  for (let i = 0; c.nodeRefs?.[`_gearIcons.${i}`]; i++) {
    const icon = refNode(item, item, `_gearIcons.${i}`);
    if (!icon) continue;
    const state = gear[i];
    const shown = state !== undefined && state !== "undefined";
    setActive(icon, shown);
    if (!shown) continue;
    any = true;
    const look = gearSlotLook(fields, "_gearSlotStateData.", state);
    const img = icon.component("Image");
    if (img && look.color) img.color = [...look.color];
    if (img && look.sprite) img.sprite = look.sprite;
  }
  const bg = refNode(item, item, "_gearContainerBG");
  if (bg) setActive(bg, any);
}

/** Fills the inventory view: the header, the active filter / sort names, one card per unit (or the empty notice). */
export function applyCollectionBindings(view: UiTree, cards: readonly CollectionCard[], header: CollectionHeader, loc: Loc, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, VIEW_HIDDEN);
  setActive(root.find(INVENTORY.unitCanvas), true);
  setText(root.find(INVENTORY.header), loc.t("UNIT_INVENTORY_CHARACTER_TITLE", header.owned, header.obtainable));
  for (const [path, key] of [
    [INVENTORY.filterName, header.filterKey],
    [INVENTORY.sortName, header.sortKey],
  ] as const) {
    setActive(root.find(path), key !== null);
    if (key !== null) setText(root.find(path), loc.t(key));
  }
  setActive(root.find(INVENTORY.noUnits), cards.length === 0);
  const template = templateOf(view, INVENTORY.content, CARD_TEMPLATE);
  root.find(INVENTORY.content).children = cards.map((card) => {
    const item = template.clone();
    setActive(item, true);
    bindCollectionCard(item, card, look, icons);
    return item;
  });
}

/** What each card shows: read back for tests and the end-to-end hook. */
export interface CollectionCardTexts {
  level: string;
  stars: number;
  /** the gear tier badge's number, or "" when the badge is hidden (gear tier 1) */
  gearTier: string;
  /** the shard progress, or the stat of a stat sort */
  label: string;
  locked: boolean;
  favorite: boolean;
  /** the red dot shows */
  badge: boolean;
}

export function collectionTexts(view: UiTree): { header: string; filter: string | null; sort: string | null; empty: boolean; cards: CollectionCardTexts[] } {
  const root = view.root;
  const shown = (path: string) => (root.find(path).active ? textOf(root.find(path)) : null);
  return {
    header: textOf(root.find(INVENTORY.header)),
    filter: shown(INVENTORY.filterName),
    sort: shown(INVENTORY.sortName),
    empty: root.find(INVENTORY.noUnits).active,
    cards: root.find(INVENTORY.content).children.map((item) => ({
      level: textOf(item.find(CARD.level)),
      stars: filledStars(item.find(CARD.stars)),
      gearTier: item.find(CARD.gearBadge).active ? textOf(item.find(CARD.gearTierLabel)) : "",
      label: textOf(item.find(item.find(CARD.customLabel).active ? CARD.customLabel : CARD.progressLabel)),
      locked: item.find(CARD.locked).active,
      favorite: item.find(CARD.favorite).active,
      badge: badgeLit(item.find(CARD.badge)),
    })),
  };
}

// ---- the filter / sort popup ---------------------------------------------------------------------------------------

const COLUMN = "Overlay Canvas/Filter Sort Container/Tween Root";
export const POPUP = {
  /** the popup's outside and its close button: both close it */
  scrim: "Overlay Canvas/Scrim",
  window: "Overlay Canvas/Filter Sort Container",
  close: "Overlay Canvas/Fake Close Button BG",
  /** the filter column's "ALL" (no filter) */
  all: `${COLUMN}/Filter Scroll View Canvas/All FilterListItem`,
  filters: `${COLUMN}/Filter Scroll View Canvas/Scroll View`,
  filterColumn: `${COLUMN}/Filter Scroll View Canvas`,
  /** the sort column's "DEFAULT" (the default order) */
  default: `${COLUMN}/Sort Scroll View Canvas/Default FilterListItem`,
  sorts: `${COLUMN}/Sort Scroll View Canvas/Scroll View`,
  sortColumn: `${COLUMN}/Sort Scroll View Canvas`,
} as const;
const LIST_CONTENT = "Viewport/Content";

/** below each popup item */
export const OPTION = { label: "Label", checkbox: "Checkbox BG", check: "Checkbox BG/Checkmark" } as const;
/** the items' checkbox colours, chosen / not chosen (the list item's own colour fields in the prefab) */
export const CHECKBOX_SELECTED: Rgba = [0.8235294, 0.7960784, 0.9372549, 1];
export const CHECKBOX_UNSELECTED: Rgba = [0.4392157, 0.372549, 0.5960784, 1];

export interface FilterSortChoice {
  /** the options' Loc keys, in order */
  filters: readonly string[];
  sorts: readonly string[];
  /** chosen indices; -1: ALL / DEFAULT */
  filter: number;
  sort: number;
}

function bindOption(item: UiNode, text: string, selected: boolean): void {
  setText(item.find(OPTION.label), text);
  tint(item.find(OPTION.checkbox), selected ? CHECKBOX_SELECTED : CHECKBOX_UNSELECTED);
  setActive(item.find(OPTION.check), selected);
}

/** Fills the popup: ALL and the filters, DEFAULT and the sorts, the chosen one of each checked. */
export function applyFilterSortBindings(view: UiTree, choice: FilterSortChoice, loc: Loc): void {
  const root = view.root;
  bindOption(root.find(POPUP.all), loc.t("FILTER_SORT_ALL"), choice.filter < 0);
  bindOption(root.find(POPUP.default), loc.t("FILTER_SORT_DEFAULT"), choice.sort < 0);
  // a list without sorts (spells, talismans) shows the filter column alone, one without filters (a club's roster) the
  // sort column alone
  setActive(root.find(POPUP.sortColumn), choice.sorts.length > 0);
  setActive(root.find(POPUP.filterColumn), choice.filters.length > 0);
  for (const [scroll, keys, chosen] of [
    [POPUP.filters, choice.filters, choice.filter],
    [POPUP.sorts, choice.sorts, choice.sort],
  ] as const) {
    const template = templateOf(view, `${scroll}/${LIST_CONTENT}`, OPTION_TEMPLATE);
    root.find(`${scroll}/${LIST_CONTENT}`).children = keys.map((key, i) => {
      const item = template.clone();
      setActive(item, true);
      bindOption(item, loc.t(key), i === chosen);
      return item;
    });
  }
}

/** The option under a tap: which column and index (-1: ALL / DEFAULT), or null. `on`: the nodes hit. */
export function optionAt(view: UiTree, on: readonly UiNode[]): { column: "filter" | "sort"; index: number } | null {
  const root = view.root;
  if (on.includes(root.find(POPUP.all))) return { column: "filter", index: -1 };
  if (on.includes(root.find(POPUP.default))) return { column: "sort", index: -1 };
  for (const [column, scroll] of [
    ["filter", POPUP.filters],
    ["sort", POPUP.sorts],
  ] as const) {
    const index = root.find(`${scroll}/${LIST_CONTENT}`).children.findIndex((c) => on.includes(c));
    if (index >= 0) return { column, index };
  }
  return null;
}

/** What the popup shows: the options' texts and which one of each column is checked (-1: ALL / DEFAULT). */
export function filterSortTexts(view: UiTree): { filters: string[]; sorts: string[]; filter: number; sort: number } {
  const root = view.root;
  const column = (first: string, scroll: string) => {
    const items = [root.find(first), ...root.find(`${scroll}/${LIST_CONTENT}`).children];
    return { texts: items.map((i) => textOf(i.find(OPTION.label))), checked: items.findIndex((i) => i.find(OPTION.check).active) - 1 };
  };
  const f = column(POPUP.all, POPUP.filters);
  const s = column(POPUP.default, POPUP.sorts);
  return { filters: f.texts, sorts: s.texts, filter: f.checked, sort: s.checked };
}
