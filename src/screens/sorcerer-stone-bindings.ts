// The sorcerer stone view's data and bindings: the stone collections as tabs (each with how many of its stones the
// player owns), the selected collection's stones as a grid (owned count, what the stone adds to its stat, whether it can
// be crafted now), the unit's stats with what the selected stone would make of them, the stone the unit wears with its
// unequip cost, and the selected stone's buttons (EQUIP, CRAFT or FIND) and unmet requirements. The crafting popup
// shows a stone's recipe (the gold as the CRAFT button's cost, each other ingredient with how many are owned of how many
// it needs); the info popup is fixed text. Paths start below each view's root and were read from the v29 prefabs.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import type { LaidOut } from "../ui/layout";
import { abbreviated, grouped, itemFraction, percent } from "../ui/number-format";
import { plainRichText } from "../ui/draw";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { craftCurrency } from "./unit-crafting";
import { viewFields } from "./unit-details-bindings";
import { canCraft, statsBeforeStone, UPGRADE_TABLES, WHOLE_STATS, type Owned, type UnitStat } from "./unit-upgrades";

export const STONE_VIEW = "ui_view_sorcererstoneview";
/** the stone view's prefab (its 3D stage and camera) */
export const STONE_VIEW_PREFAB = "SorcererStoneView";
export const STONE_CRAFTING_VIEW = "ui_view_sorcererstonecraftingview";
export const STONE_INFO_VIEW = "ui_view_sorcererstoneinfoview";
export const STONE_TABLES = [...UPGRADE_TABLES, "sorcererStoneCollection"];

const O = "Overlay Canvas";
const L = `${O}/Left Area`;
const R = `${O}/Right Area`;
const LIST = `${R}/Stones Scroll Canvas/Scroll View`;
const CONTEXT = `${LIST}/Viewport/Content/Selected Context`;
const BUTTONS = `${CONTEXT}/Button Container`;
export const STONE = {
  /** the world-space canvas drawn behind the unit's model */
  background: "World Space/Canvas",
  spinner: `${O}/Spinner`,
  cycleLeft: `${O}/Cycle Buttons/Cycle Left Button`,
  cycleRight: `${O}/Cycle Buttons/Cycle Right Button`,
  info: `${L}/Banner/Info Button`,
  stats: `${L}/Stat Container`,
  currentStone: `${L}/Current Stone/Current Stone Image`,
  unequip: `${L}/Unequip Button`,
  swap: `${L}/Swap Button`,
  requiresLevel: `${L}/Requirements Container/Requires Level`,
  requiresRarity: `${L}/Requirements Container/Requires Rarity`,
  requiresGearTier: `${L}/Requirements Container/Requires Gear Tier`,
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  /** the stone list item of the view (the list's first child in the prefab) */
  item: `${LIST}/Viewport/Content/SorcererStoneListItem`,
  /** over the selected stone: its buttons */
  context: CONTEXT,
  equip: `${BUTTONS}/Equip Button`,
  crafting: `${BUTTONS}/Crafting Button`,
  find: `${BUTTONS}/Find Button`,
  tabName: `${R}/Tab Container/Current Tab Name`,
  tabs: `${R}/Tab Container/Tabs Grid`,
} as const;

/** below a stone list item */
export const STONE_ITEM = { icon: "Icon", count: "Count", selected: "Selected", canCraft: "Can Craft", stat: "Stat Label" } as const;
/** below a collection tab */
export const STONE_TAB = { button: "Selection Container", selected: "Selection Container/Selected", icon: "Selection Container/Icon", count: "Selection Container/Owned Count" } as const;

/** the stat rows in the view's order: the row's node, the unit's stat (power: its power rating) */
export const STONE_STAT_ROWS: readonly { row: string; stat: UnitStat | "power" }[] = [
  { row: "Offense", stat: "offense" },
  { row: "Defense", stat: "defense" },
  { row: "Health", stat: "health" },
  { row: "Recovery", stat: "recovery" },
  { row: "Crit Chance", stat: "critChance" },
  { row: "Crit Power", stat: "critPower" },
  { row: "Speed", stat: "speed" },
  { row: "Potency", stat: "potency" },
  { row: "Tenacity", stat: "tenacity" },
  { row: "Accuracy", stat: "accuracy" },
  { row: "Evasion", stat: "evasion" },
  { row: "Power", stat: "power" },
];

