// The ability upgrade view for one of a unit's abilities: the ability's card, one row per level (its preview text,
// upgrade icon, a check on levels owned, the selected row highlighted), the current level and its description, and
// for the selected level its requirements (character level, gear tier: green when met, red when not), its ingredients
// (owned / needed) and the UNLOCK / UPGRADE button, or "UPGRADE EARNED!" for a level already owned. Paths start below the
// view's root and were read from the v29 prefab.
import { canConvert } from "./gem-conversion";
import type { Gamedata, Row } from "../content/gamedata";
import { formatArg, type Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { itemFraction } from "../ui/number-format";
import { plainRichText } from "../ui/draw";
import { setActive, setText, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture, type Hidden } from "./bind";
import { bindItemIcon } from "./item-icon";
import { abilityRows, bindAbilityItem, categoriesOf, lookupSprite, nameKeyOf, viewFields, type AbilityRow } from "./unit-details-bindings";
import { abilityLevel, abilityLevels, abilityPreventReasons, type AbilityLevelRow, type AbilityPrevent, type Owned } from "./unit-upgrades";

export const ABILITY_VIEW = "ui_view_abilityupgradeview";

const O = "Overlay Canvas";
const I = `${O}/Ingredient Container`;
export const ABILITY = {
  title: `${O}/Title`,
  levels: `${O}/Ability Levels Scroll View Canvas/Scroll View/Viewport/Content`,
  card: `${O}/Ability List Item`,
  currentLevel: `${O}/Current Description Area/Ability Level`,
  currentDescription: `${O}/Current Description Area/Scroll View/Viewport/Ability Description`,
  ingredients: I,
  ingredientContent: `${I}/Ingredient Scroll View Canvas/Scroll View/Viewport/Content`,
  upgrade: `${I}/Upgrade Button`,
  /** FIND: in place of the upgrade button while an ingredient is missing that gems cannot buy */
  find: `${I}/Find Button`,
  upgradeText: `${I}/Upgrade Button/Text`,
  requirements: `${I}/Requirement Labels`,
  levelRequirement: `${I}/Requirement Labels/Level Requirement`,
  gearRequirement: `${I}/Requirement Labels/Gear Tier Requirement`,
  owned: `${I}/Level Owned Container`,
  category: `${O}/Origin Category`,
  categoryIcon: `${O}/Origin Category/Category Icon`,
  categoryName: `${O}/Origin Category/Category Name`,
  cycleLeft: `${O}/Cycle Left Button`,
  cycleRight: `${O}/Cycle Right Button`,
  background: "World Space/SpellHolder/Canvas",
  /** the background's parts the unit's tier effect colours */
  tierTint: { arcane: "World Space/SpellHolder/Canvas/Frame/Arcane Circle", background: "World Space/SpellHolder/Canvas/Main Background" },
} as const;
export const LEVEL_ITEM = { root: "Root", bg: "Root/BG", check: "Root/Check", prefix: "Root/Level Label Prefix", lock: "Root/Level Label Prefix/Lock", description: "Root/Level Description", icon: "Root/Upgrade Icon" } as const;
export const INGREDIENT_ITEM = { icon: "InventoryItemIconWidget", label: "Label", find: "Find Icon" } as const;

export const ABILITY_HIDDEN: readonly Hidden[] = [
  { path: `${O}/Locked Spell Ingredient Container`, why: "shown for spells only" },
  { path: `${I}/Requires Unit Unlock Label`, why: "the view opens for the player's own units only" },
];

/**
 * A text with .NET composite format items ("{0}", "{0:P0}", "{0:N0}": content/loc.ts formatArg). Items without a value
 * show "?" (values computed from the unit's stats are not worked out yet).
 */
export function formatText(text: string, args: readonly number[]): string {
  return text.replace(/\{(\d+)(?::([^}]*))?\}/g, (_, i: string, f?: string) => {
    const v = args[Number(i)];
    return v === undefined ? "?" : formatArg(v, f);
  });
}

/** the stats a balance var can be scaled by: its flag name, the unit's field */
const BALANCE_STATS = ["offense", "defense", "health", "recovery", "critChance", "critPower", "speed", "potency", "tenacity", "accuracy", "evasion"] as const;

