// The collection's SPELLS tab: every obtainable spell, owned or not, as the unit inventory view's spell cards. A card
// shows the spell's large picture, its level (1 for a spell not owned), its spell shards towards the next level ("MAXED"
// at the last one) and, for a spell not owned that cannot be unlocked with what is on hand, the lock. Owned spells come
// first: those that can be upgraded now, then the most shards, then by name; the spells not owned follow by name. The
// filter popup filters UNLOCKED (owned) or LOCKED (not owned) and has no sorts. A spell can be upgraded (or unlocked)
// when the recipe of its next level is on hand, its gold included.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player, Spell } from "../gen/serverproto_pb";
import { setBadgeContext } from "../badges/apply";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { abbreviated } from "../ui/number-format";
import { INVENTORY, templateOf } from "./collection-bindings";
import type { Owned } from "./unit-upgrades";
import { badgeLit } from "./badge";

/** the gamedata tables the spells tab reads */
export const SPELL_TABLES = ["spell", "inventoryItem"];

const SPELL_MATERIAL = "SPELL_MATERIAL";

export const SPELL_LIST = {
  content: "Overlay Canvas/Spell Scroll View Canvas/Scroll View/Viewport/Content",
  viewport: "Overlay Canvas/Spell Scroll View Canvas/Scroll View/Viewport",
} as const;
/** the card the spells' scroll view repeats */
export const SPELL_CARD_TEMPLATE = "SpellListItem";
/** below each spell card */
export const SPELL_CARD = {
  icon: "Spell Icon",
  level: "Level Label Number (1)",
  locked: "Locked",
  progressFill: "Promotion Progress Fill (2)",
  progressLabel: "Promotion Progress Label (1)",
  badge: "Badge",
  mana: "Mana BG",
} as const;

/** the filter popup's filters, in order: owned, not owned */
export const SPELL_FILTERS = [
  { nameKey: "UNIT_INVENTORY_FILTER_UNLOCKED", owned: true },
  { nameKey: "UNIT_INVENTORY_FILTER_LOCKED", owned: false },
] as const;

interface Ingredient {
  itemId: number;
  count: number;
}

/** a spell level's recipe */
function recipeOf(def: Row, level: number): Ingredient[] {
  const lv = ((def.levels as Row[] | undefined) ?? [])[level];
  return (((lv?.recipe as Row | undefined)?.ingredients as Row[] | undefined) ?? []).map((i) => ({ itemId: Number(i.itemId ?? 0), count: Number(i.count ?? 0) }));
}

const levelsOf = (def: Row): number => ((def.levels as Row[] | undefined) ?? []).length;

/** The spell's shard item: the first spell material any of its levels' recipes names (0: none). */
export function spellMaterial(gd: Gamedata, def: Row): number {
  const items = gd.byId("inventoryItem");
  for (let l = 0; l < levelsOf(def); l++) for (const i of recipeOf(def, l)) if (items.get(i.itemId)?.type === SPELL_MATERIAL) return i.itemId;
  return 0;
}

/** The shards the spell's next level asks for (from `level`, the levels owned): 0 at the last level. */
export function spellShardsRequired(gd: Gamedata, def: Row, level: number): number {
  const items = gd.byId("inventoryItem");
  return recipeOf(def, level)
    .filter((i) => items.get(i.itemId)?.type === SPELL_MATERIAL)
    .reduce((n, i) => n + i.count, 0);
}

/** The spell's next level (from `level`, the levels owned) exists and its whole recipe is on hand. */
export function canUpgradeSpell(def: Row, level: number, owned: Owned): boolean {
  if (level >= levelsOf(def)) return false;
  const need = new Map<number, number>();
  for (const i of recipeOf(def, level)) need.set(i.itemId, (need.get(i.itemId) ?? 0) + i.count);
  return [...need].every(([id, n]) => owned(id) >= n);
}

/** The level row a spell's next level needs (for the upgrade request and the upgrade view). */
export const spellRecipe = recipeOf;

/** One spell of the tab. */
export interface SpellEntry {
  id: number;
  def: Row;
  owned: Spell | undefined;
  /** the levels the player has (0: not owned) */
  level: number;
  shards: number;
  required: number;
  canUpgrade: boolean;
}

/** Every obtainable spell (and an owned one that is not), with the player's state. */
export function spellEntries(gd: Gamedata, player: Player, owned: Owned): SpellEntry[] {
  const mine = new Map(player.spellInventory.map((s) => [Number(s.definitionId), s]));
  return gd
    .table("spell")
    .filter((r) => r.obtainable || mine.has(Number(r.id)))
    .map((def) => {
      const s = mine.get(Number(def.id));
      const level = s ? Number(s.level) : 0;
      return { id: Number(def.id), def, owned: s, level, shards: owned(spellMaterial(gd, def)), required: spellShardsRequired(gd, def, level), canUpgrade: canUpgradeSpell(def, level, owned) };
    });
}

