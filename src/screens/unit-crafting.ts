// The gear view's crafting tree (COMBINE): a trail of items from the selected slot's gear item down through the
// ingredients the player picked; every item on the trail that has a recipe gets a column of its ingredients (each
// with how many are owned of how many the recipe needs, a combine mark when it can be crafted, a find mark when not),
// and the column's COMBINE button (its gold cost; working when the item can be crafted from what is owned) shows on
// the last column (or the one before it while the last picked item has no recipe). Tapping an ingredient adds it to
// the trail after its column (tapping the last one again takes it off). Also the count of the player's other units
// that need an item for their current gear. The picked ingredient shows FIND (item find for it) and REQUEST (asking
// the club for it, club-item-request.ts). Paths start below the gear view's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Player, Unit } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { setActive, setText, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setInteractable } from "./button-state";
import { bindItemIcon } from "./item-icon";
import { canCraft, type Owned } from "./unit-upgrades";
import { bindRequest, ITEM_REQUEST, type RequestLook } from "./club-item-request";
import type { Loc } from "../content/loc";

const C = "Overlay Canvas/Main Scroll Container/Viewport/Content";
export const CRAFTING = {
  container: `${C}/Ingredients Container`,
  column: "Ingredient Column",
  list: "Gear Ingredient List",
  item: "Gear Ingredient List Item",
  craft: "Craft Button",
  craftCost: "Craft Button/Cost Text",
  craftCostIcon: "Craft Button/Cost Text/Cost Image",
  line: "Line",
  arrow: "Arrow",
  /** below each ingredient */
  itemButton: "Button",
  itemIcon: "Button/UnitGearIngredientItem/InventoryItemIconWidget",
  itemLabel: "Label",
  craftIcon: "Craft Icon",
  findIcon: "Find Icon",
  selectedIcon: "Button/UnitGearIngredientItem/Border",
  selectedLine: "Line",
} as const;

/** parts of each ingredient the original fills only in flows not built yet */
export const INGREDIENT_HIDDEN = [
  { path: "Current Selected Notch", why: "the notch plays as part of the combine animation (not drawn)" },
] as const;

/** the column's most ingredients (besides the gold) */
export const MAX_INGREDIENTS = 6;

/** One item on the trail and how many of it its parent's recipe needs. */
export interface Crumb {
  item: number;
  count: number;
}

export interface IngredientCell {
  item: number;
  icon: string;
  owned: number;
  required: number;
  /** "owned / required" */
  label: string;
  hasRecipe: boolean;
  /** one can be crafted from what is owned: the combine mark, else the find mark */
  canCraft: boolean;
  /** the missing ones can be crafted (the combine mark's colour) */
  canCraftRequired: boolean;
  enough: boolean;
}

export interface IngredientColumn {
  /** the item the column's recipe makes */
  item: number;
  ingredients: IngredientCell[];
  /** the ingredient that is the next item on the trail (-1: none) */
  selected: number;
  /** COMBINE: its gold cost, whether it works, whether it shows */
  craft: { cost: number; currency: number; canCraft: boolean; shown: boolean } | null;
}

export interface CraftingTree {
  columns: IngredientColumn[];
  /** the last item on the trail has no recipe: where it is found would show (FIND) */
  findItem: number | null;
}

interface RecipeLine {
  itemId: number;
  count: number;
}
function recipeOf(items: ReadonlyMap<number, Row>, id: number): RecipeLine[] {
  const r = items.get(id)?.recipe as { ingredients?: Row[] } | undefined;
  return (r?.ingredients ?? []).map((i) => ({ itemId: Number(i.itemId ?? 0), count: Number(i.count ?? 0) }));
}

/** the currency crafting costs (the recipes' gold line) */
export const craftCurrency = (gd: Gamedata): number => Number((gd.single("constants").currencyIds as Row | undefined)?.grind ?? 13);

/** The trail the gear view starts with for a slot: its gear item alone. */
export const trailOf = (gearItem: number): Crumb[] => [{ item: gearItem, count: 1 }];

/**
 * The trail after tapping ingredient `item` of column `column`: the trail up to that column and the item after it, or
 * the item taken off when it already is the trail's last.
 */
export function tapIngredient(trail: readonly Crumb[], column: number, item: number, items: ReadonlyMap<number, Row>): Crumb[] {
  if (column < 0 || column >= trail.length) return [...trail];
  if (column + 2 === trail.length && trail[column + 1]!.item === item) return trail.slice(0, column + 1);
  const parent = trail[column]!.item;
  const count = recipeOf(items, parent).find((i) => i.itemId === item)?.count ?? 1;
  return [...trail.slice(0, column + 1), { item, count }];
}

