// A small made-up gamedata set for the unit screens' tests: one unit row (abilities, gear tiers, categories, skins),
// the training and promotion tables, a few items (gear, a craftable gear item and its ingredient) and categories.
import { create } from "@bufbuild/protobuf";
import { Gamedata } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { PlayerSchema, UnitSchema, type Player, type Unit } from "../../src/gen/serverproto_pb";

export const HERO = 1001;
export const TOKENS = 7001;
export const POTIONS = 26;
export const GOLD = 13;
export const GEMS = 31;
export const SPELL = 700;
export const SPELL_SHARDS = 701;
export const EMOTE = 710;
/** a talisman (and PIN_ITEM + 1, an obscured one) */
export const PIN_ITEM = 720;
export const GEAR = { a: 5001, b: 5002, c: 5003, d: 5004, e: 5005, f: 5006, craftable: 5007, thread: 5008 };
export const CATEGORY = { hero: 1, origin: 2, role: 3, standard: 4 };

const level = (gearTier: number, ingredients: { itemId: number; count: number }[] = [], description = "D") => ({
  description,
  previewUpgradeDescription: "P",
  upgradeIcon: "icons_up/up",
  requirements: { level: 0, gearTier },
  ...(ingredients.length ? { recipe: { ingredients } } : {}),
});

export const HERO_ROW = {
  id: HERO,
  nameKey: "HERO_NAME",
  prefab: "unit_hero/u_hr_hero",
  icon: "icons_units_hero/portrait_hero",
  promotionMaterial: TOKENS,
  unlockRarity: 2,
  statProgressionTable: 40,
  gearSlotTable: 41,
  visualTierCategory: 900,
  mysteryDetails: false,
  useAbilityIds: true,
  categories: [CATEGORY.standard, CATEGORY.origin, CATEGORY.hero, CATEGORY.role],
  skins: [{ skinItemId: 8001, nameKey: "HERO_SKIN_NAME", prefab: "unit_hero_skin/u_hr_hero_skin", unitIcon: "icons/skin" }],
  baseStats: { offense: 10, defense: 20, health: 300, recovery: 5, critChance: 0.05, critPower: 1.5, speed: 100, potency: 0.1, tenacity: 0.2, accuracy: 0, evasion: 0.025 },
  abilities: [
    { id: 0, nameKey: "HERO_BASIC", icon: "icons_units_hero/basic", abilityType: "BASIC", detailsSortOrder: 0, levels: [level(1), level(3, [{ itemId: 133, count: 50 }, { itemId: GOLD, count: 5000 }])] },
    { id: 2, nameKey: "HERO_LEADER", icon: "icons_units_hero/leader", abilityType: "LEADER", detailsSortOrder: 3, levels: [level(5)] },
    { id: 1, nameKey: "HERO_PASSIVE", icon: "icons_units_hero/passive", abilityType: "PROC", detailsSortOrder: 1, levels: [level(2), level(2)] },
  ],
  gearTiers: [
    {
      slot: [
        { gearItem: GEAR.a, requiredUnitLevel: 1, offense: true },
        { gearItem: GEAR.b, requiredUnitLevel: 1, offense: true, health: true },
        { gearItem: GEAR.c, requiredUnitLevel: 20 },
        { gearItem: GEAR.d, requiredUnitLevel: 1 },
        { gearItem: GEAR.craftable, requiredUnitLevel: 1 },
        { gearItem: GEAR.f, requiredUnitLevel: 1 },
      ],
    },
    { slot: [{ gearItem: GEAR.a, requiredUnitLevel: 30 }] },
  ],
};