/** The tab's order: owned first (upgradeable, then most shards, then name), the rest by name. */
export function sortSpells(list: readonly SpellEntry[], loc: Loc): SpellEntry[] {
  const name = (e: SpellEntry) => loc.t(String(e.def.nameKey ?? ""));
  return [...list].sort((a, b) => {
    if (!a.owned !== !b.owned) return a.owned ? -1 : 1;
    if (a.owned) {
      if (a.canUpgrade !== b.canUpgrade) return a.canUpgrade ? -1 : 1;
      if (a.shards !== b.shards) return b.shards - a.shards;
    }
    return name(a).localeCompare(name(b));
  });
}

/** The spells a filter keeps, in the tab's order (NONE: all). */
export function spellList(entries: readonly SpellEntry[], filter: number, loc: Loc): SpellEntry[] {
  const f = SPELL_FILTERS[filter];
  return sortSpells(
    entries.filter((e) => !f || !!e.owned === f.owned),
    loc,
  );
}

/** One spell card. */
export interface SpellCard {
  id: number;
  icon: string;
  level: number;
  progress: { text: string; fill: number };
  locked: boolean;
}

export function spellCards(list: readonly SpellEntry[], loc: Loc): SpellCard[] {
  const sep = loc.t("FRACTION_SEPARATOR");
  return list.map((e) => ({
    id: e.id,
    icon: String(e.def.inventoryIcon ?? ""),
    level: Math.max(1, e.level),
    progress: e.required
      ? { text: `${abbreviated(BigInt(e.shards))} ${sep} ${abbreviated(BigInt(e.required))}`, fill: Math.min(1, e.shards / e.required) }
      : { text: loc.t("UNIT_PROMO_MAT_COUNT_MAXED"), fill: 1 },
    locked: !e.owned && !e.canUpgrade,
  }));
}

function bindSpellCard(item: UiNode, card: SpellCard, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(item.find(SPELL_CARD.icon), setTexture(item.find(SPELL_CARD.icon), icons.get(card.icon)));
  setText(item.find(SPELL_CARD.level), String(card.level));
  setActive(item.find(SPELL_CARD.locked), card.locked);
  setText(item.find(SPELL_CARD.progressLabel), card.progress.text);
  const fill = item.find(SPELL_CARD.progressFill).component("Image");
  if (fill) fill.fillAmount = card.progress.fill;
  setActive(item.find(SPELL_CARD.mana), false);
  setBadgeContext(item.find(SPELL_CARD.badge), { id: BigInt(card.id) }); // its count: the badge model
}

/**
 * Shows the spells tab of the unit inventory view: its spell list in place of the units, the header "SPELLS (owned /
 * obtainable)", the chosen filter's name, "NO SPELLS" when the filter keeps none.
 */
export function applySpellBindings(view: UiTree, cards: readonly SpellCard[], header: { owned: number; obtainable: number; filterKey: string | null }, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(INVENTORY.unitCanvas), false);
  setActive(root.find(INVENTORY.noUnits), false);
  setActive(root.find(INVENTORY.spellCanvas), true);
  setActive(root.find(INVENTORY.noSpells), cards.length === 0);
  setText(root.find(INVENTORY.header), loc.t("UNIT_INVENTORY_SPELLS_TITLE", header.owned, header.obtainable));
  setActive(root.find(INVENTORY.sortName), false);
  setActive(root.find(INVENTORY.filterName), header.filterKey !== null);
  if (header.filterKey !== null) setText(root.find(INVENTORY.filterName), loc.t(header.filterKey));
  const template = templateOf(view, SPELL_LIST.content, SPELL_CARD_TEMPLATE);
  root.find(SPELL_LIST.content).children = cards.map((card) => {
    const item = template.clone();
    setActive(item, true);
    bindSpellCard(item, card, icons);
    return item;
  });
}

/** What the spells tab shows (tests, the end-to-end hook). */
export function spellTexts(view: UiTree): { header: string; empty: boolean; cards: { level: string; label: string; locked: boolean; badge: boolean }[] } {
  const root = view.root;
  return {
    header: textOf(root.find(INVENTORY.header)),
    empty: root.find(INVENTORY.noSpells).active,
    cards: root.find(SPELL_LIST.content).children.map((item) => ({
      level: textOf(item.find(SPELL_CARD.level)),
      label: textOf(item.find(SPELL_CARD.progressLabel)),
      locked: item.find(SPELL_CARD.locked).active,
      badge: badgeLit(item.find(SPELL_CARD.badge)),
    })),
  };
}

