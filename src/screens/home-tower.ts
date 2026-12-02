// The home screen's Tower tile in the world: the floors won of the first Towers of Endurance map not climbed yet, of
// its floors (home_tower_status); a tap opens the tower select. Paths start below the home view's root and were read
// from the v29 prefab.
import type { HomeTowerStatusResponse } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { showUnlockedPart } from "./lockable-features";

const WORLD = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons";
export const HOME_TOWER = {
  /** opens the tower select */
  tile: `${WORLD}/Tower`,
  unlocked: `${WORLD}/Tower/Unlocked`,
  progress: `${WORLD}/Tower/Unlocked/Progress`,
} as const;

/** "won / floors"; without floors only the count hides (the tile's unlocked state stays). */
export function applyHomeTower(view: UiTree, res: Pick<HomeTowerStatusResponse, "currentNode" | "totalNodes">): void {
  const root = view.root;
  showUnlockedPart(root.find(HOME_TOWER.unlocked), true);
  setActive(root.find(HOME_TOWER.progress), res.totalNodes !== 0);
  if (res.totalNodes) setText(root.find(HOME_TOWER.progress), `${res.currentNode} / ${res.totalNodes}`);
}

export const homeTowerText = (view: UiTree): string | null =>
  view.root.find(HOME_TOWER.unlocked).active && view.root.find(HOME_TOWER.progress).active ? textOf(view.root.find(HOME_TOWER.progress)) : null;