// --- data --------------------------------------------------------------------------------------------------------------

export interface Stone {
  id: number;
  name: string;
  icon: string;
  /** what it adds to the unit's stats: a whole stat multiplied by 1 + v, the others v added */
  stats: Partial<Record<UnitStat, number>>;
  power: number;
  unequipCost: { item: number; count: number } | null;
  requires: { level: number; rarity: number; gearTier: number };
  /** its recipe's ingredients (empty: it cannot be crafted) */
  recipe: { item: number; count: number }[];
}

export interface StoneCollection {
  name: string;
  icon: string;
  stones: number[];
}

/** A sorcerer stone item of the gamedata (null when the item is not one). */
export function stoneOf(row: Row | undefined, loc: Pick<Loc, "t">): Stone | null {
  if (!row || row.subData_type !== "SorcererStoneSubData") return null;
  const sub = (row.subData as Row | undefined) ?? {};
  const stats: Partial<Record<UnitStat, number>> = {};
  for (const k of Object.keys(sub)) {
    const v = Number(sub[k]);
    if (v > 0 && isUnitStat(k)) stats[k] = v;
  }
  const cost = sub.unequipCost as Row | undefined;
  const ingredients = (((row.recipe as Row | undefined)?.ingredients as Row[] | undefined) ?? []).map((i) => ({ item: Number(i.itemId ?? 0), count: Number(i.count ?? 0) }));
  return {
    id: Number(row.id),
    name: loc.t(String(row.nameKey ?? "")),
    icon: String(row.icon ?? ""),
    stats,
    power: Number(sub.unitPowerValue ?? 0),
    unequipCost: cost && Number(cost.count ?? 0) > 0 ? { item: Number(cost.itemId ?? 0), count: Number(cost.count ?? 0) } : null,
    requires: { level: Number(sub.requiredUnitLevel ?? 0), rarity: Number(sub.requiredUnitRarity ?? 0), gearTier: Number(sub.requiredUnitGearTier ?? 0) },
    recipe: ingredients,
  };
}

const STAT_NAMES = new Set<string>(["offense", "defense", "health", "recovery", "critChance", "critPower", "attackSpeed", "speed", "potency", "tenacity", "accuracy", "evasion"]);
const isUnitStat = (k: string): k is UnitStat => STAT_NAMES.has(k);

/** The stone collections as the constants list them (the tabs' order). */
export function stoneCollections(gd: Gamedata, loc: Pick<Loc, "t">): StoneCollection[] {
  const rows = gd.byId("sorcererStoneCollection");
  const ids = (gd.single("constants").sorcererStoneCollections as number[] | undefined) ?? [];
  return ids.flatMap((id) => {
    const r = rows.get(Number(id));
    return r ? [{ name: loc.t(String(r.nameKey ?? "")), icon: String(r.icon ?? ""), stones: ((r.stones as number[] | undefined) ?? []).map(Number) }] : [];
  });
}

/** The stat a stone raises and by how much (the last raised one in stat order, as the original reads it). */
export function primaryStat(stone: Stone): { stat: UnitStat; value: number } | null {
  let out: { stat: UnitStat; value: number } | null = null;
  for (const k of STAT_NAMES) if (isUnitStat(k) && (stone.stats[k] ?? 0) > 0) out = { stat: k, value: stone.stats[k]! };
  return out;
}

