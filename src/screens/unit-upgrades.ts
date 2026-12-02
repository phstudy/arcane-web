// The rules the unit screens decide with before they send an upgrade (level up, promote / unlock, gear, abilities):
// what each costs, whether a button is offered or enabled, which message a refused tap shows. Pure functions of the
// player's unit, its gamedata row and what the player owns; the server checks everything again and answers with the
// changed unit and items (applied by Session.applyPlayer).
import type { Gamedata, Row } from "../content/gamedata";
import type { Player, Unit } from "../gen/serverproto_pb";

/** the gamedata tables these rules read */
export const UPGRADE_TABLES = ["unit", "constants", "inventoryItem", "unitTrainingTable", "unitPromotionTable", "statProgressionTable", "gearSlotTable"];

export const GOLD = 13;

/** How many of an item the player holds. */
export type Owned = (itemId: number) => number;

export function ownedBy(player: Player): Owned {
  const counts = new Map<number, number>();
  for (const i of player.itemInventory) counts.set(Number(i.id), (counts.get(Number(i.id)) ?? 0) + Number(i.count));
  return (id) => counts.get(id) ?? 0;
}

export interface TrainingTable {
  /** the level-up potions */
  material: number;
  /** gold */
  currency: number;
  /** by level: what reaching it from the level below costs (the first two rows are free) */
  recipe: { xp: number; gold: number }[];
}

export interface PromotionTable {
  currency: number;
  /** by rarity: what reaching it from the rarity below costs */
  recipe: { tokens: number; gold: number }[];
  unlockIgnoresCurrencyCost: boolean;
}

function tableByRef(gd: Gamedata, table: string, ref: string): Row {
  const id = Number(gd.single("constants")[ref] ?? 0);
  const rows = gd.table(table);
  return rows.find((r) => Number(r.id) === id) ?? rows[0] ?? {};
}

export function trainingTable(gd: Gamedata): TrainingTable {
  const t = tableByRef(gd, "unitTrainingTable", "unitTrainingTableRef");
  return {
    material: Number(t.trainingMaterial ?? 26),
    currency: Number(t.trainingCurrencyItem ?? GOLD),
    recipe: ((t.levelRecipe as Row[] | undefined) ?? []).map((r) => ({ xp: Number(r.xpAmount ?? 0), gold: Number(r.currencyCost ?? 0) })),
  };
}

export function promotionTable(gd: Gamedata): PromotionTable {
  const t = tableByRef(gd, "unitPromotionTable", "unitPromotionTableRef");
  return {
    currency: Number(t.promotionCurrencyItem ?? GOLD),
    recipe: ((t.rarityLevelRecipe as Row[] | undefined) ?? []).map((r) => ({ tokens: Number(r.promotionMaterialCount ?? 0), gold: Number(r.currencyCost ?? 0) })),
    unlockIgnoresCurrencyCost: t.unlockIgnoresCurrencyCost === true,
  };
}

/** Items the player can buy with gems when short (the insufficient-funds flow offers a conversion instead of refusing). */
export function gemConvertible(gd: Gamedata): Set<number> {
  const conv = gd.single("constants").gemToCurrencyConversions as { currencyItems?: { item?: number }[] } | undefined;
  return new Set((conv?.currencyItems ?? []).map((c) => Number(c.item ?? 0)));
}

// --- level up ---------------------------------------------------------------------------------------------------------

export type TrainingStatus = "can-train" | "max-level" | "capped-at-player-level" | "insufficient-materials" | "insufficient-currency";

/** The level-up button's state: refused at the last level or the player's level; short of potions or gold it still opens. */
export function trainingStatus(unit: Unit, playerLevel: number, owned: Owned, t: TrainingTable): TrainingStatus {
  const next = Number(unit.level) + 1;
  if (next >= t.recipe.length) return "max-level";
  if (playerLevel < next) return "capped-at-player-level";
  const cost = t.recipe[next]!;
  if (owned(t.material) < cost.xp) return "insufficient-materials";
  if (owned(t.currency) < cost.gold) return "insufficient-currency";
  return "can-train";
}

