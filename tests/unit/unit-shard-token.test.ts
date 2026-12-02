// The unit details' promotion token: which frame and portrait a unit's token shows, the frame's own settings, its sway.
import { expect, test } from "vitest";
import type { CinematicData } from "../../src/content/cinematic";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { shardFrameSettings, shardTokenOf, shardTurn } from "../../src/screens/unit-shard-token";

const loadGd = () => Gamedata.load({ tables: async () => ({ unitTierVisualDef: [{ id: 7, characterShardFrameMaterial: "unit_shared_unit/villains_frame" }, { id: 8 }] }) }, new Loc(new Map()), ["unitTierVisualDef"]);

test("a unit's token: its tier's frame prefab and its own shard portrait (none without either)", async () => {
  const gd = await loadGd();
  expect(shardTokenOf(gd, { visualTierCategory: 7, characterShardMaterial: "icons_shards/portrait_a" })).toEqual({ frame: "unit_shared_unit/villains_frame", portrait: "icons_shards/portrait_a" });
  expect(shardTokenOf(gd, { visualTierCategory: 8, characterShardMaterial: "icons_shards/portrait_a" })).toBeNull();
  expect(shardTokenOf(gd, { visualTierCategory: 7 })).toBeNull();
});

test("the frame's settings from its component: its sway and its portrait mesh; the defaults without them", () => {
  const rig = { nodes: [{ name: "frame" }, { name: "villains_portrait" }] } as CinematicData["rig"];
  expect(shardFrameSettings({ rig, components: [{ node: 0, script: "UnitDetailsShards", fields: { _portrait: { node: 1 }, _maxAngle: 15, _rotSpeed: 2, _waitInSecsBeforeStart: 1 } }] })).toEqual({ sway: { wait: 1, max: 15, speed: 2 }, portrait: "villains_portrait" });
  expect(shardFrameSettings({ rig, components: [] })).toEqual({ sway: { wait: 3, max: 20, speed: 1 }, portrait: null });
});

test("the sway: still for the wait, then max × sin(t × speed), t counted from the start", () => {
  const s = { wait: 3, max: 20, speed: 1 };
  expect(shardTurn(s, 2.9)).toBe(0);
  expect(shardTurn(s, Math.PI)).toBeCloseTo(0);
  expect(shardTurn(s, 3.5 * Math.PI / 3.5 + 1.5)).toBeCloseTo(20 * Math.sin(Math.PI + 1.5));
});