export const TABLES = {
  unit: [HERO_ROW],
  unitCategory: [
    { id: CATEGORY.hero, nameKey: "CAT_HERO", type: "PRIMARY" },
    { id: CATEGORY.origin, nameKey: "CAT_KINGDOM", type: "ORIGIN", icon: "affinity_kingdom" },
    { id: CATEGORY.role, nameKey: "CAT_SUPPORT", type: "ROLE", icon: "role_support" },
    { id: CATEGORY.standard, nameKey: "CAT_MOVIE", type: "STANDARD" },
  ],
  statProgressionTable: [{ id: 40, growthAtRarity: [{ baseMultiplier: 0.1, offense: 0.25, defense: 0.25, health: 0.8 }, { baseMultiplier: 0.2, offense: 0.5, defense: 0.25, health: 0.7 }] }],
  gearSlotTable: [{ id: 41, data: { offense: { tier: [{ value: [10, 7] }] }, health: { tier: [{ value: [100, 60] }] } } }],
  unitTierVisualDef: [{ id: 900, unitNameFontColor: { r: 255, g: 0, b: 0, a: 1 }, fontGlowColor: { r: 0, g: 255, b: 0, a: 0.5 }, fontUnderlayColor: { r: 0, g: 0, b: 255, a: 1 } }],
  unitTrainingTable: [
    {
      id: 11,
      trainingMaterial: POTIONS,
      trainingCurrencyItem: GOLD,
      // reaching level i costs row i; levels 0..6
      levelRecipe: [
        { xpAmount: 0, currencyCost: 0 },
        { xpAmount: 0, currencyCost: 0 },
        { xpAmount: 10, currencyCost: 100 },
        { xpAmount: 20, currencyCost: 200 },
        { xpAmount: 30, currencyCost: 300 },
        { xpAmount: 40, currencyCost: 400 },
        { xpAmount: 50, currencyCost: 500 },
      ],
    },
  ],
  unitPromotionTable: [
    {
      id: 12,
      promotionCurrencyItem: GOLD,
      unlockIgnoresCurrencyCost: true,
      rarityLevelRecipe: [
        { promotionMaterialCount: 0, currencyCost: 0 },
        { promotionMaterialCount: 10, currencyCost: 0 },
        { promotionMaterialCount: 15, currencyCost: 1000 },
        { promotionMaterialCount: 25, currencyCost: 2000 },
      ],
    },
  ],
  constants: [
    {
      limitedPinPageCollection: 963,
      passportSeasonPinPageCollection: 964,
      unitTrainingTableRef: 11,
      unitPromotionTableRef: 12,
      gearTierColors: [{ r: 255, g: 255, b: 255, a: 1 }, { r: 0, g: 255, b: 0, a: 1 }, { r: 0, g: 0, b: 255, a: 1 }],
      gemToCurrencyConversions: { currencyItems: [{ item: GOLD }, { item: POTIONS }], gemInventoryItem: GEMS },
    },
  ],
  inventoryItem: [
    ...Object.values(GEAR)
      .filter((id) => id !== GEAR.craftable)
      .map((id) => ({ id, icon: `icons_gear/g${id}`, recipe: {} })),
    { id: GEAR.craftable, icon: "icons_gear/craftable", recipe: { ingredients: [{ itemId: GEAR.thread, count: 3 }] } },
    { id: TOKENS, icon: "icons_shards/hero" },
    { id: GOLD, icon: "icons_currency/gold" },
    { id: SPELL_SHARDS, type: "SPELL_MATERIAL", icon: "icons_spells/shards" },
    { id: EMOTE, type: "EMOTE", subData_type: "EmoteSubData", subData: { showInInventory: true }, nameKey: "EMOTE_NAME", icon: "icons_emotes/wave" },
    { id: PIN_ITEM, type: "ACHIEVEMENT_PIN", icon: "icons_pins/pin" },
  ],
  /** a spell: unlocked with 30 shards, its second level with 60 and gold */
  spell: [
    {
      id: SPELL,
      nameKey: "SPELL_NAME",
      icon: "icons_spells/spell",
      inventoryIcon: "icons_spells/spell_lg",
      obtainable: true,
      categories: [],
      balanceVars: [{ values: [2, 3] }],
      levels: [
        { recipe: { ingredients: [{ itemId: SPELL_SHARDS, count: 30 }] }, description: "SPELL_DESC", previewUpgradeDescription: "SPELL_UNLOCK" },
        { recipe: { ingredients: [{ itemId: SPELL_SHARDS, count: 60 }, { itemId: GOLD, count: 500 }] }, description: "SPELL_DESC", previewUpgradeDescription: "SPELL_UP" },
      ],
    },
  ],
  spellCategory: [],
  stamps: [{ id: 1, killSwitch: false, isFeatureAgeGated: false }],
  pinPageCollection: [
    { id: 960, title: "PAGE_B", sortOrder: 100, pages: [{ layout: "GRID", pinItems: [{ pin: PIN_ITEM, obscureIcon: false }] }] },
    { id: 961, title: "PAGE_A", sortOrder: 0, pages: [{ layout: "GRID", pinItems: [{ pin: PIN_ITEM + 1, obscureIcon: true }] }] },
    { id: 962, title: "PAGE_EMPTY", sortOrder: 50, pages: [{ layout: "GRID" }] },
    { id: 963, title: "PAGE_LIMITED", sortOrder: 600, pages: [{ layout: "GRID", pinItems: [] }] },
  ],
};

