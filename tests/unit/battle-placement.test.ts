import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { encounterVerticality, facingDirection, scenePosition, spawnPoint, spawnPoints, TURN_RATE } from "../../src/battle/placement";
import { BattleLib_BootstrapSchema } from "../../src/gen/serverproto_pb";

const sp = (teamId: number, x: number, y: number) => ({ teamId, x, y });
const bootstrap = create(BattleLib_BootstrapSchema, {
  environment: { prefabs: ["env_a/env_a"], map: { encounters: [{ id: "0" }, { id: "1", verticality: 2.5 }, { id: "2" }] }, spawnPoints: [sp(0, -1, 0)] },
  environments: [
    { prefabs: ["env_a/env_a"], spawnPoints: [sp(0, -3, 1), sp(1, 3, 1), sp(0, -4, 2), sp(1, 5, 2)] },
    { prefabs: [], spawnPoints: [] },
    { prefabs: ["env_b/env_b"], spawnPoints: [sp(1, 7, 0)] },
  ],
});

describe("placement", () => {
  it("a battle position (x, y) stands at the world's (x, encounter height, y), mirrored on x for the scene", () => {
    expect(scenePosition(2, 3, 0.5)).toEqual([-2, 0.5, 3]);
  });

  it("a battle drawn from team 1's side (PvP, the local player on team 1) negates every x first", () => {
    expect(scenePosition(2, 3, 0.5, true)).toEqual([2, 0.5, 3]);
    expect(scenePosition(-4, 1, 0, true)).toEqual([-4, 0, 1]);
  });

  it("an encounter's height comes from the bootstrap's encounter", () => {
    expect(encounterVerticality(bootstrap, 1)).toBe(2.5);
    expect(encounterVerticality(bootstrap, 0)).toBe(0);
    expect(encounterVerticality(bootstrap, 9)).toBe(0);
  });

  it("a unit's spawn point: the n-th point of its team in the encounter's environment (else the closest earlier one)", () => {
    expect(spawnPoint(bootstrap, 0, 0, 1)).toEqual({ x: -4, y: 2 });
    expect(spawnPoint(bootstrap, 0, 1, 0)).toEqual({ x: 3, y: 1 });
    expect(spawnPoint(bootstrap, 1, 1, 1)).toEqual({ x: 5, y: 2 }); // encounter 1 has no environment of its own
    expect(spawnPoint(bootstrap, 2, 1, 0)).toEqual({ x: 7, y: 0 });
    expect(spawnPoint(bootstrap, 0, 1, 5)).toBeNull();
    expect(spawnPoints(bootstrap, 0).length).toBe(4);
  });

  it("without per-encounter environments the battle's environment gives the spawn points", () => {
    const b = create(BattleLib_BootstrapSchema, { environment: { spawnPoints: [sp(0, -1, 0)] } });
    expect(spawnPoint(b, 0, 0, 0)).toEqual({ x: -1, y: 0 });
  });

  it("a unit without a target looks along its side's travel direction: team 0 toward +x, team 1 toward -x (battle space)", () => {
    expect(facingDirection(0)).toBe(1);
    expect(facingDirection(1)).toBe(-1);
    expect(facingDirection(0, true)).toBe(-1); // positions reversed (the local player on team 1)
    expect(TURN_RATE).toBe(8);
  });
});