export function craftingTree(trail: readonly Crumb[], gd: Gamedata, owned: Owned): CraftingTree {
  const items = gd.byId("inventoryItem");
  const currency = craftCurrency(gd);
  const hasRecipe = (id: number) => recipeOf(items, id).length > 0;
  const last = trail[trail.length - 1];
  const lastHasRecipe = last ? hasRecipe(last.item) : false;
  const columns: IngredientColumn[] = [];
  trail.forEach((crumb, i) => {
    const recipe = recipeOf(items, crumb.item);
    if (recipe.length === 0) return;
    const next = trail[i + 1]?.item;
    const column: IngredientColumn = { item: crumb.item, ingredients: [], selected: -1, craft: null };
    for (const line of recipe) {
      if (line.itemId === currency) {
        column.craft = {
          cost: line.count,
          currency,
          canCraft: canCraft(crumb.item, owned, items),
          shown: i === trail.length - 1 || (i === trail.length - 2 && !lastHasRecipe),
        };
        continue;
      }
      if (column.ingredients.length >= MAX_INGREDIENTS) continue;
      const have = owned(line.itemId);
      const recipeToo = hasRecipe(line.itemId);
      if (next === line.itemId && column.selected < 0) column.selected = column.ingredients.length;
      column.ingredients.push({
        item: line.itemId,
        icon: String(items.get(line.itemId)?.icon ?? ""),
        owned: have,
        required: line.count,
        label: fraction(have, line.count),
        hasRecipe: recipeToo,
        canCraft: recipeToo && canCraft(line.itemId, owned, items),
        canCraftRequired: recipeToo && canCraft(line.itemId, owned, items, Math.max(1, line.count - have)),
        enough: have >= line.count,
      });
    }
    columns.push(column);
  });
  return { columns, findItem: last && !lastHasRecipe ? last.item : null };
}

/**
 * What a tap on a column's COMBINE does: craft one, or nothing while the button is not interactable (it works only when
 * the item can be crafted from what is owned, its gold line included, so a short gold never reaches the conversion).
 */
export const combineTap = (col: IngredientColumn): "craft" | "none" => (col.craft?.shown && col.craft.canCraft ? "craft" : "none");

/** The gamedata icons a tree draws (located by the screen before binding). */
export const craftingIcons = (t: CraftingTree, currencyIcon: string): string[] => [...t.columns.flatMap((c) => c.ingredients.map((i) => i.icon)), currencyIcon].filter(Boolean);

/** How many of `item` a recipe tree holds, its ingredients' recipes included (0: none). */
export function countInRecipe(main: number, item: number, items: ReadonlyMap<number, Row>, depth = 0): number {
  if (depth > 16) return 0;
  return recipeOf(items, main).reduce((n, l) => n + (l.itemId === item ? l.count : l.count * countInRecipe(l.itemId, item, items, depth + 1)), 0);
}

/**
 * The player's units other than `except` that need `item` for their current gear: a slot not equipped yet whose gear
 * item is it or holds it in its recipe (each unit counted once).
 */
export function unitsUsingGear(player: Pick<Player, "unitInventory">, gd: Gamedata, item: number, except: bigint): number {
  return unitsNeedingGear(player, gd, item, except).length;
}

/** The units of unitsUsingGear themselves, in the player's order. */
export function unitsNeedingGear(player: Pick<Player, "unitInventory">, gd: Gamedata, item: number, except: bigint): Unit[] {
  const units = gd.byId("unit");
  const items = gd.byId("inventoryItem");
  return player.unitInventory.filter((u) => {
    if (u.definitionId === except) return false;
    const tier = ((units.get(Number(u.definitionId))?.gearTiers as Row[] | undefined) ?? [])[Number(u.gearTier) - 1];
    const slots = (tier?.slot as Row[] | undefined) ?? [];
    return u.gearSlotEquipped.some((on, i) => {
      if (on || i >= slots.length) return false;
      const gear = Number(slots[i]!.gearItem ?? 0);
      return gear === item || countInRecipe(gear, item, items) !== 0;
    });
  });
}

// --- binding ------------------------------------------------------------------------------------------------------------

/** the prefab's column and ingredient, kept aside on first use (later bindings copy them as extracted) */
const templates = new WeakMap<UiNode, { column: UiNode; item: UiNode }>();
function templatesOf(container: UiNode) {
  let t = templates.get(container);
  if (!t) {
    const column = container.children.find((c) => c.name === CRAFTING.column);
    const item = column?.find(CRAFTING.list).children.find((c) => c.name === CRAFTING.item);
    if (!column || !item) throw new Error(`the gear view holds no ${CRAFTING.column} with a ${CRAFTING.item}`);
    templates.set(container, (t = { column: column.clone(), item: item.clone() }));
  }
  return t;
}