/** What a stone adds, as its list item shows it: "+4%" (crit chance, added) or "x10%" (a stat multiplied). */
export function stoneStatText(stone: Stone, loc: Pick<Loc, "t">): string {
  const p = primaryStat(stone);
  const value = Math.round((p?.value ?? 0) * 100 * 100) / 100; // two decimals at most ("0.##")
  const added = (stone.stats.critChance ?? 0) > 0;
  return loc.t(added ? "SORCERER_STONE_STAT_CHANGE_ADDITIVE" : "SORCERER_STONE_STAT_CHANGE_MULTIPLICATIVE", String(value));
}

/** A unit's stats before any stone with a stone applied: whole stats multiplied by 1 + v (rounded down), others v added. */
export function withStone(before: Record<UnitStat, number>, stone: Stone | null): Record<UnitStat, number> {
  const out = { ...before };
  if (!stone) return out;
  for (const [k, v] of Object.entries(stone.stats) as [UnitStat, number][]) out[k] = WHOLE_STATS.has(k) ? Math.floor(before[k] * (1 + v)) : before[k] + v;
  return out;
}

// --- the view's model --------------------------------------------------------------------------------------------------

export interface StoneRow {
  /** the stat's current value as the row shows it */
  current: string;
  /** the worn stone raises this stat (its name and value show in the worn colour) */
  worn: boolean;
  /** with the selected stone, when that changes it (null: the NEW label is hidden) */
  next: { text: string; up: boolean } | null;
}

export interface StoneItem {
  id: number;
  icon: string;
  owned: string;
  ownedAny: boolean;
  stat: string;
  selected: boolean;
  canCraft: boolean;
}

export interface StoneModel {
  rows: StoneRow[];
  /** the selected stone raises one of the unit's stats (or is the one worn); false: it gives the unit nothing */
  benefits: boolean;
  worn: { icon: string; cost: { icon: string; count: number } | null } | null;
  tabs: { icon: string; count: string; selected: boolean }[];
  tabName: string;
  items: StoneItem[];
  selected: number;
  buttons: { equip: boolean; unequip: boolean; swap: boolean; crafting: boolean; find: boolean };
  /** unmet requirements of the selected stone, as the view words them (null: met) */
  requires: { level: string | null; rarity: string | null; gearTier: string | null };
}

export interface StoneContext {
  gd: Gamedata;
  loc: Pick<Loc, "t">;
  owned: Owned;
  /** the tab shown (its place in the collections) */
  tab: number;
  /** the stone selected (0: none) */
  selected: number;
}

const valueText = (stat: UnitStat | "power", v: number): string => (stat === "power" || WHOLE_STATS.has(stat as UnitStat) ? grouped(Math.trunc(v)) : percent(v));