/** The Loc key of the toast a refused level up shows. */
export const TRAINING_REFUSED: Partial<Record<TrainingStatus, string>> = {
  "max-level": "UNIT_TRAINING_STATUS_UNIT_MAX_LEVEL",
  "capped-at-player-level": "UNIT_TRAINING_STATUS_CAPPED_AT_PLAYER_LEVEL",
};

/** What going from `from` to `to` costs: the sum of the levels in between. */
export function trainingCost(from: number, to: number, t: TrainingTable): { xp: number; gold: number } {
  let xp = 0;
  let gold = 0;
  for (let lv = from + 1; lv <= to && lv < t.recipe.length; lv++) {
    xp += t.recipe[lv]!.xp;
    gold += t.recipe[lv]!.gold;
  }
  return { xp, gold };
}

export interface TrainingRange {
  /** the slider: from the unit's level to the player's level */
  min: number;
  max: number;
  /** where the slider starts: the highest level affordable (at least one up), at most the player's level */
  initial: number;
  /** the highest level the potions and gold on hand reach, when that is below the player's level (the "MAX" marker) */
  capped: number | null;
}

export function trainingRange(unit: Unit, playerLevel: number, owned: Owned, t: TrainingTable): TrainingRange {
  const level = Number(unit.level);
  const mats = owned(t.material);
  const gold = owned(t.currency);
  let xp = 0;
  let coins = 0;
  let affordMax = t.recipe.length - 1;
  let stoppedOnCost = false;
  for (let lv = level + 1; lv < t.recipe.length; lv++) {
    xp += t.recipe[lv]!.xp;
    coins += t.recipe[lv]!.gold;
    if (xp > mats || coins > gold) {
      affordMax = lv - 1;
      stoppedOnCost = true;
      break;
    }
  }
  const capped = stoppedOnCost && affordMax < playerLevel ? affordMax : null;
  return { min: level, max: playerLevel, initial: Math.min(Math.max(affordMax, level + 1), playerLevel), capped };
}

/** the stats a level up changes */
export const LEVEL_STATS = ["offense", "defense", "health"] as const;
export type LevelStat = (typeof LEVEL_STATS)[number];

/** a unit's stats as the gamedata names them (its base stats, gear slots, merit items and sorcerer stones) */
export const UNIT_STATS = ["offense", "defense", "health", "recovery", "critChance", "critPower", "attackSpeed", "speed", "potency", "tenacity", "accuracy", "evasion"] as const;
export type UnitStat = (typeof UNIT_STATS)[number];
/** the stats kept as whole numbers (the others are fractions: 0.05 is 5 %) */
export const WHOLE_STATS: ReadonlySet<UnitStat> = new Set(["offense", "defense", "health", "recovery", "speed"]);

/**
 * A unit's stats at `level` before any sorcerer stone: the row's base stats (plus its star progression entry), offense / defense / health grown per level
 * at its rarity, plus its gear (every slot of the tiers below, the equipped slots of its tier) and its tier's merit
 * item; attack speed is multiplied by its bonus, the whole stats are rounded down.
 */