const numberOf = (n: UiNode, type: string, field: string, fallback: number) => n.components.find((c) => c.type === type)?.numberRefs?.[field] ?? fallback;
const colorOf = (n: UiNode, type: string, field: string): Rgba | undefined => n.components.find((c) => c.type === type)?.colorRefs?.[field];

export interface CraftingBindOptions {
  icons: ReadonlyMap<string, ImageRef>;
  currencyIcon: string;
  /** the picked ingredient's REQUEST for its item (absent: hidden) and the texts' localization */
  request?: { look(item: number): RequestLook; loc: Pick<Loc, "t"> };
}

/** Builds the columns of a tree in the view's ingredients container (as many as the tree has, from the prefab's one). */
export function bindCrafting(view: UiTree, t: CraftingTree, opts: CraftingBindOptions): void {
  const container = view.root.find(CRAFTING.container);
  const proto = templatesOf(container);
  setActive(container, t.columns.length > 0);
  container.children = t.columns.map((col, ci) => {
    const column = proto.column.clone();
    const size = numberOf(column, "UnitGearIngredientColumn", col.ingredients.length === MAX_INGREDIENTS ? "_smallSize" : "_normalSize", 145);
    const padding = numberOf(column, "UnitGearIngredientColumn", "_craftContainerPadding", 87);
    const list = column.find(CRAFTING.list);
    const itemProto = proto.item;
    const okLine = colorOf(column, "UnitGearIngredientColumn", "_sufficientSelectedLineColor");
    const shortLine = colorOf(column, "UnitGearIngredientColumn", "_insufficientSelectedLineColor");
    const plainLine = colorOf(column, "UnitGearIngredientColumn", "_unselectedLineColor");
    list.children = col.ingredients.map((cell, i) => {
      const item = itemProto.clone();
      if (item.rect) {
        item.rect.anchoredPosition = { x: item.rect.anchoredPosition.x, y: -size * i };
        item.rect.sizeDelta = { x: item.rect.sizeDelta.x, y: size };
      }
      for (const h of INGREDIENT_HIDDEN) setActive(item.find(h.path), false);
      bindItemIcon(item.find(CRAFTING.itemIcon), cell.icon, opts.icons);
      setText(item.find(CRAFTING.itemLabel), cell.label);
      setActive(item.find(CRAFTING.findIcon), !cell.canCraft);
      setActive(item.find(CRAFTING.craftIcon), cell.canCraft);
      const mark = item.find(CRAFTING.craftIcon).component("Image");
      const markColor = colorOf(item, "UnitGearIngredientItem", cell.canCraftRequired ? "_canCraftColor" : "_cannotCraftColor");
      if (mark && markColor) mark.color = [...markColor];
      const selected = i === col.selected;
      setActive(item.find(CRAFTING.selectedIcon), selected);
      if (opts.request) bindRequest(item, selected, opts.request.look(cell.item), opts.request.loc);
      else {
        setActive(item.find(ITEM_REQUEST.find), false);
        setActive(item.find(ITEM_REQUEST.button), false);
      }
      const line = item.find(CRAFTING.selectedLine).component("Image");
      const lineColor = selected ? (cell.enough ? okLine : shortLine) : plainLine;
      if (line && lineColor) line.color = [...lineColor];
      return item;
    });
    bindConnector(column, col, ci === 0 ? 0 : Math.max(t.columns[ci - 1]!.selected, 0), size, { ok: okLine, short: shortLine, plain: plainLine });
    const craft = column.find(CRAFTING.craft);
    setActive(craft, col.craft?.shown === true);
    if (col.craft) {
      setText(column.find(CRAFTING.craftCost), fraction(col.craft.cost, 0).split(" ")[0]!);
      setInteractable(craft, col.craft.canCraft);
      const raw = column.find(CRAFTING.craftCostIcon).component("RawImage");
      const ref = opts.icons.get(opts.currencyIcon);
      if (raw && ref) raw.texture = { bundle: ref.bundle, pathId: ref.pathId };
      if (craft.rect) craft.rect.anchoredPosition = { x: craft.rect.anchoredPosition.x, y: col.ingredients.length * -size - padding };
    }
    return column;
  });
}

/**
 * The lines joining a column to the item it makes: the vertical line spans the rows (and down to the row of the
 * item in the column before, `from`), the arrow points at that row, and the fill along the line runs from the arrow
 * to the picked ingredient, in its colour (enough / short), the line's own colour when none is picked.
 */
