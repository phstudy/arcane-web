// A purchased daily-reward calendar as its grid view shows it (ui_view_dailyrewardgridview): the title and subtitle,
// every reward but the last in the grid (its day, the item and count, claimed / to claim / locked while on offer), the
// last one apart beside the calendar's picture, CLAIM or BUY with the price, and the countdown. Paths start below the
// prefab's root and were read from the v29 prefab.
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture, showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { GridState } from "./daily-reward-data";
import { abbreviated } from "../ui/number-format";
import { bindItemIcon } from "./item-icon";
import { markReward } from "./reward-items";

export const GRID_VIEW = "ui_view_dailyrewardgridview";

const W = "Overlay Canvas/Window";
export const GRID = {
  window: W,
  title: `${W}/Title Label`,
  subtitle: `${W}/Subtitle Label`,
  content: `${W}/Scroll View Canvas/Scroll View/Viewport/Content`,
  timer: `${W}/Timer Label`,
  buy: `${W}/Buy Button`,
  buyText: `${W}/Buy Button/Text`,
  buyCost: `${W}/Buy Button/Cost Text`,
  buyIcon: `${W}/Buy Button/Cost Text/Cost Image`,
  claim: `${W}/Claim Button`,
  claimText: `${W}/Claim Button/Text`,
  finalImage: `${W}/Final Reward Container/Final Reward Image`,
  final: `${W}/Final Reward Container/Final DailyRewardListItem`,
  celebration: "Overlay Canvas/Celebration",
} as const;

const ITEM = "Container/InventoryItemListItem";
/** below each reward cell: the grid's, and the last one's (its claimed mark and lock sit elsewhere) */
const CELL = {
  day: "Container/Day Label",
  icon: `${ITEM}/InventoryItemIconWidget`,
  count: `${ITEM}/Label`,
  canClaim: `${ITEM}/Can Claim`,
  firstTime: `${ITEM}/Exclusive Container`,
  emote: "Container/Emote",
} as const;
const GRID_CELL = { ...CELL, claimed: `${ITEM}/Claimed`, lock: "Lock" } as const;
const FINAL_CELL = { ...CELL, claimed: "Container/Claimed", lock: "Container/Final Lock" } as const;
type CellPaths = typeof GRID_CELL | typeof FINAL_CELL;
/** the item's markers this view never shows (a conversion alert, the gear marker, a chance drop) */
const ITEM_OFF = [`${ITEM}/Alert Background`, `${ITEM}/CanUseGearIndicator`, `${ITEM}/Chance Icon`];

export interface GridCell {
  /** the reward's item (a tap on its cell opens its details) */
  itemId: bigint;
  /** "DAY 3" */
  day: string;
  icon: string;
  count: bigint;
  state: GridState;
}

export interface GridView {
  title: string;
  subtitle: string;
  /** every reward but the last, in the grid */
  cells: GridCell[];
  last: GridCell | null;
  /** the calendar's picture beside the last reward */
  image: string;
  /** a calendar on offer: every reward locked */
  preview: boolean;
  claim: { shown: boolean; enabled: boolean; text: string };
  /** text: the free label (no price) or ""; cost: the price ("" for a free one) */
  buy: { shown: boolean; text: string; cost: string; icon: string };
  /** the countdown's text, null hides it */
  timer: string | null;
}

function bindCell(cell: UiNode, at: CellPaths, c: GridCell, preview: boolean, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(cell, true);
  markReward(cell, { itemId: c.itemId, vip: false });
  for (const p of ITEM_OFF) setActive(cell.find(p), false);
  setText(cell.find(at.day), c.day);
  bindItemIcon(cell.find(at.icon), c.icon, icons);
  setText(cell.find(at.count), abbreviated(c.count));
  setActive(cell.find(at.firstTime), false);
  setActive(cell.find(at.emote), false);
  setActive(cell.find(at.canClaim), c.state === GridState.CanClaim);
  setActive(cell.find(at.claimed), c.state === GridState.Claimed);
  setActive(cell.find(at.lock), preview);
}

const archetypes = new WeakMap<UiTree, UiNode>();