/** What the view shows of `unit` (its definition `def`) with the given tab and stone selected. */
export function stoneModel(def: Row, unit: Unit, c: StoneContext): StoneModel {
  const items = c.gd.byId("inventoryItem");
  const stone = (id: number) => (id ? stoneOf(items.get(id), c.loc) : null);
  const wornStone = stone(Number(unit.sorcererStoneId));
  const sel = stone(c.selected);
  const before = statsBeforeStone(def, unit, Number(unit.level), c.gd);
  const base = withStone(before, null);
  const next = withStone(before, sel);
  const current = (stat: UnitStat | "power"): number => (stat === "power" ? Number(unit.powerRating) : Number(unit[stat]));
  let benefits = false;
  const rows = STONE_STAT_ROWS.map(({ stat }): StoneRow => {
    const now = current(stat);
    const worn = stat !== "power" && (wornStone?.stats[stat] ?? 0) > 0;
    if (!sel) return { current: valueText(stat, now), worn, next: null };
    if (stat === "power") {
      const then = now - (wornStone?.power ?? 0) + sel.power;
      return { current: valueText(stat, now), worn, next: then === now ? null : { text: valueText(stat, then), up: then > now } };
    }
    const then = next[stat];
    if (then > base[stat]) benefits = true;
    const changed = WHOLE_STATS.has(stat) ? then !== now : Math.abs(then - now) >= 0.001;
    return { current: valueText(stat, now), worn, next: changed ? { text: valueText(stat, then), up: then > now } : null };
  });

  const collections = stoneCollections(c.gd, c.loc);
  const shown = collections[c.tab];
  const ownedOf = (ids: readonly number[]) => ids.reduce((n, id) => n + c.owned(id), 0);
  const listed = (shown?.stones ?? []).flatMap((id): StoneItem[] => {
    const s = stone(id);
    if (!s) return [];
    const have = c.owned(id);
    return [{ id, icon: s.icon, owned: abbreviated(have, "thousands"), ownedAny: have > 0, stat: stoneStatText(s, c.loc), selected: id === c.selected, canCraft: canCraft(id, c.owned, items, 1, false) }];
  });

  const req = sel?.requires ?? { level: 0, rarity: 0, gearTier: 0 };
  const meetsLevel = Number(unit.level) >= req.level;
  const meetsRarity = Number(unit.rarity) >= req.rarity;
  const meetsGear = Number(unit.gearTier) >= req.gearTier;
  const meets = meetsLevel && meetsRarity && meetsGear;
  const worn = Number(unit.sorcererStoneId);
  const owns = c.selected !== 0 && c.owned(c.selected) > 0;
  const swappable = owns && worn !== 0 && c.selected !== worn;
  const craftable = (sel?.recipe.length ?? 0) > 0;
  return {
    rows,
    benefits: benefits || (sel !== null && sel.id === worn),
    worn: wornStone ? { icon: wornStone.icon, cost: wornStone.unequipCost ? { icon: String(items.get(wornStone.unequipCost.item)?.icon ?? ""), count: wornStone.unequipCost.count } : null } : null,
    tabs: collections.map((col, i) => ({ icon: col.icon, count: grouped(ownedOf(col.stones)), selected: i === c.tab })),
    tabName: shown?.name ?? "",
    items: listed,
    selected: c.selected,
    buttons: { equip: owns && meets && worn === 0, unequip: worn !== 0 && !swappable, swap: swappable && meets, crafting: craftable, find: !craftable },
    requires: {
      level: meetsLevel ? null : c.loc.t("SORCERER_STONE_REQUIREMENT_LEVEL", String(req.level)),
      rarity: meetsRarity ? null : c.loc.t("SORCERER_STONE_REQUIREMENT_RARITY", String(req.rarity)),
      gearTier: meetsGear ? null : c.loc.t("SORCERER_STONE_REQUIREMENT_GEAR_TIER", String(req.gearTier)),
    },
  };
}

/** The icons a model shows (to locate before binding). */
export const stoneIcons = (m: StoneModel): string[] =>
  [...m.tabs.map((t) => t.icon), ...m.items.map((i) => i.icon), ...(m.worn ? [m.worn.icon, m.worn.cost?.icon ?? ""] : [])].filter(Boolean);

// --- binding -----------------------------------------------------------------------------------------------------------

/** the list item and the selected stone's buttons, taken out of the view's list once (the list is refilled per bind) */
const listParts = new WeakMap<UiTree, { item: UiNode; context: UiNode }>();

function partsOf(view: UiTree): { item: UiNode; context: UiNode } {
  let p = listParts.get(view);
  if (!p) {
    const content = view.root.find(STONE.content);
    const item = content.children.find((n) => n.name === "SorcererStoneListItem");
    const context = content.children.find((n) => n.name === "Selected Context");
    if (!item || !context) throw new Error(`${view.bundle}: the stone list has no list item or selected context`);
    p = { item, context };
    listParts.set(view, p);
  }
  return p;
}

const colorOf = (view: UiTree, field: string): Rgba | undefined => viewFields(view).colors[`_serializedFields.${field}`];