export function statsBeforeStone(def: Row, unit: Unit, level: number, gd: Gamedata): Record<UnitStat, number> {
  const f = Math.fround;
  // the row's star progression: its own rarity's entry (not a running sum) adds to the base stats, which the level
  // growth then multiplies
  const stars = (def.rarityProgression as Row[] | undefined) ?? [];
  const star = stars[Number(unit.rarity) - 1] ?? {};
  const baseRow = (def.baseStats as Row | undefined) ?? {};
  const base: Row = Object.fromEntries(UNIT_STATS.map((k) => [k, Number(baseRow[k] ?? 0) + Number(star[k] ?? 0)]));
  const growth = ((gd.byId("statProgressionTable").get(Number(def.statProgressionTable ?? 0))?.growthAtRarity as Row[] | undefined) ?? []);
  const rarity = Number(unit.rarity);
  const g = growth.length && rarity >= 1 && level >= 1 ? growth[Math.min(rarity, growth.length) - 1] : undefined;
  const slotTable = ((gd.byId("gearSlotTable").get(Number(def.gearSlotTable ?? 0))?.data as Row | undefined) ?? {});
  const tiers = (def.gearTiers as Row[] | undefined) ?? [];
  const tier = Number(unit.gearTier);
  const out = {} as Record<UnitStat, number>;
  for (const k of UNIT_STATS) {
    const b = Number(base[k] ?? 0);
    let bonus = 0;
    if (g && (LEVEL_STATS as readonly string[]).includes(k)) bonus += b * f(f(f(Number(g.baseMultiplier ?? 0)) * f(Number(g[k] ?? 0))) * (level - 1));
    for (let t = 0; t < Math.min(tier, tiers.length); t++) {
      const slots = (tiers[t]!.slot as Row[] | undefined) ?? [];
      slots.forEach((slot, i) => {
        if (t === tier - 1 && !unit.gearSlotEquipped[i]) return;
        if (!slot[k]) return;
        const flagged = Object.keys(slot).filter((key) => slot[key] === true).length;
        const values = ((((slotTable[k] as Row | undefined)?.tier as Row[] | undefined) ?? [])[t]?.value as number[] | undefined) ?? [];
        if (values.length) bonus += values[Math.min(flagged, values.length) - 1]!;
      });
    }
    for (const merit of (def.gearTierMeritItems as Row[] | undefined) ?? [])
      if (Number(merit.tierGrantedAt ?? 0) === tier) bonus += Number(((merit.stats as Row | undefined) ?? {})[k] ?? 0);
    const v = k === "attackSpeed" ? b * (1 + bonus) : b + bonus;
    out[k] = WHOLE_STATS.has(k) ? Math.floor(v) : v;
  }
  return out;
}

/** A unit's offense, defense and health at `level` before any sorcerer stone. */
export function statsAtLevel(def: Row, unit: Unit, level: number, gd: Gamedata): Record<LevelStat, number> {
  const all = statsBeforeStone(def, unit, level, gd);
  return { offense: all.offense, defense: all.defense, health: all.health };
}

/** What a level up to `level` makes of the unit's offense, defense and health (its current values moved by the change). */
export function trainingPreview(def: Row, unit: Unit, level: number, gd: Gamedata): Record<LevelStat, number> {
  const now = statsAtLevel(def, unit, Number(unit.level), gd);
  const then = statsAtLevel(def, unit, level, gd);
  const out = {} as Record<LevelStat, number>;
  for (const k of LEVEL_STATS) out[k] = Number(unit[k]) + then[k] - now[k];
  return out;
}

// --- promotion / unlock -----------------------------------------------------------------------------------------------

/** The last rarity a unit can reach. */
export const maxRarity = (t: PromotionTable) => t.recipe.length - 1;

/** Shards the next star needs (owned), or unlocking needs (not owned); 0 at the last star. */
export function promotionMaterialRequired(def: Row, unit: Unit | undefined, t: PromotionTable): number {
  if (unit) {
    const next = Number(unit.rarity) + 1;
    return next <= maxRarity(t) ? t.recipe[next]!.tokens : 0;
  }
  const unlockAt = Math.max(1, Number(def.unlockRarity ?? 1));
  return t.recipe.slice(1, unlockAt + 1).reduce((n, r) => n + r.tokens, 0);
}

/** Gold the next star (owned) or unlocking (not owned) costs. */
export function promotionGoldCost(def: Row, unit: Unit | undefined, t: PromotionTable): number {
  if (unit) {
    const next = Number(unit.rarity) + 1;
    return next <= maxRarity(t) ? t.recipe[next]!.gold : 0;
  }
  if (t.unlockIgnoresCurrencyCost) return 0;
  return t.recipe[Math.max(1, Number(def.unlockRarity ?? 1))]?.gold ?? 0;
}

/** Promote / unlock goes out only when the shards and the gold are on hand (otherwise the button is not offered). */
export function canPromote(def: Row, unit: Unit | undefined, owned: Owned, t: PromotionTable): boolean {
  if (unit && Number(unit.rarity) >= maxRarity(t)) return false;
  const need = promotionMaterialRequired(def, unit, t);
  return need !== 0 && owned(Number(def.promotionMaterial ?? 0)) >= need && owned(t.currency) >= promotionGoldCost(def, unit, t);
}

// --- gear ---------------------------------------------------------------------------------------------------------------

