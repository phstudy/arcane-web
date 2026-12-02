// What the collection (the unit inventory, COLLECTION on the home screen) lists and in which order, from gamedata and
// the player: every obtainable unit (a hidden one only when owned), owned or not; its shards towards the next star (or
// towards unlocking it); the filters (favourites, unlocked, locked, then one per unit category) and the sorts (rarity,
// level, gear tier, then the eleven stats) of its filter / sort popup; and the default order. After any sort, units
// the player can unlock with the shards and coins on hand are moved to the front.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player, Unit } from "../gen/serverproto_pb";
import { listSort } from "../dotnet-sort";
import type { InventoryTarget, UnitSide } from "./guide-targets";
import { canEquipGear, canUpgradeAnyAbility, ownedBy as heldBy, trainingStatus, trainingTable, unitCraftingUnownedAt } from "./unit-upgrades";

/** the gamedata tables the collection reads */
export const COLLECTION_TABLES = ["unit", "unitCategory", "unitPromotionTable", "constants", "inventoryItem"];

/** One unit of the collection: its gamedata row, the player's unit when owned, its shard progress. */
export interface CollectionUnit {
  id: number;
  row: Row;
  nameKey: string;
  owned: Unit | undefined;
  /** the row's "mystery" flag (details not shown yet) */
  mystery: boolean;
  /** shards (its promotion material) the player holds */
  shards: number;
  /** shards needed for the next star, or to unlock it (to its unlock rarity); 0: at the last star */
  required: number;
  /** enough shards and coins to promote (owned) or unlock it now */
  canPromote: boolean;
}

interface PromotionTable {
  /** by target rarity */
  recipes: { promotionMaterialCount: number; currencyCost: number }[];
  unlockIgnoresCurrencyCost: boolean;
  currencyItem: number;
}

function promotionTable(gd: Gamedata): PromotionTable {
  const c = gd.single("constants");
  const t = (gd.byId("unitPromotionTable").get(Number(c.unitPromotionTableRef ?? 0)) ?? (c.unitPromotionTable as Row | undefined) ?? {}) as Row;
  return {
    recipes: ((t.rarityLevelRecipe as Row[] | undefined) ?? []).map((r) => ({ promotionMaterialCount: Number(r.promotionMaterialCount ?? 0), currencyCost: Number(r.currencyCost ?? 0) })),
    unlockIgnoresCurrencyCost: Boolean(t.unlockIgnoresCurrencyCost),
    currencyItem: Number(t.promotionCurrencyItem ?? 0),
  };
}

function itemCounts(player: Player): Map<number, number> {
  const out = new Map<number, number>();
  for (const i of player.itemInventory) out.set(Number(i.id), (out.get(Number(i.id)) ?? 0) + Number(i.count));
  return out;
}

/**
 * The collection's units in gamedata order: the obtainable rows, a hidden one only when the player owns it. A unit
 * the player owns but the gamedata lacks is left out.
 */
export function collectionUnits(gd: Gamedata, player: Player): CollectionUnit[] {
  const owned = new Set(player.unitInventory.map((u) => Number(u.definitionId)));
  return unitEntries(gd, player, obtainableUnits(gd).filter((r) => !r.isHidden || owned.has(Number(r.id))));
}

/** the gamedata's obtainable unit rows, in its order (hidden ones too) */
export const obtainableUnits = (gd: Gamedata): Row[] => gd.table("unit").filter((r) => r.obtainable);

/** gamedata unit rows as the collection sees them: the player's unit when owned, its shard progress */
export function unitEntries(gd: Gamedata, player: Player, rows: readonly Row[]): CollectionUnit[] {
  const owned = new Map(player.unitInventory.map((u) => [Number(u.definitionId), u]));
  const items = itemCounts(player);
  const table = promotionTable(gd);
  const last = table.recipes.length - 1;
  const coins = items.get(table.currencyItem) ?? 0;
  return rows.map((row) => {
      const id = Number(row.id);
      const unit = owned.get(id);
      const shards = items.get(Number(row.promotionMaterial ?? 0)) ?? 0;
      const unlockRarity = Number(row.unlockRarity ?? 0);
      const current = unit ? Number(unit.rarity) : 0;
      const target = Math.min(unit ? current + 1 : unlockRarity, last);
      let required = 0;
      for (let r = current + 1; r <= target; r++) required += table.recipes[r]!.promotionMaterialCount;
      // the coins: the target star's recipe (unlocking may be free of coins)
      let cost = 0;
      if (unit) cost = current + 1 <= last ? table.recipes[current + 1]!.currencyCost : 0;
      else if (!table.unlockIgnoresCurrencyCost) cost = table.recipes[unlockRarity]?.currencyCost ?? 0;
      const promotable = unit ? current < last : true;
      return {
        id,
        row,
        nameKey: String(row.nameKey ?? ""),
        owned: unit,
        mystery: Boolean(row.mysteryDetails),
        shards,
        required,
        canPromote: promotable && required > 0 && shards >= required && coins >= cost,
      };
    });
}