export function applyGridBindings(view: UiTree, v: GridView, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(GRID.title), v.title);
  setText(root.find(GRID.subtitle), v.subtitle);
  const content = root.find(GRID.content);
  let proto = archetypes.get(view);
  if (!proto) archetypes.set(view, (proto = content.children[0]!));
  const p = proto;
  content.children = v.cells.map((c) => {
    const cell = p.clone();
    bindCell(cell, GRID_CELL, c, v.preview, icons);
    return cell;
  });
  const final = root.find(GRID.final);
  setActive(final, !!v.last);
  if (v.last) bindCell(final, FINAL_CELL, v.last, v.preview, icons);
  showTexture(root.find(GRID.finalImage), icons.get(v.image));
  setActive(root.find(GRID.celebration), false);
  setActive(root.find(GRID.claim), v.claim.shown);
  setInteractable(root.find(GRID.claim), v.claim.enabled);
  setText(root.find(GRID.claimText), v.claim.text);
  setActive(root.find(GRID.buy), v.buy.shown);
  setText(root.find(GRID.buyText), v.buy.text);
  setActive(root.find(GRID.buyCost), v.buy.cost !== "");
  setText(root.find(GRID.buyCost), v.buy.cost);
  setTexture(root.find(GRID.buyIcon), icons.get(v.buy.icon));
  setActive(root.find(GRID.timer), v.timer !== null);
  if (v.timer !== null) setText(root.find(GRID.timer), v.timer);
}

/** The countdown alone (it ticks). */
export function setGridTimer(view: UiTree, timer: string | null): void {
  const t = view.root.find(GRID.timer);
  setActive(t, timer !== null);
  if (timer !== null) setText(t, timer);
}

/** What the grid shows: read back for tests and the end-to-end hook. */
export function gridTexts(view: UiTree): {
  title: string;
  subtitle: string;
  cells: { day: string; count: string; claimed: boolean; canClaim: boolean; locked: boolean }[];
  buttons: string[];
  timer: string | null;
} {
  const root = view.root;
  const cell = (c: UiNode, at: CellPaths) => ({
    day: textOf(c.find(at.day)),
    count: textOf(c.find(at.count)),
    claimed: c.find(at.claimed).active,
    canClaim: c.find(at.canClaim).active,
    locked: c.find(at.lock).active,
  });
  const final = root.find(GRID.final);
  return {
    title: textOf(root.find(GRID.title)),
    subtitle: textOf(root.find(GRID.subtitle)),
    cells: [...root.find(GRID.content).children.map((c) => cell(c, GRID_CELL)), ...(final.active ? [cell(final, FINAL_CELL)] : [])],
    buttons: [GRID.claim, GRID.buy].filter((p) => root.find(p).active).map((p) => p.split("/").pop()!),
    timer: root.find(GRID.timer).active ? textOf(root.find(GRID.timer)) : null,
  };
}

// The occasional calendar's path view (ui_view_dailyrewardview): the tier's rewards but the last stand in a row along a
// path, every other one above it (the first above), each with its day, its item and count, its claimed or to-claim
// mark; the path piece after each takes the colour of the next day's state (the item's own path colours) and lies
// along the bottom under a reward above, along the top under one below. The last reward stands apart beside the tier's
// picture, after the row. CLAIM (pressable while today's reward waits) and the countdown to the next reward.

export const PATH_VIEW = "ui_view_dailyrewardview";
const PW = "Overlay Canvas/Window";
export const PATH = {
  window: PW,
  title: `${PW}/Title Label`,
  row: `${PW}/Reward Path`,
  item: `${PW}/Reward Path/DailyRewardListItem`,
  finalContainer: `${PW}/Reward Path/Final Reward Container`,
  final: `${PW}/Reward Path/Final Reward Container/Final DailyRewardListItem`,
  finalImage: `${PW}/Reward Path/Final Reward Container/Final Reward Image`,
  claim: `${PW}/Claim Button`,
  claimText: `${PW}/Claim Button/Text`,
  timer: `${PW}/Timer Label`,
  celebration: "Overlay Canvas/Celebration",
} as const;
const PITEM = "Offset Container/InventoryItemListItem";
const PATH_CELL = {
  offset: "Offset Container",
  day: "Offset Container/Day Label",
  icon: `${PITEM}/InventoryItemIconWidget`,
  count: `${PITEM}/Label`,
  canClaim: `${PITEM}/Can Claim`,
  firstTime: `${PITEM}/Exclusive Container`,
  claimed: "Offset Container/Claimed",
  vertical: "Path/Vert",
  horizontal: "Path/Horz",
} as const;
const PITEM_OFF = [`${PITEM}/Alert Background`, `${PITEM}/CanUseGearIndicator`, `${PITEM}/Chance Icon`];

export interface PathCell extends GridCell {
  /** the next day's state: the path piece after this reward takes its colour */
  next: GridState;
}

