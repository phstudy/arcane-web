import { expect, test } from "vitest";
import { towerVariant } from "../../src/three/home-world";
import { HOME_WORLD_ICONS, placeWorldIcons, worldIcons } from "../../src/screens/home-world-icons";
import { build, other, view } from "../support/ui-tree";

// The home world: the tower variant, and the world tiles standing on their markers' screen points (the islands'
// idle motions: object-motions.test.ts).

test("the tower variant is the one listed for the tower being climbed, else the default", () => {
  const data = { towers: [{ towerId: "7", mapId: 0, variant: 0 }, { towerId: "7", mapId: 2, variant: 2 }], defaultVariant: 0 };
  expect(towerVariant(data, { towerId: "7", mapId: 2 })).toBe(2);
  expect(towerVariant(data, { towerId: "7", mapId: 3 })).toBe(0);
  expect(towerVariant(data, { towerId: "8", mapId: 2 })).toBe(0);
  expect(towerVariant(data, null)).toBe(0);
});

const tile = (type: number) => [other("HomeViewWorldIcon", { numberRefs: { _iconType: type } })];

test("each world tile's pivot goes where its marker shows; tiles without a marker type stay", () => {
  const v = view(
    "ui_view_homeview",
    build("HomeView", { [`${HOME_WORLD_ICONS}/Tower`]: tile(5), [`${HOME_WORLD_ICONS}/Koth`]: tile(6), [`${HOME_WORLD_ICONS}/Other`]: [] }),
  );
  expect(worldIcons(v).map((i) => [i.node.name, i.type])).toEqual([
    ["Tower", 5],
    ["Koth", 6],
  ]);
  // the parent's rect space is scaled 2× onto the canvas and starts at (100, 50)
  const project = (type: number) => (type === 5 ? { x: 300, y: 250 } : null);
  expect(placeWorldIcons(v, [2, 0, 0, 2, 100, 50], project)).toBe(true);
  const tower = v.root.find(`${HOME_WORLD_ICONS}/Tower`).rect!;
  expect(tower.anchorMin).toEqual({ x: 0, y: 1 });
  expect(tower.anchorMax).toEqual({ x: 0, y: 1 });
  expect(tower.anchoredPosition).toEqual({ x: 100, y: -100 });
  // a tile without a marker on screen keeps its place
  expect(v.root.find(`${HOME_WORLD_ICONS}/Koth`).rect!.anchorMin).toEqual({ x: 0.5, y: 0.5 });
  // placed again on the same points: nothing moves (no endless redraw)
  expect(placeWorldIcons(v, [2, 0, 0, 2, 100, 50], project)).toBe(false);
});