/**
 * An ability description's values: each balance var's value at the unit's level of the ability (its first value when
 * locked), times every stat the var is flagged with (the unit's, or the row's base stats for a unit not owned), in
 * single precision.
 */
export function balanceVarValues(ability: Row, unit: Unit | undefined, def: Row, level?: number): number[] {
  const f = Math.fround;
  const base = (def.baseStats as Row | undefined) ?? {};
  const at = Math.max((level ?? (unit ? currentLevelOf(ability, unit, def) : 0)) - 1, 0);
  return ((ability.balanceVars as Row[] | undefined) ?? []).map((v) => {
    const values = (v.values as number[] | undefined) ?? [];
    if (at >= values.length) return 0;
    let x = f(values[at]!);
    for (const k of BALANCE_STATS) if (v[k] === true) x = f(x * f(Number(unit ? unit[k] : (base[k] ?? 0))));
    return x;
  });
}

/** the unit's level of an ability given by its row */
function currentLevelOf(ability: Row, unit: Unit, def: Row): number {
  const index = ((def.abilities as Row[] | undefined) ?? []).indexOf(ability);
  return index < 0 ? 0 : abilityLevel(unit, def, index);
}

export interface AbilityModel {
  title: string;
  /** the abilities in the details order (the cycle buttons move through them) */
  rows: AbilityRow[];
  /** the shown ability's place in `rows` */
  at: number;
  current: number;
  currentLevel: string;
  currentDescription: string;
  levels: { prefix: string; description: string; icon: string; owned: boolean; locked: boolean }[];
  selected: number;
  /** the selected level is already owned */
  earned: boolean;
  /** the selected level's requirements (null: none, as for spells); each shows only when it is set and unmet */
  requirements: { level: string; levelShown: boolean; gear: string; gearShown: boolean } | null;
  ingredients: { icon: string; label: string }[];
  button: string;
  prevent: AbilityPrevent[];
  /** the first missing ingredient gems cannot buy (FIND shows in place of the upgrade button), if any */
  findItem: number | null;
  /** the unit's origin category (its name and icon), shown beside the current level */
  origin: { label: string; icon: string } | null;
  /** the shown ability's level rows (for the request: the ability's id) */
  ability: { id: number; levels: AbilityLevelRow[] };
}

/** the first ingredient of a level still to buy that is missing and that gems cannot buy (null: none) */
function missingToFind(lv: AbilityLevelRow | undefined, earned: boolean, owned: Owned, gd: Gamedata): number | null {
  if (!lv || earned) return null;
  const short = lv.ingredients.find((i) => owned(i.itemId) < i.count);
  return short && !canConvert(gd, short.itemId) ? short.itemId : null;
}

export function abilityModel(def: Row, unit: Unit, at: number, gd: Gamedata, loc: Loc, owned: Owned, selected?: number): AbilityModel {
  const rows = abilityRows(def, unit, loc);
  const row = rows[at]!;
  const ability = ((def.abilities as Row[] | undefined) ?? [])[row.index] ?? {};
  const levels = abilityLevels(ability);
  const current = row.level;
  const sel = Math.min(Math.max(selected ?? (current < 1 ? 1 : current), 0), Math.max(levels.length - 1, 0));
  const lv = levels[sel];
  const items = gd.byId("inventoryItem");
  const origin = categoriesOf(gd, def, "ORIGIN")[0];
  const shown = levels[Math.min(Math.max(current - 1, 0), levels.length - 1)];
  return {
    title: loc.t(nameKeyOf(def, unit.skinItemId)),
    rows,
    at,
    current,
    currentLevel: current === 0 ? loc.t("UNIT_ABILITY_LOCKED") : loc.t("UNIT_ABILITY_LEVEL", current),
    currentDescription: shown ? formatText(loc.t(shown.description), balanceVarValues(ability, unit, def)) : "",
    levels: levels.map((l, i) => ({
      prefix: loc.t("ABILITY_UPGRADE_LEVEL_PREVIEW_PREFIX", i + 1),
      description: formatText(loc.t(l.preview), (((ability.levels as Row[] | undefined)?.[i]?.previewUpgradeVars as number[] | undefined) ?? [])),
      icon: l.upgradeIcon,
      owned: i < current,
      locked: i >= current,
    })),
    selected: sel,
    earned: sel < current,
    requirements: {
      level: loc.t("UNIT_ABILITY_LEVEL_REQUIREMENT", lv?.requirements.level ?? 0),
      levelShown: Number(unit.level) < (lv?.requirements.level ?? 0),
      gear: loc.t("UNIT_ABILITY_GEAR_REQUIREMENT", lv?.requirements.gearTier ?? 0),
      gearShown: Number(unit.gearTier) < (lv?.requirements.gearTier ?? 0),
    },
    ingredients: (lv?.ingredients ?? []).map((ing) => ({ icon: String(items.get(ing.itemId)?.icon ?? ""), label: itemFraction(owned(ing.itemId), ing.count) })),
    button: current === 0 ? loc.t("ABILITY_UNLOCK_BUTTON") : loc.t("ABILITY_UPGRADE_BUTTON"),
    prevent: lv ? abilityPreventReasons(unit, lv, sel, current, owned) : ["upgrades-blocked"],
    findItem: missingToFind(lv, sel < current, owned, gd),
    origin: origin ? { label: loc.t(String(origin.nameKey ?? "")), icon: String(origin.icon ?? "") } : null,
    ability: { id: row.id, levels },
  };
}

