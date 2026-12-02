// Pointer hits on laid-out uGUI nodes: what a click at a screen pixel lands on, by each node's rect as drawn (its full
// matrix, so rotated and scaled nodes too), cut by the masks above it. Screens decide which hit nodes act (buttons).
import type { LaidOut, Matrix, Size } from "./layout";
import { refNode, type UiNode, type UiTree } from "./tree";

/** screen point (x, y) in the space `m` maps from (a node's rect space); null when `m` maps nothing */
export function toLocal(m: Matrix, x: number, y: number): { u: number; v: number } | null {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!det) return null;
  return { u: (d * (x - e) - c * (y - f)) / det, v: (-b * (x - e) + a * (y - f)) / det };
}

/** whether screen point (x, y) lies in the rect that `m` maps from (0..w, 0..h) */
export function inside(m: Matrix, size: Size, x: number, y: number): boolean {
  const p = toLocal(m, x, y);
  return !!p && p.u >= 0 && p.v >= 0 && p.u <= size.w && p.v <= size.h;
}

/**
 * The laid-out nodes whose rect holds screen pixel (x, y) and whose masks let it through, topmost (drawn last) first.
 * Only nodes with a RectTransform have a rect: a plain transform under a canvas (a 3D part, a particle system) is laid
 * in its parent's rect for its children's sake, but takes no pointer.
 */
export function hits(laidOut: readonly LaidOut[], x: number, y: number): UiNode[] {
  const out: UiNode[] = [];
  for (let i = laidOut.length - 1; i >= 0; i--) {
    const l = laidOut[i]!;
    if (l.node.rect && inside(l.matrix, l.size, x, y) && l.clips.every((c) => inside(c.matrix, c.size, x, y))) out.push(l.node);
  }
  return out;
}

/** Whether any of `hits` is `root` or lies below it (a tap on a part of a list item is a tap on the item). */
export function within(root: UiNode, hits: readonly UiNode[]): boolean {
  const seen = new Set(hits);
  const walk = (n: UiNode): boolean => seen.has(n) || n.children.some(walk);
  return walk(root);
}

/**
 * A tap outside a popup's windows: on its scrim (the backdrop under the windows) and on none of the windows or
 * anything in them. `hits` holds every node under the tap, the prefab's root and the scrim included (the scrim covers
 * the screen), so a hit on the scrim alone does not say the tap was outside: a tap in a window hits the scrim too.
 */
export function tappedOutside(hits: readonly UiNode[], scrim: UiNode, ...windows: UiNode[]): boolean {
  return hits.includes(scrim) && !windows.some((w) => within(w, hits));
}

/**
 * What a press at screen pixel (x, y) lands on as the event system finds it: the topmost graphic whose raycast target
 * is on (an image, a label, an invisible hit area), whose rect holds the point, whose masks let it through and that no
 * canvas group above it keeps from the pointer (blocks raycasts off, up to a group that ignores its parents); then
 * its ancestors up to the root. Empty when no graphic takes it. Nodes without a graphic (a bare rect) take nothing.
 */
export function raycast(laidOut: readonly LaidOut[], x: number, y: number): UiNode[] {
  if (!laidOut.length) return [];
  const parent = new Map<UiNode, UiNode | null>();
  const blocked = new Set<UiNode>();
  const walk = (n: UiNode, up: UiNode | null, blocking: boolean): void => {
    parent.set(n, up);
    const group = n.components.find((c) => c.kind === "CanvasGroup" && c.enabled);
    if (group?.kind === "CanvasGroup") blocking = (group.ignoreParentGroups ? false : blocking) || group.blocksRaycasts === false;
    if (blocking) blocked.add(n);
    for (const c of n.children) walk(c, n, blocking);
  };
  walk(laidOut[0]!.node, null, false);
  for (let i = laidOut.length - 1; i >= 0; i--) {
    const l = laidOut[i]!;
    if (blocked.has(l.node) || !l.node.components.some((c) => c.raycast && c.enabled)) continue;
    if (!inside(l.matrix, l.size, x, y) || !l.clips.every((c) => inside(c.matrix, c.size, x, y))) continue;
    const path: UiNode[] = [];
    for (let n: UiNode | null | undefined = l.node; n; n = parent.get(n)) path.push(n);
    return path;
  }
  return [];
}

/** the component types that take a press (the event system's pointer-down receivers: controls, press handlers) */
const PRESS_RECEIVERS = new Set([
  "Selectable", "Button", "Toggle", "Slider", "Scrollbar", "Dropdown", "InputField", "TMP_Dropdown", "TMP_InputField",
  "EventTrigger", "CostButton", "LabelButton", "LabelToggle", "InteractableOverrideButton", "LanguageSelectViewButton",
  "InputLabel", "UIFoldout", "PressEventHandler", "AuraWidget", "BattleChoiceIconWidget", "BattleFullscreenInputHandler",
]);

/** The node a press on `path` (raycast: the hit graphic, then its ancestors) is given to: the first with an enabled
 *  component that takes presses (a press feedback component does too); null: none takes it. */
export function pressReceiver(path: readonly UiNode[]): UiNode | null {
  for (const n of path) if (n.components.some((c) => c.enabled && (c.kind === "Squish" || PRESS_RECEIVERS.has(c.type)))) return n;
  return null;
}

/**
 * Whether a view takes the pointer anywhere: a canvas with a graphic raycaster holding an active, enabled raycast
 * target that no canvas group above it keeps from the pointer. A canvas without a raycaster takes nothing, whatever
 * it draws (a backdrop fading out over the screen leaves the screen's taps to the screen).
 */
export function takesPointer(root: UiNode): boolean {
  const walk = (n: UiNode, raycaster: boolean, blocked: boolean): boolean => {
    if (!n.active) return false;
    if (n.components.some((c) => c.kind === "Canvas")) raycaster = n.components.some((c) => c.type === "GraphicRaycaster" && c.enabled);
    const group = n.components.find((c) => c.kind === "CanvasGroup" && c.enabled);
    if (group?.kind === "CanvasGroup") blocked = (group.ignoreParentGroups ? false : blocked) || group.blocksRaycasts === false;
    if (raycaster && !blocked && n.components.some((c) => c.raycast && c.enabled)) return true;
    return n.children.some((c) => walk(c, raycaster, blocked));
  };
  return walk(root, false, false);
}

/**
 * The buttons a popup view's prefab lists as closing it (its serialized close handlers: a close button, the scrim, a
 * continue button, or none at all). A popup closes on a tap on one of these and on nothing else of its own.
 */
export function closeHandlers(tree: UiTree): UiNode[] {
  const out: UiNode[] = [];
  for (let i = 0; ; i++) {
    const n = refNode(tree.root, tree.root, `_serializedFields.CloseHandlers.${i}`);
    if (!n) return out;
    out.push(n);
  }
}

/** a tap that closes the popup: on one of its close handlers */
export const tappedCloseHandler = (tree: UiTree, hits: readonly UiNode[]): boolean => closeHandlers(tree).some((n) => within(n, hits));
