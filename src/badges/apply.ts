// Binds every badge of the drawn views to the session's badge model: a node with a Badge component and a source mask
// shows its count (its sprite for that count) or hides at none. The 2D screens apply it on each draw
// (screens/view-canvas.ts), so every view's badges follow the model without a screen binding them one by one. A list
// item's badge counts for the item its screen names (setBadgeContext); a list item's badge whose sources count per item
// shows nothing without one (it would show the total). A badge without a source mask is its view's own (a screen sets it).
import { setBadge } from "../screens/badge";
import type { UiNode, UiTree } from "../ui/tree";
import { BadgeModel } from "./model";
import type { BadgeContext } from "./rules";

/** the badge component's type and its two source masks */
export const BADGE_COMPONENT = "Badge";
const MASK_1 = "_source";
const MASK_2 = "_source2";

const contexts = new WeakMap<UiNode, BadgeContext>();

/** The badge counts for this item (a unit, a quest, an event) and place (an ability row's index). */
export function setBadgeContext(badge: UiNode, ctx: BadgeContext): void {
  contexts.set(badge, ctx);
}

const masksOf = new WeakMap<UiNode, { mask1: number; mask2: number } | null>();

/** A node's badge masks, or null when it is no badge or one without sources (kept per node: read once). */
export function badgeMasks(node: UiNode): { mask1: number; mask2: number } | null {
  let m = masksOf.get(node);
  if (m === undefined) {
    const c = node.components.find((x) => x.type === BADGE_COMPONENT);
    const mask1 = c?.numberRefs?.[MASK_1] ?? 0;
    const mask2 = c?.numberRefs?.[MASK_2] ?? 0;
    m = mask1 || mask2 ? { mask1, mask2 } : null;
    masksOf.set(node, m);
  }
  return m;
}

/** one badge shown: its tree, its path of node names from the tree's root, and its count */
export interface ShownBadge {
  tree: number;
  path: string;
  count: number;
}

/** The children of this node are list items: a scroll view's content, or a grid. */
const holdsItems = (node: UiNode, parent: UiNode | undefined) => (node.name === "Content" && parent?.name === "Viewport") || node.components.some((c) => c.kind === "GridLayout");

/**
 * Sets every sourced badge of the trees from the model (none: every one hidden). With `shown`, it also lists the ones
 * shown (their parents active too) with their paths, for the tests' look at a page (paths are built only then).
 */
export function applyBadges(trees: readonly UiTree[], model: BadgeModel | undefined, shown?: ShownBadge[]): void {
  // `shownAbove`: every ancestor is active (a badge's own state is what its count sets)
  const walk = (tree: number, node: UiNode, path: string, inList: boolean, parent: UiNode | undefined, shownAbove: boolean) => {
    const masks = badgeMasks(node);
    if (masks) {
      const ctx = contexts.get(node);
      const count = !model || (!ctx && inList && BadgeModel.perItem(masks.mask1, masks.mask2)) ? 0 : model.count(masks.mask1, masks.mask2, ctx);
      setBadge(node, count);
      if (shown && count > 0 && shownAbove && node.active) shown.push({ tree, path, count }); // lit: its node on too
    }
    const list = inList || holdsItems(node, parent);
    const below = shownAbove && node.active;
    for (const c of node.children) walk(tree, c, shown ? (path ? `${path}/${c.name}` : c.name) : "", list, node, below);
  };
  trees.forEach((t, i) => walk(i, t.root, "", false, undefined, true));
}

// --- the session's model ---------------------------------------------------------------------------------------------

let active: BadgeModel | undefined;
let stopActive: (() => void) | undefined;
const watchers = new Set<() => void>();
const tell = () => {
  for (const fn of [...watchers]) fn();
};

/** The session's model becomes the one the screens draw (undefined: the session ended). */
export function useBadges(model: BadgeModel | undefined): void {
  stopActive?.();
  active = model;
  stopActive = model?.onChange(tell);
  tell();
}

export const activeBadges = (): BadgeModel | undefined => active;

/** Whether a unit of the session's player can use gear piece `itemId` (the marker on every item list item). */
export const anyUnitCanUseGear = (itemId: number | bigint): boolean => active?.usableGear().has(Number(itemId)) ?? false;

/** Calls `fn` when the badges may show other counts (the model changed or counted again), until the returned function is called. */
export function onBadges(fn: () => void): () => void {
  watchers.add(fn);
  return () => watchers.delete(fn);
}