export type GearSlotState = "unequipped" | "equipped" | "can-equip" | "can-equip-fails-requirements" | "can-craft" | "can-craft-fails-requirements" | "undefined";

export interface GearSlot {
  gearItem: number;
  requiredUnitLevel: number;
}

/** The slots of the unit's current gear tier (empty when the tier has no row). */
export function gearSlots(def: Row, unit: Unit): GearSlot[] {
  const tiers = (def.gearTiers as Row[] | undefined) ?? [];
  const tier = tiers[Number(unit.gearTier) - 1];
  return ((tier?.slot as Row[] | undefined) ?? []).map((s) => ({ gearItem: Number(s.gearItem ?? 0), requiredUnitLevel: Number(s.requiredUnitLevel ?? 0) }));
}

/**
 * The gear pieces the player's units can use: for each owned unit, every slot of its current gear tier not equipped
 * yet gives its piece and, through the piece's recipe, every gear piece it is made of (and theirs in turn).
 */
export function usableGear(units: readonly Unit[], defs: ReadonlyMap<number, Row>, items: ReadonlyMap<number, Row>): Set<number> {
  const out = new Set<number>();
  const addRecipe = (id: number) => {
    for (const i of recipeOf(items, id)?.ingredients ?? []) {
      if (items.get(i.itemId)?.type !== "UNIT_GEAR") continue;
      out.add(i.itemId);
      addRecipe(i.itemId);
    }
  };
  for (const u of units) {
    const def = defs.get(Number(u.definitionId));
    if (!def) continue;
    gearSlots(def, u).forEach((s, i) => {
      if (u.gearSlotEquipped[i]) return;
      out.add(s.gearItem);
      addRecipe(s.gearItem);
    });
  }
  return out;
}

interface Recipe {
  ingredients: { itemId: number; count: number }[];
}
const recipeOf = (items: ReadonlyMap<number, Row>, id: number): Recipe | null => {
  const r = items.get(id)?.recipe as { ingredients?: Row[] } | undefined;
  return r ? { ingredients: (r.ingredients ?? []).map((i) => ({ itemId: Number(i.itemId ?? 0), count: Number(i.count ?? 0) })) } : null;
};

/**
 * Whether `amount` of an item can be crafted from what is owned: every ingredient owned (counting what the recipe's
 * other ingredients already use), or itself craftable for the part that is missing (unless `craftIngredients` is false:
 * then every ingredient must be owned).
 */
export function canCraft(itemId: number, owned: Owned, items: ReadonlyMap<number, Row>, amount = 1, craftIngredients = true): boolean {
  const used = new Map<number, number>();
  const craft = (recipe: Recipe | null, n: number): boolean => {
    if (!recipe || recipe.ingredients.length === 0) return false;
    for (const ing of recipe.ingredients) {
      const before = used.get(ing.itemId) ?? 0;
      const missing = before - owned(ing.itemId) + ing.count * n;
      if (missing < 1) used.set(ing.itemId, before + ing.count * n);
      else if (!craftIngredients || !items.has(ing.itemId) || !craft(recipeOf(items, ing.itemId), missing)) return false;
    }
    return true;
  };
  return craft(recipeOf(items, itemId), amount);
}

/**
 * The gear view opens scrolled to its end only for a slot still to be found (unequipped, not owned, not craftable)
 * whose item has a recipe: the original then shows that recipe's missing ingredients; otherwise it opens at its start
 * (the model card and the item).
 */
export function opensAtEnd(state: GearSlotState, gearItem: number, items: ReadonlyMap<number, Row>): boolean {
  return state === "unequipped" && (recipeOf(items, gearItem)?.ingredients.length ?? 0) > 0;
}

export function gearSlotState(unit: Unit, slots: readonly GearSlot[], index: number, owned: Owned, items: ReadonlyMap<number, Row>): GearSlotState {
  const slot = slots[index];
  if (!slot) return slots.length === 0 ? "unequipped" : "undefined";
  if (unit.gearSlotEquipped[index]) return "equipped";
  const meets = Number(unit.level) >= slot.requiredUnitLevel;
  if (owned(slot.gearItem) >= 1) return meets ? "can-equip" : "can-equip-fails-requirements";
  if (canCraft(slot.gearItem, owned, items)) return meets ? "can-craft" : "can-craft-fails-requirements";
  return "unequipped";
}