// ---- order -------------------------------------------------------------------------------------------------------

type Compare = (a: CollectionUnit, b: CollectionUnit) => number;

/** name keys compare as text in the player's culture (not by code point) */
const collator = new Intl.Collator("en");
/** two units' name keys in the game's order (its string comparison, the culture's) */
export const compareNameKeys = (a: string, b: string): number => collator.compare(a, b);
const byName: Compare = (a, b) => compareNameKeys(a.nameKey, b.nameKey);
/** descending: the larger value first */
const desc = (a: number | bigint, b: number | bigint) => (a > b ? -1 : a < b ? 1 : 0);
const ownedFirst: Compare = (a, b) => (a.owned ? 0 : 1) - (b.owned ? 0 : 1);
const mysteryLast: Compare = (a, b) => Number(a.mystery) - Number(b.mystery);
const ratio = (u: CollectionUnit) => (u.required ? u.shards / u.required : 0);

/** the default order: owned (strongest first), then the rest (unlockable first, then the closest to unlocking) */
export const defaultOrder: Compare = (a, b) => {
  if (a.owned && b.owned) return desc(a.owned.powerRating, b.owned.powerRating) || byName(a, b);
  if (a.owned || b.owned) return ownedFirst(a, b);
  return (
    mysteryLast(a, b) ||
    Number(b.canPromote) - Number(a.canPromote) ||
    desc(ratio(a), ratio(b)) ||
    desc(Number(a.row.unlockRarity ?? 0), Number(b.row.unlockRarity ?? 0)) ||
    byName(a, b)
  );
};

/** owned first; owned ones by `of` descending; the rest by `unowned` descending when given; then by name */
const ownedBy =
  (of: (u: Unit) => bigint, unowned?: (u: CollectionUnit) => number): Compare =>
  (a, b) => {
    if (a.owned && b.owned) return desc(of(a.owned), of(b.owned)) || byName(a, b);
    if (a.owned || b.owned) return ownedFirst(a, b);
    return (unowned ? desc(unowned(a), unowned(b)) : 0) || byName(a, b);
  };

/** a stat as the card shows it: the player's unit's, else the unit's base stat */
type StatKey = "offense" | "defense" | "health" | "recovery" | "critChance" | "critPower" | "speed" | "potency" | "tenacity" | "accuracy" | "evasion";
function statOf(u: CollectionUnit, key: StatKey): number {
  if (u.owned) return Number(u.owned[key]);
  return Number(((u.row.baseStats as Row | undefined) ?? {})[key] ?? 0);
}

/** a stat sort mixes owned and not owned (base stats); not-owned "mystery" units go last among the not owned */
const byStat =
  (key: StatKey): Compare =>
  (a, b) => {
    if (!a.owned && !b.owned && a.mystery !== b.mystery) return mysteryLast(a, b);
    return desc(statOf(a, key), statOf(b, key)) || byName(a, b);
  };

/** whole-number stats show grouped digits; the others are fractions shown as percentages with two decimals */
const PERCENT_STATS: ReadonlySet<StatKey> = new Set(["critChance", "critPower", "potency", "tenacity", "accuracy", "evasion"]);