/** Binds the view to a model: its stat rows, worn stone, tabs, stone list and buttons. */
export function bindStones(view: UiTree, m: StoneModel, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  const { item: proto, context: contextProto } = partsOf(view);
  const colors = {
    worn: colorOf(view, "EquippedStatBonusColor"),
    plain: colorOf(view, "DefaultStatColor"),
    up: colorOf(view, "StatIncreaseColor"),
    down: colorOf(view, "StatDecreaseColor"),
  };
  const paint = (n: UiNode, c: Rgba | undefined) => {
    const t = n.component("Text");
    if (t && c) t.color = [...c];
  };
  STONE_STAT_ROWS.forEach(({ row }, i) => {
    const r = m.rows[i]!;
    const node = at(`${STONE.stats}/${row}`);
    setText(node.find("Current"), r.current);
    paint(node.find("Stat"), r.worn ? colors.worn : colors.plain);
    paint(node.find("Current"), r.worn ? colors.worn : colors.plain);
    setActive(node.find("New"), r.next !== null);
    if (r.next) {
      setText(node.find("New"), r.next.text);
      paint(node.find("New"), r.next.up ? colors.up : colors.down);
    }
  });

  // the worn stone: its icon (none: transparent) and its unequip cost on REMOVE and SWAP
  const current = at(STONE.currentStone);
  const raw = current.component("RawImage");
  const wornIcon = m.worn ? icons.get(m.worn.icon) : undefined;
  if (raw) {
    raw.texture = wornIcon ? { bundle: wornIcon.bundle, pathId: wornIcon.pathId } : null;
    raw.color = [raw.color[0], raw.color[1], raw.color[2], wornIcon ? 1 : 0];
  }
  for (const button of [STONE.unequip, STONE.swap]) {
    const b = at(button);
    setActive(b, button === STONE.unequip ? m.buttons.unequip : m.buttons.swap);
    const cost = m.worn?.cost;
    setActive(b.find("Cost Text"), cost !== null && cost !== undefined);
    if (cost) {
      setText(b.find("Cost Text"), grouped(cost.count));
      showTexture(b.find("Cost Text/Cost Image"), icons.get(cost.icon));
    }
  }
  const requirement = (path: string, text: string | null) => {
    setActive(at(path), text !== null);
    if (text !== null) setText(at(path), text);
  };
  requirement(STONE.requiresLevel, m.requires.level);
  requirement(STONE.requiresRarity, m.requires.rarity);
  requirement(STONE.requiresGearTier, m.requires.gearTier);

  // tabs: one per collection, the selected one raised and larger
  const tabs = at(STONE.tabs);
  const tabProto = tabs.children[0];
  if (tabProto) {
    const scale = tabProto.components.find((c) => c.numberRefs?._selectedScale !== undefined)?.numberRefs ?? {};
    tabs.children = m.tabs.map((t) => {
      const tab = tabProto.clone();
      const button = tab.find(STONE_TAB.button);
      setActive(tab.find(STONE_TAB.selected), t.selected);
      showTexture(tab.find(STONE_TAB.icon), icons.get(t.icon));
      setText(tab.find(STONE_TAB.count), t.count);
      if (t.selected && button.rect) {
        const s = scale._selectedScale ?? 1;
        button.scale = { x: s, y: s };
        button.rect.anchoredPosition = { x: button.rect.anchoredPosition.x + (scale["_selectedOffset.x"] ?? 0), y: button.rect.anchoredPosition.y + (scale["_selectedOffset.y"] ?? 0) };
      }
      return tab;
    });
  }
  setText(at(STONE.tabName), m.tabName);

  // the stones, then (over the selected one) its buttons
  const unownedAlpha = proto.components.find((c) => c.numberRefs?._unownedAlpha !== undefined)?.numberRefs?._unownedAlpha ?? 0.5;
  const listed = m.items.map((s) => {
    const n = proto.clone();
    const icon = n.find(STONE_ITEM.icon);
    showTexture(icon, icons.get(s.icon));
    const img = icon.component("RawImage");
    if (img) img.color = [img.color[0], img.color[1], img.color[2], s.ownedAny ? 1 : unownedAlpha];
    setText(n.find(STONE_ITEM.count), s.owned);
    setText(n.find(STONE_ITEM.stat), s.stat);
    setActive(n.find(STONE_ITEM.selected), s.selected);
    setActive(n.find(STONE_ITEM.canCraft), s.canCraft);
    return n;
  });
  const context = contextProto.clone();
  context.name = contextProto.name;
  setActive(context, m.selected !== 0);
  setActive(context.find("Button Container/Equip Button"), m.buttons.equip);
  setActive(context.find("Button Container/Crafting Button"), m.buttons.crafting);
  setActive(context.find("Button Container/Find Button"), m.buttons.find);
  at(STONE.content).children = [...listed, context];
}