/** Every slot equipped and a tier above this one. */
export function canTierUpGear(unit: Unit, def: Row): boolean {
  return unit.gearSlotEquipped.every(Boolean) && Number(unit.gearTier) < ((def.gearTiers as Row[] | undefined) ?? []).length;
}

/** The Loc key (and whether it shows as an error) of the toast a slot's equip tap shows instead of equipping; null: equip. */
export function equipRefusal(state: GearSlotState): { key: string; negative: boolean } | null {
  if (state === "can-equip") return null;
  if (state === "equipped") return { key: "UNIT_GEAR_ALREADY_EQUIPPED", negative: false };
  if (state === "can-equip-fails-requirements") return { key: "UNIT_GEAR_FAILS_REQUIREMENTS", negative: true };
  return { key: "UNIT_GEAR_CANT_EQUIP", negative: true };
}

// --- abilities ----------------------------------------------------------------------------------------------------------

export interface AbilityLevelRow {
  description: string;
  preview: string;
  upgradeIcon: string;
  requirements: { level: number; gearTier: number };
  ingredients: { itemId: number; count: number }[];
}

export function abilityLevels(ability: Row): AbilityLevelRow[] {
  return ((ability.levels as Row[] | undefined) ?? []).map((l) => {
    const req = (l.requirements as Row | undefined) ?? {};
    const recipe = (l.recipe as { ingredients?: Row[] } | undefined) ?? {};
    return {
      description: String(l.description ?? ""),
      preview: String(l.previewUpgradeDescription ?? ""),
      upgradeIcon: String(l.upgradeIcon ?? ""),
      requirements: { level: Number(req.level ?? 0), gearTier: Number(req.gearTier ?? 0) },
      ingredients: (recipe.ingredients ?? []).map((i) => ({ itemId: Number(i.itemId ?? 0), count: Number(i.count ?? 0) })),
    };
  });
}

/** The id the unit's ability levels are kept under (the row's id when the unit uses ids, else its place). */
export function abilityId(def: Row, index: number): number {
  const abilities = (def.abilities as Row[] | undefined) ?? [];
  return def.useAbilityIds ? Number(abilities[index]?.id ?? index) : index;
}

/** The unit's level of an ability: 0 locked (or not owned), at most the ability's number of levels. */
export function abilityLevel(unit: Unit | undefined, def: Row, index: number): number {
  if (!unit) return 0;
  const id = abilityId(def, index);
  const ability = ((def.abilities as Row[] | undefined) ?? [])[index];
  const levels = ((ability?.levels as unknown[] | undefined) ?? []).length;
  const v = id >= 0 && id < unit.abilityLevel.length ? Number(unit.abilityLevel[id]) : 0;
  return Math.min(v, levels);
}

/** Why the selected level cannot be bought, in the order a refused tap reports them. */
export type AbilityPrevent = "upgrades-blocked" | "unit-locked" | "need-previous-level" | "unmet-gear-tier" | "unmet-level" | "missing-ingredients";

export const ABILITY_PREVENT_KEYS: Record<AbilityPrevent, string> = {
  "upgrades-blocked": "ABILITY_UPGRADE_PREVENT_UPGRADES_BLOCKED",
  "unit-locked": "ABILITY_UPGRADE_PREVENT_UNIT_LOCKED",
  "need-previous-level": "ABILITY_UPGRADE_PREVENT_NEED_PREVIOUS_LEVEL_UPGRADE",
  "unmet-gear-tier": "ABILITY_UPGRADE_PREVENT_UNMET_GEAR_TIER_REQUIREMENTS",
  "unmet-level": "ABILITY_UPGRADE_PREVENT_UNMET_LEVEL_REQUIREMENTS",
  "missing-ingredients": "ABILITY_UPGRADE_PREVENT_MISSING_INGREDIENTS",
};

/**
 * The reasons the level at `selected` (0-based) cannot be bought: in report order. `current` is the unit's level of
 * the ability (0: locked).
 */