export interface PathView {
  title: string;
  cells: PathCell[];
  last: GridCell | null;
  image: string;
  claim: { enabled: boolean; text: string };
  timer: string | null;
}

/** the colour field of the item's path for a state */
const PATH_COLOR_FIELD: Record<GridState, string> = { [GridState.Unclaimed]: "_unclaimedPathColor", [GridState.Claimed]: "_claimedPathColor", [GridState.CanClaim]: "_canClaimPathColor" };

function placeAt(n: UiNode, top: boolean, x: number): void {
  const r = n.rect;
  if (!r) return;
  const y = top ? 1 : 0;
  r.anchorMin = { x, y };
  r.anchorMax = { x, y };
  r.pivot = { x, y };
  r.anchoredPosition = { x: 0, y: 0 };
}

function bindPathCell(cell: UiNode, c: GridCell, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(cell, true);
  markReward(cell, { itemId: c.itemId, vip: false });
  for (const p of PITEM_OFF) setActive(cell.find(p), false);
  setText(cell.find(PATH_CELL.day), c.day);
  bindItemIcon(cell.find(PATH_CELL.icon), c.icon, icons);
  setText(cell.find(PATH_CELL.count), abbreviated(c.count));
  setActive(cell.find(PATH_CELL.firstTime), false);
  setActive(cell.find(PATH_CELL.canClaim), c.state === GridState.CanClaim);
  setActive(cell.find(PATH_CELL.claimed), c.state === GridState.Claimed);
}

const pathArchetypes = new WeakMap<UiTree, UiNode>();

export function applyPathBindings(view: UiTree, v: PathView, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(PATH.title), v.title);
  const row = root.find(PATH.row);
  let proto = pathArchetypes.get(view);
  if (!proto) pathArchetypes.set(view, (proto = root.find(PATH.item)));
  const p = proto;
  const items = v.cells.map((c, j) => {
    const cell = p.clone();
    bindPathCell(cell, c, icons);
    placeAt(cell.find(PATH_CELL.offset), j % 2 === 0, 0.5);
    placeAt(cell.find(PATH_CELL.horizontal), j % 2 === 1, 0);
    const colours = cell.components.find((x) => x.colorRefs?.[PATH_COLOR_FIELD[c.next]])?.colorRefs;
    const colour = colours?.[PATH_COLOR_FIELD[c.next]];
    if (colour)
      for (const piece of [PATH_CELL.horizontal, PATH_CELL.vertical]) {
        const img = cell.find(piece).components.find((x) => x.kind === "Image");
        if (img && "color" in img) img.color = [colour[0], colour[1], colour[2], colour[3]];
      }
    return cell;
  });
  // the template stays out of the row; the last reward's container comes after the others
  row.children = [...items, root.find(PATH.finalContainer)];
  const final = root.find(PATH.final);
  setActive(final, !!v.last);
  if (v.last) bindPathCell(final, v.last, icons);
  showTexture(root.find(PATH.finalImage), icons.get(v.image));
  setActive(root.find(PATH.celebration), false);
  setActive(root.find(PATH.claim), true);
  setInteractable(root.find(PATH.claim), v.claim.enabled);
  setText(root.find(PATH.claimText), v.claim.text);
  setPathTimer(view, v.timer);
}

export function setPathTimer(view: UiTree, timer: string | null): void {
  const t = view.root.find(PATH.timer);
  setActive(t, timer !== null);
  if (timer !== null) setText(t, timer);
}

/** What the path view shows (tests, end-to-end hook): in the same shape as the grid's. */
export function pathTexts(view: UiTree): ReturnType<typeof gridTexts> {
  const root = view.root;
  const cell = (c: UiNode) => ({
    day: textOf(c.find(PATH_CELL.day)),
    count: textOf(c.find(PATH_CELL.count)),
    claimed: c.find(PATH_CELL.claimed).active,
    canClaim: c.find(PATH_CELL.canClaim).active,
    locked: false,
  });
  const final = root.find(PATH.final);
  const items = root.find(PATH.row).children.filter((c) => c.name !== "Final Reward Container");
  return {
    title: textOf(root.find(PATH.title)),
    subtitle: "",
    cells: [...items.map(cell), ...(final.active ? [cell(final)] : [])],
    buttons: root.find(PATH.claim).active ? ["Claim Button"] : [],
    timer: root.find(PATH.timer).active ? textOf(root.find(PATH.timer)) : null,
  };
}