/**
 * Puts the selected stone's buttons over its list item, from a layout of the view (the grid places the items as the
 * screen's size allows): true when it moved them (the view needs drawing again).
 */
export function placeContext(view: UiTree, m: StoneModel, laid: readonly LaidOut[]): boolean {
  const content = view.root.find(STONE.content);
  const index = m.items.findIndex((i) => i.selected);
  const item = content.children[index];
  const context = content.children.find((n) => n.name === "Selected Context");
  if (index < 0 || !item || !context?.rect) return false;
  const li = laid.find((l) => l.node === item);
  const lc = laid.find((l) => l.node === content);
  if (!li || !lc) return false;
  // the item's centre in the content's own units (top-left origin, y down)
  const [a, b, c, d, e, f] = li.matrix;
  const sx = a * (li.size.w / 2) + c * (li.size.h / 2) + e;
  const sy = b * (li.size.w / 2) + d * (li.size.h / 2) + f;
  const [A, B, C, D, E, F] = lc.matrix;
  const det = A * D - B * C || 1;
  const x = (D * (sx - E) - C * (sy - F)) / det;
  const y = (-B * (sx - E) + A * (sy - F)) / det;
  const r = context.rect;
  const want = { x: x - lc.size.w / 2, y: -(y - lc.size.h / 2) };
  if (Math.abs(r.anchoredPosition.x - want.x) < 0.01 && Math.abs(r.anchoredPosition.y - want.y) < 0.01) return false;
  r.anchorMin = { x: 0.5, y: 0.5 };
  r.anchorMax = { x: 0.5, y: 0.5 };
  r.anchoredPosition = want;
  return true;
}

/** What the view shows (tests, end-to-end hooks). */
export function stoneTexts(view: UiTree) {
  const at = (p: string) => view.root.find(p);
  const shown = (p: string) => at(p).active;
  const content = at(STONE.content);
  const context = content.children.find((n) => n.name === "Selected Context");
  return {
    rows: STONE_STAT_ROWS.map(({ row }) => {
      const n = at(`${STONE.stats}/${row}`);
      return { name: textOf(n.find("Stat")), current: textOf(n.find("Current")), next: n.find("New").active ? textOf(n.find("New")) : null };
    }),
    tabName: textOf(at(STONE.tabName)),
    tabs: at(STONE.tabs).children.map((t) => ({ count: textOf(t.find(STONE_TAB.count)), selected: t.find(STONE_TAB.selected).active })),
    items: content.children.filter((n) => n.name !== "Selected Context").map((n) => ({ count: textOf(n.find(STONE_ITEM.count)), stat: textOf(n.find(STONE_ITEM.stat)), selected: n.find(STONE_ITEM.selected).active, canCraft: n.find(STONE_ITEM.canCraft).active })),
    selected: context?.active ?? false,
    equip: !!context?.active && context.find("Button Container/Equip Button").active,
    crafting: !!context?.active && context.find("Button Container/Crafting Button").active,
    find: !!context?.active && context.find("Button Container/Find Button").active,
    unequip: shown(STONE.unequip) ? textOf(at(`${STONE.unequip}/Cost Text`)) : null,
    swap: shown(STONE.swap) ? textOf(at(`${STONE.swap}/Cost Text`)) : null,
    requires: [STONE.requiresLevel, STONE.requiresRarity, STONE.requiresGearTier].filter(shown).map((p) => textOf(at(p))),
    worn: (at(STONE.currentStone).component("RawImage")?.color[3] ?? 0) > 0,
  };
}

