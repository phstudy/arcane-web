import { describe, expect, test } from "vitest";
import { UiNode, type UiComponent, type UiTree } from "../../src/ui/tree";
import type { LaidOut } from "../../src/ui/layout";
import { mapFrame, type MapModels } from "../../src/screens/campaign-map-3d";
import { TILE_PLATFORM } from "../../src/screens/campaign-bindings";
import type { CampaignMap, MapNode } from "../../src/screens/campaign-data";

const node = (name: string, components: UiComponent[] = [], children: UiNode[] = [], refIds?: string[]) => new UiNode({ name, active: true, rect: null, components, children, ...(refIds ? { refIds } : {}) });
const marker = (name: string, next?: string) => node(name, [{ type: "CampaignBattleTileMarker", enabled: true, kind: "Other", ...(next ? { nodeRefs: { NextNormalNode: next } } : {}) } as UiComponent], [], [name]);

describe("campaign map 3D frame", () => {
  // 1-1 -> 1-2 -> 1-3 -> 1-Reward: 1-1 and 1-2 open, 1-3 locked
  const markers = [marker("1-1", "1-2"), marker("1-2", "1-3"), marker("1-3", "1-Reward"), marker("1-Reward")];
  for (const m of markers.slice(0, 3)) m.children = [node("tile", [], [node("Main Container", [], [node("Platform Image")])])];
  const content = node("Content", [], markers);
  const root = node("world", [{ type: "CampaignWorld", enabled: true, kind: "Other", nodeRefs: { "_mapFields.0.NormalPath.StartsAt": "1-1", "_mapFields.0.NormalPath.RewardMarker": "1-Reward" } } as UiComponent], [node("Canvas", [], [node("Scroll Rect", [], [content])])]);
  const world = { bundle: "w", root, prefabs: {} } as unknown as UiTree;
  const mapNode = (i: number, unlocked: boolean, stars: number): MapNode => ({ ident: { campaignId: 1, mapIndex: 0, nodeIndex: i, battleIndex: 0 }, nameKey: "", unlocked, stars, energy: null, finalBoss: false, bossMarker: false, restriction: 0, attempts: null }) as MapNode;
  const maps: CampaignMap[] = [{ index: 0, nodes: [mapNode(0, true, 3), mapNode(1, true, 0), mapNode(2, false, 0)], unlocked: true, stars: 3, maxStars: 9 }];
  const laid = (n: UiNode, x: number, y: number, w = 0, h = 0) => ({ node: n, rect: { x, y, w, h } }) as unknown as LaidOut;
  const all: LaidOut[] = [...markers.map((m, i) => laid(m, i * 100, 50)), ...markers.slice(0, 3).map((m, i) => laid(m.find(`tile/${TILE_PLATFORM}`), i * 100 - 10, 40, 20, 20))];
  const models = { lines: null, lineIndex: new Map([["Normal Unlocked Path Line", 0], ["Normal Locked Path Line", 1]]), models: [], modelOf: { battle: 0, elite: 1, boss: 2, chest: -1 }, vfx: { normal: null, hard: null }, worldHeight: 20 } as MapModels;

  test("the unlocked line runs to the first locked marker; the locked line from there to the reward marker", () => {
    const f = mapFrame(models, world, maps, [], [], all, { width: 400, height: 200 }, null);
    expect(f.paths).toEqual([
      { line: 0, points: [[0, 50], [100, 50], [200, 50]] },
      { line: 1, points: [[200, 50], [300, 50]] },
    ]);
    expect(f.pxPerWorld).toBe(10);
  });

  test("each battle tile's platform is filmed into its image's rect; the open battle's tile is selected", () => {
    const f = mapFrame(models, world, maps, [], [], all, { width: 400, height: 200 }, maps[0]!.nodes[1]!.ident);
    expect(f.tiles.map((t) => [t.model, t.rect.x, t.selected])).toEqual([
      [0, -10, false],
      [0, 90, true],
      [0, 190, false],
    ]);
  });
});