export function abilityPreventReasons(unit: Unit | undefined, level: AbilityLevelRow, selected: number, current: number, owned: Owned, allowUpgrade = true): AbilityPrevent[] {
  const out: AbilityPrevent[] = [];
  if (!allowUpgrade) out.push("upgrades-blocked");
  if (!unit) out.push("unit-locked");
  if (current > 0 && current < selected) out.push("need-previous-level");
  if (unit && Number(unit.gearTier) < level.requirements.gearTier) out.push("unmet-gear-tier");
  if (unit && Number(unit.level) < level.requirements.level) out.push("unmet-level");
  if (level.ingredients.some((i) => owned(i.itemId) < i.count)) out.push("missing-ingredients");
  return out;
}

// --- buy and equip ------------------------------------------------------------------------------------------------------

/** A VIP player: the VIP time not run out (`now` in seconds). */
export const isVip = (player: Player, now: number): boolean => Number(player.vipExpireTimestamp) > now;

/** What buying a slot's item and equipping it at once costs (null: the item cannot be bought so). */
export function buyAndEquipCost(items: ReadonlyMap<number, Row>, gearItem: number): { item: number; count: number } | null {
  const c = items.get(gearItem)?.buyAndEquipCost as Row | undefined;
  const item = Number(c?.itemId ?? 0);
  return item ? { item, count: Number(c?.count ?? 0) } : null;
}

/**
 * Whether BUY AND EQUIP is offered for a slot instead of EQUIP: VIP players only, for an item with such a cost that is
 * neither equipped nor on hand, once the unit meets the slot's level.
 */
export function buyAndEquipEligible(vip: boolean, state: GearSlotState, cost: { count: number } | null, meets: boolean): boolean {
  if (!vip || !cost) return false;
  if (state === "equipped" || state === "can-equip" || state === "can-equip-fails-requirements" || state === "undefined") return false;
  return meets;
}

// --- badges -------------------------------------------------------------------------------------------------------------

/** Whether the ability (its place in the unit's row) can take its next level now (requirements met, every ingredient owned). */
export function canUpgradeAbility(def: Row, unit: Unit, index: number, owned: Owned): boolean {
  const ability = ((def.abilities as Row[] | undefined) ?? [])[index];
  if (!ability) return false;
  const next = abilityLevels(ability)[Math.max(abilityLevel(unit, def, index) - 1, 0) + 1];
  if (!next) return false;
  return Number(unit.level) >= next.requirements.level && Number(unit.gearTier) >= next.requirements.gearTier && next.ingredients.every((i) => owned(i.itemId) >= i.count);
}

export const canUpgradeAnyAbility = (def: Row, unit: Unit, owned: Owned): boolean => ((def.abilities as Row[] | undefined) ?? []).some((_, i) => canUpgradeAbility(def, unit, i, owned));

/** an owned unit's gear: a slot of its tier whose piece is on hand to equip */
export function canEquipGear(u: Unit, def: Row | undefined, owned: Owned, items: ReadonlyMap<number, Row>): boolean {
  if (!def) return false;
  const slots = gearSlots(def, u);
  return slots.some((_, i) => gearSlotState(u, slots, i, owned, items) === "can-equip");
}

/** the first slot of the unit's tier not equipped whose piece the player holds none of and can craft (-1: none) */
export function craftableUnownedSlot(u: Unit, def: Row, owned: Owned, items: ReadonlyMap<number, Row>): number {
  const slots = gearSlots(def, u);
  return slots.findIndex((s, i) => !u.gearSlotEquipped[i] && owned(s.gearItem) < 1 && gearSlotState(u, slots, i, owned, items) === "can-craft");
}

/** the first owned unit (inventory order) at gear tier `tier` with such a slot */
export function unitCraftingUnownedAt(player: Player, gd: Gamedata, tier: number, owned: Owned): Unit | undefined {
  const defs = gd.byId("unit");
  const items = gd.byId("inventoryItem");
  return player.unitInventory.find((u) => {
    const def = defs.get(Number(u.definitionId));
    return !!def && Number(u.gearTier) === tier && craftableUnownedSlot(u, def, owned, items) >= 0;
  });
}