/** What a tap on the view's own parts means. */
export type StoneTap =
  | { kind: "tab"; index: number }
  | { kind: "stone"; index: number }
  | { kind: "equip" | "unequip" | "swap" | "crafting" | "find" | "info" | "left" | "right" }
  | null;

export function stoneTap(view: UiTree, on: readonly UiNode[]): StoneTap {
  const at = (p: string) => view.root.find(p);
  const hit = (n: UiNode) => n.active && on.includes(n);
  const content = at(STONE.content);
  const context = content.children.find((n) => n.name === "Selected Context");
  if (context?.active) {
    for (const [kind, path] of [["equip", "Equip Button"], ["crafting", "Crafting Button"], ["find", "Find Button"]] as const)
      if (hit(context.find(`Button Container/${path}`))) return { kind };
  }
  if (hit(at(STONE.unequip))) return { kind: "unequip" };
  if (hit(at(STONE.swap))) return { kind: "swap" };
  if (hit(at(STONE.info))) return { kind: "info" };
  if (hit(at(STONE.cycleLeft))) return { kind: "left" };
  if (hit(at(STONE.cycleRight))) return { kind: "right" };
  const tab = at(STONE.tabs).children.findIndex((t) => on.includes(t.find(STONE_TAB.button)));
  if (tab >= 0) return { kind: "tab", index: tab };
  const stone = content.children.filter((n) => n.name !== "Selected Context").findIndex((n) => on.includes(n));
  if (stone >= 0) return { kind: "stone", index: stone };
  return null;
}

// --- the crafting popup ------------------------------------------------------------------------------------------------

const W = `${O}/Window`;
export const STONE_CRAFTING = {
  scrim: `${O}/Scrim`,
  window: W,
  name: `${W}/Banner/Stone Name`,
  close: `${W}/Close Button`,
  /** holds the result's list item ("Result Stone", the shown one of two) */
  recipe: `${W}/Recipe Layout`,
  ingredients: [`${W}/Recipe Layout/Ingredient 1`, `${W}/Recipe Layout/Ingredient 2`, `${W}/Recipe Layout/Ingredient 3`],
  craft: `${W}/Craft Button`,
  find: `${W}/Find Button`,
} as const;

export interface StoneCrafting {
  stone: number;
  name: string;
  result: { icon: string; count: string };
  ingredients: { item: number; icon: string; count: string; short: boolean }[];
  /** the gold the craft costs (none when the recipe has no gold) */
  cost: { icon: string; count: number } | null;
  craftable: boolean;
  canCraft: boolean;
}

export function stoneCrafting(stoneId: number, gd: Gamedata, loc: Pick<Loc, "t">, owned: Owned): StoneCrafting | null {
  const items = gd.byId("inventoryItem");
  const s = stoneOf(items.get(stoneId), loc);
  if (!s) return null;
  const gold = craftCurrency(gd);
  const goldLine = s.recipe.find((i) => i.item === gold);
  return {
    stone: stoneId,
    name: s.name,
    result: { icon: s.icon, count: grouped(owned(stoneId)) },
    ingredients: s.recipe
      .filter((i) => i.item !== gold)
      .map((i) => ({ item: i.item, icon: String(items.get(i.item)?.icon ?? ""), count: itemFraction(owned(i.item), i.count), short: owned(i.item) < i.count })),
    cost: goldLine ? { icon: String(items.get(gold)?.icon ?? ""), count: goldLine.count } : null,
    craftable: s.recipe.length > 0,
    canCraft: canCraft(stoneId, owned, items, 1, false),
  };
}

export const stoneCraftingIcons = (c: StoneCrafting): string[] => [c.result.icon, ...c.ingredients.map((i) => i.icon), c.cost?.icon ?? ""].filter(Boolean);

