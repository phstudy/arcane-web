import { expect, test } from "vitest";
import { applyHomeTower, HOME_TOWER, homeTowerText } from "../../src/screens/home-tower";
import { build, label, view } from "../support/ui-tree";

// The home screen's Tower tile: floors won of the tower being climbed; without floors only the count hides.

const home = () => view("ui_view_homeview", build("HomeView", { [`-${HOME_TOWER.unlocked}`]: [], [HOME_TOWER.progress]: [label("10 / 10")] }));

test("the tile counts the floors won; with no floors the count hides and the tile stays", () => {
  const v = home();
  applyHomeTower(v, { currentNode: 3, totalNodes: 8 });
  expect(homeTowerText(v)).toBe("3 / 8");
  applyHomeTower(v, { currentNode: 0, totalNodes: 0 });
  expect(v.root.find(HOME_TOWER.unlocked).active).toBe(true);
  expect(v.root.find(HOME_TOWER.progress).active).toBe(false);
  expect(homeTowerText(v)).toBeNull();
});