/** The view's own colours (taken from a fresh view). */
export interface AbilityLook {
  met: Rgba;
  unmet: Rgba;
  selectedBg: Rgba;
  deselectedBg: Rgba;
}

export function abilityLook(view: UiTree): AbilityLook {
  const f = viewFields(view).colors;
  const template = view.root.find(ABILITY.levels).children[0];
  const c = template?.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  return {
    met: f["_serializedFields.RequirementsMetLabelColor"] ?? [0.28, 1, 0.47, 1],
    unmet: f["_serializedFields.RequirementsUnmetLabelColor"] ?? [1, 0.29, 0.44, 1],
    selectedBg: c._selectedBgColor ?? [0.54, 0.37, 1, 0.6],
    deselectedBg: c._deselectedBgColor ?? [0, 0, 0.06, 0.35],
  };
}

/** each list's item template: its first child as the prefab has it (a rebind may leave the list empty) */
const templates = new WeakMap<UiNode, UiNode | undefined>();
function templateOf(list: UiNode): UiNode | undefined {
  if (!templates.has(list)) templates.set(list, list.children[0]?.clone());
  return templates.get(list);
}

export function bindAbility(view: UiTree, m: AbilityModel, look: AbilityLook, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  for (const h of ABILITY_HIDDEN) setActive(at(h.path), false);
  setText(at(ABILITY.title), m.title);
  bindAbilityItem(at(ABILITY.card), m.rows[m.at]!, icons);
  setActive(at(ABILITY.cycleLeft), m.rows.length > 1);
  setActive(at(ABILITY.cycleRight), m.rows.length > 1);
  setText(at(ABILITY.currentLevel), m.currentLevel);
  setText(at(ABILITY.currentDescription), m.currentDescription);

  const list = at(ABILITY.levels);
  const template = templateOf(list);
  if (!template) throw new Error(`${view.bundle}: no level item under ${ABILITY.levels}`);
  list.children = m.levels.map((l, i) => {
    const item = template.clone();
    setActive(item, true);
    setText(item.find(LEVEL_ITEM.prefix), l.prefix);
    setText(item.find(LEVEL_ITEM.description), l.description);
    setActive(item.find(LEVEL_ITEM.check), l.owned);
    setActive(item.find(LEVEL_ITEM.lock), l.locked);
    setTexture(item.find(LEVEL_ITEM.icon), icons.get(l.icon));
    const bg = item.find(LEVEL_ITEM.bg).component("Image");
    if (bg) bg.color = [...(i === m.selected ? look.selectedBg : look.deselectedBg)];
    return item;
  });

  setActive(at(ABILITY.owned), m.earned);
  // a level or gear tier requirement unmet: neither UPGRADE nor FIND (the requirement shows)
  const unmet = m.prevent.includes("unmet-level") || m.prevent.includes("unmet-gear-tier");
  setActive(at(ABILITY.upgrade), !m.earned && !unmet && m.findItem === null);
  setActive(at(ABILITY.find), !m.earned && !unmet && m.findItem !== null);
  setActive(at(ABILITY.requirements), !m.earned && m.requirements !== null);
  setActive(at(`${I}/Ingredient Scroll View Canvas`), !m.earned && m.ingredients.length > 0);
  setText(at(ABILITY.upgradeText), m.button);
  if (m.requirements) {
    setText(at(ABILITY.levelRequirement), m.requirements.level);
    setText(at(ABILITY.gearRequirement), m.requirements.gear);
    const color = (p: string, met: boolean) => {
      const t = at(p).component("Text");
      if (t) t.color = [...(met ? look.met : look.unmet)];
    };
    setActive(at(ABILITY.levelRequirement), m.requirements.levelShown);
    setActive(at(ABILITY.gearRequirement), m.requirements.gearShown);
    color(ABILITY.levelRequirement, !m.requirements.levelShown);
    color(ABILITY.gearRequirement, !m.requirements.gearShown);
  }

  const content = at(ABILITY.ingredientContent);
  const ingredient = templateOf(content);
  if (ingredient) {
    content.children = m.ingredients.map((ing) => {
      const item = ingredient.clone();
      setActive(item, true);
      bindItemIcon(item.find(INGREDIENT_ITEM.icon), ing.icon, icons);
      setText(item.find(INGREDIENT_ITEM.label), ing.label);
      return item;
    });
  }

  setActive(at(ABILITY.category), m.origin !== null);
  if (m.origin) {
    setText(at(ABILITY.categoryName), m.origin.label);
    const img = at(ABILITY.categoryIcon).component("Image");
    const sprite = lookupSprite(view.root, "_serializedFields.CategorySpriteLookup", m.origin.icon);
    if (img && sprite) img.sprite = sprite;
  }
}