export const LOC = new Loc(
  parseLoc(
    [
      "HERO_NAME|HERO",
      "SPELL_DESC|Hits {0} foes.",
      "HERO_SKIN_NAME|SKINNED HERO",
      "HERO_BASIC|STRIKE",
      "HERO_LEADER|COMMAND",
      "HERO_PASSIVE|LUCK",
      "CAT_HERO|HERO",
      "CAT_KINGDOM|KINGDOM",
      "CAT_SUPPORT|SUPPORT",
      "CAT_MOVIE|THE MOVIE",
      "LIST_SEPARATOR|;  ",
      "UNIT_DETAILS_LEVEL|LEVEL: {0}",
      "UNIT_DETAILS_GEAR_TIER|GEAR TIER: {0}",
      "UNIT_ABILITY_LEVEL|LVL {0}",
      "UNIT_ABILITY_TYPE_BASIC|BASIC",
      "UNIT_ABILITY_TYPE_LEADER|LEADER",
      "UNIT_ABILITY_TYPE_PROC|CHANCE (Auto)",
      "UNIT_DETAILS_GEAR_STATE_EQUIP|EQUIP",
      "UNIT_DETAILS_GEAR_STATE_CRAFT|COMBINE",
      "UNIT_DETAILS_GEAR_STATE_FIND|FIND",
      "UNIT_DETAILS_LOCKED_CHARACTER_DESCRIPTION|COLLECT {0} TOKENS<br>TO UNLOCK<br>{1}",
      "UNIT_STAT_OFFENSE|OFFENSE",
      "UNIT_STAT_OFFENSE_DESC|How much damage.",
      "UNIT_STAT_CRIT_CHANCE|CRIT CHANCE",
      "UNIT_TRAINING_MAX|MAX {0}",
    ].join("\n"),
  ),
);

export const gamedata = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, structuredClone(TABLES[n as keyof typeof TABLES])])) }, LOC, Object.keys(TABLES));

export function heroUnit(fields: Partial<Record<string, unknown>> = {}): Unit {
  return create(UnitSchema, {
    definitionId: BigInt(HERO),
    rarity: 2n,
    level: 3n,
    gearTier: 1n,
    gearSlotEquipped: [true, false, false, false, false, false],
    abilityLevel: [1n, 2n, 0n],
    powerRating: 12345n,
    offense: 1234n,
    defense: 567n,
    health: 89012n,
    recovery: 33n,
    critChance: 0.05,
    critPower: 1.5,
    speed: 101n,
    potency: 0.123456,
    tenacity: 0.2,
    accuracy: 0,
    evasion: 0.025,
    ...fields,
  });
}

export function playerWith(units: Unit[], items: Record<number, number>, level = 5): Player {
  return create(PlayerSchema, { level: BigInt(level), unitInventory: units, itemInventory: Object.entries(items).map(([id, count]) => ({ id: BigInt(id), count: BigInt(count) })) });
}