/** the shown one of a slot's two list items named `name` (the prefab keeps a hidden spare) */
const shownChild = (parent: UiNode, name: string): UiNode => parent.children.find((n) => n.name === name && n.active) ?? parent.find(name);
/** the list item of an ingredient slot */
const shownItem = (slot: UiNode): UiNode => shownChild(slot, "Ingredient Stone");
const resultItem = (tree: UiTree): UiNode => shownChild(tree.root.find(STONE_CRAFTING.recipe), "Result Stone");

const ITEM_HIDDEN = ["Alert Background", "CanUseGearIndicator", "Chance Icon", "Vip Exclusive", "Boost Icon", "Exclusive Container", "InventoryItemIconWidget/Overlay 1", "InventoryItemIconWidget/Overlay 2"];

function bindItem(item: UiNode, icon: ImageRef | undefined, count: string): void {
  for (const p of ITEM_HIDDEN) {
    const n = findOrNull(item, p);
    if (n) setActive(n, false);
  }
  showTexture(item.find("InventoryItemIconWidget/Icon"), icon);
  setText(item.find("Label"), count);
}

function findOrNull(node: UiNode, path: string): UiNode | null {
  let n: UiNode | undefined = node;
  for (const name of path.split("/")) n = n?.children.find((c) => c.name === name);
  return n ?? null;
}

export function bindStoneCrafting(tree: UiTree, c: StoneCrafting, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => tree.root.find(p);
  setText(at(STONE_CRAFTING.name), c.name);
  bindItem(resultItem(tree), icons.get(c.result.icon), c.result.count);
  STONE_CRAFTING.ingredients.forEach((path, i) => {
    const slot = at(path);
    const ing = c.ingredients[i];
    setActive(slot, ing !== undefined);
    if (!ing) return;
    bindItem(shownItem(slot), icons.get(ing.icon), ing.count);
    const find = slot.children.find((n) => n.name === "Find");
    if (find) setActive(find, ing.short);
  });
  const craft = at(STONE_CRAFTING.craft);
  setActive(craft, c.craftable);
  setActive(at(STONE_CRAFTING.find), !c.craftable);
  setActive(craft.find("Cost Text"), c.cost !== null);
  if (c.cost) {
    setText(craft.find("Cost Text"), grouped(c.cost.count));
    showTexture(craft.find("Cost Text/Cost Image"), icons.get(c.cost.icon));
  }
  setInteractable(craft, c.canCraft);
}

export type StoneCraftingTap = { kind: "close" | "craft" | "find" } | { kind: "ingredient"; index: number } | null;

export function stoneCraftingTap(tree: UiTree, on: readonly UiNode[], outside: boolean): StoneCraftingTap {
  const at = (p: string) => tree.root.find(p);
  if (on.includes(at(STONE_CRAFTING.close)) || outside) return { kind: "close" };
  if (at(STONE_CRAFTING.craft).active && on.includes(at(STONE_CRAFTING.craft))) return { kind: "craft" };
  if (at(STONE_CRAFTING.find).active && on.includes(at(STONE_CRAFTING.find))) return { kind: "find" };
  const index = STONE_CRAFTING.ingredients.findIndex((p) => at(p).active && on.includes(shownItem(at(p))));
  return index >= 0 ? { kind: "ingredient", index } : null;
}

export function stoneCraftingTexts(tree: UiTree) {
  const at = (p: string) => tree.root.find(p);
  return {
    name: textOf(at(STONE_CRAFTING.name)),
    result: textOf(resultItem(tree).find("Label")),
    ingredients: STONE_CRAFTING.ingredients.filter((p) => at(p).active).map((p) => ({ count: plainRichText(textOf(shownItem(at(p)).find("Label"))), find: at(p).children.find((n) => n.name === "Find")?.active ?? false })),
    cost: at(STONE_CRAFTING.craft).active ? textOf(at(`${STONE_CRAFTING.craft}/Cost Text`)) : null,
    find: at(STONE_CRAFTING.find).active,
  };
}

// --- the info popup ----------------------------------------------------------------------------------------------------

export const STONE_INFO = { scrim: `${O}/Scrim`, window: `${O}/Window`, ok: `${O}/Window/StandardButton` } as const;