/** The text a card shows for a stat sort ("1,234" or "5.00 %"); a not-owned mystery unit shows a blank. */
export function statLabel(u: CollectionUnit, key: StatKey): string {
  if (!u.owned && u.mystery) return " ";
  const v = statOf(u, key);
  if (PERCENT_STATS.has(key)) return `${(v * 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
  return Math.trunc(v).toLocaleString("en-US");
}

export interface CollectionSort {
  /** the option's Loc key */
  nameKey: string;
  compare: Compare;
  /** the stat a stat sort shows on each card */
  stat?: StatKey;
}

const STAT_SORTS: [StatKey, string][] = [
  ["offense", "UNIT_STAT_OFFENSE"],
  ["defense", "UNIT_STAT_DEFENSE"],
  ["health", "UNIT_STAT_HEALTH"],
  ["recovery", "UNIT_STAT_RECOVERY"],
  ["critChance", "UNIT_STAT_CRIT_CHANCE"],
  ["critPower", "UNIT_STAT_CRIT_POWER"],
  ["speed", "UNIT_STAT_SPEED"],
  ["potency", "UNIT_STAT_POTENCY"],
  ["tenacity", "UNIT_STAT_TENACITY"],
  ["accuracy", "UNIT_STAT_ACCURACY"],
  ["evasion", "UNIT_STAT_EVASION"],
];

/** The sorts of the popup, in its order. */
export const SORTS: readonly CollectionSort[] = [
  { nameKey: "UNIT_INVENTORY_SORT_RARITY", compare: ownedBy((u) => u.rarity, (u) => Number(u.row.unlockRarity ?? 0)) },
  { nameKey: "UNIT_INVENTORY_SORT_LEVEL", compare: ownedBy((u) => u.level) },
  { nameKey: "UNIT_INVENTORY_SORT_GEAR_TIER", compare: ownedBy((u) => u.gearTier) },
  ...STAT_SORTS.map(([stat, nameKey]) => ({ nameKey, compare: byStat(stat), stat })),
];

// ---- filters -----------------------------------------------------------------------------------------------------

export interface CollectionFilter {
  /** the option's Loc key */
  nameKey: string;
  passes(u: CollectionUnit): boolean;
}

const categoriesOf = (row: Row): number[] => ((row.categories as unknown[] | undefined) ?? []).map(Number);

/**
 * The filters of the popup, in its order: favourites, unlocked, locked, then one per unit category the listed units
 * belong to, by the category's sort order, then by its name.
 */
export function collectionFilters(gd: Gamedata, loc: Loc, units: readonly CollectionUnit[], favorites: ReadonlySet<number>): CollectionFilter[] {
  const present = new Set(units.flatMap((u) => categoriesOf(u.row)));
  const categories = [...present]
    .map((id) => gd.byId("unitCategory").get(id))
    .filter((c): c is Row => c !== undefined)
    .map((c) => ({ id: Number(c.id), nameKey: String(c.nameKey ?? ""), order: Number(c.sortOrder ?? 0), name: loc.t(String(c.nameKey ?? "")) }))
    .sort((a, b) => a.order - b.order || collator.compare(a.name, b.name));
  return [
    { nameKey: "UNIT_INVENTORY_FILTER_FAVORITE", passes: (u) => favorites.has(u.id) },
    { nameKey: "UNIT_INVENTORY_FILTER_UNLOCKED", passes: (u) => u.owned !== undefined },
    { nameKey: "UNIT_INVENTORY_FILTER_LOCKED", passes: (u) => u.owned === undefined },
    ...categories.map((c) => ({ nameKey: c.nameKey, passes: (u: CollectionUnit) => categoriesOf(u.row).includes(c.id) })),
  ];
}

/** no filter / the default order (the popup's ALL / DEFAULT) */
export const NONE = -1;

/**
 * The units as the list shows them: filtered (NONE: all), sorted (NONE: the default order), then each not-owned unit
 * that can be unlocked now moved to the front. The move walks the list from its end and, as the original does, does
 * not look again at the unit that slides into the place of one just moved.
 */
export function collectionList(units: readonly CollectionUnit[], filters: readonly CollectionFilter[], filter: number, sort: number): CollectionUnit[] {
  const f = filters[filter];
  const list = units.filter((u) => !f || f.passes(u));
  listSort(list, SORTS[sort]?.compare ?? defaultOrder);
  let moved = 0;
  for (let i = list.length - 1; i >= moved; i--) {
    const u = list[i]!;
    if (!u.owned && u.canPromote) {
      list.splice(i, 1);
      list.unshift(u);
      moved++;
    }
  }
  return list;
}

// ---- the guide's ids ---------------------------------------------------------------------------------------------

/**
 * The card (its index in the list as shown) a guide step names on the collection's characters: the first unit of the
 * list (of the hero or villain category when the id says) that can be trained / has an ability to upgrade / a piece of
 * gear to equip; the first card the player cannot unlock now (one owned, or not unlockable yet); a unit by id; the unit
 * (the first owned at that gear tier) with an unequipped slot whose piece is not held and can be crafted. -1: none.
 */
export function inventoryTargetIndex(list: readonly CollectionUnit[], t: InventoryTarget, gd: Gamedata, player: Player): number {
  const owned = heldBy(player);
  const items = gd.byId("inventoryItem");
  const constants = gd.single("constants");
  const category = (side: "hero" | "villain") => Number(constants[side === "hero" ? "heroUnitCategory" : "villainUnitCategory"] ?? -1);
  const ofSide = (u: CollectionUnit, side: UnitSide) => side === null || ((u.row.categories as unknown[] | undefined) ?? []).map(Number).includes(category(side));
  switch (t.kind) {
    case "train": {
      const table = trainingTable(gd);
      return list.findIndex((u) => ofSide(u, t.side) && !!u.owned && trainingStatus(u.owned, Number(player.level), owned, table) === "can-train");
    }
    case "abilityUpgrade":
      return list.findIndex((u) => ofSide(u, t.side) && !!u.owned && canUpgradeAnyAbility(u.row, u.owned, owned));
    case "equipGear":
      return list.findIndex((u) => ofSide(u, t.side) && !!u.owned && canEquipGear(u.owned, u.row, owned, items));
    case "firstUnlocked":
      return list.findIndex((u) => !!u.owned || !u.canPromote);
    case "unit":
      return list.findIndex((u) => BigInt(u.id) === t.unitId);
    case "craftGear": {
      const unit = unitCraftingUnownedAt(player, gd, t.tier, owned);
      return unit ? list.findIndex((u) => BigInt(u.id) === unit.definitionId) : -1;
    }
  }
}
