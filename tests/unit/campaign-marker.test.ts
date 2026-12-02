import { describe, expect, test } from "vitest";
import type { CampaignMap, MapNode } from "../../src/screens/campaign-data";
import { Motion } from "../../src/motion/tween";
import { applyGlow, glowColors, markerNode, newStars, nodeAt, openedMap, readLastBattle, StarReveal, TILE_GLOW, writeLastBattle } from "../../src/screens/campaign-marker";
import { build, image, other, raw } from "../support/ui-tree";

const node = (mapIndex: number, nodeIndex: number, unlocked: boolean, stars: number, extra: Partial<MapNode> = {}): MapNode => ({
  ident: { campaignId: 7, mapIndex, nodeIndex, battleIndex: 0 },
  nameKey: "",
  unlocked,
  stars,
  energy: null,
  finalBoss: false,
  bossMarker: false,
  restriction: 0,
  attempts: null,
  ...extra,
});
const map = (index: number, nodes: MapNode[]): CampaignMap => ({ index, nodes, unlocked: nodes.some((n) => n.unlocked), stars: 0, maxStars: 0 });

class MemoryStorage {
  private readonly m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe("the player marker's battle", () => {
  const maps = [map(0, [node(0, 0, true, 3), node(0, 1, true, 0), node(0, 2, false, 0)]), map(1, [node(1, 0, false, 0)])];

  test("none kept: the first battle", () => {
    expect(markerNode(maps, null)?.ident.nodeIndex).toBe(0);
  });

  test("the battle after the last one started when it is open without a star; else the last one", () => {
    expect(markerNode(maps, { campaignId: 7, mapIndex: 0, nodeIndex: 0, battleIndex: 0 })?.ident.nodeIndex).toBe(1);
    expect(markerNode(maps, { campaignId: 7, mapIndex: 0, nodeIndex: 1, battleIndex: 0 })?.ident.nodeIndex).toBe(1);
  });

  test("a deep link's address: the node it names (none when the maps have no such node)", () => {
    expect(nodeAt(maps, { mapIndex: 0, nodeIndex: 2 })?.ident).toMatchObject({ mapIndex: 0, nodeIndex: 2 });
    expect(nodeAt(maps, { mapIndex: 1, nodeIndex: 0 })?.ident).toMatchObject({ mapIndex: 1, nodeIndex: 0 });
    expect(nodeAt(maps, { mapIndex: 3, nodeIndex: 0 })).toBeNull();
  });

  test("the last battle started is kept per account and campaign", () => {
    const store = new MemoryStorage() as unknown as Storage;
    expect(readLastBattle(1n, 7, store)).toBeNull();
    writeLastBattle(1n, { campaignId: 7, mapIndex: 2, nodeIndex: 3, battleIndex: 0 }, store);
    expect(readLastBattle(1n, 7, store)).toEqual({ campaignId: 7, mapIndex: 2, nodeIndex: 3, battleIndex: 0 });
    expect(readLastBattle(2n, 7, store)).toBeNull();
  });
});

test("a tile's glow takes its battle's colour: boss, else Elite, else normal", () => {
  const tile = build("CampaignBattleTile", { [TILE_GLOW]: [image()] });
  tile.components.push(other("CampaignBattleTile", { colorRefs: { _normalColor: [0, 0, 1, 1], _bossColor: [1, 0, 0, 1], _eliteColor: [1, 0, 1, 1] } }));
  const colors = glowColors(tile);
  applyGlow(tile, colors, { bossMarker: false, elite: false });
  expect(tile.find(TILE_GLOW).component("Image")!.color).toEqual([0, 0, 1, 1]);
  applyGlow(tile, colors, { bossMarker: false, elite: true });
  expect(tile.find(TILE_GLOW).component("Image")!.color).toEqual([1, 0, 1, 1]);
  applyGlow(tile, colors, { bossMarker: true, elite: true });
  expect(tile.find(TILE_GLOW).component("Image")!.color).toEqual([1, 0, 0, 1]);
});

describe("new stars", () => {
  test("the first time the map shows: none; later: the battles whose stars grew", () => {
    const memory = new Map<string, Map<string, number>>();
    expect(newStars(1n, 7, [node(0, 0, true, 1)], memory)).toEqual([]);
    expect(newStars(1n, 7, [node(0, 0, true, 1)], memory)).toEqual([]);
    expect(newStars(1n, 7, [node(0, 0, true, 3), node(0, 1, true, 0)], memory).map((n) => n.stars)).toEqual([3]);
  });

  test("appear one by one at 0.5, 0.8 and 1.1 s, each punching", () => {
    const tile = build("tile", { "Main Container/Stars/One Star": [raw()], "Main Container/Stars/Two Star": [raw()], "Main Container/Stars/Three Star": [raw()] });
    const m = new Motion();
    const r = new StarReveal([{ tile, stars: 2 }], m, () => undefined);
    const star = (i: number) => tile.find(["Main Container/Stars/One Star", "Main Container/Stars/Two Star"][i]!);
    expect(star(0).active).toBe(false);
    m.update(0.5 + 0.02);
    r.apply();
    expect(star(0).active).toBe(true);
    expect(star(0).scale.x).toBeGreaterThan(1);
    expect(star(1).active).toBe(false);
    m.update(0.4);
    r.apply();
    expect(star(1).active).toBe(true);
    expect(r.done).toBe(false);
    m.update(1);
    r.apply();
    expect(r.done).toBe(true);
    expect(star(1).scale.x).toBe(1);
    expect(tile.find("Main Container/Stars/Three Star").active).toBe(true); // a star it does not reveal stays as bound
  });
});

describe("the map the campaign opens on", () => {
  const maps = [map(0, [node(0, 0, true, 3)]), map(1, [node(1, 0, false, 0)])];
  test("a deep link's address's map, unlocked or not; else the marker's while unlocked, else the current one", () => {
    expect(openedMap(maps, null, { campaignId: 7, mapIndex: 1, nodeIndex: 0, battleIndex: 0 })).toBe(1);
    expect(openedMap(maps, maps[1]!.nodes[0]!)).toBe(0);
    expect(openedMap(maps, maps[0]!.nodes[0]!)).toBe(0);
  });
});