function bindConnector(column: UiNode, col: IngredientColumn, from: number, size: number, colors: { ok?: Rgba; short?: Rgba; plain?: Rgba }): void {
  const n = col.ingredients.length;
  const sel = col.selected;
  const line = column.children.find((c) => c.name === CRAFTING.line);
  const arrow = column.children.find((c) => c.name === CRAFTING.arrow);
  const fill = line?.children.find((c) => c.name === "Selected Line Fill");
  const lineW = line?.rect?.sizeDelta.x ?? 0;
  const lineH = size * Math.max(n - 1, from) + lineW;
  if (line?.rect) line.rect.sizeDelta = { x: line.rect.sizeDelta.x, y: lineH };
  if (arrow?.rect) arrow.rect.anchoredPosition = { x: arrow.rect.anchoredPosition.x, y: -from * size - size / 2 };
  const picked = sel >= 0 ? col.ingredients[sel] : undefined;
  const color = picked ? (picked.enough ? colors.ok : colors.short) : colors.plain;
  const arrowImg = arrow?.component("Image");
  if (arrowImg && color) arrowImg.color = [...color];
  const img = fill?.component("Image");
  if (!img) return;
  // from the top when the arrow is above the last row, else from the bottom up to the arrow's row
  const down = from < n - 1;
  const frac = down ? (n > 1 ? sel / (n - 1) : 0) : from > 0 ? (from - sel) / from : 0;
  img.fillOrigin = down ? 1 : 0;
  img.fillAmount = Math.min(1, Math.max(0, (lineW * 0.5) / (lineH || 1) + frac));
  if (color) img.color = [...color];
}

/** What a tap on the tree hit: an ingredient (its column and item) or a column's COMBINE (the item it makes). */
export type CraftingTap = { kind: "ingredient"; column: number; item: number } | { kind: "combine"; item: number } | { kind: "find" | "request"; item: number } | null;

export function craftingTap(view: UiTree, t: CraftingTree, on: readonly UiNode[]): CraftingTap {
  const columns = view.root.find(CRAFTING.container).children;
  for (let c = 0; c < columns.length && c < t.columns.length; c++) {
    const column = columns[c]!;
    if (on.includes(column.find(CRAFTING.craft))) return { kind: "combine", item: t.columns[c]!.item };
    const items = column.find(CRAFTING.list).children;
    const ing = t.columns[c]!.ingredients;
    const f = items.findIndex((n) => n.find(ITEM_REQUEST.find).active && on.includes(n.find(ITEM_REQUEST.find)));
    if (f >= 0 && ing[f]) return { kind: "find", item: ing[f]!.item };
    const r = items.findIndex((n) => n.find(ITEM_REQUEST.button).active && on.includes(n.find(ITEM_REQUEST.button)));
    if (r >= 0 && ing[r]) return { kind: "request", item: ing[r]!.item };
    const i = items.findIndex((n) => on.includes(n.find(CRAFTING.itemButton)));
    if (i >= 0 && t.columns[c]!.ingredients[i]) return { kind: "ingredient", column: c, item: t.columns[c]!.ingredients[i]!.item };
  }
  return null;
}

/** What the tree shows, read back (the test hook and the end-to-end test). */
export function craftingTexts(view: UiTree) {
  const container = view.root.find(CRAFTING.container);
  if (!container.active) return [];
  return container.children.map((column) => ({
    ingredients: column.find(CRAFTING.list).children.map((i) => i.find(CRAFTING.itemLabel).component("Text")?.text ?? ""),
    /** the picked ingredient's REQUEST: its timer text, "" when due, null when hidden */
    request: column.find(CRAFTING.list).children.map((i) => (i.find(ITEM_REQUEST.button).active ? (i.find(ITEM_REQUEST.timer).active ? (i.find(ITEM_REQUEST.timer).component("Text")?.text ?? "") : "") : null)).find((x) => x !== null) ?? null,
    combine: column.find(CRAFTING.craft).active ? (column.find(CRAFTING.craftCost).component("Text")?.text ?? "") : null,
  }));
}

/** Binds the picked ingredients' REQUEST again (its timer counting down); true when one shows a timer. */
export function refreshRequests(view: UiTree, t: CraftingTree, request: NonNullable<CraftingBindOptions["request"]>): boolean {
  const columns = view.root.find(CRAFTING.container).children;
  let timing = false;
  t.columns.forEach((col, c) => {
    const cell = col.ingredients[col.selected];
    const item = columns[c]?.find(CRAFTING.list).children[col.selected];
    if (!cell || !item) return;
    const look = request.look(cell.item);
    bindRequest(item, true, look, request.loc);
    if (look.shown && look.wait > 0) timing = true;
  });
  return timing;
}