/** what a level row's height is made of, as drawn: its description's height (preferred) and its level prefix's */
export interface LevelRowSize {
  description: number;
  prefix: number;
}

/**
 * Stacks the level rows as the view's level list group does: from the top, each row as wide as the list and as tall
 * as its description plus its prefix plus the group's padding, at least the group's minimum, the group's spacing
 * apart. `width`: the list's width as drawn; `sizes`: each row's parts as drawn (a first layout pass measures them).
 */
export function stackLevelRows(list: UiNode, width: number, sizes: readonly LevelRowSize[]): void {
  const n = list.components.find((c) => c.numberRefs && "_listItemHeightPadding" in c.numberRefs)?.numberRefs ?? {};
  // the list also carries a grid group; the level list's own group, after it, places the rows last
  for (const c of list.components) if (c.kind === "GridLayout" || c.kind === "LinearLayout") c.enabled = false;
  const spacing = n._spacing ?? 0;
  const pad = n._listItemHeightPadding ?? 0;
  const min = n._minListItemHeight ?? 0;
  let y = 0;
  list.children.forEach((row, i) => {
    const s = sizes[i];
    if (!row.rect || !s || !row.active) return;
    const h = Math.max(s.description + s.prefix + pad, min);
    row.rect = { anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: width / 2, y: -(y + h / 2) }, sizeDelta: { x: width, y: h } };
    y += h + spacing;
  });
}

/** Icons the view draws for a model. */
export function abilityIcons(m: AbilityModel): string[] {
  return [m.rows[m.at]!.icon, ...m.levels.map((l) => l.icon), ...m.ingredients.map((i) => i.icon)].filter(Boolean);
}

export function abilityTexts(view: UiTree) {
  const at = (p: string) => view.root.find(p);
  const t = (p: string) => at(p).component("Text")?.text ?? "";
  return {
    title: t(ABILITY.title),
    currentLevel: t(ABILITY.currentLevel),
    levels: at(ABILITY.levels).children.map((i) => [i.find(LEVEL_ITEM.prefix).component("Text")!.text, i.find(LEVEL_ITEM.description).component("Text")!.text, i.find(LEVEL_ITEM.check).active]),
    button: at(ABILITY.upgrade).active ? t(ABILITY.upgradeText) : null,
    /** FIND shows in place of the button */
    find: at(ABILITY.find).active,
    earned: at(ABILITY.owned).active,
    /** the requirement labels shown */
    requirements: [ABILITY.levelRequirement, ABILITY.gearRequirement].filter((p) => at(p).active).map(t),
    ingredients: at(ABILITY.ingredientContent).children.map((i) => plainRichText(i.find(INGREDIENT_ITEM.label).component("Text")!.text)),
    category: at(ABILITY.category).active ? t(ABILITY.categoryName) : null,
  };
}
