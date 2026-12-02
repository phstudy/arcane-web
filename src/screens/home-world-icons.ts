// The home view's world tiles (SUMMONER CHALLENGES, the event, SOCIAL, CLUB ADVENTURES, TOWERS OF ENDURANCE, the
// tournament, CLUB CONQUEST) stand on the home world's islands: each tile names the marker it follows (its
// HomeViewWorldIcon's icon type) and after each draw its pivot is put where that marker shows on screen (the camera
// is still, so the tiles follow it, not each island's bob). Tapping an island is tapping the tile over it.
import type { Matrix } from "../ui/layout";
import type { UiNode, UiTree } from "../ui/tree";

export const HOME_WORLD_ICONS = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons";

/** The world tiles of the home view with the marker type each follows (tiles without one are left alone). */
export function worldIcons(view: UiTree): { node: UiNode; type: number }[] {
  return view.root.find(HOME_WORLD_ICONS).children.flatMap((node) => {
    const type = node.components.find((c) => c.type === "HomeViewWorldIcon")?.numberRefs?._iconType;
    return type ? [{ node, type }] : [];
  });
}

/**
 * Puts each tile's pivot on its marker's screen point. `parent`: the last layout's matrix of the tiles' parent (its
 * rect space, y down, to canvas pixels); `project`: a marker's canvas pixel, null when it has none. Returns whether
 * any tile moved (the view needs another layout).
 */
export function placeWorldIcons(view: UiTree, parent: Matrix, project: (type: number) => { x: number; y: number } | null): boolean {
  const [a, , , d, e, f] = parent;
  let moved = false;
  for (const { node, type } of worldIcons(view)) {
    const p = project(type);
    if (!p || !node.rect) continue;
    const at = { x: (p.x - e) / a, y: -(p.y - f) / d };
    const r = node.rect;
    const same = r.anchorMin.x === 0 && r.anchorMin.y === 1 && r.anchorMax.x === 0 && r.anchorMax.y === 1 && Math.abs(r.anchoredPosition.x - at.x) < 0.01 && Math.abs(r.anchoredPosition.y - at.y) < 0.01;
    if (same) continue;
    node.rect = { ...r, anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, anchoredPosition: at };
    moved = true;
  }
  return moved;
}
